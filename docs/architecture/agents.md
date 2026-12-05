# Agents IA : modèle, API et interface

Un **agent** est un membre de l'équipe IA : un **directeur** (rattaché à une direction, sans supérieur)
ou un **sous-agent** (`specialist`, supervisé par un agent de la même direction).

## Modèle de données

| Besoin                      | Où                                                                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Identité, fonction          | `agents.display_name`, `title`, `slug` (unique), `kind`, `avatar_url`                                                                  |
| Personnalité, instructions  | `agents.personality` (≤ 4 000 car.), `system_instructions` (1–20 000 car.)                                                             |
| Responsabilités             | `agents.responsibilities` (≤ 30 lignes)                                                                                                |
| Niveau d'autonomie          | `agents.autonomy_level` : 1 autonome · 2 validation du PDG (défaut) · 3 décision humaine                                               |
| Statut                      | `agents.status` : `draft` → `active` ⇄ `paused` → `retired`                                                                            |
| Direction, hiérarchie       | `agents.department_id`, `supervisor_agent_id`                                                                                          |
| Modèle d'IA, budget         | `model_provider`, `model_name`, `monthly_budget_usd`, `max_delegation_depth`                                                           |
| Version de comportement     | `config_version` : incrémentée par la base quand instructions, personnalité, responsabilités, modèle, autonomie ou profondeur changent |
| Objectifs                   | `objectives` (`agent_id`, période, statut)                                                                                             |
| Outils autorisés            | `agent_permissions` (capacité, niveau, auteur, expiration, révocation) ↔ `capabilities`                                                |
| Invocation, outils, prompts | voir [agent-invocation.md](./agent-invocation.md)                                                                                      |
| Mémoire opérationnelle      | `agent_memories` — voir [agent-memory.md](./agent-memory.md)                                                                           |

### Règles garanties par la base (tests : `tests/integration/database/agents-model.test.ts`)

- un directeur n'a pas de superviseur ; un superviseur appartient à la **même direction** ;
- un agent **retiré** ne revient jamais : on en crée un nouveau ;
- seuls un **brouillon** ou un agent **retiré** se suppriment ; un agent qui a été actif se **retire**,
  pour conserver son historique ;
- une permission d'outil **révoquée est figée** (révoquer ≠ effacer) ; l'auteur de l'octroi est la
  personne connectée (`granted_by_user_id = auth.uid()`), non falsifiable ;
- chaque écriture est **auditée** (journal chaîné, voir [audit-trail.md](./audit-trail.md)).

### Droits

`agents.read` (lecture) et `agents.manage` (écriture), accordés au PDG ; `administrator` reçoit
`agents.read`. L'API **et** la base (RLS, droits de colonnes) appliquent les mêmes règles.
Missions, conversations et journal d'activité d'un agent restent réservés au PDG (RLS existante) : la
fiche affiche alors « Non disponible » plutôt qu'une page vide trompeuse.

## API interne (`/agents`)

| Route                                                            | Permission      | Rôle                                                              |
| ---------------------------------------------------------------- | --------------- | ----------------------------------------------------------------- |
| `GET /agents`                                                    | `agents.read`   | Liste + indicateurs clés (`agents_overview()`)                    |
| `POST /agents`                                                   | `agents.manage` | Création avec objectifs et outils (tout ou rien)                  |
| `GET/PATCH/DELETE /agents/:id`                                   | read / manage   | Fiche, modification, suppression (brouillon ou retiré, sinon 409) |
| `GET/POST /agents/:id/objectives`, `PATCH/DELETE …/:objectiveId` | read / manage   | Objectifs                                                         |
| `GET/POST /agents/:id/tools`, `DELETE …/:permissionId`           | read / manage   | Outils autorisés (doublon 409, révocation conservée)              |
| `GET /agents/capabilities`, `/agents/departments`                | `agents.read`   | Catalogues pour les formulaires                                   |
| `GET /agents/:id/missions`, `/conversations`, `/activity`        | `agents.read`   | Activité de l'agent                                               |
| `…/memory…`                                                      | read / manage   | Mémoire et compaction — voir [agent-memory.md](./agent-memory.md) |

Documentation complète et schémas : `docs/api/openapi.json` (générée, testée contre le code).

**Création atomique.** Le store crée l'agent en `draft`, ajoute objectifs et outils, puis l'active ; si
une étape échoue, le brouillon (supprimable) est retiré : aucun agent à moitié configuré ne subsiste.

## Interface

| Page              | Contenu                                                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/directors`      | Liste : KPI globaux, cartes (nom, fonction, statut, indicateurs, actions rapides pause/reprise), recherche insensible aux accents, filtres statut/type/direction, tri                                           |
| `/directors/[id]` | Fiche à onglets : vue d'ensemble, instructions & personnalité (modifiables), objectifs, outils, missions, conversations, activité, mémoire, paramètres (pause, retrait avec confirmation, limites, suppression) |
| `/directors/new`  | Assistant en 7 étapes : identité, personnalité, instructions (modèle à adapter), outils, objectifs, autonomie, récapitulatif modifiable                                                                         |

Les actions passent par des Server Actions (`services/agents/actions.ts`) qui appellent l'API avec le
jeton de la personne connectée ; le navigateur ne voit jamais ce jeton.

## Limites connues

- Les **missions, conversations et le journal** d'un agent ne sont lisibles que par le PDG (RLS).
- Pas encore de **sous-agents** dans l'interface de création (le modèle et l'API les gèrent).
- L'**exécution** des agents (appel des modèles, utilisation des outils) n'est pas dans ce périmètre.
