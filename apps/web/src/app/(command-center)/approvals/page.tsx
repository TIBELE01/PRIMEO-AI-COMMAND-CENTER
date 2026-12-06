import { Card, PageHeader } from "@primeo/ui";
import { ApprovalRulesPanel } from "@/components/approvals/approval-rules-panel";
import { ApprovalsBoard } from "@/components/approvals/approvals-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { moduleMetadata } from "@/config/modules";
import { fetchAccess } from "@/services/access/api";
import {
  decideApprovalAction,
  deleteApprovalPolicyAction,
  refreshApprovalRulesAction,
  refreshApprovalsAction,
  saveApprovalPolicyAction,
} from "@/services/governance/actions";
import { fetchApprovalRules, fetchApprovals } from "@/services/governance/api";

export const metadata = moduleMetadata("approvals");

export default async function ApprovalsPage() {
  const [access, approvals, rules] = await Promise.all([
    fetchAccess().catch(() => null),
    fetchApprovals("pending").catch((error: unknown) => {
      console.error("[approvals] demandes indisponibles", {
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }),
    fetchApprovalRules().catch(() => null),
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
      {rules ? (
        <section
          aria-label="Niveaux de permission et règles de validation"
          className="flex flex-col gap-3"
        >
          <h2 className="text-lg font-semibold text-ink">Niveaux de permission et règles</h2>
          <ApprovalRulesPanel
            initial={rules}
            canConfigure={access?.permissions.includes("approvals.configure") ?? false}
            actions={{
              save: saveApprovalPolicyAction,
              remove: deleteApprovalPolicyAction,
              refresh: refreshApprovalRulesAction,
            }}
          />
        </section>
      ) : null}
    </div>
  );
}
