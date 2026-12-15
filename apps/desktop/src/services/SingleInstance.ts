import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Effect, Layer } from "effect";
import { paths as electrobunPaths } from "electrobun/main/utils";

import { SingleInstanceError } from "../errors.ts";

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

export const acquireSingleInstanceLock = (
  userDataDir?: string,
): Effect.Effect<void, SingleInstanceError, import("effect").Scope.Scope> =>
  Effect.acquireRelease(
    Effect.gen(function* () {
      const targetDir = userDataDir ?? electrobunPaths.userData;
      mkdirSync(targetDir, { recursive: true });
      const lockFile = join(targetDir, "single-instance.lock");

      if (existsSync(lockFile)) {
        let existingPid: number | undefined;
        try {
          const parsed = Number(readFileSync(lockFile, "utf8").trim());
          if (Number.isFinite(parsed) && parsed > 0 && isProcessAlive(parsed)) {
            existingPid = parsed;
          }
        } catch {
          // Stale or unreadable lock file will be replaced.
        }

        if (existingPid !== undefined && existingPid !== process.pid) {
          return yield* new SingleInstanceError({ lockFile, existingPid });
        }

        rmSync(lockFile, { force: true });
      }

      writeFileSync(lockFile, String(process.pid));
      return lockFile;
    }),
    (lockFile) =>
      Effect.sync(() => {
        try {
          const pid = Number(readFileSync(lockFile, "utf8").trim());
          if (pid === process.pid) {
            rmSync(lockFile, { force: true });
          }
        } catch {
          // Ignore missing lock file on shutdown.
        }
      }),
  ).pipe(Effect.asVoid);

export const SingleInstanceLayer: Layer.Layer<never, SingleInstanceError> = Layer.unwrap(
  Effect.sync(() => Layer.effectDiscard(acquireSingleInstanceLock())),
);
