"use client";

import {
  AUTONOMY_LABELS,
  AUTONOMY_LEVELS,
  MODEL_PROVIDERS,
  type Agent,
  type AgentUpdate,
  type AutonomyLevel,
  type ModelProvider,
} from "@primeo/shared";
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  Select,
  TextField,
  Textarea,
  useToast,
} from "@primeo/ui";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";

export const parseLines = (text: string): string[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/** Ne garde que ce qui a réellement changé : un patch vide n'est jamais envoyé. */
export function buildProfilePatch(
  agent: Agent,
  draft: {
    displayName: string;
    title: string;
    personality: string;
    systemInstructions: string;
    responsibilities: string;
    autonomyLevel: AutonomyLevel;
    modelProvider: ModelProvider;
    modelName: string;
  },
): AgentUpdate {
  const patch: AgentUpdate = {};
  if (draft.displayName.trim() !== agent.displayName) patch.displayName = draft.displayName.trim();
  if (draft.title.trim() !== agent.title) patch.title = draft.title.trim();
  if (draft.personality.trim() !== (agent.personality ?? ""))
    patch.personality = draft.personality.trim();
  if (draft.systemInstructions.trim() !== agent.systemInstructions)
    patch.systemInstructions = draft.systemInstructions.trim();
  const responsibilities = parseLines(draft.responsibilities);
  if (JSON.stringify(responsibilities) !== JSON.stringify(agent.responsibilities))
    patch.responsibilities = responsibilities;
  if (draft.autonomyLevel !== agent.autonomyLevel) patch.autonomyLevel = draft.autonomyLevel;
  if (draft.modelProvider !== agent.modelProvider) patch.modelProvider = draft.modelProvider;
  if (draft.modelName.trim() !== agent.modelName) patch.modelName = draft.modelName.trim();
  return patch;
}

const behaviourKeys = [
  "systemInstructions",
  "personality",
  "autonomyLevel",
  "modelProvider",
  "modelName",
  "responsibilities",
];

/** Identité, personnalité, instructions système, autonomie et modèle : modifiables ici. */
export function AgentProfileForm({
  agent,
  canManage,
  onSave,
  onSaved,
}: {
  agent: Agent;
  canManage: boolean;
  onSave: (patch: AgentUpdate) => Promise<ActionResult<Agent>>;
  onSaved: (agent: Agent) => void;
}) {
  const { toast } = useToast();
  const [draft, setDraft] = useState({
    displayName: agent.displayName,
    title: agent.title,
    personality: agent.personality ?? "",
    systemInstructions: agent.systemInstructions,
    responsibilities: agent.responsibilities.join("\n"),
    autonomyLevel: agent.autonomyLevel,
    modelProvider: agent.modelProvider,
    modelName: agent.modelName,
  });
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();
  const patch = buildProfilePatch(agent, draft);
  const dirty = Object.keys(patch).length > 0;
  const changesBehaviour = Object.keys(patch).some((key) => behaviourKeys.includes(key));
  const set = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!dirty) return;
    startTransition(async () => {
      const result = await onSave(patch);
      if (result.ok) {
        setError(null);
        setFieldErrors({});
        onSaved(result.data);
        toast({ title: "Modifications enregistrées", tone: "success" });
      } else {
        setError(result.message);
        setFieldErrors(result.fieldErrors ?? {});
      }
    });
  }

  function cancel() {
    setDraft({
      displayName: agent.displayName,
      title: agent.title,
      personality: agent.personality ?? "",
      systemInstructions: agent.systemInstructions,
      responsibilities: agent.responsibilities.join("\n"),
      autonomyLevel: agent.autonomyLevel,
      modelProvider: agent.modelProvider,
      modelName: agent.modelName,
    });
    setError(null);
    setFieldErrors({});
  }

  const readOnly = !canManage;
  return (
    <Card>
      <CardHeader
        title="Profil, personnalité et instructions"
        description={`Version de configuration n° ${agent.configVersion} : elle change à chaque modification du comportement de l'agent.`}
      />
      <CardBody>
        <form onSubmit={submit} noValidate className="grid gap-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {readOnly ? (
            <Alert tone="info">Vous pouvez consulter cette fiche, pas la modifier.</Alert>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Nom"
              value={draft.displayName}
              onChange={(e) => set("displayName", e.target.value)}
              error={fieldErrors.displayName}
              maxLength={120}
              readOnly={readOnly}
              required
            />
            <TextField
              label="Fonction"
              value={draft.title}
              onChange={(e) => set("title", e.target.value)}
              error={fieldErrors.title}
              maxLength={160}
              readOnly={readOnly}
              required
            />
          </div>
          <Textarea
            label="Personnalité professionnelle"
            hint="Ton, posture, façon de décider et de s'adresser au PDG."
            rows={4}
            value={draft.personality}
            onChange={(e) => set("personality", e.target.value)}
            error={fieldErrors.personality}
            maxLength={4000}
            readOnly={readOnly}
          />
          <Textarea
            label="Instructions système"
            hint="Ce que l'agent doit toujours faire, ne jamais faire, et comment rendre compte."
            rows={10}
            value={draft.systemInstructions}
            onChange={(e) => set("systemInstructions", e.target.value)}
            error={fieldErrors.systemInstructions}
            maxLength={20000}
            readOnly={readOnly}
            required
          />
          <Textarea
            label="Responsabilités"
            hint="Une par ligne."
            rows={4}
            value={draft.responsibilities}
            onChange={(e) => set("responsibilities", e.target.value)}
            readOnly={readOnly}
          />
          <div className="grid gap-4 sm:grid-cols-3">
            <Select
              label="Niveau d'autonomie"
              value={String(draft.autonomyLevel)}
              onChange={(e) => set("autonomyLevel", Number(e.target.value) as AutonomyLevel)}
              hint={AUTONOMY_LABELS[draft.autonomyLevel].description}
              disabled={readOnly}
            >
              {AUTONOMY_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {AUTONOMY_LABELS[level].label}
                </option>
              ))}
            </Select>
            <Select
              label="Fournisseur d'IA"
              value={draft.modelProvider}
              onChange={(e) => set("modelProvider", e.target.value as ModelProvider)}
              disabled={readOnly}
            >
              {MODEL_PROVIDERS.map((provider) => (
                <option key={provider} value={provider}>
                  {provider}
                </option>
              ))}
            </Select>
            <TextField
              label="Modèle"
              value={draft.modelName}
              onChange={(e) => set("modelName", e.target.value)}
              error={fieldErrors.modelName}
              readOnly={readOnly}
              required
            />
          </div>
          {canManage ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" loading={pending} disabled={!dirty}>
                Enregistrer
              </Button>
              <Button type="button" variant="ghost" onClick={cancel} disabled={!dirty || pending}>
                Annuler
              </Button>
              {dirty && changesBehaviour ? (
                <p className="text-sm text-muted">
                  Cette modification change le comportement de l&apos;agent (nouvelle version).
                </p>
              ) : null}
            </div>
          ) : null}
        </form>
      </CardBody>
    </Card>
  );
}
