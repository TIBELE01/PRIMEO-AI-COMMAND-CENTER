"use client";

import {
  APPROVAL_STATUS_LABELS,
  APPROVAL_URGENCY_LABELS,
  PERMISSION_LEVEL_LABELS,
  type Approval,
  type ApprovalDecision,
  type ApprovalDecisionResult,
  type ApprovalList,
  type ApprovalUrgency,
} from "@primeo/shared";
import { Alert, Badge, Button, Card, CardBody, EmptyState, Textarea, useToast } from "@primeo/ui";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { GROUP_BY_LABELS, actionTypeLabel, groupApprovals, type GroupBy } from "./grouping";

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

const URGENCY_TONE: Record<ApprovalUrgency, "danger" | "warning" | "neutral" | "brand"> = {
  critical: "danger",
  high: "warning",
  normal: "brand",
  low: "neutral",
};

const DECISION_LABELS = {
  approved: "a approuvé",
  rejected: "a refusé",
  changes_requested: "a demandé une modification",
} as const;

const RECOMMENDATION_LABELS = {
  approve: "Recommande d'approuver",
  reject: "Recommande de refuser",
  changes: "Recommande de modifier",
} as const;

const frDate = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });

/**
 * Approval Center : demandes de validation et blocages, organisés par urgence, par agent émetteur
 * ou par type d'action. Chaque demande montre son contexte complet, la recommandation de l'agent et
 * les décisions possibles (approuver, refuser, demander une modification).
 */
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
  const [groupBy, setGroupBy] = useState<GroupBy>("urgency");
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

  const groups = groupApprovals(data.items, tab === "pending" ? groupBy : "type");
  const critical = data.items.filter(
    (item) => item.status === "pending" && item.urgency === "critical",
  ).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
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
        {tab === "pending" ? (
          <div role="group" aria-label="Organisation des demandes" className="flex flex-wrap gap-2">
            {(Object.keys(GROUP_BY_LABELS) as GroupBy[]).map((mode) => (
              <Button
                key={mode}
                size="sm"
                variant={groupBy === mode ? "primary" : "ghost"}
                aria-pressed={groupBy === mode}
                onClick={() => setGroupBy(mode)}
              >
                {GROUP_BY_LABELS[mode]}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      {tab === "pending" && critical > 0 ? (
        <Alert tone="danger">
          {critical} demande{critical > 1 ? "s" : ""} critique{critical > 1 ? "s" : ""} à traiter en
          priorité.
        </Alert>
      ) : null}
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
        <div className="flex flex-col gap-6" aria-busy={loading}>
          {groups.map((group) => (
            <section key={group.key} aria-label={group.label} className="flex flex-col gap-3">
              <h2 className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink">
                <span aria-hidden className="h-2 w-2 rounded-full bg-accent" />
                {group.label}
                <span className="tabular rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold text-muted shadow-xs">
                  {group.items.length}
                </span>
              </h2>
              <ul className="flex flex-col gap-3">
                {group.items.map((item) => (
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
            </section>
          ))}
        </div>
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
  const input = approval.proposedAction.input as Record<string, unknown> | undefined;
  const commentRequired = approval.level >= 3;

  const send = (decision: ApprovalDecision["decision"]) => {
    setError(null);
    startTransition(async () => {
      const result = await decide(approval.id, {
        decision,
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      });
      if (result.ok) {
        toast({
          title:
            result.data.status === "pending"
              ? `Validation enregistrée (${result.data.approvals}/${result.data.required}) — une autre personne doit encore se prononcer`
              : result.data.missionResumed
                ? "Réponse transmise — mission reprise"
                : result.data.executionQueued
                  ? "Approuvée — l'action est en cours d'exécution"
                  : "Décision enregistrée",
          tone: "success",
        });
        setComment("");
        onDecided();
      } else setError(result.message);
    });
  };

  const accent =
    approval.status === "pending"
      ? approval.urgency === "critical"
        ? "bg-gradient-to-r from-[#d41313] to-[#fb7185]"
        : approval.urgency === "high"
          ? "bg-gradient-to-r from-[#e07f1a] to-[#fbbf24]"
          : "bg-gradient-to-r from-[#0055ff] to-[#5b9bff]"
      : "bg-gradient-to-r from-[#94a3b8] to-[#cbd5e1]";

  return (
    <Card className="relative overflow-hidden">
      <span aria-hidden className={`absolute inset-x-0 top-0 h-1.5 ${accent}`} />
      <CardBody>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={escalation ? "warning" : "brand"}>{actionTypeLabel(approval)}</Badge>
          {approval.status === "pending" ? (
            <Badge tone={URGENCY_TONE[approval.urgency]}>
              Urgence {APPROVAL_URGENCY_LABELS[approval.urgency].toLowerCase()}
            </Badge>
          ) : null}
          <Badge tone={approval.level >= 3 ? "danger" : "neutral"}>
            {PERMISSION_LEVEL_LABELS[approval.level as 2 | 3]}
          </Badge>
          <Badge tone={STATUS_TONE[approval.status]}>
            {APPROVAL_STATUS_LABELS[approval.status]}
          </Badge>
        </div>
        <p className="mt-2 text-xs text-subtle">
          {approval.reference} · {approval.agentName} · {frDate(approval.createdAt)}
          {approval.missionId ? (
            <>
              {" · "}
              <Link
                href={`/missions/${approval.missionId}`}
                className="font-medium text-brand underline-offset-2 hover:underline"
              >
                {approval.missionReference ?? "Mission"}
              </Link>
            </>
          ) : null}
        </p>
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

        {approval.actionTool ? (
          <details className="mt-3 rounded-lg border border-line p-3 text-sm">
            <summary className="cursor-pointer font-medium text-ink">
              Contexte complet de l&apos;action
            </summary>
            <dl className="mt-2 grid gap-1 text-muted sm:grid-cols-[10rem_1fr]">
              <dt className="font-medium text-ink">Outil</dt>
              <dd>{approval.actionTool}</dd>
              {approval.capability ? (
                <>
                  <dt className="font-medium text-ink">Capacité</dt>
                  <dd>{approval.capability}</dd>
                </>
              ) : null}
              {input
                ? Object.entries(input).map(([key, value]) => (
                    <div key={key} className="contents">
                      <dt className="font-medium text-ink">{key}</dt>
                      <dd className="break-words">
                        {typeof value === "string" ? value : JSON.stringify(value)}
                      </dd>
                    </div>
                  ))
                : null}
            </dl>
          </details>
        ) : null}
        {simulation?.summary ? (
          <p className="mt-2 text-xs text-subtle">
            Simulation préalable : {simulation.summary}
            {simulation.effects && simulation.effects.length > 0
              ? ` (${simulation.effects.join(" ; ")})`
              : ""}
          </p>
        ) : null}

        {approval.recommendation ? (
          <div className="mt-3 rounded-lg border border-brand/30 bg-brand/5 p-3 text-sm">
            <p className="font-medium text-ink">
              {approval.recommendationSource === "agent"
                ? `Recommandation de ${approval.agentName}`
                : "Recommandation issue de la simulation préalable"}
              {approval.recommendedDecision ? (
                <span className="ml-2">
                  <Badge tone="brand">{RECOMMENDATION_LABELS[approval.recommendedDecision]}</Badge>
                </span>
              ) : null}
            </p>
            <p className="mt-1 whitespace-pre-line text-muted">{approval.recommendation}</p>
          </div>
        ) : null}

        {approval.requiredApprovals > 1 || approval.designatedUserName ? (
          <div className="mt-3 text-sm text-muted">
            <p>
              <span className="font-medium text-ink">Validation renforcée : </span>
              {approval.requiredApprovals > 1
                ? `${approval.requiredApprovals} personnes distinctes doivent approuver`
                : "1 approbation"}
              {approval.designatedUserName
                ? ` — l'accord de ${approval.designatedUserName} (désigné) est indispensable`
                : ""}
              {approval.status === "pending"
                ? ` (${approval.votes.filter((v) => v.decision === "approved").length}/${approval.requiredApprovals} reçue(s))`
                : ""}
              .
            </p>
          </div>
        ) : null}
        {approval.votes.length > 0 ? (
          <ul className="mt-1 list-disc pl-5 text-xs text-subtle">
            {approval.votes.map((vote) => (
              <li key={vote.userId}>
                {vote.userName} {DECISION_LABELS[vote.decision]} le {frDate(vote.decidedAt)}
                {vote.comment ? ` — « ${vote.comment} »` : ""}
              </li>
            ))}
          </ul>
        ) : null}

        {approval.status !== "pending" ? (
          <div className="mt-3 text-sm text-muted">
            <p>
              {approval.decidedAt ? `Tranchée le ${frDate(approval.decidedAt)}` : "Tranchée"}
              {approval.decisionComment ? ` — « ${approval.decisionComment} »` : ""}
            </p>
            {approval.status === "executed" ? (
              <p className="mt-1 text-success-ink">
                {approval.executionSummary ?? "Action exécutée."}
                {approval.executedAt ? ` (${frDate(approval.executedAt)})` : ""}
              </p>
            ) : null}
            {approval.status === "approved" && approval.actionTool ? (
              <p className={`mt-1 ${approval.executionError ? "text-danger-ink" : ""}`}>
                {approval.executionError
                  ? `Exécution en échec : ${approval.executionError} Nouvelle tentative automatique.`
                  : "Exécution en cours par le moteur d'orchestration."}
              </p>
            ) : null}
          </div>
        ) : canDecide ? (
          <div className="mt-4 flex flex-col gap-3">
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Textarea
              label={
                escalation
                  ? "Votre réponse à l'agent"
                  : commentRequired
                    ? "Justification de votre décision (obligatoire — niveau 3)"
                    : "Commentaire (obligatoire pour refuser ou demander une modification)"
              }
              rows={3}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={2000}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => send("approved")}
                loading={pending}
                disabled={(commentRequired || escalation) && comment.trim().length === 0}
              >
                {escalation ? "Répondre et débloquer" : "Approuver"}
              </Button>
              {!escalation ? (
                <Button
                  variant="secondary"
                  onClick={() => send("changes_requested")}
                  disabled={pending || comment.trim().length === 0}
                >
                  Demander une modification
                </Button>
              ) : null}
              <Button
                variant="danger"
                onClick={() => send("rejected")}
                disabled={pending || comment.trim().length === 0}
              >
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
