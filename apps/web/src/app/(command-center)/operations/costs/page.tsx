import { Card, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { CostsBoard } from "@/components/operations/costs-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { fetchAccess } from "@/services/access/api";
import { refreshCostsAction, savePriceAction } from "@/services/governance/actions";
import { fetchCosts } from "@/services/governance/api";

export const metadata: Metadata = { title: "Coûts IA" };

export default async function CostsPage() {
  const [access, costs] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchCosts(30).catch((error: unknown) => {
      console.error("[operations] coûts indisponibles", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Budget"
        title="Consommation et coûts d'IA"
        description="Chaque appel aux modèles est enregistré avec son fournisseur, son modèle, ses jetons et son coût estimé. Suivez ici la dépense de Primeo face à son budget."
      />
      {costs ? (
        <CostsBoard
          initial={costs}
          canManage={access?.permissions.includes("jobs.manage") ?? false}
          actions={{ refresh: refreshCostsAction, savePrice: savePriceAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/operations/costs" what="Le suivi des coûts" />
        </Card>
      )}
    </div>
  );
}
