"use client";

import {
  APPROVAL_STATUS_LABELS,
  BLOCKER_KIND_LABELS,
  type Approval,
  type ApprovalDecision,
  type ApprovalDecisionResult,
  type ApprovalList,
} from "@primeo/shared";
import { Alert, Badge, Button, Card, CardBody, EmptyState, Textarea, useToast } from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface ApprovalActions {
  refresh: (status: "pending" | "decided" | "all") => Promise<ActionResult<ApprovalList>>;
  decide: (id: string, input: ApprovalDecision) => Promise<ActionResult<ApprovalDecisionResult>>;
}

const STATUS_TONE = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  changes_requested: "accent",
  expired: "neutral",
  cancelled: "neutral",
  executed: "success",
} as const;

const frDate = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });

/** Centre de validation : demandes d'action des agents et escalades (blocages) à trancher. */
export function ApprovalsBoard({
  initial,
  canDecide,
  actions,
}: {
  initial: ApprovalList;
  canDecide: boolean;
  actions: ApprovalActions;
}) {
  const [tab, setTab] = useState<"pending" | "decided">("pending");
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();

  const load = (status: "pending" | "decided") => {
    setTab(status);
    setError(null);
    startLoading(async () => {
      const result = await actions.refresh(status);
      if (result.ok) setData(result.data);
      else setError(result.message);
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Filtre des demandes" className="flex gap-2">
        <Button
          size="sm"
          variant={tab === "pending" ? "primary" : "secondary"}
          aria-pressed={tab === "pending"}
          onClick={() => load("pending")}
        >
          À traiter{data.pendingCount > 0 ? ` (${data.pendingCount})` : ""}
        </Button>
        <Button
          size="sm"
          variant={tab === "decided" ? "primary" : "secondary"}
          aria-pressed={tab === "decided"}
          onClick={() => load("decided")}
        >
          Déjà traitées
        </Button>
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {data.items.length === 0 ? (
        <EmptyState
          icon="approvals"
          title={tab === "pending" ? "Rien à valider" : "Aucune demande traitée"}
          description={
            tab === "pending"
              ? "Les actions sensibles et les blocages signalés par vos directeurs apparaîtront ici."
              : "Les décisions que vous prendrez seront conservées ici."
          }
        />
      ) : (
        <ul className="flex flex-col gap-3" aria-busy={loading}>
          {data.items.map((item) => (
            <li key={item.id}>
              <ApprovalCard
                approval={item}
                canDecide={canDecide}
                onDecided={() => load(tab)}
                decide={actions.decide}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ApprovalCard({
  approval,
  canDecide,
  decide,
  onDecided,
}: {
  approval: Approval;
  canDecide: boolean;
  decide: ApprovalActions["decide"];
  onDecided: () => void;
}) {
  const { toast } = useToast();
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const escalation = approval.kind === "escalation";
  const simulation = approval.proposedAction.simulation as
    { summary?: string; effects?: string[] } | undefined;

  const send = (decision: ApprovalDecision["decision"]) => {
    setError(null);
    startTransition(async () => {
      const result = await decide(approval.id, {
        decision,
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      });
      if (result.ok) {
        toast({
          title: result.data.missionResumed
            ? "Réponse transmise — mission reprise"
            : "Décision enregistrée",
          tone: "success",
        });
        setComment("");
        onDecided();
      } else setError(result.message);
    });
  };

  return (
    <Card>
      <CardBody>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={escalation ? "warning" : "brand"}>
            {escalation
              ? `Blocage · ${BLOCKER_KIND_LABELS[approval.blockerKind as keyof typeof BLOCKER_KIND_LABELS] ?? "à trancher"}`
              : "Action à valider"}
          </Badge>
          <Badge tone={STATUS_TONE[approval.status]}>
            {APPROVAL_STATUS_LABELS[approval.status]}
          </Badge>
          <span className="text-xs text-subtle">
            {approval.reference} · {approval.agentName} · {frDate(approval.createdAt)}
          </span>
          {approval.missionId ? (
            <Link
              href={`/missions/${approval.missionId}`}
              className="text-xs font-medium text-brand underline-offset-2 hover:underline"
            >
              {approval.missionReference ?? "Mission"}
            </Link>
          ) : null}
        </div>
        <h3 className="mt-2 text-base font-semibold text-ink">{approval.title}</h3>
        <p className="mt-1 whitespace-pre-line text-sm text-muted">{approval.summary}</p>
        {approval.question ? (
          <p className="mt-3 rounded-lg bg-surface-muted p-3 text-sm text-ink">
            <span className="font-medium">
              {escalation ? "Question de l'agent : " : "Argumentaire : "}
            </span>
            {approval.question}
          </p>
        ) : null}
        {approval.options.length > 0 ? (
          <ul className="mt-2 list-disc pl-5 text-sm text-muted">
            {approval.options.map((option) => (
              <li key={option}>{option}</li>
            ))}
          </ul>
        ) : null}
        {simulation?.summary ? (
          <p className="mt-2 text-xs text-subtle">
            Simulation préalable : {simulation.summary}
            {simulation.effects && simulation.effects.length > 0
              ? ` (${simulation.effects.join(" ; ")})`
              : ""}
          </p>
        ) : null}
        {approval.status !== "pending" ? (
          <p className="mt-3 text-sm text-muted">
            {approval.decidedAt ? `Tranchée le ${frDate(approval.decidedAt)}` : "Tranchée"}
            {approval.decisionComment ? ` — « ${approval.decisionComment} »` : ""}
          </p>
        ) : canDecide ? (
          <div className="mt-4 flex flex-col gap-3">
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Textarea
              label={
                escalation ? "Votre réponse à l'agent" : "Commentaire (obligatoire pour refuser)"
              }
              rows={3}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={2000}
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => send("approved")} loading={pending}>
                {escalation ? "Répondre et débloquer" : "Approuver"}
              </Button>
              {!escalation ? (
                <Button
                  variant="secondary"
                  onClick={() => send("changes_requested")}
                  disabled={pending}
                >
                  Demander une modification
                </Button>
              ) : null}
              <Button variant="danger" onClick={() => send("rejected")} disabled={pending}>
                Refuser
              </Button>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-xs text-subtle">Vous n&apos;avez pas le droit de trancher.</p>
        )}
      </CardBody>
    </Card>
  );
}
