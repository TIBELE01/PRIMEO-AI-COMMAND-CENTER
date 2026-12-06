import { Badge, Card, CardHeader, Icon, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { ApiStatus } from "@/components/api-status";
import { MissionKpis } from "@/components/missions/analytics-dashboard";
import { MODULES } from "@/config/modules";
import { fetchApiHealth, fetchCurrentUserFromApi } from "@/services/api-client";
import { getCurrentUser } from "@/services/auth/current-user";
import { fetchAnalytics, fetchDeliveries } from "@/services/missions/operations-api";
import { createSupabaseServerClient } from "@/services/supabase/server";

export const metadata: Metadata = { title: "Tableau de bord" };

export default async function HomePage() {
  const current = await getCurrentUser();
  const firstName = current?.status === "authorized" ? current.profile.full_name.split(" ")[0] : "";

  // Le jeton de la session (déjà vérifiée par le layout) est transmis à l'API, qui le revérifie.
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getSession();
  const [health, apiUser, missionStats, pendingDeliveries] = await Promise.all([
    fetchApiHealth(),
    data.session ? fetchCurrentUserFromApi(data.session.access_token) : Promise.resolve(null),
    // Indicateurs des missions (30 jours) : absents sans le droit de lecture ou si l'API est indisponible.
    fetchAnalytics({ days: 30, bucket: "week" }).catch(() => null),
    fetchDeliveries({ filter: "pending", limit: 1 })
      .then((list) => list.pendingCount)
      .catch(() => 0),
  ]);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow="Executive Dashboard"
        title={`Bonjour${firstName ? ` ${firstName}` : ""}.`}
        description="Pilotez vos directeurs IA, vos missions et vos échanges. Les modules restants seront activés phase par phase."
      />

      {missionStats ? (
        <section aria-labelledby="missions-kpi-title" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="missions-kpi-title" className="text-lg font-semibold tracking-tight text-ink">
              Missions · 30 derniers jours
            </h2>
            <div className="flex flex-wrap gap-3 text-sm">
              {pendingDeliveries > 0 ? (
                <Link href="/missions/validation" className="font-medium text-brand-ink underline">
                  {pendingDeliveries} livrable{pendingDeliveries > 1 ? "s" : ""} à valider
                </Link>
              ) : null}
              <Link href="/missions/analytics" className="text-muted underline">
                Voir l&apos;analytique
              </Link>
            </div>
          </div>
          <MissionKpis analytics={missionStats} />
        </section>
      ) : null}

      <Card aria-label="État du système">
        <CardHeader
          title="État du système"
          description="Vérifié à chaque affichage de cette page."
        />
        <div className="divide-y divide-line">
          <ApiStatus health={health} />
          <div
            data-testid="api-auth-status"
            data-state={apiUser ? "authenticated" : "unauthenticated"}
            className="flex items-center justify-between gap-3 px-5 py-4"
          >
            <div className="flex flex-col">
              <span className="text-sm font-medium text-ink">Session sécurisée</span>
              <span className="text-xs text-subtle">
                Jeton vérifié par l’API, profil lu sous RLS
              </span>
            </div>
            <Badge tone={apiUser ? "success" : "danger"} dot>
              {apiUser ? "Reconnue" : "Non reconnue"}
            </Badge>
          </div>
          {apiUser ? (
            <div className="flex items-center justify-between gap-3 px-5 py-4">
              <div className="flex flex-col">
                <span className="text-sm font-medium text-ink">Double authentification</span>
                <span className="text-xs text-subtle">
                  Prévue pour votre compte, activation à venir
                </span>
              </div>
              <Badge tone={apiUser.mfa.satisfied ? "success" : "warning"} dot>
                {apiUser.mfa.satisfied ? "Active" : "À activer"}
              </Badge>
            </div>
          ) : null}
        </div>
      </Card>

      <section aria-labelledby="modules-title" className="flex flex-col gap-4">
        <h2 id="modules-title" className="text-lg font-semibold tracking-tight text-ink">
          Modules
        </h2>
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {MODULES.filter((module) => module.id !== "dashboard").map((module) => (
            <li key={module.id}>
              <Link
                href={module.href}
                className="group flex h-full flex-col gap-3 rounded-lg border border-line bg-surface p-5 shadow-sm transition hover:border-line-strong hover:shadow-md"
              >
                <span className="flex items-center justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-md bg-brand-soft text-brand-ink">
                    <Icon name={module.icon} className="h-5 w-5" />
                  </span>
                  {module.status === "available" ? (
                    <Badge tone="success">Disponible</Badge>
                  ) : (
                    <Badge tone="neutral">À venir</Badge>
                  )}
                </span>
                <span className="flex flex-col gap-1">
                  <span className="text-base font-semibold tracking-tight text-ink">
                    {module.label}
                  </span>
                  <span className="text-sm leading-relaxed text-muted">{module.description}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
