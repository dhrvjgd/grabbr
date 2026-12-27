import { existsSync, mkdirSync, renameSync } from "node:fs";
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
  withByPaths,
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
const SESSION_ONLY_KEY = "base.filesystem.cookies";

const forStorage = (key: string, value: unknown): unknown => {
  if (!SESSION_ONLY_KEY.startsWith(key + ".") || !value || typeof value !== "object") return value;
  const relative = SESSION_ONLY_KEY.slice(key.length + 1);
  if (getByPath(value, relative) === undefined) return value;
  return withByPath(value as Record<string, unknown>, relative, undefined);
};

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
    // Release the file handle before moving a corrupt database (EBUSY on Windows).
    try {
      database.close();
    } catch {
      // Ignore close errors on corrupt handles.
    }
    throw err;
  }
};

const backupAndRecreateDatabase = (dbPath: string, originalError: unknown): DatabaseSync => {
  // Only SQLITE_CORRUPT and SQLITE_NOTADB warrant replacing a database.
  // A transient lock, full disk or permission error must leave the user's data alone.
  const code = (originalError as { errcode?: number } | null)?.errcode;
  const primary = typeof code === "number" ? code & 0xff : undefined;
  if (dbPath === ":memory:" || (primary !== 11 && primary !== 26)) throw originalError;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = `${dbPath}.corrupt-${stamp}`;
  console.warn(`[PreferencesRepository] Recovering corrupt DB (${dbPath}) -> ${backupPath}`);
  for (const suffix of ["", "-wal", "-shm"]) {
    if (existsSync(dbPath + suffix)) renameSync(dbPath + suffix, backupPath + suffix);
  }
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
    readonly setMany: (
      entries: ReadonlyArray<{ readonly key: string; readonly value: unknown }>,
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

        const stmtAncestor = db.prepare(
          `SELECT key FROM preferences WHERE substr(?, 1, length(key) + 1) = key || '.'
           ORDER BY length(key) LIMIT 1`,
        );

        const initialPreferences = yield* Effect.try({
          try: () => {
            const rows = db
              .prepare(`SELECT key, value FROM preferences ORDER BY length(key) ASC, key ASC`)
              .all() as Array<{ key: string; value: string }>;

            let loaded: Preferences = structuredClone(DefaultPreferences);

            for (const { key, value } of rows) {
              if (!isValidPreferencePath(key) || key === SESSION_ONLY_KEY) {
                stmtDelete.run(key);
                continue;
              }
              let sanitized: string | undefined;
              try {
                const parsedValue: unknown = JSON.parse(value);
                const safeValue = forStorage(key, parsedValue);
                const candidate = withByPath(loaded, key, safeValue);
                loaded = decodePreferencesSync(candidate);
                if (safeValue !== parsedValue) sanitized = JSON.stringify(safeValue);
              } catch (err) {
                console.warn(
                  `[PreferencesRepository] Dropping invalid preference row "${key}":`,
                  err instanceof Error ? err.message : String(err),
                );
                stmtDelete.run(key);
                continue;
              }
              if (sanitized !== undefined) {
                try {
                  stmtSet.run(key, sanitized);
                } catch {
                  // The in-memory value is already clean. Retry the disk cleanup on next launch.
                  console.warn(
                    `[PreferencesRepository] Could not remove legacy cookie path in "${key}"`,
                  );
                }
              }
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

        const commit = (next: Preferences, keys: readonly string[], operation: "set" | "reset") =>
          Effect.gen(function* () {
            const persistedKeys = keys.filter((key) => key !== SESSION_ONLY_KEY);
            if (persistedKeys.length) {
              yield* Effect.try({
                try: () => {
                  db.exec("BEGIN");
                  try {
                    for (const key of persistedKeys) {
                      // Clearing a nested setting must also clear its value in a saved parent.
                      const remove = operation === "reset" || getByPath(next, key) === undefined;
                      const parent = remove ? stmtAncestor.get(key)?.key : undefined;
                      const path = typeof parent === "string" ? parent : key;
                      stmtDeletePrefix.run(path, path, path);
                      if (remove && path === key) continue;
                      const value = forStorage(path, getByPath(next, path));
                      if (value !== undefined) stmtSet.run(path, JSON.stringify(value));
                    }
                    db.exec("COMMIT");
                  } catch (error) {
                    try {
                      db.exec("ROLLBACK");
                    } catch {
                      // Preserve the original write error.
                    }
                    throw error;
                  }
                },
                catch: (cause) =>
                  new PreferenceStoreError({ operation, key: persistedKeys.join(", "), cause }),
              });
            }
            yield* Ref.set(cacheRef, next);
          }).pipe(Effect.uninterruptible);

        const setMany = Effect.fn("PreferencesRepository.setMany")(function* (
          entries: ReadonlyArray<{ readonly key: string; readonly value: unknown }>,
        ) {
          if (!entries.length) return;
          const keys = entries.map(({ key }) => key);
          for (const key of keys) {
            if (!isValidPreferencePath(key)) {
              return yield* new InvalidPreferenceError({
                key,
                message: `Unknown preference key: ${key}`,
              });
            }
          }
          yield* writeLock.withPermits(1)(
            Effect.gen(function* () {
              const current = yield* Ref.get(cacheRef);
              const validated = yield* Schema.decodeUnknownEffect(PreferencesSchema)(
                withByPaths(current, entries),
              ).pipe(
                Effect.mapError(
                  (err) =>
                    new InvalidPreferenceError({ key: keys.join(", "), message: err.message }),
                ),
              );
              yield* commit(validated, keys, "set");
            }),
          );
        });

        const set = <K extends PreferenceKey>(key: K, value: PreferenceMap[K]) =>
          setMany([{ key, value }]);

        const reset = Effect.fn("PreferencesRepository.reset")(function* (
          keys: ReadonlyArray<PreferenceKey> = RESETTABLE_KEYS,
        ) {
          yield* writeLock.withPermits(1)(
            Effect.gen(function* () {
              const current = yield* Ref.get(cacheRef);
              const defaults = keys.map((key) => ({
                key,
                value: getByPath(DefaultPreferences, key),
              }));
              yield* commit(withByPaths(current, defaults), keys, "reset");
            }),
          );
        });

        return PreferencesRepository.of({
          getAll,
          get,
          set,
          setMany,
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
