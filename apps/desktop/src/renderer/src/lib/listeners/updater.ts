import type { BinaryUpdateState, UpdateStatusPayload } from "@grabbr/contracts/rpc";
import { toast } from "svelte-sonner";

import { downloads } from "#lib/downloads.svelte";
import { preferences } from "#lib/preferences.svelte";
import { rpc } from "#lib/rpc";
import { applyLiveBinaryUpdateState } from "#lib/update-state.svelte";

export const registerUpdaterListeners = (): (() => void) => {
  const onStatus = (payload: UpdateStatusPayload) => {
    switch (payload.status) {
      case "checking": {
        toast.loading("Checking for updates...", {
          id: "update",
          position: "top-right",
          duration: Infinity,
          closeButton: true,
        });
        break;
      }

      case "up-to-date": {
        toast.success("Grabbr is up to date", {
          id: "update",
          position: "top-right",
          duration: 3500,
          description: payload.version ? `Version ${payload.version}` : undefined,
        });
        break;
      }

      case "update-available": {
        toast.loading(
          payload.version ? `Downloading Grabbr ${payload.version}` : "Downloading Update",
          {
            id: "update",
            position: "top-right",
            duration: Infinity,
            closeButton: true,
            description: "Download runs in the background.",
          },
        );
        break;
      }

      case "downloading": {
        const pct = payload.percent !== undefined ? ` (${payload.percent}%)` : "";
        toast.loading(`Downloading Update${pct}`, {
          id: "update",
          position: "top-right",
          duration: Infinity,
          closeButton: true,
          description: "Download runs in the background.",
        });
        break;
      }

      case "download-complete": {
        const hasActive = downloads.activeCount > 0;
        toast.success(payload.version ? `Grabbr ${payload.version} is ready` : "Update is ready", {
          id: "update",
          position: "top-right",
          duration: Infinity,
          closeButton: true,
          description: hasActive
            ? "Active downloads will stop if you restart now. You can also install on quit."
            : "Restart Grabbr to finish installing.",
          action: {
            label: "Install Now",
            onClick: () => {
              toast.loading("Installing Update", {
                id: "update",
                position: "top-right",
                duration: Infinity,
                dismissible: false,
                description: "Restarting Grabbr...",
                action: undefined,
              });
              void rpc.request.applyUpdate().catch((error) => {
                onStatus({
                  status: "error",
                  error: error instanceof Error ? error.message : undefined,
                });
              });
            },
          },
        });
        break;
      }

      case "error": {
        toast.error("Something went wrong while updating", {
          id: "update",
          duration: 10_000,
          position: "top-right",
          closeButton: true,
          description:
            payload.error ||
            "If restarting doesn't fix this error, reinstalling the application is recommended.",
          action: undefined,
        });
        break;
      }
    }
  };

  const onBinaryUpdateState = (next: BinaryUpdateState) => {
    applyLiveBinaryUpdateState(next);
  };

  const offUpdateStatus = rpc.on("updateStatus", onStatus);
  const offBinaryUpdateState = rpc.on("binaryUpdateState", onBinaryUpdateState);
  const offEncodersChanged = rpc.on("encodersChanged", () => {
    // Preference loads are queued behind pending edits so a late probe cannot
    // overwrite an in-progress settings change.
    void preferences.load();
  });

  return () => {
    offUpdateStatus();
    offBinaryUpdateState();
    offEncodersChanged();
  };
};
