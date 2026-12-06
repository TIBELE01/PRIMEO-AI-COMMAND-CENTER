import { Card, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { SettingsLoadError } from "@/components/settings/load-error";
import { ToolMatrixBoard } from "@/components/operations/tool-matrix";
import { fetchAccess } from "@/services/access/api";
import { setToolAccessAction, setToolConstraintsAction } from "@/services/operations/actions";
import { fetchToolMatrix } from "@/services/operations/api";

export const metadata: Metadata = { title: "Outils par agent" };

export default async function ToolsPage() {
  const [access, matrix] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchToolMatrix().catch((error: unknown) => {
      console.error("[operations] matrice d'outils indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Orchestration"
        title="Outils autorisés par agent"
        description="Le registre complet du périmètre de chaque directeur : lecture des données, création de missions, appels d'API externes, notifications, rapports… Le moteur le vérifie avant chaque exécution."
      />
      {matrix ? (
        <ToolMatrixBoard
          matrix={matrix}
          canManage={access?.permissions.includes("agents.manage") ?? false}
          actions={{ setAccess: setToolAccessAction, setConstraints: setToolConstraintsAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/operations/tools" what="Le registre d'outils" />
        </Card>
      )}
    </div>
  );
}
