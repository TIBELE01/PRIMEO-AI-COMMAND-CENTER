import { Card, PageHeader } from "@primeo/ui";
import { AuditDashboard } from "@/components/audit/audit-dashboard";
import { SettingsLoadError } from "@/components/settings/load-error";
import { getModule, moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { fetchAgents } from "@/services/agents/api";
import { refreshAuditAction, verifyAuditAction } from "@/services/governance/actions";
import { fetchAuditEvents } from "@/services/governance/api";

export const metadata = moduleMetadata("activity");

export default async function ActivityPage() {
  const definition = getModule("activity");
  const [access, audit, agents] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchAuditEvents({ limit: 50, offset: 0 }).catch((error: unknown) => {
      console.error("[audit] journal indisponible", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchAgents().catch(() => ({ items: [] })),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={definition.eyebrow}
        title={definition.label}
        description={definition.description}
      />
      {audit ? (
        <AuditDashboard
          initial={audit}
          agents={agents.items.map((agent) => ({ id: agent.id, name: agent.displayName }))}
          canExport={access?.permissions.includes("audit.export") ?? false}
          actions={{ refresh: refreshAuditAction, verify: verifyAuditAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/activity" what="Le journal d'audit" />
        </Card>
      )}
    </div>
  );
}
