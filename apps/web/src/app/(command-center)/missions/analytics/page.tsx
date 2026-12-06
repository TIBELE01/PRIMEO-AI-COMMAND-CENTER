import { missionAnalyticsQuerySchema } from "@primeo/shared";
import { Card, EmptyState, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { AnalyticsDashboard } from "@/components/missions/analytics-dashboard";
import { SettingsLoadError } from "@/components/settings/load-error";
import { ApiError } from "@/services/api/client";
import { fetchAnalytics } from "@/services/missions/operations-api";
import { fetchProfile } from "@/services/profile/api";

export const metadata: Metadata = { title: "Analytique des missions" };

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const parsed = missionAnalyticsQuerySchema.safeParse(await searchParams);
  const query = parsed.success ? parsed.data : missionAnalyticsQuerySchema.parse({});

  const [analytics, profile] = await Promise.all([
    fetchAnalytics(query).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 403) return "forbidden" as const;
      console.error("[missions] analytique indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchProfile().catch(() => null),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Mission Control"
        title="Analytique des missions"
        description="Statuts, directeurs, périodes, respect des échéances, durée de traitement, retards et blocages : le pouls de l'exécution."
      />
      {analytics && analytics !== "forbidden" ? (
        <AnalyticsDashboard
          analytics={analytics}
          days={query.days}
          timeZone={profile?.preferences.timeZone}
        />
      ) : analytics === "forbidden" ? (
        <Card>
          <EmptyState
            icon="alert"
            title="Accès refusé"
            description="Vous n'avez pas le droit de consulter les missions."
          />
        </Card>
      ) : (
        <Card>
          <SettingsLoadError href="/missions/analytics" what="Les indicateurs" />
        </Card>
      )}
    </div>
  );
}
