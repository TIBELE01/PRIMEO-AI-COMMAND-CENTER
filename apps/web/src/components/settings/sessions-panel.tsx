"use client";

import type { ActiveSession } from "@primeo/shared";
import { Alert, Badge, Button, EmptyState, useToast } from "@primeo/ui";
import { useState } from "react";
import { usePreferences } from "@/components/preferences-provider";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate, formatRelativeTime } from "@/utils/relative-time";

export interface SessionsPanelProps {
  initialSessions: ActiveSession[];
  revoke: (id: string) => Promise<ActionResult<{ revoked: number }>>;
  revokeOthers: () => Promise<ActionResult<{ revoked: number }>>;
}

/** Identifie grossièrement l'appareil à partir du User-Agent (sans dépendance, sans promesse). */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Appareil inconnu";
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /OPR\//.test(userAgent)
      ? "Opera"
      : /Firefox\//.test(userAgent)
        ? "Firefox"
        : /Chrome\//.test(userAgent)
          ? "Chrome"
          : /Safari\//.test(userAgent)
            ? "Safari"
            : "Navigateur";
  const system = /Windows/.test(userAgent)
    ? "Windows"
    : /iPhone|iPad/.test(userAgent)
      ? "iOS"
      : /Android/.test(userAgent)
        ? "Android"
        : /Mac OS X/.test(userAgent)
          ? "macOS"
          : /Linux/.test(userAgent)
            ? "Linux"
            : null;
  return system ? `${browser} sur ${system}` : browser;
}

/** Sessions actives : fermeture d'une session ou de toutes les autres. */
export function SessionsPanel({ initialSessions, revoke, revokeOthers }: SessionsPanelProps) {
  const { toast } = useToast();
  const { timeZone } = usePreferences();
  const [sessions, setSessions] = useState(initialSessions);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const others = sessions.filter((session) => !session.current);

  async function closeOne(id: string) {
    setBusy(id);
    const result = await revoke(id);
    setBusy(null);
    if (result.ok) {
      setError(null);
      setSessions((current) => current.filter((session) => session.id !== id));
      toast({ title: "Session fermée", tone: "success" });
    } else {
      setError(result.message);
    }
  }

  async function closeAll() {
    setBusy("all");
    const result = await revokeOthers();
    setBusy(null);
    if (result.ok) {
      setError(null);
      setSessions((current) => current.filter((session) => session.current));
      toast({ title: "Autres sessions fermées", tone: "success" });
    } else {
      setError(result.message);
    }
  }

  if (sessions.length === 0) {
    return (
      <EmptyState
        icon="info"
        title="Aucune session"
        description="Aucune session active n'a été trouvée."
      />
    );
  }

  return (
    <div className="flex flex-col gap-4 px-5 py-5">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <ul className="flex flex-col divide-y divide-line" aria-label="Sessions actives">
        {sessions.map((session) => (
          <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="flex items-center gap-2 text-sm font-medium text-ink">
                {describeDevice(session.userAgent)}
                {session.current ? <Badge tone="success">Cette session</Badge> : null}
              </p>
              <p className="text-xs text-subtle">
                {session.ip ? `${session.ip} · ` : ""}
                <span title={formatFullDate(session.lastSeenAt, timeZone)}>
                  dernière activité {formatRelativeTime(session.lastSeenAt)}
                </span>
              </p>
            </div>
            {session.current ? null : (
              <Button
                variant="secondary"
                size="sm"
                loading={busy === session.id}
                disabled={busy !== null}
                onClick={() => void closeOne(session.id)}
              >
                Fermer
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others.length > 0 ? (
        <div>
          <Button
            variant="secondary"
            loading={busy === "all"}
            disabled={busy !== null}
            onClick={() => void closeAll()}
          >
            Fermer toutes les autres sessions
          </Button>
        </div>
      ) : null}
      <p className="text-xs leading-relaxed text-subtle">
        Une session fermée ne peut plus se renouveler ; son accès en cours peut rester actif
        quelques minutes, jusqu’à une heure au plus.
      </p>
    </div>
  );
}
