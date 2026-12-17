import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { Effect, Layer } from "effect";

import { SingleInstanceError } from "../errors.ts";

type LockRecord = {
  readonly pid: number;
  readonly port: number;
  readonly secret: string;
};

let focusHandler: (() => void) | null = null;

export const setSingleInstanceFocusHandler = (handler: (() => void) | null): void => {
  focusHandler = handler;
};

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const parseLockRecord = (raw: string): LockRecord | number | undefined => {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as Partial<LockRecord>;
    if (
      typeof parsed.pid === "number" &&
      Number.isFinite(parsed.pid) &&
      parsed.pid > 0 &&
      typeof parsed.port === "number" &&
      Number.isFinite(parsed.port) &&
      parsed.port > 0 &&
      typeof parsed.secret === "string" &&
      parsed.secret.length > 0
    ) {
      return { pid: parsed.pid, port: parsed.port, secret: parsed.secret };
    }
  } catch {
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric;
    }
  }
  return undefined;
};

const notifyExistingInstance = (port: number, secret: string): Promise<boolean> =>
  new Promise((resolve) => {
    let settled = false;
    let buffer = "";
    const finish = (ok: boolean, socket?: { end: () => void }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket?.end();
      } catch {
        // Ignore close errors.
      }
      resolve(ok);
    };

    const timer = setTimeout(() => finish(false), 400);

    void Bun.connect({
      hostname: "127.0.0.1",
      port,
      socket: {
        open(socket) {
          socket.write(`${secret}:FOCUS\n`);
        },
        data(socket, chunk) {
          buffer += Buffer.from(chunk).toString("utf8");
          if (buffer.includes("OK\n")) {
            finish(true, socket);
          }
        },
        error() {
          finish(false);
        },
        close() {
          finish(false);
        },
      },
    }).catch(() => finish(false));
  });

export const acquireSingleInstanceLock = (
  userDataDir: string,
  options?: { readonly onFocus?: () => void },
): Effect.Effect<void, SingleInstanceError, import("effect").Scope.Scope> =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: async () => {
        mkdirSync(userDataDir, { recursive: true });
        const lockFile = join(userDataDir, "single-instance.lock");
        const secret = crypto.randomUUID();

        for (let attempt = 0; attempt < 5; attempt++) {
          if (existsSync(lockFile)) {
            let existingPid: number | undefined;
            try {
              const record = parseLockRecord(readFileSync(lockFile, "utf8"));
              if (typeof record === "number") {
                if (record !== process.pid && isProcessAlive(record)) {
                  existingPid = record;
                }
              } else if (record) {
                const notified = await notifyExistingInstance(record.port, record.secret);
                if (notified) {
                  existingPid = record.pid;
                }
              }
            } catch {
              // Stale or unreadable lock file will be replaced.
            }

            if (existingPid !== undefined) {
              throw new SingleInstanceError({ lockFile, existingPid });
            }

            rmSync(lockFile, { force: true });
          }

          const server = Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            socket: {
              data(socket, chunk) {
                const message = Buffer.from(chunk).toString("utf8").trim();
                if (message === `${secret}:FOCUS`) {
                  socket.write("OK\n");
                  options?.onFocus?.();
                  focusHandler?.();
                }
                socket.end();
              },
            },
          });

          try {
            const fd = openSync(lockFile, "wx");
            try {
              writeFileSync(
                fd,
                JSON.stringify({
                  pid: process.pid,
                  port: server.port,
                  secret,
                } satisfies LockRecord),
              );
            } finally {
              closeSync(fd);
            }
            return { lockFile, secret, server };
          } catch (error) {
            server.stop(true);
            if ((error as NodeJS.ErrnoException).code === "EEXIST") {
              await Bun.sleep(25);
              continue;
            }
            throw error;
          }
        }

        throw new SingleInstanceError({ lockFile });
      },
      catch: (error) =>
        error instanceof SingleInstanceError
          ? error
          : new SingleInstanceError({ lockFile: join(userDataDir, "single-instance.lock") }),
    }),
    ({ lockFile, secret, server }) =>
      Effect.sync(() => {
        try {
          server.stop(true);
        } catch {
          // Ignore already stopped server.
        }
        try {
          const record = parseLockRecord(readFileSync(lockFile, "utf8"));
          if (typeof record === "object" && record.secret === secret) {
            rmSync(lockFile, { force: true });
          } else if (record === process.pid) {
            rmSync(lockFile, { force: true });
          }
        } catch {
          // Ignore missing lock file on shutdown.
        }
      }),
  ).pipe(Effect.asVoid);

export const SingleInstanceLayer: Layer.Layer<never, SingleInstanceError> = Layer.unwrap(
  Effect.promise(async () => {
    const { paths: electrobunPaths } = await import("electrobun/main/utils");
    return Layer.effectDiscard(acquireSingleInstanceLock(electrobunPaths.userData));
  }),
);
