import {
  EVENT_NAMES,
  eventChannel,
  REQUEST_NAMES,
  requestChannel,
} from "@grabbr/contracts/channels";
import type { AppEvents, AppRequestClient, AppRequests, DesktopApi } from "@grabbr/contracts/rpc";
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

const allowedEvents = new Set<string>(EVENT_NAMES);

const requestEntries = REQUEST_NAMES.map((name) => [
  name,
  (params?: unknown) => ipcRenderer.invoke(requestChannel(name), params),
]);

const api: DesktopApi = {
  request: Object.fromEntries(requestEntries) as AppRequestClient & {
    [K in keyof AppRequests]: unknown;
  },
  on: <K extends keyof AppEvents>(event: K, listener: (payload: AppEvents[K]) => void) => {
    if (!allowedEvents.has(event)) {
      throw new Error(`Disallowed IPC event: ${String(event)}`);
    }
    const channel = eventChannel(event);
    const handler = (_ipcEvent: IpcRendererEvent, payload: AppEvents[K]) => {
      listener(payload);
    };
    ipcRenderer.on(channel, handler);
    return () => {
      ipcRenderer.removeListener(channel, handler);
    };
  },
};

contextBridge.exposeInMainWorld("grabbr", api);
