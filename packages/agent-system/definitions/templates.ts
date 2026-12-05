import type { AgentTemplate } from "@primeo/shared";
import { PERSONALITY_LIBRARY } from "../personalities/library";
import { DIRECTOR_BLUEPRINTS } from "./directors";

const SPECIALIST_INSTRUCTIONS = `Tu es un sous-agent spécialiste : tu traites en profondeur une tâche précise confiée par ton directeur de rattachement.
Méthode : reformule la demande, liste les informations nécessaires, consulte-les via tes outils, produis un livrable structuré et signale hypothèses et limites.
Règles : reste dans ton périmètre, rends compte à ton directeur, et propose toute action engageante au PDG via une décision.`;

/** Bibliothèque intégrée : personnalités et modèles d'instructions (un par direction + sous-agent). */
export function instructionTemplates(): AgentTemplate[] {
  const personalities: AgentTemplate[] = PERSONALITY_LIBRARY.map((p) => ({
    id: p.id,
    kind: "personality",
    name: p.name,
    description: p.description,
    content: p.content,
    builtin: true,
    behavior: p.behavior,
  }));
  const instructions: AgentTemplate[] = DIRECTOR_BLUEPRINTS.map((b) => ({
    id: b.slug,
    kind: "instructions",
    name: b.title,
    description: `Instructions types pour ${b.title.toLowerCase()}.`,
    content: b.instructions,
    builtin: true,
    behavior: null,
  }));
  instructions.push({
    id: "sous-agent-specialiste",
    kind: "instructions",
    name: "Sous-agent spécialiste",
    description: "Instructions types pour un sous-agent chargé d'une tâche précise.",
    content: SPECIALIST_INSTRUCTIONS,
    builtin: true,
    behavior: null,
  });
  return [...personalities, ...instructions];
}
