import type { AgentStatus } from "@primeo/shared";

export const STATUS_TONE: Record<AgentStatus, "neutral" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  active: "success",
  paused: "warning",
  retired: "danger",
};

export function formatUsd(value: number): string {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value >= 100 ? 0 : 2,
  }).format(value);
}

/** « 2027-03-31 » → « 31/03/2027 » (dates sans heure : aucun décalage de fuseau). */
export function formatDay(day: string): string {
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}
