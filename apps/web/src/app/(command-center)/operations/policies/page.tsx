import { Card, PageHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { PoliciesBoard } from "@/components/operations/policies-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { fetchAccess } from "@/services/access/api";
import { savePolicyAction } from "@/services/operations/actions";
import { fetchPolicies } from "@/services/operations/api";

export const metadata: Metadata = { title: "Politiques de relance" };

export default async function PoliciesPage() {
  const [access, policies] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchPolicies().catch((error: unknown) => {
      console.error("[operations] politiques indisponibles", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Orchestration"
        title="Politiques de relance"
        description="Combien de fois, et avec quelle attente, un traitement en échec est relancé ; délais maximaux ; alerte en cas d'échec définitif."
      />
      {policies ? (
        <PoliciesBoard
          policies={policies.items}
          canManage={access?.permissions.includes("jobs.manage") ?? false}
          actions={{ save: savePolicyAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/operations/policies" what="Les politiques" />
        </Card>
      )}
    </div>
  );
}
