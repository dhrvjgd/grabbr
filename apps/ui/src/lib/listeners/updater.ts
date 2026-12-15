import type { UpdateStatusType } from "electrobun/updater-types";
import { toast } from "svelte-sonner";

import { rpc } from "#lib/rpc";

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

  rpc.addMessageListener("updateStatus", onStatus);

  return () => {
    rpc.removeMessageListener("updateStatus", onStatus);
  };
};
