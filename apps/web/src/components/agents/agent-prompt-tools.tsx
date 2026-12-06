"use client";

import {
  BEHAVIOR_LABELS,
  type AgentBehavior,
  type AgentTemplate,
  type AgentTemplateCreate,
  type PromptDraft,
  type PromptPreview,
  type TemplateKind,
} from "@primeo/shared";
import { Alert, Badge, Button, Select, Textarea, useToast } from "@primeo/ui";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";

export interface PromptToolsActions {
  preview: (draft: PromptDraft) => Promise<ActionResult<PromptPreview>>;
  saveTemplate: (input: AgentTemplateCreate) => Promise<ActionResult<AgentTemplate>>;
  deleteTemplate: (id: string) => Promise<ActionResult<unknown>>;
}

const BEHAVIOR_KEYS = [
  "tone",
  "formality",
  "verbosity",
  "initiative",
  "riskTolerance",
  "language",
] as const;

/** Réglages fins du comportement : chaque liste modifie une phrase du prompt système. */
export function BehaviorFields({
  behavior,
  customRules,
  onBehavior,
  onCustomRules,
  readOnly,
}: {
  behavior: AgentBehavior;
  customRules: string;
  onBehavior: (behavior: AgentBehavior) => void;
  onCustomRules: (text: string) => void;
  readOnly: boolean;
}) {
  return (
    <fieldset className="grid grid-cols-1 gap-4 rounded-lg border border-line p-4">
      <legend className="px-1 text-sm font-medium text-ink">Réglages fins du comportement</legend>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {BEHAVIOR_KEYS.map((key) => {
          const config = BEHAVIOR_LABELS[key];
          const options = Object.entries(config.options);
          return (
            <Select
              key={key}
              label={config.label}
              value={(behavior[key] as string | undefined) ?? ""}
              onChange={(event) => {
                const next = { ...behavior } as Record<string, unknown>;
                if (event.target.value) next[key] = event.target.value;
                else delete next[key];
                onBehavior(next as AgentBehavior);
              }}
              disabled={readOnly}
            >
              <option value="">Par défaut</option>
              {options.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          );
        })}
      </div>
      <Textarea
        label="Règles personnalisées"
        hint="Une par ligne (10 maximum) : consignes propres à cet agent, ajoutées au style de communication."
        rows={3}
        value={customRules}
        onChange={(event) => onCustomRules(event.target.value)}
        readOnly={readOnly}
      />
    </fieldset>
  );
}

/** Bibliothèque : appliquer une personnalité ou un modèle d'instructions, ou enregistrer le sien. */
export function TemplatePicker({
  kind,
  templates,
  currentText,
  onApply,
  actions,
  canManage,
  onTemplatesChange,
}: {
  kind: TemplateKind;
  templates: AgentTemplate[];
  currentText: string;
  onApply: (template: AgentTemplate) => void;
  actions: Pick<PromptToolsActions, "saveTemplate" | "deleteTemplate">;
  canManage: boolean;
  onTemplatesChange: (templates: AgentTemplate[]) => void;
}) {
  const { toast } = useToast();
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const ofKind = templates.filter((template) => template.kind === kind);
  const chosen = ofKind.find((template) => template.id === selected);
  const label = kind === "personality" ? "personnalité" : "modèle d'instructions";

  function save() {
    startTransition(async () => {
      const result = await actions.saveTemplate({
        kind,
        name: name.trim(),
        content: currentText.trim(),
      });
      if (!result.ok) return setError(result.message);
      setError(null);
      setName("");
      onTemplatesChange([...templates, result.data]);
      toast({ title: "Modèle enregistré", tone: "success" });
    });
  }

  function remove(template: AgentTemplate) {
    startTransition(async () => {
      const result = await actions.deleteTemplate(template.id);
      if (!result.ok) return setError(result.message);
      setError(null);
      setSelected("");
      onTemplatesChange(templates.filter((item) => item.id !== template.id));
    });
  }

  return (
    <div className="grid grid-cols-1 gap-2 rounded-lg bg-surface-muted p-3">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <Select
            label={`Bibliothèque de ${kind === "personality" ? "personnalités" : "modèles d'instructions"}`}
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            disabled={!canManage}
          >
            <option value="">Choisir…</option>
            {ofKind.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
                {template.builtin ? "" : " (perso)"}
              </option>
            ))}
          </Select>
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={!chosen || !canManage}
          onClick={() => chosen && onApply(chosen)}
        >
          Appliquer
        </Button>
        {chosen && !chosen.builtin && canManage ? (
          <Button type="button" variant="ghost" loading={pending} onClick={() => remove(chosen)}>
            Supprimer ce modèle
          </Button>
        ) : null}
      </div>
      {chosen?.description ? <p className="text-xs text-muted">{chosen.description}</p> : null}
      {canManage ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <label className="grid grid-cols-1 gap-1 text-sm text-ink">
              <span>{`Enregistrer le texte actuel comme ${label}`}</span>
              <input
                className="h-10 rounded-md border border-line bg-surface px-3 text-sm"
                placeholder="Nom du modèle"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
              />
            </label>
          </div>
          <Button
            type="button"
            variant="secondary"
            loading={pending}
            disabled={name.trim() === "" || currentText.trim() === ""}
            onClick={save}
          >
            Enregistrer
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Aperçu du prompt système final, tel que le recevra le modèle (sans les sections dynamiques). */
export function PromptPreviewPanel({
  draft,
  preview,
}: {
  draft: () => PromptDraft;
  preview: PromptToolsActions["preview"];
}) {
  const [result, setResult] = useState<PromptPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run() {
    startTransition(async () => {
      const response = await preview(draft());
      if (!response.ok) {
        setResult(null);
        setError(response.message);
        return;
      }
      setError(null);
      setResult(response.data);
    });
  }

  return (
    <div className="grid grid-cols-1 gap-3 rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" loading={pending} onClick={run}>
          Prévisualiser le prompt système final
        </Button>
        {result ? <Badge tone="neutral">≈ {result.estimatedTokens} jetons</Badge> : null}
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {result ? (
        <div className="grid grid-cols-1 gap-3">
          <p className="text-xs text-muted">
            À l&apos;exécution s&apos;ajoutent la date, la mission en cours et la mémoire de
            l&apos;agent.
          </p>
          {result.sections.map((section) => (
            <section key={section.id} aria-label={section.title}>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">
                {section.title}
              </h4>
              <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-surface-muted p-3 text-xs text-ink">
                {section.content}
              </pre>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}
