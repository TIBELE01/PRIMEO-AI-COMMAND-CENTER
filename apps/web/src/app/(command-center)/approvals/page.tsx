import { Card, PageHeader } from "@primeo/ui";
import { ApprovalsBoard } from "@/components/approvals/approvals-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import { decideApprovalAction, refreshApprovalsAction } from "@/services/governance/actions";
import { fetchApprovals } from "@/services/governance/api";

export const metadata = moduleMetadata("approvals");

export default async function ApprovalsPage() {
  const [access, approvals] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchApprovals("pending").catch((error: unknown) => {
      console.error("[approvals] demandes indisponibles", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Approval Center"
        title="Validations et blocages"
        description="Les actions sensibles soumises par vos directeurs, et les situations où ils sont bloqués et attendent votre réponse."
      />
      {approvals ? (
        <ApprovalsBoard
          initial={approvals}
          canDecide={access?.permissions.includes("approvals.decide") ?? false}
          actions={{ refresh: refreshApprovalsAction, decide: decideApprovalAction }}
        />
      ) : (
        <Card>
          <SettingsLoadError href="/approvals" what="Les demandes de validation" />
        </Card>
      )}
    </div>
  );
}
