import { Card, PageHeader } from "@primeo/ui";
import { ApprovalRulesPanel } from "@/components/approvals/approval-rules-panel";
import { ApprovalsBoard } from "@/components/approvals/approvals-board";
import { SettingsLoadError } from "@/components/settings/load-error";
import { PermissionRequestsPanel } from "@/components/team/permission-requests-panel";
import { ValidationsPanel } from "@/components/team/validations-panel";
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
import {
  decideTeamPermissionAction,
  decideTeamRequestAction,
  refreshTeamPermissionsAction,
  refreshTeamRequestsAction,
} from "@/services/opencode/actions";
import { fetchTeamPermissions, fetchTeamRequests } from "@/services/opencode/api";

export const metadata = moduleMetadata("approvals");

const optional = <T,>(label: string, promise: Promise<T>): Promise<T | null> =>
  promise.catch((error: unknown) => {
    console.error(`[approvals] ${label} indisponible`, {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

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

  const canReadTeam = access?.permissions.includes("opencode.read") ?? false;
  const canManageTeam = access?.permissions.includes("opencode.manage") ?? false;
  const [teamRequests, teamPermissions] =
    canReadTeam && access
      ? await Promise.all([
          optional("validations de l'équipe IA", fetchTeamRequests()),
          optional("permissions des outils OpenCode", fetchTeamPermissions()),
        ])
      : [null, null];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Approval Center"
        title="Validations et blocages"
        description="Les actions sensibles soumises par vos directeurs, les validations N1/N2 de l'équipe OpenCode et les permissions d'outils — toutes décidées par le fondateur."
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

      {canReadTeam ? (
        <section aria-label="Validations de l'équipe IA OpenCode" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold text-ink">Équipe IA — validations N1/N2</h2>
            <p className="text-sm text-muted">
              Demandes de <code className="font-mono text-xs">primeo-ai-team</code> et tâches
              réservées au fondateur. Vos décisions sont tracées en Markdown partagé dans{" "}
              <code className="font-mono text-xs">workspace/90-partage/decisions/</code>.
            </p>
          </div>
          {teamRequests ? (
            <ValidationsPanel
              initial={teamRequests.items}
              canDecide={canManageTeam}
              actions={{ refresh: refreshTeamRequestsAction, decide: decideTeamRequestAction }}
            />
          ) : (
            <Card>
              <SettingsLoadError href="/approvals" what="Les validations de l'équipe IA" />
            </Card>
          )}
        </section>
      ) : null}

      {canReadTeam ? (
        <section
          aria-label="Permissions d'outils des agents OpenCode"
          className="flex flex-col gap-3"
        >
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold text-ink">
              Équipe IA — permissions d&apos;outils
            </h2>
            <p className="text-sm text-muted">
              Demandes émises par les agents OpenCode pendant leur exécution. Seules deux réponses
              existent : « Autoriser une fois » ou « Refuser » (jamais « toujours »).
            </p>
          </div>
          {teamPermissions ? (
            <PermissionRequestsPanel
              initial={teamPermissions.items}
              canDecide={canManageTeam}
              actions={{
                refresh: refreshTeamPermissionsAction,
                decide: decideTeamPermissionAction,
              }}
            />
          ) : (
            <Card>
              <SettingsLoadError href="/approvals" what="Les permissions des outils OpenCode" />
            </Card>
          )}
        </section>
      ) : null}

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
