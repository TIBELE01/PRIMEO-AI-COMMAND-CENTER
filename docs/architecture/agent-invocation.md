# Invocation des agents, outils, personnalités, activité et amorçage

Ce document couvre les prompts 26 à 30 : faire **réellement travailler** un directeur IA, avec ses outils,
sa personnalité configurable, un historique filtrable et un amorçage des 7 directions.

## 1. Moteur d'invocation (`packages/agent-system/invocation`)

`invokeAgent(ports, { agent, user, message, conversationId?, missionId? })` :

1. vérifie que l'agent est actif (409), qu'un fournisseur d'IA est configuré (503) et que la mission existe (404) ;
2. construit le contexte : prompt système (voir §3), date, mission en cours, mémoire (`buildMemoryContext`),
   échanges précédents de la conversation (dans un budget de jetons) ;
3. enregistre le message du PDG, puis boucle **modèle ↔ outils** (6 tours au plus, sinon `finishReason: max_rounds`) ;
4. enregistre la réponse, l'usage de chaque appel (`ai_usage`) et des événements d'activité ;
5. en cas d'échec : événement `agent.invoked` en échec, erreur de fournisseur convertie en 503.

L'invocation se fait **avec le jeton du PDG** : il n'y a pas de clé de service. Les écritures sur des tables non
ouvertes passent par des fonctions SQL `SECURITY DEFINER` protégées par la permission `agents.invoke`
(réservée au PDG) : `agent_start_conversation`, `agent_record_message`, `agent_record_usage`,
`agent_record_event`, `agent_create_mission`, `agent_request_approval` (et, depuis la migration 2600,
`agent_start_room`, `agent_create_team_mission`, `agent_publish_deliverable`, `conversation_update`, etc.).

Route : `POST /agents/:id/invoke` (`{ message, conversationId?, missionId?, attachmentIds? }`, délai 120 s) ; sa
variante en flux `POST /agents/:id/invoke/stream` (SSE) et les salles partagées (missions multi-directeurs, groupes,
réunions, consultations) sont décrites dans [`agent-collaboration.md`](./agent-collaboration.md). Le résultat
porte désormais la durée totale (`durationMs`) ; `invokeAgent(ports, request, options)` accepte `options.onEvent`
(streaming) et `request.room` (salle partagée).

## 2. Registre d'outils (`packages/agent-system/tools`)

Un outil (`AgentTool`) déclare : `name`, `capability` (permission d'agent requise), `title`, `description`,
`effect` (`read` | `write`), schéma d'**entrée** et de **sortie** (zod) et `execute`.

`ToolRegistry.execute` ne lève jamais : outil inconnu, non autorisé (`denied`), arguments invalides, sortie qui
viole le contrat → résultat `error`. Un outil d'écriture dont le niveau d'autorisation est ≥ 2 devient une
**demande de validation** (`approval_requests`, statut `pending`) au lieu de s'exécuter ; le PDG décide.

Outils de base : `database_query` (jeux de données en liste blanche, lecture seule), `read_file` (fichiers texte
≤ 2 Mo), `create_task` (écriture), `save_memory`, `propose_decision`.

**Ajouter un outil** : créer le fichier `tools/<nom>.ts` exportant un `AgentTool`, l'enregistrer dans
`createBuiltinToolRegistry()` (ou `registry.register(...)` depuis l'API), ajouter sa capacité dans la table
`capabilities` (migration) puis l'autoriser par agent. Aucun autre fichier à modifier.

Routes : `GET /agents/tools` (catalogue avec contrats).

## 3. Personnalités et prompt système (`instructions`, `personalities`)

- `buildSystemPrompt` est l'**unique** constructeur de prompt : l'aperçu de l'interface et l'invocation réelle
  produisent exactement le même texte (sections identité, personnalité, style, instructions, responsabilités,
  autonomie, outils).
- 8 personnalités professionnelles intégrées (stratège, analyste, diplomate, pédagogue, entrepreneur, gardien,
  créateur, opérationnel) avec réglages recommandés ; bibliothèque de modèles d'instructions (les 7 modèles de
  directeurs + modèles personnalisés du PDG en base, table `agent_templates`).
- Réglages fins (`agents.behavior`, validés par `agentBehaviorSchema`) : ton, formalité, verbosité, initiative,
  tolérance au risque, langue, règles personnalisées (10 × 300 caractères).
- Routes : `POST /agents/prompt-preview`, `GET /agents/:id/prompt`, `GET/POST /agents/templates`,
  `DELETE /agents/templates/:id`. Interface : onglet profil de la fiche (sélecteurs, réglages, aperçu) et onglet
  « Converser ».

## 4. Historique d'activité

Chaque action est une ligne `activity_log` d'action `agent.<verbe>` ; le **type** se déduit du préfixe :
`agent.message_*` (messages), `agent.mission_*` (missions), `agent.tool_*` (outils), `agent.decision_*`
(décisions), sinon « autre ». `GET /agents/:id/activity?type&outcome&from&to&before&limit` renvoie une page
`{ items, nextBefore }` (pagination par curseur). L'onglet Activité de la fiche propose les filtres type, statut
et période, et « Charger plus ». Lecture réservée au PDG / `audit.read` (RLS).

## 5. Amorçage des 7 directions (`definitions`)

`DIRECTOR_BLUEPRINTS` décrit les 7 directeurs (général, RH, financier, commercial, marketing, opérations,
technique) : personnalité, instructions, 4 responsabilités, 3 objectifs du trimestre, 5 outils, autonomie
(2 ; 3 pour RH, Finance, Technique). `bootstrapDirectors` est **idempotent** : un directeur non retiré par
direction, jamais de modification d'un existant. Trois façons de le lancer :

```bash
SEED_EMAIL=… SEED_PASSWORD=… pnpm seed:directors   # script (compte du PDG, clé publique)
```

ou le bouton « Initialiser les 7 directions » sur `/directors` (liste vide), ou `POST /agents/bootstrap`
(`agents.manage`).

## Limites connues

- Le coût (`cost_usd`) n'est pas calculé (reste à 0) ; aucun agent ne tourne en tâche de fond : tout passe par
  une invocation du PDG.
- Une clé de fournisseur (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` ou `DEEPSEEK_API_KEY`) est requise sur le
  serveur API, sinon 503.
- `agents.invoke` n'est détenue que par le PDG.
