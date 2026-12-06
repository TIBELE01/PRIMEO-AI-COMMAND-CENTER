import { OUTPUT_RULES, maskSensitive } from "./rules";
import {
  OUTPUT_RULE_IDS,
  type OutputFinding,
  type OutputRuleId,
  type OutputRuleSettings,
  type OutputSubject,
  type OutputVerdict,
  type RuleMode,
  type SavedRule,
} from "./types";

const MAX_TEXTS = 200;
const MAX_TEXT_CHARS = 200_000;

/** Réglages par défaut de chaque règle, puis surcharge par ceux enregistrés en base. */
export function resolveSettings(saved: SavedRule[] = []): OutputRuleSettings {
  const settings = {} as OutputRuleSettings;
  for (const id of OUTPUT_RULE_IDS) {
    const definition = OUTPUT_RULES[id];
    settings[id] = { mode: definition.defaultMode, params: { ...definition.defaultParams } };
  }
  for (const row of saved) {
    if (!(OUTPUT_RULE_IDS as readonly string[]).includes(row.rule)) continue;
    const id = row.rule as OutputRuleId;
    settings[id] = {
      mode: row.mode,
      params: { ...OUTPUT_RULES[id].defaultParams, ...row.params },
    };
  }
  return settings;
}

/** Tous les textes d'une sortie : texte libre + chaînes des données structurées. */
export function collectTexts(subject: OutputSubject): string[] {
  const texts: string[] = [];
  if (subject.text) texts.push(subject.text.slice(0, MAX_TEXT_CHARS));
  const walk = (value: unknown, depth: number): void => {
    if (texts.length >= MAX_TEXTS || depth > 8) return;
    if (typeof value === "string") {
      if (value.length > 0) texts.push(value.slice(0, MAX_TEXT_CHARS));
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
    } else if (typeof value === "object" && value !== null) {
      for (const item of Object.values(value)) walk(item, depth + 1);
    }
  };
  walk(subject.data, 0);
  return texts;
}

/**
 * Contrôle une sortie avec les règles actives. Un défaut dans une règle ne fait jamais passer la
 * sortie : il est signalé comme anomalie de contrôle (par prudence, avertissement).
 */
export function validateOutput(
  subject: OutputSubject,
  settings: OutputRuleSettings = resolveSettings(),
  now: Date = new Date(),
): OutputVerdict {
  const texts = collectTexts(subject);
  const findings: OutputFinding[] = [];
  for (const id of OUTPUT_RULE_IDS) {
    const definition = OUTPUT_RULES[id];
    const setting = settings[id];
    if (setting.mode === "off" || !definition.surfaces.includes(subject.surface)) continue;
    if (definition.exemptTools?.includes(subject.subject)) continue;
    let messages: string[];
    try {
      messages = definition.evaluate({
        subject,
        texts,
        data: subject.data,
        params: setting.params,
        now,
      });
    } catch {
      findings.push({
        rule: id,
        severity: "warn",
        message: `Le contrôle « ${definition.title} » n'a pas pu s'exécuter.`,
      });
      continue;
    }
    for (const message of messages) {
      findings.push({ rule: id, severity: setting.mode as Exclude<RuleMode, "off">, message });
    }
  }
  const verdict = findings.some((f) => f.severity === "block")
    ? "block"
    : findings.length > 0
      ? "warn"
      : "pass";
  return { verdict, findings };
}

/** Extrait conservé avec le constat : court, jamais de secret ni de donnée bancaire. */
export function safeExcerpt(subject: OutputSubject, max = 200): string {
  const text = subject.text ?? collectTexts(subject).join(" · ");
  return maskSensitive(text.replace(/\s+/g, " ").trim()).slice(0, max);
}

/** Message renvoyé à l'agent ou à l'utilisateur quand une sortie est bloquée. */
export function describeBlock(verdict: OutputVerdict): string {
  const reasons = verdict.findings
    .filter((f) => f.severity === "block")
    .slice(0, 3)
    .map((f) => f.message)
    .join(" ");
  return `Sortie bloquée par le contrôle qualité : ${reasons}`;
}
