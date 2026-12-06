"use client";

import {
  DELIVERABLE_KINDS,
  DELIVERABLE_KIND_LABELS,
  type DeliverableKind,
  type MissionDeliverableReview,
  type MissionDeliverableSubmit,
} from "@primeo/shared";
import { Alert, Button, Modal, Select, TextField, Textarea, useToast } from "@primeo/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

/** Remise d'un livrable au nom d'un directeur assigné (ou du PDG) : la mission passe « À valider ». */
export function SubmitDeliverableModal({
  open,
  onClose,
  assignees,
  submit,
  expected,
}: {
  open: boolean;
  onClose: () => void;
  assignees: { agentId: string; displayName: string }[];
  submit: (input: MissionDeliverableSubmit) => Promise<ActionResult<{ id: string }>>;
  /** Livrable attendu défini à la création de la mission (rappel). */
  expected?: string | null | undefined;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<DeliverableKind>("report");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [summary, setSummary] = useState("");
  const [agentId, setAgentId] = useState("");

  const send = () => {
    setError(null);
    startTransition(async () => {
      const result = await submit({
        kind,
        title,
        content,
        summary: summary.trim() || null,
        agentId: agentId || null,
      });
      if (result.ok) {
        toast({ title: "Livrable remis : mission à valider", tone: "success" });
        setTitle("");
        setContent("");
        setSummary("");
        onClose();
        router.refresh();
      } else setError(result.message);
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Remettre un livrable"
      description={
        expected
          ? `Livrable attendu : ${expected}`
          : "Le livrable est présenté au PDG dans l'espace de validation."
      }
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button loading={pending} onClick={send} disabled={!title.trim() || !content.trim()}>
            Remettre pour validation
          </Button>
        </>
      }
    >
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select
          label="Type de livrable"
          value={kind}
          onChange={(event) => setKind(event.target.value as DeliverableKind)}
        >
          {DELIVERABLE_KINDS.map((value) => (
            <option key={value} value={value}>
              {DELIVERABLE_KIND_LABELS[value]}
            </option>
          ))}
        </Select>
        <Select
          label="Remis au nom de"
          value={agentId}
          onChange={(event) => setAgentId(event.target.value)}
        >
          <option value="">Moi (PDG)</option>
          {assignees.map((assignee) => (
            <option key={assignee.agentId} value={assignee.agentId}>
              {assignee.displayName}
            </option>
          ))}
        </Select>
      </div>
      <TextField
        label="Titre"
        value={title}
        maxLength={300}
        onChange={(event) => setTitle(event.target.value)}
      />
      <Textarea
        label="Contenu"
        rows={10}
        value={content}
        onChange={(event) => setContent(event.target.value)}
      />
      <Textarea
        label="Résumé pour la mission (facultatif)"
        rows={2}
        maxLength={1000}
        value={summary}
        onChange={(event) => setSummary(event.target.value)}
      />
    </Modal>
  );
}

/** Décision du PDG sur un livrable : valider, ou demander une reprise (motif obligatoire). */
export function ReviewControls({
  review,
  compact = false,
}: {
  review: (input: MissionDeliverableReview) => Promise<ActionResult<null>>;
  compact?: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [revising, setRevising] = useState(false);
  const [note, setNote] = useState("");

  const decide = (input: MissionDeliverableReview, success: string) => {
    setError(null);
    startTransition(async () => {
      const result = await review(input);
      if (result.ok) {
        toast({ title: success, tone: "success" });
        setRevising(false);
        setNote("");
        router.refresh();
      } else setError(result.message);
    });
  };

  return (
    <div className="flex flex-col gap-2">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {revising ? (
        <>
          <Textarea
            label="Ce qui doit être repris"
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size={compact ? "sm" : "md"}
              variant="danger"
              loading={pending}
              disabled={!note.trim()}
              onClick={() => decide({ decision: "revise", note }, "Reprise demandée")}
            >
              Envoyer la demande de reprise
            </Button>
            <Button size={compact ? "sm" : "md"} variant="ghost" onClick={() => setRevising(false)}>
              Annuler
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            size={compact ? "sm" : "md"}
            loading={pending}
            onClick={() => decide({ decision: "approve" }, "Livrable validé")}
          >
            Valider le livrable
          </Button>
          <Button
            size={compact ? "sm" : "md"}
            variant="secondary"
            disabled={pending}
            onClick={() => setRevising(true)}
          >
            Demander une reprise
          </Button>
        </div>
      )}
    </div>
  );
}
