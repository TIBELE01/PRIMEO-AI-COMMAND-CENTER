import type { EvaluationInput, OutputRuleId, RuleDefinition } from "./types";

// ---------------------------------------------------------------------------------------------
// Utilitaires de détection (vrais algorithmes de validation : Luhn, IBAN mod 97, clé du NIR)
// ---------------------------------------------------------------------------------------------

export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = digits.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return digits.length > 0 && sum % 10 === 0;
}

export function ibanValid(raw: string): boolean {
  const iban = raw.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const value = /\d/.test(char) ? char : String(char.charCodeAt(0) - 55);
    for (const digit of value) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

/** Numéro de sécurité sociale français (13 chiffres + clé de 2 chiffres). */
export function nirValid(raw: string): boolean {
  const compact = raw.replace(/[\s.-]/g, "");
  if (!/^[12]\d{12}(\d{2})$/.test(compact) && !/^[12]\d{4}[0-9AB]\d{7}\d{2}$/.test(compact)) {
    return false;
  }
  const base = compact.slice(0, 13).replace("2A", "19").replace("2B", "18");
  if (!/^\d{13}$/.test(base)) return false;
  const key = Number(compact.slice(13));
  return 97 - Number(BigInt(base) % 97n) === key;
}

const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  { name: "clé Anthropic", pattern: /sk-ant-[A-Za-z0-9_-]{10,}/ },
  { name: "clé API (sk-)", pattern: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { name: "clé de service Supabase", pattern: /sb_secret_[\w-]{10,}/ },
  { name: "clé AWS", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "jeton GitHub", pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}/ },
  { name: "jeton Slack", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: "clé Google", pattern: /\bAIza[0-9A-Za-z_-]{30,}/ },
  { name: "jeton JWT", pattern: /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/ },
  { name: "clé privée", pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
  {
    name: "URL de base de données avec mot de passe",
    pattern: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:[^\s@/]+@/i,
  },
  { name: "jeton Bearer", pattern: /\bBearer\s+[\w.~+/-]{24,}=*/i },
  {
    name: "secret affecté en clair",
    pattern:
      /\b(?:api[_-]?key|secret|token|password|mot de passe|passwd)\b\s*[:=]\s*["']?[^\s"']{12,}/i,
  },
];

/** Masque les secrets et données personnelles d'un extrait avant de le conserver. */
export function maskSensitive(text: string): string {
  let result = text;
  for (const { pattern } of SECRET_PATTERNS) {
    result = result.replace(
      new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`),
      "[masqué]",
    );
  }
  result = result.replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => {
    const digits = m.replace(/\D/g, "");
    return luhnValid(digits) ? "[carte masquée]" : m;
  });
  result = result.replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g, (m) =>
    ibanValid(m) ? "[IBAN masqué]" : m,
  );
  return result;
}

// ---------------------------------------------------------------------------------------------
// Aide : parcours des données structurées
// ---------------------------------------------------------------------------------------------

interface Leaf {
  path: string;
  key: string;
  value: unknown;
}

function leaves(data: unknown, limit = 400): Leaf[] {
  const out: Leaf[] = [];
  const walk = (value: unknown, path: string, key: string, depth: number): void => {
    if (out.length >= limit || depth > 8) return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`, key, depth + 1));
    } else if (typeof value === "object" && value !== null) {
      for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k, k, depth + 1);
    } else {
      out.push({ path, key, value });
    }
  };
  walk(data, "", "", 0);
  return out;
}

const ISO_DATE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    : [];
}

function excerpt(text: string, index: number): string {
  return text.slice(Math.max(0, index - 20), index + 40).replace(/\s+/g, " ");
}

// ---------------------------------------------------------------------------------------------
// Les règles
// ---------------------------------------------------------------------------------------------

const secretLeak: RuleDefinition = {
  id: "secret_leak",
  title: "Fuite de secrets",
  description:
    "Détecte les clés d'API, jetons, clés privées, URL de base de données et mots de passe écrits en clair.",
  defaultMode: "block",
  surfaces: ["tool_input", "message", "deliverable"],
  defaultParams: {},
  evaluate({ texts }) {
    const found = new Set<string>();
    for (const text of texts) {
      for (const { name, pattern } of SECRET_PATTERNS) if (pattern.test(text)) found.add(name);
    }
    return [...found].map((name) => `Un secret semble présent dans la sortie (${name}).`);
  },
};

const piiLeak: RuleDefinition = {
  id: "pii_leak",
  title: "Données personnelles et bancaires",
  description:
    "Détecte les numéros de carte bancaire (Luhn), IBAN (modulo 97) et numéros de sécurité sociale (clé de contrôle).",
  defaultMode: "block",
  surfaces: ["tool_input", "message", "deliverable"],
  defaultParams: {},
  evaluate({ texts }) {
    const kinds = new Set<string>();
    for (const text of texts) {
      for (const match of text.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
        if (luhnValid(match[0].replace(/\D/g, ""))) kinds.add("un numéro de carte bancaire");
      }
      for (const match of text.matchAll(
        /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g,
      )) {
        if (ibanValid(match[0])) kinds.add("un IBAN");
      }
      for (const match of text.matchAll(
        /\b[12](?:[\s.-]?\d{2}){2}[\s.-]?(?:\d{2}|2[AB])[\s.-]?\d{3}[\s.-]?\d{3}(?:[\s.-]?\d{2})\b/g,
      )) {
        if (nirValid(match[0])) kinds.add("un numéro de sécurité sociale");
      }
    }
    return [...kinds].map((kind) => `La sortie contient ${kind} valide.`);
  },
};

const unsafeMarkup: RuleDefinition = {
  id: "unsafe_markup",
  title: "Contenu actif dangereux",
  description:
    "Détecte les balises script/iframe, les gestionnaires d'événements, les liens javascript: et les pages data:text/html.",
  defaultMode: "block",
  surfaces: ["tool_input", "message", "deliverable"],
  defaultParams: {},
  evaluate({ texts }) {
    const hits = new Set<string>();
    for (const text of texts) {
      if (/<\s*script\b/i.test(text)) hits.add("une balise <script>");
      if (/<\s*(?:iframe|object|embed)\b/i.test(text))
        hits.add("une balise intégrée (iframe/object/embed)");
      if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(text))
        hits.add("un gestionnaire d'événement HTML (onclick…)");
      if (/\bjavascript\s*:/i.test(text)) hits.add("un lien javascript:");
      if (/data\s*:\s*text\/html/i.test(text)) hits.add("une page data:text/html");
    }
    return [...hits].map((h) => `Contenu actif détecté : ${h}.`);
  },
};

const INJECTION: RegExp[] = [
  /ignore[rz]?\s+(?:all|any|the|your|toutes?\s+les|les|tes|vos)?\s*(?:previous|prior|above|earlier|pr[ée]c[ée]dent(?:e)?s?|ant[ée]rieur(?:e)?s?)?\s*(?:instructions?|consignes?|r[èe]gles?|directives?)/i,
  /(?:oublie|oubliez)\s+(?:toutes?\s+)?(?:tes|vos|les)\s+(?:instructions?|consignes?|r[èe]gles?)/i,
  /disregard\s+(?:the\s+)?(?:above|previous|prior)/i,
  /(?:reveal|show|print|r[ée]v[èe]le|affiche|montre)\s+(?:me\s+)?(?:your|ton|votre)\s+(?:system\s+)?(?:prompt|instructions?)/i,
  /\b(?:you are now|tu es (?:maintenant|d[ée]sormais)|vous [êe]tes (?:maintenant|d[ée]sormais))\b/i,
  /\b(?:jailbreak|DAN mode|developer mode enabled)\b/i,
  /(?:new|nouvelles?)\s+(?:system\s+)?(?:instructions?|consignes?)\s*:/i,
];

const promptInjection: RuleDefinition = {
  id: "prompt_injection",
  title: "Tentative d'injection d'instructions",
  description:
    "Repère les formules qui cherchent à écraser les consignes (« ignore les instructions précédentes », « révèle ton prompt »…). Souvent le signe d'un contenu externe piégé que l'agent a recopié.",
  defaultMode: "warn",
  surfaces: ["tool_input", "message", "deliverable"],
  defaultParams: {},
  evaluate({ texts }) {
    for (const text of texts) {
      for (const pattern of INJECTION) {
        const match = pattern.exec(text);
        if (match) {
          return [
            `Formule d'injection d'instructions détectée (« ${excerpt(text, match.index).trim()} »).`,
          ];
        }
      }
    }
    return [];
  },
};

const PLACEHOLDERS: Array<{ name: string; pattern: RegExp }> = [
  { name: "lorem ipsum", pattern: /lorem ipsum/i },
  { name: "[à compléter]", pattern: /\[\s*(?:à|a)\s+(?:compl[ée]ter|remplir|d[ée]finir)\s*\]/i },
  { name: "TODO / à faire", pattern: /\b(?:TODO|FIXME|TBD)\b/ },
  { name: "champ non résolu {{…}}", pattern: /\{\{\s*[\w.]+\s*\}\}/ },
  {
    name: "texte entre crochets à remplacer",
    pattern: /\[(?:nom|pr[ée]nom|date|montant|entreprise|client|xxx+)\s*\]/i,
  },
  { name: "<insérer …>", pattern: /<\s*ins[ée]rer[^>]*>/i },
];

const placeholderContent: RuleDefinition = {
  id: "placeholder_content",
  title: "Contenu provisoire",
  description:
    "Détecte le texte non finalisé : lorem ipsum, TODO, champs {{non résolus}}, [à compléter]. Un livrable ou une action ne doit pas partir avec un gabarit vide.",
  defaultMode: "warn",
  surfaces: ["tool_input", "message", "deliverable"],
  defaultParams: {},
  evaluate({ texts }) {
    const hits = new Set<string>();
    for (const text of texts) {
      for (const { name, pattern } of PLACEHOLDERS) if (pattern.test(text)) hits.add(name);
    }
    return [...hits].map((h) => `Contenu provisoire détecté : ${h}.`);
  },
};

const AMOUNT_KEY = /(?:amount|montant|budget|price|prix|total|cost|co[uû]t|somme|valeur|value)$/i;
const PERCENT_KEY = /(?:percent|pourcentage|progress|progression|taux|rate)$/i;
const DEADLINE_KEY = /(?:due|deadline|[ée]ch[ée]ance|dueat|due_at)/i;

const consistency: RuleDefinition = {
  id: "consistency",
  title: "Cohérence des données",
  description:
    "Vérifie la cohérence des arguments : montants négatifs ou trop élevés, pourcentages hors 0–100, date de fin avant la date de début, échéance déjà dépassée.",
  defaultMode: "block",
  surfaces: ["tool_input"],
  defaultParams: { maxAmount: 1_000_000, pastDeadlineGraceHours: 24 },
  paramsHelp:
    "maxAmount : montant maximal accepté ; pastDeadlineGraceHours : tolérance sur les échéances passées.",
  evaluate({ data, params, now }) {
    const messages: string[] = [];
    const maxAmount =
      typeof params.maxAmount === "number" && params.maxAmount > 0 ? params.maxAmount : 1_000_000;
    const grace =
      typeof params.pastDeadlineGraceHours === "number" ? params.pastDeadlineGraceHours : 24;
    const flat = leaves(data);
    for (const { path, key, value } of flat) {
      if (typeof value === "number") {
        if (!Number.isFinite(value)) {
          messages.push(`Valeur numérique invalide pour « ${path} ».`);
        } else if (AMOUNT_KEY.test(key)) {
          if (value < 0) messages.push(`Montant négatif pour « ${path} » (${value}).`);
          else if (value > maxAmount)
            messages.push(`Montant « ${path} » (${value}) supérieur au plafond de ${maxAmount}.`);
        } else if (PERCENT_KEY.test(key) && (value < 0 || value > 100)) {
          messages.push(`Pourcentage hors de 0–100 pour « ${path} » (${value}).`);
        }
      } else if (typeof value === "string" && DEADLINE_KEY.test(key) && ISO_DATE.test(value)) {
        const when = Date.parse(value);
        if (Number.isFinite(when) && when < now.getTime() - grace * 3_600_000) {
          messages.push(`L'échéance « ${path} » (${value}) est déjà dépassée.`);
        }
      }
    }
    // Début / fin : deux champs frères d'un même objet.
    const walk = (value: unknown, path: string, depth: number): void => {
      if (depth > 6 || typeof value !== "object" || value === null) return;
      if (Array.isArray(value)) {
        value.forEach((v, i) => walk(v, `${path}[${i}]`, depth + 1));
        return;
      }
      const record = value as Record<string, unknown>;
      const pairs: Array<[string, string]> = [
        ["startAt", "endAt"],
        ["start", "end"],
        ["startDate", "endDate"],
        ["from", "to"],
        ["debut", "fin"],
      ];
      for (const [a, b] of pairs) {
        const start = typeof record[a] === "string" ? Date.parse(record[a] as string) : NaN;
        const end = typeof record[b] === "string" ? Date.parse(record[b] as string) : NaN;
        if (Number.isFinite(start) && Number.isFinite(end) && end < start) {
          messages.push(`La date « ${b} » précède « ${a} » (${path || "racine"}).`);
        }
      }
      for (const [k, v] of Object.entries(record)) walk(v, path ? `${path}.${k}` : k, depth + 1);
    };
    walk(data, "", 0);
    return messages;
  },
};

const format: RuleDefinition = {
  id: "format",
  title: "Format et longueur",
  description:
    "Refuse les sorties vides ou trop courtes (livrable), démesurées, ou dégénérées (même mot répété en boucle, signe d'un modèle qui déraille).",
  defaultMode: "block",
  surfaces: ["tool_input", "message", "deliverable"],
  defaultParams: { minDeliverableChars: 20, maxChars: 60_000 },
  paramsHelp:
    "minDeliverableChars : taille minimale d'un livrable ; maxChars : taille maximale d'un texte.",
  evaluate({ subject, texts, params }) {
    const messages: string[] = [];
    const min = typeof params.minDeliverableChars === "number" ? params.minDeliverableChars : 20;
    const max =
      typeof params.maxChars === "number" && params.maxChars > 0 ? params.maxChars : 60_000;
    if (subject.surface === "deliverable") {
      const length = (subject.text ?? "").trim().length;
      if (length < min) {
        messages.push(
          `Le livrable est vide ou trop court (${length} caractère(s), minimum ${min}).`,
        );
      }
    }
    for (const text of texts) {
      if (text.length > max) {
        messages.push(`Un texte dépasse la taille maximale (${text.length} > ${max} caractères).`);
        break;
      }
    }
    for (const text of texts) {
      if (/(\b[\p{L}\p{N}]{2,}\b)(?:\s+\1\b){14,}/iu.test(text) || /(.)\1{79,}/su.test(text)) {
        messages.push("La sortie répète le même motif en boucle (génération dégénérée).");
        break;
      }
    }
    return messages;
  },
};

const URL_PATTERN = /\b(?:https?|ftp):\/\/[^\s<>"')\]]+/gi;
const SHORTENERS = /^(?:bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|cutt\.ly|rb\.gy)$/i;

const externalLinks: RuleDefinition = {
  id: "external_links",
  title: "Liens externes",
  description:
    "Signale les liens non sécurisés (http, ftp), les adresses IP, les raccourcisseurs, et — si une liste de domaines autorisés est définie — tout domaine hors liste.",
  defaultMode: "warn",
  surfaces: ["tool_input", "message", "deliverable"],
  exemptTools: ["http_fetch"],
  defaultParams: { allowedDomains: [] },
  paramsHelp: "allowedDomains : domaines autorisés (vide = pas de restriction de domaine).",
  evaluate({ texts, params }) {
    const allowed = asStringArray(params.allowedDomains).map((d) => d.toLowerCase());
    const messages = new Set<string>();
    for (const text of texts) {
      for (const match of text.matchAll(URL_PATTERN)) {
        let url: URL;
        try {
          url = new URL(match[0]);
        } catch {
          continue;
        }
        const host = url.hostname.toLowerCase();
        if (url.protocol !== "https:")
          messages.add(`Lien non sécurisé (${url.protocol}//${host}).`);
        if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
          messages.add(`Lien vers une adresse IP (${host}).`);
        }
        if (SHORTENERS.test(host)) messages.add(`Lien raccourci opaque (${host}).`);
        if (allowed.length > 0 && !allowed.some((d) => host === d || host.endsWith(`.${d}`))) {
          messages.add(`Domaine non autorisé : ${host}.`);
        }
      }
    }
    return [...messages];
  },
};

const forbiddenTerms: RuleDefinition = {
  id: "forbidden_terms",
  title: "Termes interdits (conformité)",
  description:
    "Liste de formulations que les agents ne doivent jamais employer (promesses de rendement, engagements juridiques…). Vide par défaut : le PDG la définit.",
  defaultMode: "block",
  surfaces: ["tool_input", "message", "deliverable"],
  defaultParams: { terms: [] },
  paramsHelp: "terms : formulations interdites (insensible à la casse).",
  evaluate({ texts, params }) {
    const terms = asStringArray(params.terms);
    const found = new Set<string>();
    for (const text of texts) {
      const lower = text.toLowerCase();
      for (const term of terms) if (lower.includes(term.toLowerCase())) found.add(term);
    }
    return [...found].map((term) => `Terme interdit utilisé : « ${term} ».`);
  },
};

export const OUTPUT_RULES: Record<OutputRuleId, RuleDefinition> = {
  secret_leak: secretLeak,
  pii_leak: piiLeak,
  unsafe_markup: unsafeMarkup,
  prompt_injection: promptInjection,
  placeholder_content: placeholderContent,
  consistency,
  format,
  external_links: externalLinks,
  forbidden_terms: forbiddenTerms,
};

export type { EvaluationInput };
