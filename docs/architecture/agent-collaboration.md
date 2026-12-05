# Communication avec les directeurs, missions multi-directeurs et collaboration inter-agents

Ce document couvre les prompts 31 à 35 : converser en direct avec un directeur IA, retrouver et reprendre
les conversations, adresser une même demande à plusieurs directeurs, les faire collaborer et tenir des
conversations de groupe. Il fixe aussi les **règles d'échange entre agents** (§6).

## 1. Vue d'ensemble

```
navigateur ──(fetch + SSE)──▶ /api/stream/*  (Next, route handler : jeton côté serveur, liste blanche)
                                   │
                                   ▼
                       API Fastify  POST /agents/:id/invoke/stream
                                    POST /conversations/:id/messages | consolidate | deliverable
                                    POST /missions/team
                                   │
                                   ▼
        packages/agent-system : invokeAgent  +  collaboration (rooms, consult, deliverable, titles)
                                   │
                                   ▼
        packages/ai-engine (streaming)   ·   Supabase (RLS + fonctions SECURITY DEFINER)
```

Tout passe par le jeton du PDG ; il n'y a pas de clé de service. Les écritures de conversation passent par des
fonctions SQL gardées par `agents.invoke` (migration `20261127002600_conversations.sql`).

## 2. Streaming (P31)

- **Moteur d'IA** : `GenerateRequest.onTextDelta` reçoit le texte au fil de l'eau (Anthropic : `messages.stream` ;
  OpenAI et DeepSeek : `stream: true`). Le résultat final reste identique à un appel non streamé. Les pièces
  jointes (images, PDF) sont transmises aux modèles qui les acceptent ; les fichiers texte sont insérés dans
  le message (20 000 caractères au plus) ; tout autre type est signalé au directeur comme non lisible.
- **API** : réponse `text/event-stream` (réponse « détournée » de Fastify). Chaque ligne `data:` est un
  `StreamEvent` (`packages/shared/schemas/communication.ts`) : `room`, `start`, `turn_start`, `delta`, `round`,
  `tool`, `consult`, `turn_end` (modèle, jetons, durée, outils), `title`, `deliverable`, `error`, `done`.
  Chaque événement d'un directeur porte son `agentId` : plusieurs directeurs peuvent parler en même temps sur
  un seul flux. Une erreur après l'ouverture du flux est un événement `error`, jamais une exception.
- **Arrêt** : la déconnexion du client annule le signal transmis au moteur (l'appel au modèle est interrompu) ;
  un délai de 5 minutes borne chaque flux. Un battement (`: ping`) toutes les 15 s évite les coupures de proxy.
- **Web** : `/api/stream/[...path]` relaie le flux vers l'API en ajoutant le jeton de session (le navigateur ne le
  voit jamais), n'accepte que les chemins de la liste blanche et refuse les autres origines.
  `components/communication/stream.ts` découpe le flux, `live-state.ts` le réduit en état d'affichage,
  `use-turn-runner.ts` pilote un tour (bouton « Arrêter » compris).
- **Métadonnées** : chaque réponse enregistre `metadata = { model, finishReason, rounds, usage, durationMs,
toolCalls, configVersion, kind? }` ; l'interface affiche modèle, jetons (entrée/sortie), durée et outils.
- **Pièces jointes** : déposées dans le module Fichiers (`agent_document`) dès leur choix, puis référencées par
  identifiant (5 au plus par message) ; stockées dans `messages.attachments` (`fileId, name, mimeType, sizeBytes`).

## 3. Persistance, titres, archivage, recherche (P32)

- Chaque échange est enregistré : message du PDG, réponse (agent, métadonnées, pièces jointes, message auquel
  elle répond), usage d'IA (`ai_usage`) et événements d'activité.
- `conversations.title_source` : `fallback` (début du premier message), `generated` (titre proposé par le modèle
  après le premier échange, 3 à 7 mots, un échec n'est jamais bloquant) ou `manual` (choisi par le PDG : **jamais
  écrasé** ; la base refuse l'écrasement).
- Archivage réversible : `archived_at` cohérent avec `status` (contrainte). Une conversation archivée est en
  lecture seule (409 à l'envoi) jusqu'au désarchivage.
- Recherche plein texte française (`messages.search_tsv`, index GIN) dans les messages et les titres :
  `GET /conversations/search?q=` (extrait avec les mots entre `<<` et `>>`, jamais de HTML), filtres état, type,
  directeur. Liste paginée par curseur : `GET /conversations`.
- Reprendre une conversation : `GET /conversations/:id` puis nouvel envoi avec le même identifiant ; l'historique
  envoyé au modèle est borné par un budget de jetons (les plus récents d'abord).

## 4. Missions multi-directeurs (P33)

`POST /missions/team` (flux SSE) : crée une mission (`agent_create_team_mission` : un **pilote** et des
contributeurs, événement « Mission multi-directeurs lancée »), sa salle (`kind = mission`), enregistre la demande
du PDG et fait répondre **tous les directeurs en parallèle**, chacun selon son périmètre. L'échec d'un directeur
n'empêche pas les autres de répondre (événement `error` ciblé).

Vue de synthèse (onglet « Synthèse » de la mission) : la demande, les réponses côte à côte (modèle, jetons,
durée), les directeurs sans réponse, puis :

- **Consolider** (`POST /conversations/:id/consolidate`) : le pilote (ou un directeur choisi) rédige accords,
  divergences, recommandation et prochaines étapes (`metadata.kind = synthesis`) ;
- **Livrable commun** (`POST /conversations/:id/deliverable`) : voir §5 ;
- **Poursuivre avec tous** : la zone de saisie reste active, un nouveau message repart vers l'ensemble des
  directeurs.

## 5. Collaboration inter-agents (P34)

Dans une **mission** (réponses parallèles, synthèse, livrable), un directeur dispose de l'outil
**`consult_agent`** (capacité `agents.consult`, niveau 1) : `{ agent: <slug>, question }` interroge un autre
directeur **de la même salle**. (Dans un groupe ou une réunion, le tour de parole est séquentiel et chacun voit
déjà les propos des précédents : l'outil n'y est pas proposé.) Le mécanisme :

1. le directeur consulté est invoqué en salle de type `consult` : il ne reçoit **que la question** (pas
   l'historique de la salle), avec son propre prompt, sa mémoire et ses outils ; il n'a **pas** l'outil
   `consult_agent` (profondeur 1) ;
2. l'échange est enregistré comme deux messages (`metadata.kind = consultation` puis `consultation_reply`) et
   tracé au journal d'activité (`agent.message_consultation`, `agent.message_consultation_reply`) ; le PDG le
   voit en direct (événement `consult`) et dans la vue de synthèse ;
3. la réponse est rendue à l'appelant comme résultat d'outil, qu'il intègre à sa réponse.

**Livrable commun** : le pilote rédige un document (titre + résumé + contenu) à partir de la discussion, en
consultant ses collègues si besoin. Dans une mission, il est publié comme **rapport** rattaché à la mission
(`agent_publish_deliverable`), le résumé alimente `missions.result_summary` et un événement
`deliverable_published` est ajouté à l'historique de la mission.

## 6. Règles d'échange entre agents

| #   | Règle                                                                                                                                                      | Application                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | **Même salle seulement** : un directeur ne peut consulter que les directeurs présents dans la mission, le groupe ou la réunion.                            | `createConsultHandler` : pairs de la salle                               |
| 2   | **Jamais soi-même**, jamais un agent inconnu ou inactif.                                                                                                   | refus explicite renvoyé à l'outil                                        |
| 3   | **Trois consultations au plus** par réponse.                                                                                                               | `MAX_CONSULTATIONS`                                                      |
| 4   | **Question de 2 000 caractères au plus**, sans pièces jointes ni historique : le consulté ne voit que ce qu'on lui transmet.                               | `MAX_QUESTION_CHARS`                                                     |
| 5   | **Profondeur 1** : un directeur consulté ne peut pas à son tour en consulter un autre (pas de chaîne ni de boucle).                                        | outil absent de la salle `consult`                                       |
| 6   | **Chacun reste dans son périmètre** : le consulté répond avec ce qui relève de son domaine ; hors périmètre ou confidentiel, il répond « REFUS : … ».      | consigne du prompt `consult`                                             |
| 7   | **Informations autorisées** : le consulté n'a accès qu'à ses propres outils et permissions ; ses données ne sortent que dans sa réponse, tracée.           | permissions par agent, journal d'activité                                |
| 8   | **Transparence** : chaque échange est enregistré, horodaté, visible du PDG (conversation, synthèse, activité de chaque agent). Aucun échange caché.        | messages `consultation*`, événements `agent.message_consultation*`       |
| 9   | **Le PDG garde la main** : il peut intervenir à tout moment, arrêter un tour, retirer un directeur, archiver. Un directeur ne décide rien à sa place.      | `agents.invoke` réservée au PDG ; actions à effet passent par validation |
| 10  | **Aucune action à effet hors validation** : créer une mission, enregistrer en mémoire, proposer une décision suivent les niveaux d'autorisation habituels. | registre d'outils (niveau ≥ 2 → validation)                              |

Limites de la première version : la consultation est synchrone (le directeur attend la réponse) ; pas de
délégation de sous-tâches entre directeurs ni de coordination asynchrone en arrière-plan.

## 7. Conversations de groupe et réunions (P35)

`POST /conversations/rooms` crée un **groupe** ou une **réunion** (2 à 12 directeurs actifs) ; les participants
se modifient à tout moment (`PUT /conversations/:id/participants`, ceux qui sortent gardent leurs messages).

À chaque message du PDG (`POST /conversations/:id/messages`) :

- **Groupe / réunion** : tour de parole **séquentiel** ; chaque directeur voit ce que les précédents viennent de
  dire et choisit de parler ou de **passer** (« PASS » : rien n'est enregistré ni affiché). Cela permet à chacun
  d'intervenir « à bon escient » ;
- **Mention** : `@slug` dans le message limite la parole aux directeurs cités, dans l'ordre cité ; un directeur
  cité répond toujours ;
- **Mission** : tous répondent en parallèle (§4).

Attribution de l'historique pour le modèle : ses propres messages sont des tours d'assistant, ceux des autres
directeurs sont préfixés `[Nom]`, ceux du PDG `[PDG]` ; le prompt rappelle les participants et la règle de
pertinence. Le PDG suit la discussion en direct (une carte par directeur) et peut intervenir à tout moment, y
compris pendant une réponse (il envoie un nouveau message après « Arrêter »).

## 8. Aller plus loin

Annulation, régénération, édition, recherche avancée, modèles, épinglage et dossiers :
[`conversation-workspace.md`](./conversation-workspace.md). Voix : [`voice.md`](./voice.md).

## 9. Fichiers

| Zone                | Fichiers                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| Moteur d'IA         | `packages/ai-engine/types.ts`, `providers/*` (streaming, pièces jointes)                                     |
| Moteur d'invocation | `packages/agent-system/invocation/invoke.ts`                                                                 |
| Collaboration       | `packages/agent-system/collaboration/{rooms,consult,deliverable,titles}.ts`, outil `tools/builtin.ts`        |
| Base                | `database/migrations/20261127002600_conversations.sql`                                                       |
| Accès aux données   | `packages/integrations/supabase/{agent-runtime,conversations}.ts`                                            |
| API                 | `apps/api/src/modules/communication/communication.routes.ts`, `core/sse.ts`                                  |
| Web                 | `apps/web/src/components/communication/*`, `app/(command-center)/communications/*`, `app/api/stream/*`       |
| Tests               | `tests/agents/collaboration.test.ts`, `tests/integration/{api,database}/…`, `tests/unit/web/communication-*` |

## Limites connues

- Le flux est borné à 5 minutes ; une salle de 12 directeurs avec consultations peut s'en approcher.
- Les pièces jointes binaires (images, PDF) ne sont transmises au modèle que dans une conversation **directe** ;
  dans une salle, les directeurs reçoivent la référence du fichier et le lisent avec l'outil `read_file` (texte).
- La recherche est lexicale (français) : pas de recherche sémantique.
- Le coût en euros n'est pas calculé (les jetons le sont).
- Aucun appel réel à un fournisseur d'IA n'a été fait depuis ce dépôt : aucune clé n'y est configurée. Le
  streaming est vérifié avec des fournisseurs simulés (flux SSE, réseau réel local) ; un essai réel reste à faire
  dès qu'une clé est fournie.
