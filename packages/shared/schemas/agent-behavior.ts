import { z } from "zod";

// ---------------------------------------------------------------------------
// Comportement fin (P28)
// ---------------------------------------------------------------------------
export const TONES = ["formal", "professional", "warm", "direct"] as const;
export const FORMALITIES = ["vous", "tu"] as const;
export const VERBOSITIES = ["concise", "balanced", "detailed"] as const;
export const INITIATIVES = ["reactive", "balanced", "proactive"] as const;
export const RISK_TOLERANCES = ["prudent", "balanced", "bold"] as const;
export const LANGUAGES = ["fr", "en"] as const;

export const BEHAVIOR_LABELS = {
  tone: {
    label: "Ton",
    options: {
      formal: "Formel",
      professional: "Professionnel",
      warm: "Chaleureux",
      direct: "Direct",
    },
  },
  formality: { label: "Adresse", options: { vous: "Vouvoiement", tu: "Tutoiement" } },
  verbosity: {
    label: "Longueur des réponses",
    options: { concise: "Concises", balanced: "Équilibrées", detailed: "Détaillées" },
  },
  initiative: {
    label: "Initiative",
    options: { reactive: "Réactif", balanced: "Équilibré", proactive: "Proactif" },
  },
  riskTolerance: {
    label: "Prise de risque",
    options: { prudent: "Prudent", balanced: "Mesuré", bold: "Audacieux" },
  },
  language: { label: "Langue", options: { fr: "Français", en: "Anglais" } },
} as const;

export const agentBehaviorSchema = z
  .object({
    tone: z.enum(TONES),
    formality: z.enum(FORMALITIES),
    verbosity: z.enum(VERBOSITIES),
    initiative: z.enum(INITIATIVES),
    riskTolerance: z.enum(RISK_TOLERANCES),
    language: z.enum(LANGUAGES),
    customRules: z.array(z.string().trim().min(1).max(300)).max(10),
  })
  .partial()
  .meta({ id: "AgentBehavior" });
export type AgentBehavior = z.infer<typeof agentBehaviorSchema>;
