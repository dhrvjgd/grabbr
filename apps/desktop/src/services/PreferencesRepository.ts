import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  DefaultPreferences,
  getByPath,
  isPreferencePath,
  type PreferenceKey,
  type PreferenceMap,
  type Preferences,
  PreferencesSchema,
  withByPath,
} from "@grabbr/shared/preferences";
import { Context, Effect, Layer, Ref, Schema } from "effect";

import { InvalidPreferenceError, PreferenceStoreError } from "../errors.ts";

export type PreferencesStoreConfig = {
  readonly dbPath: string;
};

const RESETTABLE_KEYS: readonly PreferenceKey[] = [
  "type",
  "base",
  "audio",
  "video",
  "downloadMode",
  "downloadHistoryLimit",
];

// Session-only preference paths live in memory for the current app run and are not persisted.
const SESSION_ONLY_KEYS = new Set<string>(["base.filesystem.cookies"]);

const decodePreferencesSync = Schema.decodeUnknownSync(PreferencesSchema);

const isValidPreferencePath = (key: string): boolean => isPreferencePath(key);

export class PreferencesRepository extends Context.Service<
  PreferencesRepository,
  {
    readonly getAll: Effect.Effect<Preferences>;
    readonly get: <K extends PreferenceKey>(key: K) => Effect.Effect<PreferenceMap[K]>;
    readonly set: <K extends PreferenceKey>(
      key: K,
      value: PreferenceMap[K],
    ) => Effect.Effect<void, PreferenceStoreError | InvalidPreferenceError>;
    readonly reset: (
      keys?: ReadonlyArray<PreferenceKey>,
    ) => Effect.Effect<void, PreferenceStoreError>;
  }
>()("grabbr/desktop/PreferencesRepository") {
  static readonly makeLayer = (
    dbPath: string,
  ): Layer.Layer<PreferencesRepository, PreferenceStoreError> =>
    Layer.effect(
      PreferencesRepository,
      Effect.gen(function* () {
        const db = yield* Effect.acquireRelease(
          Effect.try({
            try: () => {
              if (dbPath !== ":memory:") {
                mkdirSync(dirname(dbPath), { recursive: true });
              }
              const database = new Database(dbPath);
              database.run("PRAGMA journal_mode=WAL");
              database.run("PRAGMA wal_autocheckpoint=100");
              database.run(`
                CREATE TABLE IF NOT EXISTS preferences (
                  key   TEXT PRIMARY KEY,
                  value TEXT NOT NULL
                )
              `);
              return database;
            },
            catch: (cause) =>
              new PreferenceStoreError({
                operation: "open",
                cause,
              }),
          }),
          (database) =>
            Effect.sync(() => {
              try {
                database.close();
              } catch {
                // Ignore double close.
              }
            }),
        );

        const stmtSet = db.query<void, [string, string]>(
          `INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)`,
        );
        const stmtDelete = db.query<void, [string]>(`DELETE FROM preferences WHERE key = ?`);
        // substr() comparison instead of LIKE: `_`/`%` in a key would
        // otherwise act as wildcards and delete unrelated rows.
        const stmtDeletePrefix = db.query<void, [string, string, string]>(
          `DELETE FROM preferences WHERE key = ? OR substr(key, 1, length(?) + 1) = (? || '.')`,
        );

        const initialPreferences = yield* Effect.try({
          try: () => {
            const rows = db
              .query<{ key: string; value: string }, []>(
                `SELECT key, value FROM preferences ORDER BY length(key) ASC, key ASC`,
              )
              .all();

            let loaded: Preferences = structuredClone(DefaultPreferences);

            for (const { key, value } of rows) {
              if (!isValidPreferencePath(key) || SESSION_ONLY_KEYS.has(key)) {
                stmtDelete.run(key);
                continue;
              }
              try {
                const parsedValue = JSON.parse(value);
                const candidate = withByPath(loaded, key, parsedValue);
                loaded = decodePreferencesSync(candidate);
              } catch {
                stmtDelete.run(key);
              }
            }

            if (loaded.base.filesystem.cookies) {
              loaded = withByPath(loaded, "base.filesystem.cookies", "");
            }

            return loaded;
          },
          catch: (cause) =>
            new PreferenceStoreError({
              operation: "load",
              cause,
            }),
        });

        const cacheRef = yield* Ref.make<Preferences>(initialPreferences);

        const getAll = Ref.get(cacheRef);

        const get = <K extends PreferenceKey>(key: K): Effect.Effect<PreferenceMap[K]> =>
          Ref.get(cacheRef).pipe(
            Effect.map((current) => {
              const value = getByPath(current, key);
              return (
                value !== undefined ? value : getByPath(DefaultPreferences, key)
              ) as PreferenceMap[K];
            }),
          );

        const set = Effect.fn("PreferencesRepository.set")(function* <K extends PreferenceKey>(
          key: K,
          value: PreferenceMap[K],
        ) {
          if (!isValidPreferencePath(key)) {
            return yield* new InvalidPreferenceError({
              key,
              message: `Unknown preference key: ${key}`,
            });
          }

          const current = yield* Ref.get(cacheRef);
          const candidate = withByPath(current, key, value);
          const validated = yield* Schema.decodeUnknownEffect(PreferencesSchema)(candidate).pipe(
            Effect.mapError(
              (err) =>
                new InvalidPreferenceError({
                  key,
                  message: err.message,
                }),
            ),
          );

          yield* Ref.set(cacheRef, validated);

          if (SESSION_ONLY_KEYS.has(key)) {
            return;
          }

          yield* Effect.try({
            try: () => {
              stmtSet.run(key, JSON.stringify(value));
            },
            catch: (cause) =>
              new PreferenceStoreError({
                operation: "set",
                key,
                cause,
              }),
          }).pipe(Effect.tapError(() => Ref.set(cacheRef, current)));
        });

        const reset = Effect.fn("PreferencesRepository.reset")(function* (
          keys: ReadonlyArray<PreferenceKey> = RESETTABLE_KEYS,
        ) {
          const previous = yield* Ref.get(cacheRef);
          let next = previous;

          for (const key of keys) {
            const defaultVal = getByPath(DefaultPreferences, key);
            next = withByPath(next, key, structuredClone(defaultVal));
          }

          yield* Ref.set(cacheRef, next);

          yield* Effect.try({
            try: () => {
              const transaction = db.transaction(() => {
                for (const key of keys) {
                  stmtDeletePrefix.run(key, key, key);
                }
              });
              transaction();
            },
            catch: (cause) =>
              new PreferenceStoreError({
                operation: "reset",
                cause,
              }),
          }).pipe(Effect.tapError(() => Ref.set(cacheRef, previous)));
        });

        return PreferencesRepository.of({
          getAll,
          get,
          set,
          reset,
        });
      }),
    );

  static readonly layer: Layer.Layer<PreferencesRepository, PreferenceStoreError> = Layer.unwrap(
    Effect.promise(async () => {
      const { paths: electrobunPaths } = await import("electrobun/main/utils");
      return PreferencesRepository.makeLayer(join(electrobunPaths.userData, "grabbr.db"));
    }),
  );
}
