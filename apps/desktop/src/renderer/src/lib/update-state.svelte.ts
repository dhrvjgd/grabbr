import type { BinaryUpdateState } from "@grabbr/contracts/rpc";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export const updateState = $state<Mutable<BinaryUpdateState>>({
  ytDlp: "idle",
  ffmpeg: "idle",
});

let stateRevision = 0;

export const getBinaryUpdateStateRevision = (): number => stateRevision;

export const applyLiveBinaryUpdateState = (next: BinaryUpdateState): void => {
  stateRevision += 1;
  updateState.ytDlp = next.ytDlp;
  updateState.ffmpeg = next.ffmpeg;
};

export const applyFetchedBinaryUpdateState = (
  next: BinaryUpdateState,
  revisionBeforeFetch: number,
): void => {
  if (stateRevision !== revisionBeforeFetch) return;
  updateState.ytDlp = next.ytDlp;
  updateState.ffmpeg = next.ffmpeg;
};

export const setYtDlpUpdateState = (next: BinaryUpdateState["ytDlp"]): void => {
  stateRevision += 1;
  updateState.ytDlp = next;
};

export const setFfmpegUpdateState = (next: BinaryUpdateState["ffmpeg"]): void => {
  stateRevision += 1;
  updateState.ffmpeg = next;
};

export const isAnyBinaryUpdating = (): boolean =>
  updateState.ytDlp === "updating" || updateState.ffmpeg !== "idle";

export const updatingBinaryLabel = (): string | null => {
  if (updateState.ytDlp === "updating") return "yt-dlp";
  if (updateState.ffmpeg === "updating") return "FFmpeg";
  if (updateState.ffmpeg === "removing") return "tools";
  return null;
};
