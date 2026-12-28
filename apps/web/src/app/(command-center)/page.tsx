import { Alert, Badge, Card, CardHeader, Icon, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { ApiStatus } from "@/components/api-status";
import { ExecutiveDashboard } from "@/components/executive/dashboard";
import { TeamOverview } from "@/components/team/team-overview";
import { fetchApiHealth, fetchCurrentUserFromApi } from "@/services/api-client";
import { getCurrentUser } from "@/services/auth/current-user";
import {
  refreshOverviewAction,
  resetDashboardLayoutAction,
  saveDashboardLayoutAction,
} from "@/services/executive/actions";
import { fetchDashboardLayout, fetchOverview } from "@/services/executive/api";
import { fetchTeamOverview } from "@/services/opencode/api";
import { createSupabaseServerClient } from "@/services/supabase/server";

export const metadata: Metadata = { title: "Tableau de bord" };

/** Vue d'ouverture : la situation de Primeo d'un coup d'œil. Chaque bloc ne s'affiche que si votre rôle le permet. */
export default async function HomePage() {
  const current = await getCurrentUser();
  const firstName = current?.status === "authorized" ? current.profile.full_name.split(" ")[0] : "";

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getSession();
  const [health, apiUser, overview, layout, teamOverview] = await Promise.all([
    fetchApiHealth(),
    data.session ? fetchCurrentUserFromApi(data.session.access_token) : Promise.resolve(null),
    fetchOverview().catch((error: unknown) => {
      console.error("[dashboard] vue exécutive indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchDashboardLayout()
      .then((result) => result.layout)
      .catch(() => null),
    fetchTeamOverview().catch((error: unknown) => {
      // Droit absent ou API momentanément indisponible : le bloc Équipe IA reste masqué.
      console.warn("[dashboard] vue équipe IA indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
  ]);

  return (
    <div className="flex flex-col gap-5">
      {overview ? (
        <ExecutiveDashboard
          initial={overview}
          layout={layout}
          firstName={firstName}
          actions={{
            refresh: refreshOverviewAction,
            saveLayout: saveDashboardLayoutAction,
            resetLayout: resetDashboardLayoutAction,
          }}
        />
      ) : (
        <>
          <PageHeader
            eyebrow="Executive Dashboard"
            title={`Bonjour${firstName ? ` ${firstName}` : ""}.`}
            description="La situation de Primeo : activité des directions, missions, validations, alertes, rapports et indicateurs."
          />
          <Alert tone="warning" title="Tableau de bord momentanément indisponible">
            Le service ne répond pas.{" "}
            <Link className="underline" href="/">
              Réessayer
            </Link>
          </Alert>
        </>
      )}

      {teamOverview ? <TeamOverview overview={teamOverview} compact /> : null}

      <Card aria-label="État du système" className="overflow-hidden">
        <CardHeader
          eyebrow="Santé de la plateforme"
          title="État du système"
          description="Vérifié à chaque affichage de cette page."
        />
        <div className="grid gap-2.5 p-4 pt-0 sm:grid-cols-2 sm:p-5 sm:pt-0">
          <ApiStatus health={health} />
          <div
            data-testid="api-auth-status"
            data-state={apiUser ? "authenticated" : "unauthenticated"}
            className="flex items-center gap-3 rounded-[1.35rem] border border-line/30 bg-surface-muted/70 p-3.5"
          >
            <span
              aria-hidden
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand-ink ring-1 ring-brand/15 ring-inset"
            >
              <Icon name="check" className="h-5 w-5" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[13px] font-bold text-ink">Session sécurisée</span>
              <span className="truncate text-[11px] text-subtle">
                Jeton vérifié par l’API, profil lu sous RLS
              </span>
            </div>
            <Badge tone={apiUser ? "success" : "danger"} dot>
              {apiUser ? "Reconnue" : "Non reconnue"}
            </Badge>
          </div>
        </div>
      </Card>
    </div>
  );
}
