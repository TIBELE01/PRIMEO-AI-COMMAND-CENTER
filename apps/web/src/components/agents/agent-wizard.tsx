"use client";

import {
  AUTONOMY_LABELS,
  AUTONOMY_LEVELS,
  type Agent,
  type AgentCreateInput,
  type AutonomyLevel,
  type Capability,
  type Department,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  buttonClasses,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Checkbox,
  Icon,
  Select,
  TextField,
  Textarea,
} from "@primeo/ui";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatDay } from "./labels";

export const WIZARD_STEPS = [
  {
    id: "identity",
    label: "Identité",
    help: "Qui est ce directeur et à quelle direction appartient-il ?",
  },
  { id: "personality", label: "Personnalité", help: "Sa façon d'être et de communiquer." },
  {
    id: "instructions",
    label: "Instructions",
    help: "Ce qu'il doit faire, ne pas faire, et comment rendre compte.",
  },
  { id: "tools", label: "Outils", help: "Ce qu'il a le droit d'utiliser." },
  { id: "objectives", label: "Objectifs", help: "Ce qu'il doit atteindre." },
  { id: "autonomy", label: "Autonomie", help: "Jusqu'où il agit sans vous." },
  { id: "review", label: "Récapitulatif", help: "Vérifiez, puis créez." },
] as const;
type StepId = (typeof WIZARD_STEPS)[number]["id"];

export interface DraftObjective {
  title: string;
  periodStart: string;
  periodEnd: string;
}
export interface WizardDraft {
  displayName: string;
  title: string;
  departmentId: string;
  personality: string;
  systemInstructions: string;
  responsibilities: string;
  capabilityIds: string[];
  objectives: DraftObjective[];
  autonomyLevel: AutonomyLevel;
}

export const PERSONALITY_PRESETS = [
  "Analytique et rigoureux : s'appuie sur les chiffres, signale les risques, tranche avec prudence.",
  "Direct et orienté résultats : va à l'essentiel, propose des décisions claires, relance sans détour.",
  "Chaleureux et pédagogue : explique ses choix, rassure, reste factuel sur les mauvaises nouvelles.",
  "Stratège et visionnaire : prend de la hauteur, relie chaque action aux objectifs de l'entreprise.",
];

/** Point de départ des instructions : à relire et adapter, jamais envoyé tel quel sans validation. */
export function suggestInstructions(
  draft: Pick<WizardDraft, "displayName" | "title">,
  department: string,
): string {
  const name = draft.displayName.trim() || "le directeur";
  const title = draft.title.trim() || "directeur IA";
  return [
    `Tu es ${name}, ${title}${department ? ` de la ${department}` : ""} chez Primeo. Tu rends compte directement au PDG.`,
    "",
    "Ce que tu fais toujours :",
    "- Tu cadres chaque demande : objectif, contraintes, échéance, résultat attendu.",
    "- Tu proposes des options chiffrées et recommandes la meilleure, avec ses risques.",
    "- Tu rends compte de façon brève et factuelle : fait, conséquence, décision attendue.",
    "",
    "Ce que tu ne fais jamais :",
    "- Tu n'inventes ni chiffre, ni source, ni engagement.",
    "- Tu n'engages pas l'entreprise (dépense, message externe, contrat) sans la validation prévue par ton niveau d'autonomie.",
    "- Tu ne sors pas de ton périmètre : tu signales le sujet au PDG ou au directeur concerné.",
  ].join("\n");
}

export function validateStep(step: StepId, draft: WizardDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  if (step === "identity") {
    if (draft.displayName.trim() === "") errors.displayName = "Le nom est obligatoire.";
    if (draft.title.trim() === "") errors.title = "La fonction est obligatoire.";
    if (draft.departmentId === "") errors.departmentId = "Choisissez une direction.";
  }
  if (step === "instructions" && draft.systemInstructions.trim().length < 20) {
    errors.systemInstructions = "Rédigez des instructions explicites (20 caractères minimum).";
  }
  if (step === "objectives") {
    draft.objectives.forEach((objective, index) => {
      if (objective.title.trim() === "")
        errors[`objective-${index}`] = "Donnez un titre à cet objectif ou retirez-le.";
      else if (objective.periodEnd < objective.periodStart)
        errors[`objective-${index}`] = "La fin doit suivre le début.";
    });
  }
  return errors;
}

export function toCreateInput(draft: WizardDraft, tools: Capability[]): AgentCreateInput {
  return {
    kind: "director",
    departmentId: draft.departmentId,
    displayName: draft.displayName.trim(),
    title: draft.title.trim(),
    personality: draft.personality.trim() || null,
    systemInstructions: draft.systemInstructions.trim(),
    responsibilities: draft.responsibilities
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
    autonomyLevel: draft.autonomyLevel,
    status: "active",
    objectives: draft.objectives.map((objective) => ({
      title: objective.title.trim(),
      periodStart: objective.periodStart,
      periodEnd: objective.periodEnd,
    })),
    tools: tools.map((capability) => ({ capabilityId: capability.id })),
  };
}

const today = () => new Date().toISOString().slice(0, 10);
const inThreeMonths = () => {
  const date = new Date();
  date.setMonth(date.getMonth() + 3);
  return date.toISOString().slice(0, 10);
};

export function AgentWizard({
  departments,
  capabilities,
  actions,
}: {
  departments: Department[];
  capabilities: Capability[];
  actions: { create: (input: AgentCreateInput) => Promise<ActionResult<Agent>> };
}) {
  const [index, setIndex] = useState(0);
  const [reached, setReached] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [created, setCreated] = useState<Agent | null>(null);
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<WizardDraft>({
    displayName: "",
    title: "",
    departmentId: departments.length === 1 ? (departments[0]?.id ?? "") : "",
    personality: "",
    systemInstructions: "",
    responsibilities: "",
    capabilityIds: [],
    objectives: [],
    autonomyLevel: 2,
  });
  const set = <K extends keyof WizardDraft>(key: K, value: WizardDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const step = WIZARD_STEPS[index]!;
  const department = departments.find((item) => item.id === draft.departmentId);
  const selectedTools = useMemo(
    () => capabilities.filter((capability) => draft.capabilityIds.includes(capability.id)),
    [capabilities, draft.capabilityIds],
  );
  const toolGroups = useMemo(() => {
    const map = new Map<string, Capability[]>();
    for (const capability of capabilities.filter((item) => item.isEnabled))
      map.set(capability.category, [...(map.get(capability.category) ?? []), capability]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, "fr"));
  }, [capabilities]);

  function go(target: number) {
    setErrors({});
    setIndex(target);
  }
  function next() {
    const found = validateStep(step.id, draft);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      return;
    }
    setReached((current) => Math.max(current, index + 1));
    go(index + 1);
  }
  function submit() {
    // Revalidation de toutes les étapes : on renvoie à la première en défaut.
    for (const [position, candidate] of WIZARD_STEPS.entries()) {
      const found = validateStep(candidate.id, draft);
      if (Object.keys(found).length > 0) {
        setErrors(found);
        setIndex(position);
        return;
      }
    }
    startTransition(async () => {
      const result = await actions.create(toCreateInput(draft, selectedTools));
      if (result.ok) {
        setSubmitError(null);
        setCreated(result.data);
      } else {
        setSubmitError(result.message);
      }
    });
  }

  if (created) {
    return (
      <Card>
        <CardBody>
          <div className="flex flex-col items-center gap-4 py-8 text-center" role="status">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-success-soft text-success-ink">
              <Icon name="check" className="h-7 w-7" />
            </span>
            <h2 className="text-xl font-semibold text-ink">{created.displayName} est prêt</h2>
            <p className="max-w-md text-muted">
              Le directeur a été créé et activé. Vous pouvez affiner ses instructions, suivre ses
              missions et sa mémoire depuis sa fiche.
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <Link
                href={`/directors/${created.id}`}
                className={buttonClasses({ variant: "primary" })}
              >
                Ouvrir la fiche
              </Link>
              <Link href="/directors" className={buttonClasses({ variant: "secondary" })}>
                Retour à la liste
              </Link>
            </div>
          </div>
        </CardBody>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Étapes de création">
        <ol className="flex flex-wrap gap-2">
          {WIZARD_STEPS.map((item, position) => {
            const done = position < reached && position !== index;
            const clickable = position <= reached;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={!clickable}
                  aria-current={position === index ? "step" : undefined}
                  onClick={() => go(position)}
                  className={
                    "flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium transition " +
                    (position === index
                      ? "border-brand bg-brand-soft text-brand-ink"
                      : clickable
                        ? "border-line bg-surface text-ink hover:bg-surface-muted"
                        : "border-line bg-surface text-subtle")
                  }
                >
                  <span className="tabular flex h-5 w-5 items-center justify-center rounded-full bg-surface-muted text-xs">
                    {done ? <Icon name="check" className="h-3 w-3" /> : position + 1}
                  </span>
                  {item.label}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <Card>
        <CardHeader
          title={`Étape ${index + 1} sur ${WIZARD_STEPS.length} — ${step.label}`}
          description={step.help}
        />
        <CardBody>
          {Object.keys(errors).length > 0 ? (
            <Alert tone="danger">Corrigez les points signalés pour continuer.</Alert>
          ) : null}
          {submitError ? <Alert tone="danger">{submitError}</Alert> : null}

          {step.id === "identity" ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField
                label="Nom"
                value={draft.displayName}
                onChange={(e) => set("displayName", e.target.value)}
                error={errors.displayName}
                maxLength={120}
                placeholder="Ex. Léa Marchand"
                required
              />
              <TextField
                label="Fonction"
                value={draft.title}
                onChange={(e) => set("title", e.target.value)}
                error={errors.title}
                maxLength={160}
                placeholder="Ex. Directrice commerciale IA"
                required
              />
              <div className="sm:col-span-2">
                <Select
                  label="Direction de rattachement"
                  value={draft.departmentId}
                  onChange={(e) => set("departmentId", e.target.value)}
                  error={errors.departmentId}
                  required
                >
                  <option value="">Choisir une direction…</option>
                  {departments.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:col-span-2">
                <Textarea
                  label="Responsabilités (une par ligne, facultatif)"
                  rows={4}
                  value={draft.responsibilities}
                  onChange={(e) => set("responsibilities", e.target.value)}
                />
              </div>
            </div>
          ) : null}

          {step.id === "personality" ? (
            <div className="grid grid-cols-1 gap-4">
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label="Suggestions de personnalité"
              >
                {PERSONALITY_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => set("personality", preset)}
                    className="rounded-full border border-line bg-surface px-3 py-1.5 text-left text-sm text-ink hover:bg-surface-muted"
                  >
                    {preset.split(" : ")[0]}
                  </button>
                ))}
              </div>
              <Textarea
                label="Personnalité professionnelle"
                hint="Ton, posture, façon de décider et de s'adresser à vous. Facultatif."
                rows={5}
                value={draft.personality}
                onChange={(e) => set("personality", e.target.value)}
                maxLength={4000}
              />
            </div>
          ) : null}

          {step.id === "instructions" ? (
            <div className="grid grid-cols-1 gap-4">
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    set("systemInstructions", suggestInstructions(draft, department?.name ?? ""))
                  }
                >
                  Pré-remplir avec un modèle
                </Button>
              </div>
              <Textarea
                label="Instructions système"
                hint="Relisez et adaptez : ce texte définit le comportement du directeur."
                rows={14}
                value={draft.systemInstructions}
                onChange={(e) => set("systemInstructions", e.target.value)}
                error={errors.systemInstructions}
                maxLength={20000}
                required
              />
            </div>
          ) : null}

          {step.id === "tools" ? (
            capabilities.length === 0 ? (
              <p className="text-sm text-muted">
                Aucun outil n&apos;est encore disponible : vous pourrez en autoriser plus tard
                depuis la fiche.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-5">
                {toolGroups.map(([category, items]) => (
                  <fieldset key={category} className="grid grid-cols-1 gap-2">
                    <legend className="mb-1 text-sm font-semibold text-ink">{category}</legend>
                    {items.map((capability) => (
                      <Checkbox
                        key={capability.id}
                        label={capability.name}
                        description={capability.description}
                        checked={draft.capabilityIds.includes(capability.id)}
                        onChange={(e) =>
                          set(
                            "capabilityIds",
                            e.target.checked
                              ? [...draft.capabilityIds, capability.id]
                              : draft.capabilityIds.filter((id) => id !== capability.id),
                          )
                        }
                      />
                    ))}
                  </fieldset>
                ))}
                <p className="text-sm text-muted">
                  Facultatif : un directeur sans outil peut analyser et conseiller, pas agir.
                </p>
              </div>
            )
          ) : null}

          {step.id === "objectives" ? (
            <div className="grid grid-cols-1 gap-4">
              {draft.objectives.map((objective, position) => (
                <fieldset
                  key={position}
                  className="grid grid-cols-1 gap-3 rounded-lg border border-line p-4 sm:grid-cols-2"
                >
                  <legend className="px-1 text-sm font-semibold text-ink">
                    Objectif {position + 1}
                  </legend>
                  <div className="sm:col-span-2">
                    <TextField
                      label={`Titre de l'objectif ${position + 1}`}
                      value={objective.title}
                      onChange={(e) =>
                        set(
                          "objectives",
                          draft.objectives.map((o, i) =>
                            i === position ? { ...o, title: e.target.value } : o,
                          ),
                        )
                      }
                      error={errors[`objective-${position}`]}
                      maxLength={200}
                    />
                  </div>
                  <TextField
                    label="Début"
                    type="date"
                    value={objective.periodStart}
                    onChange={(e) =>
                      set(
                        "objectives",
                        draft.objectives.map((o, i) =>
                          i === position ? { ...o, periodStart: e.target.value } : o,
                        ),
                      )
                    }
                  />
                  <TextField
                    label="Fin"
                    type="date"
                    value={objective.periodEnd}
                    onChange={(e) =>
                      set(
                        "objectives",
                        draft.objectives.map((o, i) =>
                          i === position ? { ...o, periodEnd: e.target.value } : o,
                        ),
                      )
                    }
                  />
                  <div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        set(
                          "objectives",
                          draft.objectives.filter((_, i) => i !== position),
                        )
                      }
                    >
                      Retirer l&apos;objectif {position + 1}
                    </Button>
                  </div>
                </fieldset>
              ))}
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    set("objectives", [
                      ...draft.objectives,
                      { title: "", periodStart: today(), periodEnd: inThreeMonths() },
                    ])
                  }
                >
                  <Icon name="plus" className="h-4 w-4" />
                  Ajouter un objectif
                </Button>
              </div>
              {draft.objectives.length === 0 ? (
                <p className="text-sm text-muted">
                  Facultatif : vous pourrez en définir plus tard.
                </p>
              ) : null}
            </div>
          ) : null}

          {step.id === "autonomy" ? (
            <fieldset className="grid grid-cols-1 gap-3">
              <legend className="sr-only">Niveau d&apos;autonomie</legend>
              {AUTONOMY_LEVELS.map((level) => (
                <label
                  key={level}
                  className={
                    "flex cursor-pointer items-start gap-3 rounded-lg border p-4 " +
                    (draft.autonomyLevel === level
                      ? "border-brand bg-brand-soft"
                      : "border-line bg-surface")
                  }
                >
                  <input
                    type="radio"
                    name="autonomy"
                    className="mt-1"
                    checked={draft.autonomyLevel === level}
                    onChange={() => set("autonomyLevel", level)}
                  />
                  <span>
                    <span className="block font-medium text-ink">
                      {AUTONOMY_LABELS[level].label}
                      {level === 2 ? (
                        <span className="ml-2 text-xs font-normal text-muted">(recommandé)</span>
                      ) : null}
                    </span>
                    <span className="block text-sm text-muted">
                      {AUTONOMY_LABELS[level].description}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {step.id === "review" ? (
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Review label="Nom" onEdit={() => go(0)}>
                {draft.displayName}
              </Review>
              <Review label="Fonction" onEdit={() => go(0)}>
                {draft.title}
              </Review>
              <Review label="Direction" onEdit={() => go(0)}>
                {department?.name ?? "—"}
              </Review>
              <Review label="Autonomie" onEdit={() => go(5)}>
                {AUTONOMY_LABELS[draft.autonomyLevel].label}
              </Review>
              <Review label="Personnalité" onEdit={() => go(1)}>
                {draft.personality || "Non renseignée"}
              </Review>
              <Review label="Instructions système" onEdit={() => go(2)}>
                <span className="line-clamp-4 whitespace-pre-wrap">{draft.systemInstructions}</span>
              </Review>
              <Review label={`Outils (${selectedTools.length})`} onEdit={() => go(3)}>
                {selectedTools.length === 0 ? (
                  "Aucun"
                ) : (
                  <span className="flex flex-wrap gap-1.5">
                    {selectedTools.map((tool) => (
                      <Badge key={tool.id}>{tool.name}</Badge>
                    ))}
                  </span>
                )}
              </Review>
              <Review label={`Objectifs (${draft.objectives.length})`} onEdit={() => go(4)}>
                {draft.objectives.length === 0 ? (
                  "Aucun"
                ) : (
                  <ul className="list-disc pl-5">
                    {draft.objectives.map((o, i) => (
                      <li key={i}>
                        {o.title}{" "}
                        <span className="text-muted">
                          ({formatDay(o.periodStart)} → {formatDay(o.periodEnd)})
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Review>
            </dl>
          ) : null}
        </CardBody>
        <CardFooter>
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="ghost"
              disabled={index === 0 || pending}
              onClick={() => go(index - 1)}
            >
              Précédent
            </Button>
            {step.id === "review" ? (
              <Button type="button" loading={pending} onClick={submit}>
                Créer le directeur
              </Button>
            ) : (
              <Button type="button" onClick={next}>
                Suivant
              </Button>
            )}
          </div>
        </CardFooter>
      </Card>
    </div>
  );
}

function Review({
  label,
  onEdit,
  children,
}: {
  label: string;
  onEdit: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-line p-4">
      <dt className="flex items-center justify-between text-xs text-muted">
        {label}
        <button
          type="button"
          onClick={onEdit}
          className="font-medium text-brand-ink underline"
          aria-label={`Modifier : ${label}`}
        >
          Modifier
        </button>
      </dt>
      <dd className="mt-1 text-sm text-ink">{children}</dd>
    </div>
  );
}
