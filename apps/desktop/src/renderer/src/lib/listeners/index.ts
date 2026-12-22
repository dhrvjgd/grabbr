import { registerDownloadListeners } from "./download";
import { registerUpdaterListeners } from "./updater";

export const registerListeners = (): (() => void) => {
  const unregisterDownload = registerDownloadListeners();
  const unregisterUpdater = registerUpdaterListeners();

  return () => {
    unregisterDownload();
    unregisterUpdater();
  };
};
