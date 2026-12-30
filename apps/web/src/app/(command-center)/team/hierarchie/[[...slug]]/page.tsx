import { PageHeader } from "@primeo/ui";
import { notFound } from "next/navigation";
import { SettingsLoadError } from "@/components/settings/load-error";
import { TeamHierarchy, type HierarchyLevel } from "@/components/team/team-hierarchy";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchTeamAgents, fetchTeamThreads } from "@/services/opencode/api";

export const metadata = moduleMetadata("team");

const optional = <T,>(promise: Promise<T>): Promise<T | null> =>
  promise.catch((error: unknown) => {
    console.error("[team/hierarchie] chargement impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

/**
 * Progression hiérarchique réelle : Fondateur → DG IA → 7 directeurs → opérationnels.
 * Les agents et conversations proviennent exclusivement de la synchronisation Primeo Link.
 */
export default async function TeamHierarchyPage({
  params,
}: {
  params: Promise<{ slug?: string[] }>;
}) {
  const { slug = [] } = await params;
  let level: HierarchyLevel;
  let directorId: string | undefined;
  if (slug.length === 0) level = "dg";
  else if (slug.length === 1 && slug[0] === "directions") level = "directions";
  else if (slug.length === 2 && slug[0] === "directions") {
    level = "operationnels";
    directorId = slug[1];
  } else notFound();

  const access = await fetchAccess().catch(() => null);
  if (!access?.permissions.includes("opencode.read")) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader
          eyebrow="AI Team"
          title="Organisation de l'équipe IA"
          description="Accès réservé aux rôles autorisés à lire l'équipe IA."
        />
        <p className="text-sm text-muted">
          Permission <code className="font-mono">opencode.read</code> requise.
        </p>
      </div>
    );
  }

  const [agents, threads] = await Promise.all([
    optional(fetchTeamAgents()),
    optional(fetchTeamThreads()),
  ]);
  if (!agents) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader eyebrow="AI Team" title="Organisation de l'équipe IA" />
        <SettingsLoadError href="/team/hierarchie" what="L'équipe IA" />
      </div>
    );
  }

  const titles = {
    dg: { title: "DG IA", description: "Point d'entrée unique vers les directions de l'équipe IA." },
    directions: {
      title: "Directions",
      description: "Les 7 directeurs IA placés sous l'autorité du DG IA.",
    },
    operationnels: {
      title: "Agents opérationnels",
      description: "Les agents rattachés à la direction sélectionnée, données réelles uniquement.",
    },
  }[level];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader eyebrow="AI Team" title={titles.title} description={titles.description} />
      <TeamHierarchy
        agents={agents.items}
        threads={threads?.items ?? []}
        level={level}
        directorId={directorId}
      />
    </div>
  );
}
