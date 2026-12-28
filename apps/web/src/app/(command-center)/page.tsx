import { Alert, Badge, Card, CardBody, CardHeader, Icon, PageHeader } from "@primeo/ui";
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
            title="Over View"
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
          title="État du système"
          description="Vérifié à chaque affichage de cette page."
        />
        <CardBody className="grid gap-3 sm:grid-cols-2">
          <ApiStatus health={health} />
          <div
            data-testid="api-auth-status"
            data-state={apiUser ? "authenticated" : "unauthenticated"}
            className="flex items-center gap-3 rounded-2xl bg-surface-muted/60 p-3.5"
          >
            <span
              aria-hidden
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-success-soft text-success-ink"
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
        </CardBody>
      </Card>
    </div>
  );
}
