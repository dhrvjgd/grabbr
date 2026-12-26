import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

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
import { Context, Effect, Layer, Ref, Schema, Semaphore } from "effect";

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

const initDatabase = (targetPath: string): DatabaseSync => {
  if (targetPath !== ":memory:") {
    mkdirSync(dirname(targetPath), { recursive: true });
  }
  const database = new DatabaseSync(targetPath);
  try {
    database.exec("PRAGMA busy_timeout=5000");
    database.exec("PRAGMA journal_mode=WAL");
    database.exec("PRAGMA synchronous=NORMAL");
    database.exec("PRAGMA wal_autocheckpoint=100");
    database.exec(`
      CREATE TABLE IF NOT EXISTS preferences (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS schema_meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    // Verify DB readability immediately so corruption triggers backup-and-recreate recovery.
    database.prepare("SELECT count(*) FROM preferences").get();
    return database;
  } catch (err) {
    // Release the file handle before backupAndRecreateDatabase renames/deletes it (EBUSY on Windows).
    try {
      database.close();
    } catch {
      // Ignore close errors on corrupt handles.
    }
    throw err;
  }
};

const backupAndRecreateDatabase = (dbPath: string, originalError: unknown): DatabaseSync => {
  if (dbPath === ":memory:") throw originalError;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = `${dbPath}.corrupt-${stamp}`;
  console.warn(`[PreferencesRepository] Recovering corrupt DB (${dbPath}) -> ${backupPath}`);
  try {
    if (existsSync(dbPath)) {
      copyFileSync(dbPath, backupPath);
      renameSync(dbPath, `${backupPath}.orig`);
    }
  } catch {
    rmSync(dbPath, { force: true });
  }
  rmSync(`${dbPath}-wal`, { force: true });
  rmSync(`${dbPath}-shm`, { force: true });
  return initDatabase(dbPath);
};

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
              try {
                return initDatabase(dbPath);
              } catch (firstErr) {
                return backupAndRecreateDatabase(dbPath, firstErr);
              }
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

        const stmtSet = db.prepare(`INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)`);
        const stmtDelete = db.prepare(`DELETE FROM preferences WHERE key = ?`);
        // substr() comparison instead of LIKE: `_`/`%` in a key would
        // otherwise act as wildcards and delete unrelated rows.
        const stmtDeletePrefix = db.prepare(
          `DELETE FROM preferences WHERE key = ? OR substr(key, 1, length(?) + 1) = (? || '.')`,
        );

        const initialPreferences = yield* Effect.try({
          try: () => {
            const rows = db
              .prepare(`SELECT key, value FROM preferences ORDER BY length(key) ASC, key ASC`)
              .all() as Array<{ key: string; value: string }>;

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
              } catch (err) {
                console.warn(
                  `[PreferencesRepository] Dropping invalid preference row "${key}":`,
                  err instanceof Error ? err.message : String(err),
                );
                stmtDelete.run(key);
              }
            }

            if (loaded.base.filesystem.cookies) {
              loaded = withByPath(loaded, "base.filesystem.cookies", "");
            }

            // One-time migration: map legacy "Auto" / old quality numbers onto the
            // new Lossless (0) / High (16) / Balanced (20) / Compact (24) / Small (28) tiers
            // so existing users with old `nvenc.cq = 0` ("Auto") don't silently trigger lossless.
            const migrated = db
              .prepare(`SELECT value FROM schema_meta WHERE key = 'reencode_quality_v1'`)
              .get() as { value: string } | undefined;
            if (!migrated) {
              const snapLegacy = (
                value: number,
                legacyMap: Readonly<Record<number, number>>,
              ): number => {
                if (value in legacyMap) return legacyMap[value]!;
                return value;
              };
              const ppa = loaded.video.custom.postProcessing.postProcessorArgs;
              const nextCpuCrf = snapLegacy(ppa.cpu.crf, { 18: 16, 23: 20, 32: 28 });
              const nextNvencCq = snapLegacy(ppa.nvenc.cq, { 0: 20, 19: 20, 32: 28 });
              const nextAmfQp = snapLegacy(ppa.amf.qp, { [-1]: 20, 19: 20, 32: 28 });
              const nextQsvQ = snapLegacy(ppa.qsv.globalQuality, {
                25: 20,
                19: 20,
                23: 24,
                32: 28,
              });

              const updates: Array<[PreferenceKey, number]> = [
                ["video.custom.postProcessing.postProcessorArgs.cpu.crf", nextCpuCrf],
                ["video.custom.postProcessing.postProcessorArgs.nvenc.cq", nextNvencCq],
                ["video.custom.postProcessing.postProcessorArgs.amf.qp", nextAmfQp],
                ["video.custom.postProcessing.postProcessorArgs.qsv.globalQuality", nextQsvQ],
              ];
              for (const [prefKey, nextVal] of updates) {
                const prevVal = getByPath(loaded, prefKey);
                if (prevVal !== nextVal) {
                  loaded = withByPath(loaded, prefKey, nextVal);
                  stmtSet.run(prefKey, JSON.stringify(nextVal));
                }
              }
              db.prepare(
                `INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('reencode_quality_v1', '1')`,
              ).run();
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
        const writeLock = yield* Semaphore.make(1);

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

          yield* writeLock.withPermits(1)(
            Effect.gen(function* () {
              const current = yield* Ref.get(cacheRef);
              const candidate = withByPath(current, key, value);
              const validated = yield* Schema.decodeUnknownEffect(PreferencesSchema)(
                candidate,
              ).pipe(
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

              const persistedValue = getByPath(validated, key);

              yield* Effect.try({
                try: () => {
                  db.exec("BEGIN");
                  try {
                    // Remove descendant keys so setting a parent object never gets shadowed
                    // by stale child rows loaded later in `ORDER BY length(key) ASC`.
                    stmtDeletePrefix.run(key, key, key);
                    if (persistedValue !== undefined) {
                      stmtSet.run(key, JSON.stringify(persistedValue));
                    }
                    db.exec("COMMIT");
                  } catch (error) {
                    try {
                      db.exec("ROLLBACK");
                    } catch {
                      // Preserve original write error.
                    }
                    throw error;
                  }
                },
                catch: (cause) =>
                  new PreferenceStoreError({
                    operation: "set",
                    key,
                    cause,
                  }),
              }).pipe(Effect.tapError(() => Ref.set(cacheRef, current)));
            }),
          );
        });

        const reset = Effect.fn("PreferencesRepository.reset")(function* (
          keys: ReadonlyArray<PreferenceKey> = RESETTABLE_KEYS,
        ) {
          yield* writeLock.withPermits(1)(
            Effect.gen(function* () {
              const previous = yield* Ref.get(cacheRef);
              let next = previous;

              for (const key of keys) {
                const defaultVal = getByPath(DefaultPreferences, key);
                next = withByPath(next, key, structuredClone(defaultVal));
              }

              yield* Ref.set(cacheRef, next);

              yield* Effect.try({
                try: () => {
                  db.exec("BEGIN");
                  try {
                    for (const key of keys) {
                      stmtDeletePrefix.run(key, key, key);
                    }
                    db.exec("COMMIT");
                  } catch (error) {
                    try {
                      db.exec("ROLLBACK");
                    } catch {
                      // Preserve original write error.
                    }
                    throw error;
                  }
                },
                catch: (cause) =>
                  new PreferenceStoreError({
                    operation: "reset",
                    cause,
                  }),
              }).pipe(Effect.tapError(() => Ref.set(cacheRef, previous)));
            }),
          );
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
      const { app } = await import("electron");
      return PreferencesRepository.makeLayer(join(app.getPath("userData"), "grabbr.db"));
    }),
  );
}
