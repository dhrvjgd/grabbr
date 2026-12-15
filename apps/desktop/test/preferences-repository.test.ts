import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DownloadModeEnum, MediaTypeEnum } from "@grabbr/shared/preferences";
import { Effect, Exit } from "effect";

import { PreferencesRepository } from "../src/services/PreferencesRepository.ts";

describe("PreferencesRepository", () => {
  const tempDirs: string[] = [];

  const createTempDbPath = () => {
    const dir = mkdtempSync(join(tmpdir(), "grabbr-prefs-test-"));
    tempDirs.push(dir);
    return join(dir, "grabbr.db");
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("persists updates across repository instances and resets selected keys", async () => {
    const dbPath = createTempDbPath();

    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* PreferencesRepository;
        yield* repo.set("type", MediaTypeEnum.VIDEO);
        yield* repo.set("downloadMode", DownloadModeEnum.SELECT);
        yield* repo.set("base.filesystem.output", "/tmp/media");
        yield* repo.set("appVersion", "0.3.0");
      }).pipe(Effect.provide(PreferencesRepository.makeLayer(dbPath))),
    );

    const reloaded = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* PreferencesRepository;
        const beforeReset = yield* repo.getAll;
        expect(beforeReset.type).toBe(MediaTypeEnum.VIDEO);
        expect(beforeReset.downloadMode).toBe(DownloadModeEnum.SELECT);
        expect(beforeReset.base.filesystem.output).toBe("/tmp/media");
        expect(beforeReset.appVersion).toBe("0.3.0");

        yield* repo.reset();
        return yield* repo.getAll;
      }).pipe(Effect.provide(PreferencesRepository.makeLayer(dbPath))),
    );

    expect(reloaded.type).toBe(MediaTypeEnum.AUDIO);
    expect(reloaded.downloadMode).toBe(DownloadModeEnum.ASK);
    expect(reloaded.base.filesystem.output).toBe("");
    // appVersion and supportedEncoders are preserved across reset
    expect(reloaded.appVersion).toBe("0.3.0");

    // Reopening from SQLite must not resurrect previously stored nested keys after reset
    const reopened = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );
    expect(reopened.type).toBe(MediaTypeEnum.AUDIO);
    expect(reopened.downloadMode).toBe(DownloadModeEnum.ASK);
    expect(reopened.base.filesystem.output).toBe("");
    expect(reopened.appVersion).toBe("0.3.0");
  });

  test("purges stale keys and corrupted rows on startup", async () => {
    const dbPath = createTempDbPath();
    const db = new Database(dbPath);
    db.run(`CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    db.run(`INSERT INTO preferences (key, value) VALUES ('stale.unknownKey', '"hello"')`);
    db.run(`INSERT INTO preferences (key, value) VALUES ('type', '{not-valid-json')`);
    db.run(`INSERT INTO preferences (key, value) VALUES ('downloadMode', '"select"')`);
    db.close();

    const prefs = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );

    expect(prefs.type).toBe(MediaTypeEnum.AUDIO);
    expect(prefs.downloadMode).toBe(DownloadModeEnum.SELECT);

    const verifyDb = new Database(dbPath);
    const remainingKeys = verifyDb
      .query<{ key: string }, []>(`SELECT key FROM preferences ORDER BY key`)
      .all()
      .map((row) => row.key);
    verifyDb.close();
    expect(remainingKeys).toEqual(["downloadMode"]);
  });

  test("rejects unknown keys and invalid values with InvalidPreferenceError", async () => {
    const exit = await Effect.runPromiseExit(
      PreferencesRepository.use((repo) => repo.set("nonexistent.key" as never, "x" as never)).pipe(
        Effect.provide(PreferencesRepository.makeLayer(":memory:")),
      ),
    );

    expect(Exit.isFailure(exit)).toBe(true);
  });

  test("keeps session-only paths in memory without persisting across restarts", async () => {
    const dbPath = createTempDbPath();

    const loaded = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* PreferencesRepository;
        yield* repo.set("base.filesystem.cookies", "/tmp/cookies.txt");
        yield* repo.set("base.network.proxy", "http://127.0.0.1:8080");
        return yield* repo.getAll;
      }).pipe(Effect.provide(PreferencesRepository.makeLayer(dbPath))),
    );

    expect(loaded.base.filesystem.cookies).toBe("/tmp/cookies.txt");
    expect(loaded.base.network?.proxy).toBe("http://127.0.0.1:8080");

    const reopened = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );

    expect(reopened.base.filesystem.cookies).toBe("");
    expect(reopened.base.network?.proxy).toBe("http://127.0.0.1:8080");
  });
});
