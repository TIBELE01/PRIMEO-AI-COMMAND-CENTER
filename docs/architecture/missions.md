# Missions — cycle de vie, interfaces et journalisation

Les missions sont le fil conducteur du centre de commande : le PDG confie un objectif à un ou plusieurs
directeurs IA, suit l'avancement, valide le livrable puis clôture. Ce document décrit le modèle, les règles
de transition et les écrans (prompts 41 à 45).

## Cycle de vie

```
Création → Assignation → Exécution → Soumission → Validation → Clôture
 draft      pending      in_progress  awaiting_     validated   completed
                                       approval
```

Statuts hors parcours nominal : `blocked` (reste à l'étape d'exécution), `failed`, `cancelled`.

| De                                 | Vers possibles                                        |
| ---------------------------------- | ----------------------------------------------------- |
| `draft`                            | `pending`, `cancelled`                                |
| `pending`                          | `in_progress`, `cancelled`                            |
| `in_progress`                      | `awaiting_approval`, `blocked`, `failed`, `cancelled` |
| `blocked`                          | `in_progress`, `failed`, `cancelled`                  |
| `awaiting_approval`                | `validated`, `in_progress` (reprise demandée)         |
| `validated`                        | `completed`, `in_progress` (reprise demandée)         |
| `completed`, `failed`, `cancelled` | aucune (statuts terminaux)                            |

Exigences : une **note** est obligatoire pour `blocked`, `failed`, `cancelled` et pour toute reprise ; un
**résumé du livrable** est obligatoire pour soumettre (`awaiting_approval`). Une mission créée avec des
directeurs démarre directement à « Assignée » (`pending`).

La règle est écrite **une seule fois** dans `packages/shared/schemas/missions.ts`
(`MISSION_TRANSITIONS`, `missionTransitionRule`) et appliquée à trois niveaux : la base (fonction
`mission_transition`, source de vérité), l'API et l'interface (boutons d'action).

## Journalisation

Chaque création, assignation, modification, commentaire et changement de statut ajoute une ligne à
`mission_events` (table **en ajout seul** ; seule la suppression d'un brouillon ou d'une mission annulée
efface son historique). L'acteur (PDG, agent, système) et l'horodatage sont enregistrés. La page de détail
affiche cet historique sous forme de chronologie.

## Statuts cohérents dans toute l'application

Libellé, couleur et ordre viennent de `MISSION_STATUS_META` (même source pour tous les écrans). Le composant
`MissionStatusBadge` est utilisé par le tableau de bord, la page de détail et la fiche d'un directeur. Un
statut inconnu s'affiche de façon neutre, sans erreur.

## Permissions

- `missions.read` : consulter les missions (tableau de bord, détail).
- `missions.manage` : créer, modifier, réassigner, changer le statut, commenter, supprimer.

La fonction `private.require_mission_manage` applique le droit côté base ; l'interface masque les actions
non autorisées.

## Écrans

- `/missions` — tableau de bord : synthèse par statut (dont retards), filtres statut / priorité / directeur /
  échéance / recherche, tri, pagination ; chaque mission est un lien vers son détail.
- `/missions/new` — formulaire (titre, description, objectif, livrable attendu, priorité, échéance,
  directeurs avec rôle) et **assistant de suggestion**.
- `/missions/[id]` — détail : description, directeurs, frise du cycle de vie, avancement, livrables,
  échanges liés, historique, et actions (statut, modification, réassignation, commentaire, suppression).

## Assistant de suggestion

`suggestAgentsForMission` (`packages/agent-system/missions`) compare les mots de la mission à la fonction,
aux responsabilités et à la direction de chaque agent actif. **C'est un calcul à base de règles, sans appel à
un modèle d'IA** : chaque suggestion indique ses raisons et le PDG décide.

## API

`GET/POST /missions`, `GET /missions/counts`, `GET/PATCH/DELETE /missions/:id`, `PUT /missions/:id/assignments`,
`POST /missions/:id/status`, `POST /missions/:id/comments`, `POST /missions/suggest-agents` — voir
`docs/api/openapi.json`.

## Limites connues

- Les agents ne soumettent pas encore eux-mêmes un livrable : la soumission se fait depuis l'interface.
- Pas de notification automatique lors d'une soumission ou d'un retard.
