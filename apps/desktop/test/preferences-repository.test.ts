import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { DefaultPreferences, DownloadModeEnum, MediaTypeEnum } from "@grabbr/shared/preferences";
import { Effect, Exit } from "effect";

import { PreferencesRepository } from "../src/main/services/PreferencesRepository.ts";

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

  test("leaves the existing database intact on non-corruption open errors", async () => {
    const dbPath = createTempDbPath();
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE sentinel (value TEXT); INSERT INTO sentinel VALUES ('keep')");
    db.exec("CREATE VIEW preferences AS SELECT * FROM missing_table");
    db.close();

    const result = await Effect.runPromiseExit(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );
    expect(Exit.isFailure(result)).toBe(true);
    const check = new DatabaseSync(dbPath);
    try {
      expect(check.prepare("SELECT value FROM sentinel").get()?.value).toBe("keep");
    } finally {
      check.close();
    }
  });

  test("parent writes never persist session cookies and clearing a nested setting survives restart", async () => {
    const dbPath = createTempDbPath();
    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* PreferencesRepository;
        const prefs = yield* repo.getAll;
        yield* repo.set("base.filesystem", {
          ...prefs.base.filesystem,
          cookies: "/private/session.txt",
          filenameSeparator: "_",
        });
        yield* repo.set("base.filesystem.filenameSeparator", undefined);
        expect(yield* repo.get("base.filesystem.cookies")).toBe("/private/session.txt");
      }).pipe(Effect.provide(PreferencesRepository.makeLayer(dbPath))),
    );
    const check = new DatabaseSync(dbPath);
    const stored = check.prepare("SELECT value FROM preferences").all();
    check.close();
    expect(JSON.stringify(stored)).not.toContain("/private/session.txt");
    const reopened = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );
    expect(reopened.base.filesystem.filenameSeparator).toBeUndefined();
    expect(reopened.base.filesystem.cookies).toBeFalsy();
  });

  test("a failed batch leaves all settings unchanged in memory and on disk", async () => {
    const dbPath = createTempDbPath();
    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* PreferencesRepository;
        yield* repo.setMany([
          { key: "type", value: "video" },
          { key: "downloadHistoryLimit", value: 42 },
        ]);
        const db = new DatabaseSync(dbPath);
        db.exec(`CREATE TRIGGER reject_limit BEFORE INSERT ON preferences
          WHEN NEW.key = 'downloadHistoryLimit' BEGIN SELECT RAISE(ABORT, 'failed write'); END`);
        db.close();
        for (const limit of [101, 5]) {
          const result = yield* Effect.exit(
            repo.setMany([
              { key: "type", value: "audio" },
              { key: "downloadHistoryLimit", value: limit },
            ]),
          );
          expect(Exit.isFailure(result)).toBe(true);
          expect(yield* repo.get("type")).toBe("video");
          expect(yield* repo.get("downloadHistoryLimit")).toBe(42);
        }
      }).pipe(Effect.provide(PreferencesRepository.makeLayer(dbPath))),
    );
    const reopened = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );
    expect(reopened.type).toBe("video");
    expect(reopened.downloadHistoryLimit).toBe(42);
  });

  test("a failed cleanup of a legacy cookie path never deletes the other folder settings", async () => {
    const dbPath = createTempDbPath();
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    db.prepare("INSERT INTO preferences VALUES (?, ?)").run(
      "base.filesystem",
      JSON.stringify({
        ...DefaultPreferences.base.filesystem,
        output: "/keep",
        cookies: "/legacy/cookies.txt",
      }),
    );
    db.exec(`CREATE TRIGGER reject_cleanup BEFORE INSERT ON preferences
      BEGIN SELECT RAISE(ABORT, 'failed cleanup'); END`);
    db.close();
    const read = () =>
      Effect.runPromiseExit(
        PreferencesRepository.use((repo) => repo.getAll).pipe(
          Effect.provide(PreferencesRepository.makeLayer(dbPath)),
        ),
      );
    const first = await read();
    if (Exit.isFailure(first)) throw new Error("Could not open preferences");
    expect(first.value.base.filesystem.output).toBe("/keep");
    expect(first.value.base.filesystem.cookies).toBeFalsy();
    const retry = new DatabaseSync(dbPath);
    retry.exec("DROP TRIGGER reject_cleanup");
    retry.close();
    const reopened = await read();
    if (Exit.isFailure(reopened)) throw new Error("Could not reopen preferences");
    expect(reopened.value.base.filesystem.output).toBe("/keep");
    expect(reopened.value.base.filesystem.cookies).toBeFalsy();
    const check = new DatabaseSync(dbPath);
    const stored = check.prepare("SELECT value FROM preferences").all();
    check.close();
    expect(JSON.stringify(stored)).not.toContain("/legacy/cookies.txt");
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

    const verifyDb = new DatabaseSync(dbPath);
    const storedAfterReset = (
      verifyDb.prepare(`SELECT key FROM preferences ORDER BY key`).all() as Array<{ key: string }>
    ).map((row) => row.key);
    verifyDb.close();
    // Reset deletes resettable rows instead of leaving parent JSON blobs behind.
    expect(storedAfterReset).toEqual(["appVersion"]);
  });

  test("applies coarser parent rows before nested keys on startup", async () => {
    const dbPath = createTempDbPath();
    const db = new DatabaseSync(dbPath);
    db.exec(`CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    db.exec(
      `INSERT INTO preferences (key, value) VALUES ('audio.custom.postProcessing.audioFormat', '"flac"')`,
    );
    db.exec(
      `INSERT INTO preferences (key, value) VALUES ('audio', '{"custom":{"postProcessing":{"audioFormat":"wav","audioQuality":"0","embedThumbnail":true,"embedMetadata":true,"embedChapters":true,"postOverwrites":true}}}')`,
    );
    db.close();

    const loaded = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );

    expect(loaded.audio.custom.postProcessing.audioFormat).toBe("flac");
  });

  test("purges stale keys and corrupted rows on startup", async () => {
    const dbPath = createTempDbPath();
    const db = new DatabaseSync(dbPath);
    db.exec(`CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    db.exec(`INSERT INTO preferences (key, value) VALUES ('stale.unknownKey', '"hello"')`);
    db.exec(`INSERT INTO preferences (key, value) VALUES ('type', '{not-valid-json')`);
    db.exec(`INSERT INTO preferences (key, value) VALUES ('downloadMode', '"select"')`);
    db.close();

    const prefs = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );

    expect(prefs.type).toBe(MediaTypeEnum.AUDIO);
    expect(prefs.downloadMode).toBe(DownloadModeEnum.SELECT);

    const verifyDb = new DatabaseSync(dbPath);
    const remainingKeys = (
      verifyDb.prepare(`SELECT key FROM preferences ORDER BY key`).all() as Array<{ key: string }>
    ).map((row) => row.key);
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

  test("persists nullable formatSort values, priority order, and legacy formatSort rows", async () => {
    const dbPath = createTempDbPath();

    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* PreferencesRepository;
        yield* repo.set("video.custom.videoFormat.formatSort.enabled", true);
        yield* repo.set("video.custom.videoFormat.formatSort.acodec", "opus");
        yield* repo.set("video.custom.videoFormat.formatSort.fps", 30);
        yield* repo.set("video.custom.videoFormat.formatSort.hdr", "SDR");
        yield* repo.set("video.custom.videoFormat.formatSort.order", [
          "res",
          "vcodec",
          "acodec",
          "fps",
          "hdr",
          "size",
        ]);
        yield* repo.set("video.custom.videoFormat.formatSort.acodec", null);
        yield* repo.set("video.custom.videoFormat.formatSort.fps", null);
      }).pipe(Effect.provide(PreferencesRepository.makeLayer(dbPath))),
    );

    const reloaded = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );

    expect(reloaded.video.custom.videoFormat.formatSort.enabled).toBe(true);
    expect(reloaded.video.custom.videoFormat.formatSort.acodec).toBeNull();
    expect(reloaded.video.custom.videoFormat.formatSort.fps).toBeNull();
    expect(reloaded.video.custom.videoFormat.formatSort.hdr).toBe("SDR");
    expect(reloaded.video.custom.videoFormat.formatSort.order?.[0]).toBe("res");

    const seedLegacy = new DatabaseSync(dbPath);
    seedLegacy
      .prepare(`INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)`)
      .run(
        "video.custom.videoFormat.formatSort",
        JSON.stringify({ enabled: true, vcodec: "h265" }),
      );
    seedLegacy.close();

    const legacyLoaded = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );
    expect(legacyLoaded.video.custom.videoFormat.formatSort.enabled).toBe(true);
    expect(legacyLoaded.video.custom.videoFormat.formatSort.vcodec).toBe("h265");
  });

  test("migrates legacy Auto/old re-encode quality values once without overwriting later Lossless choice", async () => {
    const dbPath = createTempDbPath();
    const db = new DatabaseSync(dbPath);
    db.exec(`CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    db.exec(
      `INSERT INTO preferences (key, value) VALUES ('video.custom.postProcessing.postProcessorArgs.cpu.crf', '23')`,
    );
    db.exec(
      `INSERT INTO preferences (key, value) VALUES ('video.custom.postProcessing.postProcessorArgs.nvenc.cq', '0')`,
    );
    db.exec(
      `INSERT INTO preferences (key, value) VALUES ('video.custom.postProcessing.postProcessorArgs.amf.qp', '-1')`,
    );
    db.exec(
      `INSERT INTO preferences (key, value) VALUES ('video.custom.postProcessing.postProcessorArgs.qsv.globalQuality', '25')`,
    );
    db.close();

    const afterFirstLoad = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* PreferencesRepository;
        const prefs = yield* repo.getAll;
        // User explicitly picks Lossless (0) after migration.
        yield* repo.set("video.custom.postProcessing.postProcessorArgs.nvenc.cq", 0);
        return prefs;
      }).pipe(Effect.provide(PreferencesRepository.makeLayer(dbPath))),
    );

    const ppa = afterFirstLoad.video.custom.postProcessing.postProcessorArgs;
    expect(ppa.cpu.crf).toBe(20);
    expect(ppa.nvenc.cq).toBe(20);
    expect(ppa.amf.qp).toBe(20);
    expect(ppa.qsv.globalQuality).toBe(20);

    // Reopening must keep the explicit Lossless (0) choice.
    const afterSecondLoad = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );
    expect(afterSecondLoad.video.custom.postProcessing.postProcessorArgs.nvenc.cq).toBe(0);
  });

  test("serializes concurrent set calls, recovers corrupt DBs, deletes descendants, and keeps credentials session-only", async () => {
    const dbPath = createTempDbPath();

    // Concurrent writes must all persist without lost updates.
    await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* PreferencesRepository;
        yield* Effect.all(
          [
            repo.set("type", MediaTypeEnum.VIDEO),
            repo.set("downloadMode", DownloadModeEnum.SELECT),
            repo.set("base.filesystem.output", "/tmp/concurrent"),
            repo.set("downloadHistoryLimit", 42),
          ],
          { concurrency: "unbounded" },
        );
      }).pipe(Effect.provide(PreferencesRepository.makeLayer(dbPath))),
    );

    const afterConcurrent = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );
    expect(afterConcurrent.type).toBe(MediaTypeEnum.VIDEO);
    expect(afterConcurrent.downloadMode).toBe(DownloadModeEnum.SELECT);
    expect(afterConcurrent.base.filesystem.output).toBe("/tmp/concurrent");
    expect(afterConcurrent.downloadHistoryLimit).toBe(42);

    // Legacy customArgs rows in SQLite are dropped safely on load.
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb
      .prepare(`INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)`)
      .run("base.general.customArgs", JSON.stringify("--password topsecret"));
    legacyDb.close();
    const reopened = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(dbPath)),
      ),
    );
    expect("customArgs" in reopened.base.general).toBe(false);

    // Writing a parent object must remove stale nested descendant rows.
    const seedDb = new DatabaseSync(dbPath);
    seedDb
      .prepare(`INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)`)
      .run("video.custom.postProcessing.remuxVideo", JSON.stringify("webm"));
    seedDb.close();
    await Effect.runPromise(
      PreferencesRepository.use((repo) =>
        repo.set("video.custom.postProcessing", {
          embedSubs: true,
          embedThumbnail: true,
          embedMetadata: true,
          embedChapters: true,
          postOverwrites: true,
          postProcessorArgs: afterConcurrent.video.custom.postProcessing.postProcessorArgs,
        } as never),
      ).pipe(Effect.provide(PreferencesRepository.makeLayer(dbPath))),
    );
    const verifyDesc = new DatabaseSync(dbPath);
    const descKeys = (
      verifyDesc
        .prepare(`SELECT key FROM preferences WHERE key LIKE 'video.custom.postProcessing.%'`)
        .all() as Array<{ key: string }>
    ).map((r) => r.key);
    verifyDesc.close();
    expect(descKeys).toEqual([]);

    // Corrupt SQLite file is backed up and recreated cleanly.
    const corruptPath = createTempDbPath();
    const { writeFileSync, readdirSync } = await import("node:fs");
    const { dirname } = await import("node:path");
    writeFileSync(corruptPath, "not a sqlite database");
    const recovered = await Effect.runPromise(
      PreferencesRepository.use((repo) => repo.getAll).pipe(
        Effect.provide(PreferencesRepository.makeLayer(corruptPath)),
      ),
    );
    expect(recovered.type).toBe(MediaTypeEnum.AUDIO);
    expect(readdirSync(dirname(corruptPath)).some((f) => f.includes("corrupt"))).toBe(true);
  });
});
