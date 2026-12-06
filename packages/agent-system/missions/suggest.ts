import type { AgentSuggestion, AgentSummary, MissionSuggestInput } from "@primeo/shared";

/**
 * Assistant de suggestion des directeurs pour une mission.
 *
 * Méthode volontairement simple et transparente (aucun appel à un modèle d'IA) : les mots de la mission
 * sont comparés à la fonction, aux responsabilités, à la direction et à la personnalité de chaque
 * agent actif. Chaque suggestion indique pourquoi elle est faite ; le PDG décide.
 */

const STOP_WORDS = new Set(
  (
    "le la les un une des du de d l et ou à a au aux en dans sur sous par pour avec sans ce cet cette ces " +
    "mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs qui que quoi dont où est sont être " +
    "avoir fait faire plus moins très tout tous toute toutes comme afin ainsi alors aussi car donc mais " +
    "nous vous ils elles il elle je tu on ne pas se si the and for with"
  ).split(" "),
);

/** Thèmes proches : un mot du thème dans la mission rapproche d'un autre mot du même thème dans le profil. */
const THEMES: Record<string, readonly string[]> = {
  finance: [
    "financ",
    "budget",
    "tresor",
    "comptab",
    "cout",
    "depens",
    "factur",
    "marge",
    "rentab",
    "cash",
    "prix",
  ],
  marketing: [
    "market",
    "campagn",
    "marque",
    "brand",
    "communic",
    "publicit",
    "social",
    "contenu",
    "seo",
    "audience",
  ],
  commercial: [
    "vente",
    "vendre",
    "client",
    "prospect",
    "commerc",
    "contrat",
    "devis",
    "pipeline",
    "negoci",
  ],
  juridique: ["jurid", "droit", "contrat", "conform", "legal", "reglement", "rgpd", "licen"],
  technique: [
    "techni",
    "logiciel",
    "develop",
    "applic",
    "infrastr",
    "securit",
    "donnee",
    "data",
    "api",
    "code",
  ],
  rh: ["recrut", "talent", "salari", "equipe", "paie", "formation", "embauch", "ressources"],
  operations: [
    "operat",
    "process",
    "logisti",
    "product",
    "qualit",
    "fournisseur",
    "livraison",
    "planning",
  ],
  strategie: [
    "strateg",
    "croissance",
    "vision",
    "marche",
    "concurr",
    "innovation",
    "partenar",
    "developpement",
  ],
};

function normalize(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Mots significatifs d'un texte, ramenés à une racine commune (pluriels et fins courantes retirés). */
export function keywordStems(text: string | null | undefined): string[] {
  const stems = new Set<string>();
  for (const raw of normalize(text).split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP_WORDS.has(raw)) continue;
    const word = raw.replace(
      /(ements?|ations?|ments?|tions?|eurs?|euses?|ales?|ale|aux|es|s|x)$/,
      "",
    );
    stems.add((word.length >= 3 ? word : raw).slice(0, 6));
  }
  return [...stems];
}

function themesOf(stems: readonly string[]): Set<string> {
  const found = new Set<string>();
  for (const [theme, roots] of Object.entries(THEMES)) {
    if (
      stems.some((stem) =>
        roots.some((root) => root.startsWith(stem) || stem.startsWith(root.slice(0, 6))),
      )
    )
      found.add(theme);
  }
  return found;
}

interface Field {
  label: string;
  text: string | null;
  weight: number;
}

export type SuggestableAgent = Pick<
  AgentSummary,
  "id" | "displayName" | "title" | "departmentName" | "responsibilities" | "personality" | "status"
>;

export const MAX_SUGGESTIONS = 4;

/** Directeurs les plus pertinents pour la mission, du plus au moins pertinent (4 au plus). */
export function suggestAgentsForMission(
  mission: MissionSuggestInput,
  agents: readonly SuggestableAgent[],
): AgentSuggestion[] {
  const missionText = [mission.title, mission.description, mission.objective, mission.deliverable]
    .filter(Boolean)
    .join(" ");
  const missionStems = keywordStems(missionText);
  if (missionStems.length === 0) return [];
  const missionThemes = themesOf(missionStems);

  const scored = agents
    .filter((agent) => agent.status === "active")
    .map((agent) => {
      const fields: Field[] = [
        { label: "Fonction", text: agent.title, weight: 4 },
        { label: "Direction", text: agent.departmentName ?? "", weight: 3 },
        ...agent.responsibilities.map((text) => ({ label: "Responsabilité", text, weight: 2 })),
        { label: "Profil", text: agent.personality, weight: 1 },
      ];
      let score = 0;
      const reasons: string[] = [];
      const matchedWords = new Set<string>();
      const profileStems: string[] = [];
      for (const field of fields) {
        const stems = keywordStems(field.text);
        profileStems.push(...stems);
        const hits = stems.filter((stem) => missionStems.includes(stem));
        if (hits.length === 0) continue;
        score += field.weight * hits.length;
        const words = hits.filter((hit) => !matchedWords.has(hit));
        words.forEach((hit) => matchedWords.add(hit));
        if (words.length > 0 || field.label === "Responsabilité")
          reasons.push(
            field.label === "Responsabilité"
              ? `Responsabilité : ${field.text}`
              : `${field.label} : ${field.text}`,
          );
      }
      const shared = [...themesOf(profileStems)].filter((theme) => missionThemes.has(theme));
      if (shared.length > 0) {
        score += shared.length * 3;
        reasons.push(`Domaine : ${shared.join(", ")}`);
      }
      return { agent, score, reasons: [...new Set(reasons)].slice(0, 3) };
    })
    .filter((entry) => entry.score > 0)
    .sort(
      (a, b) => b.score - a.score || a.agent.displayName.localeCompare(b.agent.displayName, "fr"),
    )
    .slice(0, MAX_SUGGESTIONS);

  const best = scored[0]?.score ?? 1;
  return scored.map((entry, index) => ({
    agentId: entry.agent.id,
    displayName: entry.agent.displayName,
    title: entry.agent.title,
    departmentName: entry.agent.departmentName,
    score: Math.max(1, Math.round((entry.score / best) * 100)),
    reasons: entry.reasons,
    suggestedRole: index === 0 ? "lead" : "contributor",
  }));
}
