"use client";

import type { OpenCodeAgent, OpenCodeThread } from "@primeo/shared";
import { Badge, Card, Icon, cx } from "@primeo/ui";
import Link from "next/link";
import { useMemo } from "react";
import { agentDirection } from "./team-overview";

export type HierarchyLevel = "dg" | "directions" | "operationnels";

function initials(name: string): string {
  const parts = name.trim().split(/[\s/_-]+/).filter(Boolean);
  if (parts.length === 0) return "IA";
  const first = parts[0] ?? "IA";
  const second = parts[1];
  return (second ? `${first[0] ?? ""}${second[0] ?? ""}` : first.slice(0, 2)).toUpperCase();
}

function HierarchyCard({
  agent,
  memberCount,
  hasThread,
  teamHref,
  showTeam,
  tone = "brand",
}: {
  agent: OpenCodeAgent;
  memberCount?: number;
  hasThread: boolean;
  teamHref?: string;
  showTeam: boolean;
  tone?: "brand" | "accent";
}) {
  return (
    <Card interactive className="relative h-full overflow-hidden border border-line/70">
      <span
        aria-hidden
        className="absolute inset-x-0 top-0 h-1.5"
        style={{
          background:
            tone === "accent"
              ? "linear-gradient(90deg, #FF6600, #0055FF)"
              : "linear-gradient(90deg, #0055FF, #FF6600)",
        }}
      />
      <article className="flex h-full flex-col gap-3 p-3.5 sm:p-5">
        <header className="flex items-start gap-2.5 sm:gap-3">
          <span
            aria-hidden
            className={cx(
              "flex shrink-0 items-center justify-center rounded-xl font-bold text-white shadow-xs",
              "h-9 w-9 text-[11px] sm:h-11 sm:w-11 sm:text-xs",
            )}
            style={{ backgroundColor: agent.color || (tone === "accent" ? "#FF6600" : "#0055FF") }}
          >
            {initials(agent.displayName)}
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="text-sm leading-snug font-bold tracking-tight text-ink sm:text-[15px]">
              {agent.displayName}
            </h3>
            <code className="truncate text-[10px] text-subtle sm:text-[11px]">
              {agent.opencodeId}
            </code>
          </div>
        </header>
        {agent.description ? (
          <p className="line-clamp-2 text-[11px] leading-relaxed text-muted sm:text-xs">
            {agent.description}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] sm:text-[11px]">
          {typeof memberCount === "number" ? (
            <Badge tone="neutral">{memberCount} agent(s)</Badge>
          ) : null}
          {hasThread ? <Badge tone="success">Conversation ouverte</Badge> : null}
        </div>
        <div className="mt-auto grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
          <Link
            href={`/team/${agent.id}`}
            className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-brand/30 bg-brand-soft px-2 text-[11px] font-bold tracking-wide text-brand-ink uppercase transition hover:border-brand hover:bg-brand hover:text-on-brand sm:text-xs"
          >
            <Icon name="communications" className="h-3.5 w-3.5" />
            Messagerie
          </Link>
          {showTeam && teamHref ? (
            <Link
              href={teamHref}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-accent/40 bg-accent-soft px-2 text-[11px] font-bold tracking-wide text-accent-ink uppercase transition hover:border-accent hover:bg-accent hover:text-on-brand sm:text-xs"
            >
              <Icon name="team" className="h-3.5 w-3.5" />
              Équipe
            </Link>
          ) : null}
        </div>
      </article>
    </Card>
  );
}

/** Navigation hiérarchique réelle : Fondateur → DG IA → 7 directeurs → opérationnels. */
export function TeamHierarchy({
  agents,
  threads,
  level,
  directorId,
}: {
  agents: OpenCodeAgent[];
  threads: OpenCodeThread[];
  level: HierarchyLevel;
  directorId?: string | undefined;
}) {
  const data = useMemo(() => {
    const threadAgents = new Set(threads.map((t) => t.agentId));
    const primary = agents.filter((a) => a.isPrimary || a.role === "dg");
    const directors = agents.filter((a) => a.role === "direction");
    const operationals = agents.filter((a) => a.role === "operationnel");
    const byDirector = new Map<string, OpenCodeAgent[]>();
    for (const member of operationals) {
      const key = agentDirection(member) ?? "Sans direction";
      byDirector.set(key, [...(byDirector.get(key) ?? []), member]);
    }
    return { threadAgents, primary, directors, operationals, byDirector };
  }, [agents, threads]);

  const director = directorId ? data.directors.find((a) => a.id === directorId) ?? null : null;
  const directionKey = director ? agentDirection(director) : null;
  const members = director
    ? directionKey
      ? data.byDirector.get(directionKey) ?? []
      : data.operationals.filter((a) => agentDirection(a) === null)
    : [];

  const backHref =
    level === "operationnels" ? "/team/hierarchie/directions" : level === "directions" ? "/team/hierarchie" : "/team";

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Fil d'Ariane" className="flex flex-wrap items-center gap-2 text-xs">
        <Link href="/team" className={cx("font-semibold", "text-brand-ink hover:underline")}>
          Équipe
        </Link>
        <Icon name="chevron-right" className="h-3 w-3 text-subtle" />
        <Link
          href="/team/hierarchie"
          className={cx(level === "dg" ? "font-bold text-ink" : "text-muted hover:underline")}
        >
          DG IA
        </Link>
        {level !== "dg" ? (
          <>
            <Icon name="chevron-right" className="h-3 w-3 text-subtle" />
            <Link
              href="/team/hierarchie/directions"
              className={cx(
                level === "directions" ? "font-bold text-ink" : "text-muted hover:underline",
              )}
            >
              Directions
            </Link>
          </>
        ) : null}
        {level === "operationnels" && director ? (
          <>
            <Icon name="chevron-right" className="h-3 w-3 text-subtle" />
            <span className="font-bold text-ink">{director.displayName}</span>
          </>
        ) : null}
        <Link
          href={backHref}
          className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-line/70 bg-surface px-3 text-xs font-semibold text-muted transition hover:text-ink"
        >
          ← Retour
        </Link>
      </nav>

      {level === "dg" ? (
        <section aria-label="DG IA" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-bold tracking-tight text-ink">
              Direction générale IA
            </h2>
            <span className="text-xs text-subtle">
              Interlocuteur principal ·Fondateur → DG IA
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {data.primary.map((agent) => (
              <HierarchyCard
                key={agent.id}
                agent={agent}
                hasThread={data.threadAgents.has(agent.id)}
                teamHref="/team/hierarchie/directions"
                showTeam
                tone="brand"
              />
            ))}
          </div>
          {data.primary.length === 0 ? (
            <Card>
              <p className="p-5 text-sm text-muted">
                Le DG IA n&apos;est pas encore synchronisé. Vérifiez que Primeo Link est en ligne.
              </p>
            </Card>
          ) : null}
        </section>
      ) : null}

      {level === "directions" ? (
        <section aria-label="Directions" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-bold tracking-tight text-ink">
              7 directions sous l&apos;autorité du DG IA
            </h2>
            <span className="text-xs text-subtle">
              {data.directors.length} directeur(s) · 2 cartes par ligne
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            {data.directors.map((agent) => {
              const key = agentDirection(agent);
              return (
                <HierarchyCard
                  key={agent.id}
                  agent={agent}
                  memberCount={(key ? data.byDirector.get(key) : undefined)?.length ?? 0}
                  hasThread={data.threadAgents.has(agent.id)}
                  teamHref={`/team/hierarchie/directions/${agent.id}`}
                  showTeam
                  tone="accent"
                />
              );
            })}
          </div>
          {data.directors.length === 0 ? (
            <Card>
              <p className="p-5 text-sm text-muted">
                Aucun directeur synchronisé. Vérifiez la connexion Primeo Link.
              </p>
            </Card>
          ) : null}
        </section>
      ) : null}

      {level === "operationnels" && director ? (
        <section aria-label={`Équipe ${director.displayName}`} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-bold tracking-tight text-ink">
              {director.displayName} — équipe opérationnelle
            </h2>
            <span className="text-xs text-subtle">
              {members.length} agent(s) opérationnel(s) · 2 cartes par ligne
            </span>
          </div>
          {members.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              {members.map((agent) => (
                <HierarchyCard
                  key={agent.id}
                  agent={agent}
                  hasThread={data.threadAgents.has(agent.id)}
                  showTeam={false}
                  tone="brand"
                />
              ))}
            </div>
          ) : (
            <Card>
              <p className="p-5 text-sm text-muted">
                Aucun agent opérationnel rattaché à cette direction dans les données réelles
                synchronisées.
              </p>
            </Card>
          )}
        </section>
      ) : null}
    </div>
  );
}
