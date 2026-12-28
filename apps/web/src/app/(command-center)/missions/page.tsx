import {
  missionDueFilterSchema,
  missionListQuerySchema,
  missionPrioritySchema,
  missionSortSchema,
  missionStatusSchema,
  MISSION_PAGE_SIZE,
} from "@primeo/shared";
import { buttonClasses, Card, EmptyState, Icon, PageHeader } from "@primeo/ui";
import Link from "next/link";
import { z } from "zod";
import { MissionsDashboard } from "@/components/missions/missions-dashboard";
import type { DashboardParams } from "@/components/missions/format";
import { SettingsLoadError } from "@/components/settings/load-error";
import { getModule, moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import { ApiError } from "@/services/api/client";
import { fetchMissions } from "@/services/missions/api";
import { fetchProfile } from "@/services/profile/api";

export const metadata = moduleMetadata("missions");

type SearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Lit les filtres de l'adresse ; une valeur inconnue est simplement ignorée. */
function parseParams(search: SearchParams): DashboardParams {
  const pick = <T,>(schema: z.ZodType<T>, key: string): T | undefined => {
    const parsed = schema.safeParse(first(search[key]));
    return parsed.success ? parsed.data : undefined;
  };
  const q = first(search.q)?.trim().slice(0, 200);
  const page = Number.parseInt(first(search.page) ?? "1", 10);
  return {
    status: pick(missionStatusSchema, "status"),
    scope: pick(z.enum(["open", "closed"]), "scope"),
    priority: pick(missionPrioritySchema, "priority"),
    agentId: pick(z.uuid(), "agentId"),
    due: pick(missionDueFilterSchema, "due"),
    sort: pick(missionSortSchema, "sort"),
    ...(q ? { q } : {}),
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

export default async function MissionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const definition = getModule("missions");
  const params = parseParams(await searchParams);
  const query = missionListQuerySchema.parse({
    ...(params.status ? { status: params.status } : {}),
    ...(params.scope ? { scope: params.scope } : {}),
    ...(params.priority ? { priority: params.priority } : {}),
    ...(params.agentId ? { agentId: params.agentId } : {}),
    ...(params.due ? { due: params.due } : {}),
    ...(params.q ? { q: params.q } : {}),
    sort: params.sort ?? "updated",
    limit: MISSION_PAGE_SIZE,
    offset: ((params.page ?? 1) - 1) * MISSION_PAGE_SIZE,
  });

  const [list, agents, access, profile] = await Promise.all([
    fetchMissions(query).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 403) return "forbidden" as const;
      console.error("[missions] chargement impossible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchAgents().catch(() => null),
    fetchAccess().catch(() => null),
    fetchProfile().catch(() => null),
  ]);
  const canManage = access?.permissions.includes("missions.manage") ?? false;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow={definition.eyebrow}
        title={definition.label}
        description="Suivi et validation des missions"
        actions={
          canManage ? (
            <Link
              href="/missions/new"
              className={buttonClasses({
                variant: "primary",
                className: "w-full shadow-brand sm:w-auto",
              })}
            >
              <Icon name="plus" className="h-4 w-4" />
              Nouvelle mission
            </Link>
          ) : undefined
        }
      />
      {list && list !== "forbidden" ? (
        <MissionsDashboard
          list={list}
          params={params}
          directors={(agents?.items ?? [])
            .filter((agent) => agent.status !== "retired")
            .map((agent) => ({ id: agent.id, name: agent.displayName }))}
          timeZone={profile?.preferences.timeZone}
        />
      ) : list === "forbidden" ? (
        <Card>
          <EmptyState
            icon="alert"
            title="Accès refusé"
            description="Vous n'avez pas le droit de consulter les missions."
          />
        </Card>
      ) : (
        <Card>
          <SettingsLoadError href="/missions" what="Les missions" />
        </Card>
      )}
    </div>
  );
}
