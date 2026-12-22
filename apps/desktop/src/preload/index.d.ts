import type { DesktopApi } from "@grabbr/contracts/rpc";

declare global {
  interface Window {
    grabbr: DesktopApi;
  }
}
