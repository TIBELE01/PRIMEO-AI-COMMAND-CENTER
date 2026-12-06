/** Où se situe la sortie contrôlée. */
export const OUTPUT_SURFACES = ["tool_input", "message", "deliverable"] as const;
export type OutputSurface = (typeof OUTPUT_SURFACES)[number];

/** Règles de contrôle intégrées (identifiants stables, stockés en base avec leur réglage). */
export const OUTPUT_RULE_IDS = [
  "secret_leak",
  "pii_leak",
  "unsafe_markup",
  "prompt_injection",
  "placeholder_content",
  "consistency",
  "format",
  "external_links",
  "forbidden_terms",
] as const;
export type OutputRuleId = (typeof OUTPUT_RULE_IDS)[number];

export type RuleMode = "block" | "warn" | "off";
export type Verdict = "pass" | "warn" | "block";

/** Ce qui est contrôlé : un texte (réponse, livrable) et/ou des données structurées (arguments d'outil). */
export interface OutputSubject {
  surface: OutputSurface;
  /** Nom de l'outil, « message » ou nature du livrable. */
  subject: string;
  text?: string | undefined;
  data?: unknown;
}

export interface OutputFinding {
  rule: OutputRuleId;
  severity: "block" | "warn";
  message: string;
}

export interface OutputVerdict {
  verdict: Verdict;
  findings: OutputFinding[];
}

export type RuleParams = Record<string, unknown>;

export interface RuleSetting {
  mode: RuleMode;
  params: RuleParams;
}
export type OutputRuleSettings = Record<OutputRuleId, RuleSetting>;

/** Réglage enregistré en base. */
export interface SavedRule {
  rule: string;
  mode: RuleMode;
  params: RuleParams;
}

/** Contexte d'évaluation : textes extraits et données structurées. */
export interface EvaluationInput {
  subject: OutputSubject;
  texts: string[];
  data: unknown;
  params: RuleParams;
  now: Date;
}

export interface RuleDefinition {
  id: OutputRuleId;
  title: string;
  description: string;
  defaultMode: RuleMode;
  /** Surfaces contrôlées (par défaut : toutes). */
  surfaces: OutputSurface[];
  /** Outils exemptés (leur propre politique s'applique déjà). */
  exemptTools?: string[];
  /** Paramètres réglables et leur valeur par défaut (décrits dans l'interface). */
  defaultParams: RuleParams;
  paramsHelp?: string;
  /** Renvoie un message par anomalie détectée. */
  evaluate(input: EvaluationInput): string[];
}
