import type { JobStatus } from "@primeo/shared";

export type StatusTone = "neutral" | "accent" | "brand" | "success" | "warning" | "danger";

export const JOB_STATUS_TONE: Record<JobStatus, StatusTone> = {
  queued: "neutral",
  running: "accent",
  succeeded: "success",
  failed: "danger",
  cancelled: "warning",
};

/** Durée lisible entre deux instants (« 12 s », « 3 min 05 s »). */
export function formatDuration(
  startIso: string | null,
  endIso: string | null,
  now = new Date(),
): string {
  if (!startIso) return "—";
  const end = endIso ? new Date(endIso) : now;
  const seconds = Math.max(0, Math.round((end.getTime() - new Date(startIso).getTime()) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min ${String(seconds % 60).padStart(2, "0")} s`;
}
