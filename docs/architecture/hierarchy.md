# Hiérarchie : PDG → Directeur Général → directeurs → sous-agents

Les missions descendent la chaîne de commandement niveau par niveau ; les résultats remontent par le même chemin. Les règles sont portées **par la base de données** (déclencheurs et fonctions SQL), pas par l'interface ni par le modèle : aucun outil, aucune requête ne peut les contourner.

Migration : `20261127004100_subagents_hierarchy.sql`. Code : `packages/agent-system/tools/hierarchy-tools.ts`, `packages/integrations/supabase/agent-runtime.ts` (méthodes du magasin), `packages/shared/schemas/hierarchy.ts`.

## Modèle

- **Sous-agent** = `agents.kind = 'specialist'` dont `supervisor_agent_id` est un **directeur** (vérifié par `agents_check_rules`). Il porte un nom, une fonction précise (`title`), des instructions simplifiées (`system_instructions`) et un statut.
- **Directeur Général** = le directeur actif de la direction `direction-generale` (`private.general_director()`).
- **Niveau de mission** (`missions.level`) : 1 stratégique (PDG → DG), 2 direction (DG → directeur), 3 opérationnelle (directeur → sous-agent). `NULL` = mission « libre » historique, non contrainte.
- **Disponibilité** (dérivée, jamais saisie) : _Disponible_, _En cours de tâche_ (missions ouvertes), _Indisponible_ (agent non actif).

## Flux

| Niveau | Qui crée     | Qui reçoit                                            | Contrôle                              |
| ------ | ------------ | ----------------------------------------------------- | ------------------------------------- |
| 1      | le PDG       | le Directeur Général uniquement (s'il existe)         | `mission_assignments_hierarchy_check` |
| 2      | le DG        | un directeur de département (≠ DG)                    | idem                                  |
| 3      | un directeur | **ses propres** sous-agents (`supervisor = créateur`) | idem                                  |
| 4      | —            | le sous-agent exécute et remet son résultat           | `mission_submit_result`               |

1. Le PDG crée une mission : `mission_create` la met au niveau 1 et un travail « orchestrate » réveille le DG.
2. Le DG appelle `list_subordinates` puis `delegate_mission` (`mission_delegate`) : sous-missions de niveau 2 pour les directeurs.
3. Chaque directeur fait de même vers ses sous-agents (niveau 3). Un directeur qui tente d'assigner à l'agent d'un autre est refusé par la base.
4. Le sous-agent exécute et appelle `submit_mission_result` : la mission passe « à valider » et son créateur (le directeur) est réveillé.
5. Le directeur valide (`review_mission_result` `approve`) ou renvoie avec une note (`revise`). Quand toutes les sous-missions sont validées, il est relancé pour **consolider** et remet son résultat au DG ; même mécanique entre DG et directeurs.
6. Le résultat consolidé du DG suit le circuit de validation existant du PDG (livrable, notification « Rapport final du Directeur Général »).

L'avancement d'une mission parente est la part de ses sous-missions terminées (`private.mission_rollup`, plafonné à 95 % tant que le résultat n'est pas remis). Les travaux de la file utilisent des clés d'idempotence (`hier:run:`, `hier:review:`, `hier:revise:`, `hier:consolidate:`) : un rejeu ne crée jamais de doublon.

## Outils des agents

| Outil                   | Capacité                 | Qui                     |
| ----------------------- | ------------------------ | ----------------------- |
| `list_subordinates`     | `hierarchy.subordinates` | directeurs              |
| `delegate_mission`      | `hierarchy.delegate`     | directeurs              |
| `review_mission_result` | `hierarchy.review`       | directeurs              |
| `submit_mission_result` | `hierarchy.report`       | directeurs, sous-agents |
| `get_mission_report`    | `hierarchy.inspect`      | directeurs, sous-agents |

Ces capacités sont accordées automatiquement (déclencheur `agents_grant_hierarchy`) à tout nouvel agent et aux agents existants. `delegate_mission` a une simulation (dry-run) qui refuse tout destinataire hors équipe avant même d'écrire.

## API et interface

- `GET /organization/chart` (`agents.read`) : organigramme à plat (DG, directeurs, sous-agents, disponibilité, charge).
- `GET /agents/:id/tasks` (`agents.read`) : tâches en cours, historique et résultats d'un agent.
- `GET /missions/:id/tree` (`missions.read`) : la mission et ses sous-missions.
- Page **Organigramme** (`/organization`) ; onglet **Mon Équipe** sur la fiche d'un directeur (liste des sous-agents, tâches, ajout d'un sous-agent rattaché au directeur et à sa direction).
- Le formulaire « Nouvelle mission » ne propose que le Directeur Général quand il existe.

## Limites connues (à lire)

- Les missions **libres** (niveau `NULL`) ne sont pas contraintes : missions multi-directeurs lancées par le PDG (`agent_create_team_mission`), modèles, récurrences, et l'ancien outil `create_task`. La règle « le DG seul au niveau 1 » ne s'applique **que s'il existe un Directeur Général actif** ; sans DG, le niveau 1 reste libre.
- La cascade a été validée en base (tests SQL) et avec des outils simulés. **Elle n'a jamais été exécutée avec un vrai modèle** : le comportement réel du DG et des directeurs (bonne découpe, bons appels d'outils) reste à observer dès que le crédit du fournisseur est disponible.
- Le résumé de livrable d'un sous-agent est borné (1000 caractères) ; le détail va dans `result` (JSON).
