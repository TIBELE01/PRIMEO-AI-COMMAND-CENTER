import {
  OPENCODE_ROLE_LABELS,
  type OpenCodeAgent,
  type OpenCodeMessage,
  type OpenCodeOverview,
  type OpenCodePermissionRequest,
  type OpenCodeThread,
} from "@primeo/shared";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  buttonClasses,
  cx,
  Icon,
  type IconName,
} from "@primeo/ui";
import Link from "next/link";

/** Lecture défensive des métadonnées JSON renvoyées par le connecteur. */
export type JsonRecord = Record<string, unknown>;

export function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
}

export function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const frTimeFormatter = (iso: string | null | undefined): string | null => {
  const text = readString(iso);
  if (!text) return null;
  const time = Date.parse(text);
  if (!Number.isFinite(time)) return null;
  return new Date(time).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
};

export const frTime = (iso: string | null | undefined): string => frTimeFormatter(iso) ?? "—";

export const frDateTime = (iso: string | null | undefined): string => {
  const text = readString(iso);
  if (!text) return "—";
  const time = Date.parse(text);
  if (!Number.isFinite(time)) return "—";
  return new Date(time).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });
};

/** Heure de fin réelle calculée depuis un `retryAfterMs` transmis par le fournisseur. */
export function retryAfterUntil(retryAfterMs: unknown, fromMs = Date.now()): string | null {
  const ms = readNumber(retryAfterMs);
  if (ms === null || ms <= 0 || ms > 7 * 24 * 60 * 60 * 1000) return null;
  return frTimeFormatter(new Date(fromMs + ms).toISOString());
}

function readActiveSessions(raw: unknown): string[] {
  const values: string[] = [];
  const push = (value: unknown) => {
    const text =
      readString(value) ??
      readString(asRecord(value).sessionId) ??
      readString(asRecord(value).id) ??
      readString(asRecord(value).name) ??
      readString(asRecord(value).agent) ??
      readString(asRecord(value).agentName) ??
      readString(asRecord(value).title);
    if (text) values.push(text);
  };
  if (Array.isArray(raw)) {
    for (const entry of raw) push(entry);
  } else if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(asRecord(raw))) {
      if (key) values.push(key);
      push(value);
    }
  }
  return [...new Set(values)].slice(0, 40);
}

/** État OBJECTIF du connecteur : jamais « en ligne » sans preuve réelle. */
export interface ConnectorRuntime {
  present: boolean;
  online: boolean | null;
  stale: boolean;
  lastSeenAt: string | null;
  host: string | null;
  quotaUntil: string | null;
  quotaTime: string | null;
  activeSessions: string[];
  blockedForms: number | null;
  status: "online" | "offline" | "quota" | "unknown";
  label: string;
}

export function readConnectorRuntime(
  overview: OpenCodeOverview | null | undefined,
  now = Date.now(),
): ConnectorRuntime {
  const connector = overview?.connector ?? null;
  if (!connector) {
    return {
      present: false,
      online: null,
      stale: true,
      lastSeenAt: null,
      host: null,
      quotaUntil: null,
      quotaTime: null,
      activeSessions: [],
      blockedForms: null,
      status: "unknown",
      label: "Primeo Link non appairé",
    };
  }

  const meta = asRecord(connector.metadata);
  const lastSeenMs = connector.lastSeenAt ? Date.parse(connector.lastSeenAt) : Number.NaN;
  const stale = Number.isFinite(lastSeenMs)
    ? now - lastSeenMs > 180_000
    : connector.online !== true;
  const rawQuota = readString(meta.quotaUntil) ?? readString(meta.freeLimitUntil);
  const quotaTime = frTimeFormatter(rawQuota);
  const quotaMs = rawQuota ? Date.parse(rawQuota) : Number.NaN;
  const quotaUntil = quotaTime && Number.isFinite(quotaMs) && quotaMs > now ? rawQuota : null;
  const rawBlocked = readNumber(meta.blockedForms);
  const blockedForms =
    rawBlocked !== null && rawBlocked >= 0 && Number.isInteger(rawBlocked) ? rawBlocked : null;

  let status: ConnectorRuntime["status"] = "unknown";
  let label = "État de Primeo Link inconnu";
  if (connector.online === false) {
    status = "offline";
    label = connector.lastSeenAt
      ? `Primeo Link hors ligne · dernier signe de vie ${frDateTime(connector.lastSeenAt)}`
      : "Primeo Link hors ligne";
  } else if (stale) {
    status = "offline";
    label = connector.lastSeenAt
      ? `Primeo Link inactif · dernier signe de vie ${frDateTime(connector.lastSeenAt)}`
      : "Primeo Link sans signe de vie récent";
  } else if (quotaUntil && quotaTime) {
    status = "quota";
    label = `Quota gratuit atteint jusqu'à ${quotaTime}`;
  } else if (connector.online === true) {
    status = "online";
    label = "Primeo Link en ligne";
  }

  return {
    present: true,
    online: connector.online,
    stale,
    lastSeenAt: connector.lastSeenAt,
    host: readString(meta.host),
    quotaUntil,
    quotaTime: quotaUntil ? quotaTime : null,
    activeSessions: readActiveSessions(meta.activeSessions),
    blockedForms,
    status,
    label,
  };
}

/** Direction RÉELLE renseignée par le connecteur (jamais déduite par heuristique). */
export function agentDirection(agent: OpenCodeAgent): string | null {
  const meta = asRecord(agent.metadata);
  return (
    readString(agent.direction) ?? readString(meta.department) ?? readString(meta.direction) ?? null
  );
}

export interface AgentAvailability {
  tone: "success" | "brand" | "warning" | "danger" | "neutral";
  label: string;
  hint: string | null;
  kind: "online" | "responding" | "quota" | "offline" | "blocked" | "unknown";
}

function matchesAgent(
  candidate: string,
  agent: OpenCodeAgent,
  thread: OpenCodeThread | null | undefined,
): boolean {
  const value = candidate.toLowerCase();
  const keys = [agent.opencodeId, agent.name, agent.displayName]
    .filter((key): key is string => Boolean(key))
    .map((key) => key.toLowerCase());
  if (thread?.opencodeSessionId && value.includes(thread.opencodeSessionId.toLowerCase())) {
    return true;
  }
  return keys.some((key) => value === key || value.includes(key) || key.includes(value));
}

export function agentAvailability(input: {
  agent: OpenCodeAgent;
  connector: ConnectorRuntime;
  thread?: OpenCodeThread | null;
  messages?: OpenCodeMessage[];
  permissions?: OpenCodePermissionRequest[];
}): AgentAvailability {
  const { agent, connector, thread, messages = [], permissions = [] } = input;
  const meta = asRecord(agent.metadata);
  const declared = readString(meta.availability);

  if (connector.status === "offline") {
    return {
      tone: "danger",
      label: "Connecteur hors ligne",
      hint: connector.lastSeenAt ? `Vu ${frDateTime(connector.lastSeenAt)}` : null,
      kind: "offline",
    };
  }
  if (connector.status === "quota") {
    return {
      tone: "warning",
      label: `Quota atteint jusqu'à ${connector.quotaTime}`,
      hint: "Formulaire gratuit temporairement saturé",
      kind: "quota",
    };
  }

  const streaming = messages.some((message) => message.status === "streaming");
  const hasPermission = permissions.some(
    (permission) =>
      permission.status === "pending" &&
      (permission.threadId === thread?.id ||
        (thread?.opencodeSessionId !== null &&
          thread?.opencodeSessionId !== undefined &&
          permission.sessionId === thread.opencodeSessionId)),
  );
  const activeSession = connector.activeSessions.find((session) =>
    matchesAgent(session, agent, thread),
  );

  if (streaming || activeSession) {
    return {
      tone: "brand",
      label: "En cours de réponse",
      hint: activeSession ? `Session active : ${activeSession}` : null,
      kind: "responding",
    };
  }
  if (hasPermission) {
    return {
      tone: "warning",
      label: "En attente d'une permission",
      hint: "Une décision du fondateur est requise",
      kind: "responding",
    };
  }

  const blockedMessage = messages.find((message) => {
    const info = messageErrorInfo(message);
    return info && /form|bloqu|annul|quota/i.test(`${info.type ?? ""} ${info.cause}`);
  });
  if (blockedMessage) {
    return {
      tone: "warning",
      label: "Formulaire bloqué · auto-annulé",
      hint: messageErrorInfo(blockedMessage)?.cause ?? null,
      kind: "blocked",
    };
  }

  if (declared) {
    const tone: AgentAvailability["tone"] =
      /^(en ligne|online|disponible|available|actif|active|pr[eê]t|ready)$/i.test(declared)
        ? "success"
        : /^(occup[eé]|busy|en cours|running|traitement|permission)/i.test(declared)
          ? "warning"
          : /^(hors ligne|offline|indisponible|unavailable|erreur|error)/i.test(declared)
            ? "danger"
            : "neutral";
    return {
      tone,
      label: declared,
      hint: "Disponibilité transmise par le connecteur",
      kind: tone === "success" ? "online" : "unknown",
    };
  }

  if (connector.status === "online") {
    if (thread?.opencodeSessionId) {
      return {
        tone: "success",
        label: "En ligne",
        hint: `Session OpenCode ${thread.opencodeSessionId}`,
        kind: "online",
      };
    }
    return {
      tone: "neutral",
      label: "Connecteur actif",
      hint: "Aucune session OpenCode ouverte avec cet agent",
      kind: "unknown",
    };
  }

  return { tone: "neutral", label: "État inconnu", hint: null, kind: "unknown" };
}

export interface MessageErrorInfo {
  cause: string;
  type: string | null;
  status: number | null;
  notice: string | null;
  retryAfterMs: number | null;
  retryAt: string | null;
}

/** Cause explicite d'une erreur : jamais de bulle vide ni d'erreur muette. */
export function messageErrorInfo(
  message: OpenCodeMessage,
  now = Date.now(),
): MessageErrorInfo | null {
  const meta = asRecord(message.metadata);
  const raw = asRecord(meta.error);
  const notice = readString(meta.connectorNotice);
  const errorText = readString(raw.message);
  const status = readNumber(raw.status);
  const type = readString(raw.type);
  const retryAfterMs = readNumber(raw.retryAfterMs);
  const retryAt = retryAfterUntil(retryAfterMs, now);

  const hasError =
    message.status === "error" ||
    Boolean(errorText || notice || type || status !== null || retryAfterMs !== null);
  if (!hasError) return null;

  const cause =
    errorText ??
    notice ??
    `Erreur technique : la réponse n'a pas abouti${status !== null ? ` (HTTP ${status})` : ""} — aucun détail complémentaire transmis par le connecteur.`;

  return {
    cause,
    type,
    status: status !== null && Number.isInteger(status) ? status : null,
    notice: notice && notice !== cause ? notice : null,
    retryAfterMs: retryAfterMs !== null && retryAfterMs > 0 ? retryAfterMs : null,
    retryAt,
  };
}

/** Déduplication par `opencodeMessageId` (ou `id`), dernière version conservée. */
export function dedupeMessages(messages: OpenCodeMessage[]): OpenCodeMessage[] {
  const byKey = new Map<string, { index: number; message: OpenCodeMessage }>();
  messages.forEach((message, index) => {
    const key = readString(message.opencodeMessageId) ?? message.id;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { index, message });
      return;
    }
    if (message.updatedAt >= existing.message.updatedAt || index > existing.index) {
      byKey.set(key, { index: existing.index, message });
    }
  });
  return [...byKey.values()]
    .sort((first, second) => first.index - second.index)
    .map((entry) => entry.message);
}

/** Chemins de livrables RÉELS présents dans les métadonnées (sans bouton de téléchargement fictif). */
export function deliverablePaths(metadata: JsonRecord): string[] {
  const found: string[] = [];
  const push = (value: unknown): void => {
    if (typeof value === "string") {
      const text = value.trim();
      if (text && (text.includes("/") || /\.md$/i.test(text))) found.push(text.slice(0, 240));
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) push(entry);
      return;
    }
    if (value && typeof value === "object") {
      for (const entry of Object.values(asRecord(value))) push(entry);
    }
  };
  for (const key of [
    "deliverables",
    "files",
    "filePath",
    "path",
    "sourceFile",
    "missionReference",
  ]) {
    push(metadata[key]);
  }
  return [...new Set(found)].slice(0, 5);
}

type MetricTone = "neutral" | "brand" | "accent" | "warning" | "success" | "violet";

const metricTones: Record<MetricTone, { tile: string; wash: string }> = {
  neutral: {
    tile: "bg-surface-muted text-ink",
    wash: "bg-surface-muted/60",
  },
  brand: {
    tile: "bg-brand-soft text-brand-ink",
    wash: "bg-surface-muted/45",
  },
  accent: {
    tile: "bg-accent-soft text-accent-ink",
    wash: "bg-surface-muted/45",
  },
  warning: {
    tile: "bg-warning-soft text-warning-ink",
    wash: "bg-surface-muted/45",
  },
  success: {
    tile: "bg-success-soft text-success-ink",
    wash: "bg-surface-muted/45",
  },
  violet: {
    tile: "bg-violet-soft text-violet-ink",
    wash: "bg-surface-muted/45",
  },
};

/** Tuile façon « Over View » : icône pastel arrondie à gauche, gros chiffre à droite, libellé en casse normale. */
function Metric({
  label,
  value,
  hint,
  icon,
  tone = "neutral",
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: IconName;
  tone?: MetricTone;
}) {
  const palette = metricTones[tone];
  return (
    <div
      className={cx(
        "flex min-w-0 items-center gap-3 overflow-hidden rounded-2xl p-3",
        palette.wash,
      )}
    >
      {icon ? (
        <span
          aria-hidden
          className={cx(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl [&>svg]:h-5 [&>svg]:w-5",
            palette.tile,
          )}
        >
          <Icon name={icon} />
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="tabular truncate text-[22px] leading-none font-bold tracking-[-0.03em] text-ink">
          {value}
        </span>
        <span className="mt-1 truncate text-xs font-medium text-muted">{label}</span>
        {hint ? <span className="mt-0.5 truncate text-[10.5px] text-subtle">{hint}</span> : null}
      </div>
    </div>
  );
}

/**
 * Vue d'ensemble de l'équipe OpenCode et de Primeo Link (connecteur Termux).
 * Affichée sur le tableau de bord et dans le module Équipe IA.
 */
export function TeamOverview({
  overview,
  compact = false,
}: {
  overview: OpenCodeOverview;
  compact?: boolean;
}) {
  const { counts, snapshot } = overview;
  const connector = readConnectorRuntime(overview);
  const connectorTone =
    connector.status === "online"
      ? "success"
      : connector.status === "offline"
        ? "danger"
        : connector.status === "quota"
          ? "warning"
          : "neutral";

  return (
    <Card aria-label="Équipe IA — Primeo Link">
      <CardHeader
        title="Équipe IA OpenCode"
        description="DG IA, 7 directions et agents opérationnels — conversations et validations via Primeo Link."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={connectorTone} dot>
              {connector.label}
            </Badge>
            {!compact ? (
              <Link href="/team" className={buttonClasses({ size: "sm", variant: "secondary" })}>
                Ouvrir la messagerie
                <Icon name="chevron-right" className="h-4 w-4" />
              </Link>
            ) : null}
          </div>
        }
      />
      <CardBody className="gap-3.5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Metric
            label="Agents"
            value={counts.agents}
            hint={`${counts.directions} directions · ${counts.operational} opérationnels`}
            icon="team"
            tone="brand"
          />
          <Metric
            label="Validations"
            value={counts.pendingRequests}
            hint="en attente de décision"
            icon="approvals"
            tone={counts.pendingRequests > 0 ? "warning" : "neutral"}
          />
          <Metric
            label="Permissions"
            value={counts.pendingPermissions}
            hint="outils (once / reject)"
            icon="settings"
            tone={counts.pendingPermissions > 0 ? "accent" : "neutral"}
          />
          <Metric
            label="Missions actives"
            value={counts.missionsActive}
            hint={`${snapshot.missions.length} suivie(s)`}
            icon="missions"
            tone="violet"
          />
        </div>
        <details className="group overflow-hidden rounded-[1.35rem] border border-line/30 bg-surface-muted/50">
          <summary className="no-marker flex min-h-11 cursor-pointer items-center justify-between gap-2 px-4 py-3 text-xs font-semibold text-ink">
            <span className="inline-flex items-center gap-2">
              <span
                aria-hidden
                className="flex h-7 w-7 items-center justify-center rounded-xl bg-brand-soft text-brand-ink"
              >
                <Icon name="info" className="h-4 w-4" />
              </span>
              Détails du workspace et du connecteur
            </span>
            <Icon
              name="chevron-down"
              className="h-4 w-4 text-subtle transition group-open:rotate-180"
            />
          </summary>
          <div className="flex flex-col gap-4 border-t border-line/30 bg-surface-muted/40 px-4 py-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <Metric label="Rapports" value={counts.reports} hint="Markdown" icon="reports" />
              <Metric label="Synthèses DG IA" value={counts.syntheses} icon="dashboard" />
              <Metric
                label="Journal"
                value={counts.journalLines}
                hint="lignes d'audit"
                icon="activity"
              />
              <Metric
                label="Décisions partagées"
                value={counts.decisions}
                hint={snapshot.decisions.latest ?? "aucune"}
                icon="check"
              />
            </div>
            {connector.quotaTime ||
            connector.blockedForms !== null ||
            connector.activeSessions.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {connector.quotaTime ? (
                  <Badge tone="warning">Quota gratuit jusqu&apos;à {connector.quotaTime}</Badge>
                ) : null}
                {connector.blockedForms !== null ? (
                  <Badge tone="warning">
                    {connector.blockedForms} formulaire
                    {connector.blockedForms > 1 ? "s" : ""} bloqué
                    {connector.blockedForms > 1 ? "s" : ""} auto-annulé
                    {connector.blockedForms > 1 ? "s" : ""}
                  </Badge>
                ) : null}
                {connector.activeSessions.length > 0 ? (
                  <Badge tone="brand">
                    {connector.activeSessions.length} session
                    {connector.activeSessions.length > 1 ? "s" : ""} active
                    {connector.activeSessions.length > 1 ? "s" : ""}
                  </Badge>
                ) : null}
                {connector.host ? <Badge tone="neutral">Hôte : {connector.host}</Badge> : null}
              </div>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-bold text-ink">
                  Automatisations ({snapshot.automations.length})
                </h3>
                {snapshot.automations.length === 0 ? (
                  <p className="text-xs text-subtle">Aucune automatisation synchronisée.</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {snapshot.automations.map((automation) => (
                      <li
                        key={automation.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-surface px-3 py-2 text-xs shadow-xs"
                      >
                        <span className="truncate text-ink">
                          {automation.name ?? automation.id}
                        </span>
                        <Badge tone={automation.status === "active" ? "success" : "neutral"}>
                          {automation.status ?? "inconnu"}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-bold text-ink">Serveurs MCP ({snapshot.mcp.length})</h3>
                {snapshot.mcp.length === 0 ? (
                  <p className="text-xs text-subtle">Aucun serveur MCP synchronisé.</p>
                ) : (
                  <ul className="flex flex-wrap gap-1.5">
                    {snapshot.mcp.map((server) => (
                      <li key={server.name}>
                        <Badge tone={server.status === "connected" ? "success" : "neutral"} dot>
                          {server.name} · {server.status ?? "inconnu"}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            {snapshot.reports.recent.length > 0 ? (
              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-bold text-ink">Rapports récents</h3>
                <ul className="flex flex-col gap-1.5">
                  {snapshot.reports.recent.slice(0, 5).map((report) => (
                    <li
                      key={report.path ?? report.title}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface px-3 py-2 text-xs shadow-xs"
                    >
                      <span className="text-ink">{report.title}</span>
                      <span className="text-subtle">{frDateTime(report.updatedAt)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="text-[11px] leading-relaxed text-subtle">
              {overview.connector ? (
                <>
                  Connecteur « {overview.connector.name} »
                  {overview.connector.version ? ` v${overview.connector.version}` : ""} — dernier
                  signe de vie : {frDateTime(overview.connector.lastSeenAt)}.
                </>
              ) : (
                "Aucun connecteur appairé : générez un jeton dans le module Équipe IA puis configurez Primeo Link sur Termux."
              )}{" "}
              Rôles : {Object.values(OPENCODE_ROLE_LABELS).join(" · ")}. Dernière synchronisation :{" "}
              {frDateTime(overview.generatedAt)}.
            </p>
          </div>
        </details>
      </CardBody>
    </Card>
  );
}
