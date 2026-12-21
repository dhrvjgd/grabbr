import type { BinaryUpdateState } from "@grabbr/contracts/rpc";
import type { UpdateStatusType } from "electrobun/updater-types";
import { toast } from "svelte-sonner";

import { rpc } from "#lib/rpc";
import { applyLiveBinaryUpdateState } from "#lib/update-state.svelte";

export const registerUpdaterListeners = (): (() => void) => {
  const onStatus = (status: UpdateStatusType) => {
    switch (status) {
      case "update-available": {
        toast.loading("Downloading Update", {
          id: "update",
          position: "bottom-right",
          duration: Infinity,
          dismissible: false,
          description: "Please keep the app open during update",
          descriptionClass: "text-destructive!",
          class: "w-max!",
        });
        break;
      }

      case "download-complete": {
        toast.success("Update is ready", {
          id: "update",
          position: "bottom-right",
          duration: Infinity,
          dismissible: false,
          action: {
            label: "Install Now",
            onClick: () => {
              toast.loading("Installing Update", {
                id: "update",
                position: "bottom-right",
                duration: Infinity,
                dismissible: false,
                description: "Restarting Grabbr...",
                action: undefined,
                class: "w-max! text-nowrap",
              });
              void rpc.request.applyUpdate().catch(() => {
                onStatus("error");
              });
            },
          },
          class: "w-max! text-nowrap",
        });
        break;
      }

      case "error": {
        toast.error("Something went wrong while updating", {
          id: "update",
          duration: Infinity,
          position: "bottom-right",
          closeButton: true,
          description:
            "If restarting doesn't fix this error, reinstalling the application is recommended",
          descriptionClass: "text-destructive!",
          action: undefined,
        });
        break;
      }
    }
  };

  const onBinaryUpdateState = (next: BinaryUpdateState) => {
    applyLiveBinaryUpdateState(next);
  };

  rpc.addMessageListener("updateStatus", onStatus);
  rpc.addMessageListener("binaryUpdateState", onBinaryUpdateState);

  return () => {
    rpc.removeMessageListener("updateStatus", onStatus);
    rpc.removeMessageListener("binaryUpdateState", onBinaryUpdateState);
  };
};
