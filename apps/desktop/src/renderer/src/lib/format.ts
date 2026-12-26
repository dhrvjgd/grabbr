export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1000) return `${Math.round(bytes)} B`;
  if (bytes < 1e6) return `${(bytes / 1e3).toFixed(1)} KB`;
  if (bytes < 1e9) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${(bytes / 1e9).toFixed(2)} GB`;
};

export const formatSpeed = (speed?: number): string => {
  if (speed === undefined || !Number.isFinite(speed) || speed <= 0) return "";
  return speed >= 1e6
    ? `${(speed / 1e6).toFixed(1)} MB/s`
    : speed >= 1e3
      ? `${Math.round(speed / 1e3)} KB/s`
      : `${Math.round(speed)} B/s`;
};

export const formatEta = (eta?: number): string => {
  if (eta === undefined || !Number.isFinite(eta) || eta < 0) return "";
  const seconds = Math.round(eta);
  if (seconds < 60) return `${seconds}s left`;
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s left`;
  }
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${String(mins).padStart(2, "0")}m left`;
};

export const formatDuration = (duration?: number): string => {
  if (duration === undefined || !Number.isFinite(duration) || duration <= 0) return "";
  const totalSeconds = Math.floor(duration);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
};
