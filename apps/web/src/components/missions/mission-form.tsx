"use client";

import {
  MISSION_PRIORITIES,
  MISSION_PRIORITY_META,
  type AgentSuggestion,
  type Mission,
  type MissionAssignmentInput,
  type MissionCreate,
  type MissionPriority,
  type MissionSuggestInput,
  type MissionSuggestions,
} from "@primeo/shared";
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Select,
  TextField,
  Textarea,
  useToast,
} from "@primeo/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { DirectorPicker, normalizeAssignments, type PickerAgent } from "./director-picker";
import { localInputToIso } from "./format";

export interface MissionFormActions {
  create: (input: MissionCreate) => Promise<ActionResult<Mission>>;
  suggest: (input: MissionSuggestInput) => Promise<ActionResult<MissionSuggestions>>;
}

/**
 * Création d'une mission : informations, priorité, échéance, livrable attendu et directeurs.
 * L'assistant propose les directeurs les plus pertinents d'après le contenu saisi ; le PDG décide.
 */
export function MissionForm({
  agents,
  actions,
}: {
  agents: PickerAgent[];
  actions: MissionFormActions;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, startTransition] = useTransition();
  const [suggesting, startSuggest] = useTransition();
  const [values, setValues] = useState({
    title: "",
    description: "",
    objective: "",
    deliverable: "",
    priority: "normal" as MissionPriority,
    dueAt: "",
  });
  const [assignments, setAssignments] = useState<MissionAssignmentInput[]>([]);
  const [suggestions, setSuggestions] = useState<AgentSuggestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const set = (key: keyof typeof values) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  const suggest = () => {
    setError(null);
    startSuggest(async () => {
      const result = await actions.suggest({
        title: values.title,
        description: values.description || null,
        objective: values.objective || null,
        deliverable: values.deliverable || null,
      });
      if (result.ok) setSuggestions(result.data.items);
      else setError(result.message);
    });
  };

  const adopt = (items: AgentSuggestion[]) => {
    const merged = [...assignments];
    for (const item of items) {
      // Seuls les agents proposés dans la liste peuvent être retenus (ex. : le Directeur Général seul).
      if (!agents.some((agent) => agent.id === item.agentId)) continue;
      if (!merged.some((entry) => entry.agentId === item.agentId))
        merged.push({ agentId: item.agentId, role: item.suggestedRole });
    }
    setAssignments(normalizeAssignments(merged));
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    const dueAt = localInputToIso(values.dueAt);
    if (values.dueAt && dueAt && new Date(dueAt).getTime() <= Date.now()) {
      setFieldErrors({ dueAt: "L'échéance doit être dans le futur." });
      return;
    }
    startTransition(async () => {
      const result = await actions.create({
        title: values.title,
        description: values.description || null,
        objective: values.objective || null,
        deliverable: values.deliverable || null,
        priority: values.priority,
        dueAt,
        assignments,
      });
      if (result.ok) {
        toast({
          title: "Mission créée",
          description: assignments.length
            ? "Elle est assignée aux directeurs choisis."
            : "Elle est en brouillon : assignez des directeurs pour la lancer.",
          tone: "success",
        });
        router.push(`/missions/${result.data.id}`);
      } else {
        setError(result.message);
        setFieldErrors(result.fieldErrors ?? {});
      }
    });
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      {error ? <Alert tone="danger">{error}</Alert> : null}

      <Card>
        <CardHeader title="La mission" description="Dites clairement ce qui est attendu." />
        <CardBody>
          <TextField
            label="Titre"
            required
            maxLength={300}
            value={values.title}
            onChange={(event) => set("title")(event.target.value)}
            error={fieldErrors.title}
          />
          <Textarea
            label="Description"
            hint="Contexte, contraintes, informations utiles aux directeurs."
            rows={5}
            value={values.description}
            onChange={(event) => set("description")(event.target.value)}
            error={fieldErrors.description}
          />
          <Textarea
            label="Objectif"
            hint="Le résultat à atteindre, en une ou deux phrases."
            rows={2}
            maxLength={2000}
            value={values.objective}
            onChange={(event) => set("objective")(event.target.value)}
            error={fieldErrors.objective}
          />
          <Textarea
            label="Livrable attendu"
            hint="Ce que les directeurs doivent vous remettre (rapport, plan, décision…)."
            rows={2}
            maxLength={2000}
            value={values.deliverable}
            onChange={(event) => set("deliverable")(event.target.value)}
            error={fieldErrors.deliverable}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Priorité"
              value={values.priority}
              onChange={(event) => set("priority")(event.target.value)}
            >
              {MISSION_PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {MISSION_PRIORITY_META[priority].label}
                </option>
              ))}
            </Select>
            <TextField
              label="Échéance"
              type="datetime-local"
              hint="Facultative."
              value={values.dueAt}
              onChange={(event) => set("dueAt")(event.target.value)}
              error={fieldErrors.dueAt}
            />
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Directeurs assignés"
          description="Un ou plusieurs directeurs. Le responsable coordonne ; les autres contribuent ou relisent."
          actions={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={suggesting}
              disabled={values.title.trim().length === 0 && values.description.trim().length === 0}
              onClick={suggest}
            >
              Suggérer des directeurs
            </Button>
          }
        />
        <CardBody>
          {suggestions !== null ? (
            <SuggestionsPanel
              suggestions={suggestions}
              chosen={assignments.map((item) => item.agentId)}
              onAdopt={adopt}
            />
          ) : null}
          <DirectorPicker agents={agents} value={assignments} onChange={setAssignments} />
        </CardBody>
        <CardFooter>
          <Button type="submit" loading={pending}>
            {assignments.length > 0 ? "Créer et assigner la mission" : "Créer le brouillon"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => router.push("/missions")}>
            Annuler
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
}

function SuggestionsPanel({
  suggestions,
  chosen,
  onAdopt,
}: {
  suggestions: AgentSuggestion[];
  chosen: string[];
  onAdopt: (items: AgentSuggestion[]) => void;
}) {
  if (suggestions.length === 0) {
    return (
      <Alert tone="info">
        Aucun directeur ne ressort clairement. Précisez le titre ou la description, ou choisissez
        directement dans la liste ci-dessous.
      </Alert>
    );
  }
  const remaining = suggestions.filter((item) => !chosen.includes(item.agentId));
  return (
    <section
      aria-label="Directeurs suggérés"
      className="flex flex-col gap-3 rounded-md border border-brand/25 bg-brand-soft p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">Directeurs les plus pertinents</h3>
        {remaining.length > 1 ? (
          <Button type="button" size="sm" onClick={() => onAdopt(remaining)}>
            Tout ajouter
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted">
        Suggestion à base de règles : les mots de la mission sont comparés au profil de chaque
        directeur. À vous de décider.
      </p>
      <ul className="flex flex-col gap-2">
        {suggestions.map((item) => {
          const added = chosen.includes(item.agentId);
          return (
            <li
              key={item.agentId}
              className="flex flex-col gap-2 rounded-md bg-surface p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="font-medium text-ink">
                  {item.displayName}{" "}
                  <span className="tabular text-xs font-normal text-subtle">
                    pertinence {item.score} %
                  </span>
                </p>
                <p className="text-xs text-muted">
                  {[item.title, item.departmentName].filter(Boolean).join(" · ")}
                </p>
                {item.reasons.length > 0 ? (
                  <ul className="mt-1 list-disc pl-4 text-xs text-muted">
                    {item.reasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <Button
                type="button"
                size="sm"
                variant={added ? "ghost" : "secondary"}
                disabled={added}
                onClick={() => onAdopt([item])}
              >
                {added ? "Ajouté" : "Ajouter"}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
