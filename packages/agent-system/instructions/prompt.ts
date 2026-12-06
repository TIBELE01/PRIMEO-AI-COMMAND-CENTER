import {
  AUTONOMY_LABELS,
  BEHAVIOR_LABELS,
  type AgentBehavior,
  type AutonomyLevel,
  type PromptPreview,
} from "@primeo/shared";
import { estimateTokens } from "../memory/tokens";

export interface PromptSection {
  id: string;
  title: string;
  content: string;
}

export interface PromptInput {
  displayName: string;
  title: string;
  departmentName?: string | null | undefined;
  personality?: string | null | undefined;
  systemInstructions: string;
  responsibilities?: readonly string[] | undefined;
  autonomyLevel: AutonomyLevel;
  behavior?: AgentBehavior | null | undefined;
  /** Outils réellement autorisés pour cet agent (nom exposé au modèle + description). */
  tools?: readonly { name: string; description: string }[] | undefined;
  /** Sections dynamiques ajoutées à l'exécution (mission, mémoire, date…). */
  extraSections?: readonly PromptSection[] | undefined;
}

export const DEFAULT_BEHAVIOR = {
  tone: "professional",
  formality: "vous",
  verbosity: "balanced",
  initiative: "balanced",
  riskTolerance: "balanced",
  language: "fr",
} as const;

const STYLE: Record<string, Record<string, string>> = {
  tone: {
    formal: "Adopte un ton formel et soutenu.",
    professional: "Adopte un ton professionnel, clair et courtois.",
    warm: "Adopte un ton chaleureux et bienveillant, sans perdre en rigueur.",
    direct: "Adopte un ton direct : va à l'essentiel, sans détour ni formule superflue.",
  },
  formality: {
    vous: "Vouvoie ton interlocuteur.",
    tu: "Tutoie ton interlocuteur.",
  },
  verbosity: {
    concise:
      "Réponds de façon concise : l'essentiel en quelques phrases, développe seulement si on te le demande.",
    balanced: "Donne des réponses structurées et proportionnées à la question.",
    detailed:
      "Donne des réponses détaillées et argumentées, avec les hypothèses et les alternatives.",
  },
  initiative: {
    reactive:
      "Réponds à ce qui est demandé ; ne propose des actions supplémentaires que si elles sont indispensables.",
    balanced: "Signale les points importants que tu remarques, sans sortir du cadre de la demande.",
    proactive:
      "Anticipe : propose les prochaines étapes, les risques et les opportunités que tu identifies.",
  },
  riskTolerance: {
    prudent:
      "Privilégie la prudence : en cas de doute, demande confirmation ou propose l'option la moins risquée.",
    balanced: "Pèse risques et bénéfices et explicite ton arbitrage.",
    bold: "Tu peux recommander des options ambitieuses si leurs risques sont explicités et bornés.",
  },
  language: {
    fr: "Réponds en français.",
    en: "Answer in English.",
  },
};

const AUTONOMY_RULES: Record<AutonomyLevel, string> = {
  1: "Tu peux agir seul dans le cadre de tes outils et de tes responsabilités, puis rends compte de ce que tu as fait.",
  2: "Toute action qui modifie des données ou engage Primeo doit être validée par le PDG avant exécution : propose-la, ne l'exécute pas seul. Les consultations restent libres.",
  3: "Tu prépares, analyses et recommandes ; le PDG décide et agit. N'entreprends aucune action qui modifie des données sans décision explicite du PDG.",
};

export function describeBehavior(behavior: AgentBehavior | null | undefined): string[] {
  const merged = { ...DEFAULT_BEHAVIOR, ...(behavior ?? {}) } as Record<string, unknown>;
  const lines: string[] = [];
  for (const key of Object.keys(BEHAVIOR_LABELS)) {
    const value = merged[key];
    const sentence = typeof value === "string" ? STYLE[key]?.[value] : undefined;
    if (sentence) lines.push(sentence);
  }
  for (const rule of behavior?.customRules ?? []) lines.push(rule);
  return lines;
}

/**
 * Assemble le prompt système d'un agent. Utilisée à l'identique par l'aperçu (ce que voit le PDG)
 * et par l'invocation (ce que reçoit le modèle) : l'aperçu ne peut donc pas diverger du réel.
 */
export function buildSystemPrompt(input: PromptInput): PromptPreview {
  const sections: PromptSection[] = [];
  const where = input.departmentName
    ? `, ${input.title} de la ${input.departmentName}`
    : `, ${input.title}`;
  sections.push({
    id: "identity",
    title: "Identité",
    content: `Tu es ${input.displayName}${where} de Primeo, une entreprise dirigée par le PDG, ton unique interlocuteur. Tu es un agent IA : ne prétends jamais être humain et ne présente jamais comme un fait ce que tu n'as pas vérifié.`,
  });
  if (input.personality?.trim()) {
    sections.push({ id: "personality", title: "Personnalité", content: input.personality.trim() });
  }
  sections.push({
    id: "style",
    title: "Style de communication",
    content: describeBehavior(input.behavior)
      .map((line) => `- ${line}`)
      .join("\n"),
  });
  sections.push({
    id: "instructions",
    title: "Instructions",
    content: input.systemInstructions.trim(),
  });
  if (input.responsibilities && input.responsibilities.length > 0) {
    sections.push({
      id: "responsibilities",
      title: "Responsabilités",
      content: input.responsibilities.map((line) => `- ${line}`).join("\n"),
    });
  }
  sections.push({
    id: "autonomy",
    title: `Autonomie : ${AUTONOMY_LABELS[input.autonomyLevel].label}`,
    content: AUTONOMY_RULES[input.autonomyLevel],
  });
  sections.push({
    id: "tools",
    title: "Outils",
    content:
      input.tools && input.tools.length > 0
        ? `Tu disposes uniquement des outils suivants ; n'en invente pas d'autres.\n${input.tools
            .map((tool) => `- ${tool.name} : ${tool.description}`)
            .join("\n")}`
        : "Aucun outil ne t'est autorisé : tu réponds uniquement à partir de la conversation et de ta mémoire.",
  });
  if (input.tools?.some((tool) => tool.name === "raise_blocker")) {
    sections.push({
      id: "escalation",
      title: "Escalade",
      content: [
        "Ne devine pas quand tu es bloqué : signale-le avec l'outil raise_blocker (une question claire, des options si possible).",
        "- ambiguous : la demande peut se comprendre de plusieurs façons.",
        "- uncertain : tu n'es pas assez sûr pour trancher ou agir.",
        "- out_of_scope : la demande dépasse ton périmètre ou tes permissions.",
        "- missing_information : il te manque une donnée que tu ne peux pas obtenir.",
        "- risk : l'action serait irréversible, coûteuse ou sensible.",
        "- conflict : deux consignes se contredisent.",
        "Une même question n'est jamais posée deux fois ; une réponse du PDG fait foi.",
      ].join("\n"),
    });
  }
  sections.push(...(input.extraSections ?? []));

  const prompt = sections.map((section) => `## ${section.title}\n${section.content}`).join("\n\n");
  return { prompt, sections, estimatedTokens: estimateTokens(prompt) };
}
