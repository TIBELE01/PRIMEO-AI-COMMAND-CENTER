"use client";

import {
  PERMISSION_LEVEL_LABELS,
  type ApprovalPolicy,
  type ApprovalPolicyWrite,
  type ApprovalRules,
} from "@primeo/shared";
import { Alert, Badge, Button, Card, CardBody, Select, TextField, useToast } from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface ApprovalRuleActions {
  save: (capability: string, input: ApprovalPolicyWrite) => Promise<ActionResult<unknown>>;
  remove: (capability: string) => Promise<ActionResult<unknown>>;
  refresh: () => Promise<ActionResult<ApprovalRules>>;
}

/** Niveaux de permission et règles de validation renforcée (double validation, approbateur désigné). */
export function ApprovalRulesPanel({
  initial,
  canConfigure,
  actions,
}: {
  initial: ApprovalRules;
  canConfigure: boolean;
  actions: ApprovalRuleActions;
}) {
  const [rules, setRules] = useState(initial);
  const reload = async () => {
    const result = await actions.refresh();
    if (result.ok) setRules(result.data);
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 md:grid-cols-3">
        {rules.levels.map((level) => (
          <Card key={level.level}>
            <CardBody>
              <Badge
                tone={level.level === 3 ? "danger" : level.level === 2 ? "warning" : "success"}
              >
                {PERMISSION_LEVEL_LABELS[level.level as 1 | 2 | 3]}
              </Badge>
              <p className="mt-2 text-sm text-muted">{level.description}</p>
            </CardBody>
          </Card>
        ))}
      </div>
      <Card>
        <CardBody>
          <h3 className="text-base font-semibold text-ink">Règles de validation par capacité</h3>
          <p className="mt-1 text-sm text-muted">
            Par défaut : une approbation, par tout approbateur. Vous pouvez exiger deux validations
            de personnes distinctes, ou l&apos;accord d&apos;une personne désignée. La règle est
            figée sur chaque demande à sa création.
          </p>
          <ul className="mt-4 flex flex-col divide-y divide-line">
            {rules.policies.map((policy) => (
              <li key={policy.capability} className="py-3">
                <PolicyRow
                  policy={policy}
                  approvers={rules.approvers}
                  canConfigure={canConfigure}
                  actions={actions}
                  onChanged={reload}
                />
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}

function PolicyRow({
  policy,
  approvers,
  canConfigure,
  actions,
  onChanged,
}: {
  policy: ApprovalPolicy;
  approvers: ApprovalRules["approvers"];
  canConfigure: boolean;
  actions: ApprovalRuleActions;
  onChanged: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [required, setRequired] = useState(String(policy.requiredApprovals));
  const [designated, setDesignated] = useState(policy.designatedUserId ?? "");
  const [note, setNote] = useState(policy.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const customized = policy.updatedAt !== null;

  const run = (task: () => Promise<ActionResult<unknown>>, success: string) => {
    setError(null);
    startTransition(async () => {
      const result = await task();
      if (result.ok) {
        toast({ title: success, tone: "success" });
        await onChanged();
      } else setError(result.message);
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-ink">{policy.capabilityName}</span>
        <span className="text-xs text-subtle">{policy.capability}</span>
        <Badge tone={policy.defaultLevel >= 2 ? "warning" : "neutral"}>
          {PERMISSION_LEVEL_LABELS[policy.defaultLevel as 1 | 2 | 3]}
        </Badge>
        {customized ? <Badge tone="brand">Règle personnalisée</Badge> : null}
      </div>
      {canConfigure ? (
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr_1fr_auto] sm:items-end">
          <Select
            label="Validations exigées"
            value={required}
            onChange={(event) => setRequired(event.target.value)}
          >
            <option value="1">1 (par défaut)</option>
            <option value="2">2 (double validation)</option>
            <option value="3">3</option>
          </Select>
          <Select
            label="Approbateur désigné"
            value={designated}
            onChange={(event) => setDesignated(event.target.value)}
          >
            <option value="">Aucun (tout approbateur)</option>
            {approvers.map((approver) => (
              <option key={approver.id} value={approver.id}>
                {approver.name}
              </option>
            ))}
          </Select>
          <TextField
            label="Note"
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              loading={pending}
              onClick={() =>
                run(
                  () =>
                    actions.save(policy.capability, {
                      requiredApprovals: Number(required),
                      designatedUserId: designated || null,
                      note: note.trim() || null,
                    }),
                  "Règle enregistrée",
                )
              }
            >
              Enregistrer
            </Button>
            {customized ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => run(() => actions.remove(policy.capability), "Règle supprimée")}
              >
                Réinitialiser
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted">
          {policy.requiredApprovals} validation{policy.requiredApprovals > 1 ? "s" : ""}
          {policy.designatedUserName ? ` · désigné : ${policy.designatedUserName}` : ""}
        </p>
      )}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
