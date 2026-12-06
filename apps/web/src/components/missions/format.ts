/** Échéance lisible : « 12 janv. 2027 », avec l'heure si elle n'est pas minuit. */
export function formatDue(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/** Valeur d'un <input type="datetime-local"> (heure locale du navigateur) → ISO, ou `null` si vide. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** ISO → valeur d'un <input type="datetime-local"> (heure locale du navigateur). */
export function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface DashboardParams {
  status?: string | undefined;
  scope?: string | undefined;
  priority?: string | undefined;
  agentId?: string | undefined;
  due?: string | undefined;
  q?: string | undefined;
  sort?: string | undefined;
  page?: number | undefined;
}

/** Adresse du tableau de bord pour un jeu de filtres (les valeurs vides et la page 1 sont omises). */
export function missionsHref(params: DashboardParams): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "" || (key === "page" && value === 1)) continue;
    if (key === "sort" && value === "updated") continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `/missions?${query}` : "/missions";
}
