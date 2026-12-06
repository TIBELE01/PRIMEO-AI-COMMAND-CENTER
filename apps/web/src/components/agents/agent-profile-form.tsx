"use client";

import {
  AUTONOMY_LABELS,
  AUTONOMY_LEVELS,
  MODEL_PROVIDERS,
  type Agent,
  type AgentBehavior,
  type AgentTemplate,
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
import {
  BehaviorFields,
  PromptPreviewPanel,
  TemplatePicker,
  type PromptToolsActions,
} from "./agent-prompt-tools";

export const parseLines = (text: string): string[] =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/** Réglages + règles personnalisées (une par ligne, 10 au plus) dans un seul objet. */
export function composeBehavior(behavior: AgentBehavior, customRules: string): AgentBehavior {
  const rest = { ...behavior };
  delete rest.customRules;
  const rules = parseLines(customRules).slice(0, 10);
  return rules.length > 0 ? { ...rest, customRules: rules } : rest;
}

const sortKeys = (value: object) =>
  Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));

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
    behavior?: AgentBehavior;
    customRules?: string;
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
  if (draft.behavior) {
    const next = composeBehavior(draft.behavior, draft.customRules ?? "");
    if (JSON.stringify(sortKeys(next)) !== JSON.stringify(sortKeys(agent.behavior ?? {})))
      patch.behavior = next;
  }
  return patch;
}

const behaviourKeys = [
  "systemInstructions",
  "personality",
  "autonomyLevel",
  "modelProvider",
  "modelName",
  "responsibilities",
  "behavior",
];

/** Identité, personnalité, instructions système, autonomie et modèle : modifiables ici. */
export function AgentProfileForm({
  agent,
  canManage,
  onSave,
  onSaved,
  promptTools,
  templates: initialTemplates = [],
  toolSlugs = [],
}: {
  agent: Agent;
  canManage: boolean;
  onSave: (patch: AgentUpdate) => Promise<ActionResult<Agent>>;
  onSaved: (agent: Agent) => void;
  /** Aperçu du prompt et bibliothèque de modèles (facultatifs). */
  promptTools?: PromptToolsActions | undefined;
  templates?: AgentTemplate[] | undefined;
  /** Capacités accordées à l'agent (pour l'aperçu du prompt). */
  toolSlugs?: string[] | undefined;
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
    behavior: (({ customRules: _c, ...rest }) => rest)(agent.behavior ?? {}) as AgentBehavior,
    customRules: (agent.behavior?.customRules ?? []).join("\n"),
  });
  const [templates, setTemplates] = useState(initialTemplates);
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
      behavior: (({ customRules: _c, ...rest }) => rest)(agent.behavior ?? {}) as AgentBehavior,
      customRules: (agent.behavior?.customRules ?? []).join("\n"),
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
        <form onSubmit={submit} noValidate className="grid grid-cols-1 gap-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          {readOnly ? (
            <Alert tone="info">Vous pouvez consulter cette fiche, pas la modifier.</Alert>
          ) : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
          {promptTools ? (
            <TemplatePicker
              kind="personality"
              templates={templates}
              currentText={draft.personality}
              canManage={canManage}
              actions={promptTools}
              onTemplatesChange={setTemplates}
              onApply={(template) => {
                setDraft((current) => ({
                  ...current,
                  personality: template.content,
                  behavior: template.behavior
                    ? { ...current.behavior, ...template.behavior }
                    : current.behavior,
                }));
              }}
            />
          ) : null}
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
          {promptTools ? (
            <TemplatePicker
              kind="instructions"
              templates={templates}
              currentText={draft.systemInstructions}
              canManage={canManage}
              actions={promptTools}
              onTemplatesChange={setTemplates}
              onApply={(template) => set("systemInstructions", template.content)}
            />
          ) : null}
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
          <BehaviorFields
            behavior={draft.behavior}
            customRules={draft.customRules}
            onBehavior={(behavior) => set("behavior", behavior)}
            onCustomRules={(text) => set("customRules", text)}
            readOnly={readOnly}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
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
        {promptTools ? (
          <PromptPreviewPanel
            preview={promptTools.preview}
            draft={() => ({
              displayName: draft.displayName.trim() || agent.displayName,
              title: draft.title.trim() || agent.title,
              departmentName: agent.departmentName,
              personality: draft.personality.trim() || null,
              systemInstructions: draft.systemInstructions,
              responsibilities: parseLines(draft.responsibilities),
              autonomyLevel: draft.autonomyLevel,
              behavior: composeBehavior(draft.behavior, draft.customRules),
              toolSlugs,
            })}
          />
        ) : null}
      </CardBody>
    </Card>
  );
}
