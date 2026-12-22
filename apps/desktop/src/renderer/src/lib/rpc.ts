import { REQUEST_NAMES } from "@grabbr/contracts/channels";
import type { AppEvents, AppRequestClient, AppRequests, DesktopApi } from "@grabbr/contracts/rpc";

const IPC_ERROR_PREFIX_RE = /^Error invoking remote method '[^']+': (?:[A-Za-z]+Error: )?/;

const stripIpcErrorPrefix = (error: unknown): Error => {
  if (error instanceof Error) {
    const cleaned = error.message.replace(IPC_ERROR_PREFIX_RE, "").trim();
    return cleaned ? new Error(cleaned) : error;
  }
  return new Error(typeof error === "string" ? error : "Something went wrong");
};

const rawApi: DesktopApi = window.grabbr;

const wrappedRequests = Object.fromEntries(
  REQUEST_NAMES.map((name) => {
    const fn = rawApi.request[name] as (params?: unknown) => Promise<unknown>;
    return [
      name,
      async (params?: unknown) => {
        try {
          return await fn(params);
        } catch (error) {
          throw stripIpcErrorPrefix(error);
        }
      },
    ];
  }),
) as AppRequestClient & { [K in keyof AppRequests]: unknown };

export const rpc: DesktopApi = {
  request: wrappedRequests,
  on: <K extends keyof AppEvents>(event: K, listener: (payload: AppEvents[K]) => void) =>
    rawApi.on(event, listener),
};
