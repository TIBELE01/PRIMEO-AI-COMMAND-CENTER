# Exécution sécurisée des outils (P56)

**Règle d'or : aucun outil ne s'exécute sans passer par `ToolRegistry.execute`.** Le registre est l'unique
endroit qui appelle `tool.execute()` ; un test de non-régression (`tests/agents/tool-safety.test.ts`) parcourt
`packages/` et `apps/` et échoue si un autre fichier le fait.

Code : `packages/agent-system/tools/{registry,journal,types,builtin}.ts` · base : `tool_limits`, `tool_executions`,
fonctions `tool_begin`, `tool_finish`, `tool_log_denied`, `tool_limit_save` (migration `20261127003200`).

## Chaîne de contrôle

Dans cet ordre, chaque étape pouvant refuser l'appel (et le refus est journalisé) :

1. **Outil connu** — sinon résultat `error` lisible par le modèle.
2. **Autorisé** — l'agent a reçu la capacité (`agent_permissions`, non expirée).
3. **Arguments valides** — schéma zod de l'outil.
4. **Périmètre** — contraintes de l'autorisation (jeux de données, domaines, priorité max, appels max par exécution).
5. **Interrupteur + limite de fréquence** — `tool_begin` (en base, donc commune à toutes les instances) : outil
   désactivé par le PDG, ou plafond par minute / par heure dépassé pour cet agent et cette capacité.
6. **Simulation (dry-run)** — obligatoire avant toute écriture (voir ci-dessous).
7. **Validation humaine** — si l'autonomie de l'agent l'exige (niveau 2 ou 3) : une demande est créée, rien n'est exécuté.
8. **Exécution**, puis **contrôle de la sortie** contre le schéma de sortie.
9. **Journal** — `tool_finish` enregistre issue, résumé, durée.

**Fermé par défaut** : si le journal est indisponible (`tool_begin` échoue), l'outil n'est pas exécuté.
`journal` est un paramètre obligatoire du contexte d'exécution (le typage empêche de l'omettre).

## Simulation (dry-run)

- Tout outil `effect: "write"` **doit** fournir `dryRun` : `ToolRegistry.register` refuse sinon de l'enregistrer.
- Le `dryRun` vérifie les préconditions et décrit l'effet (`{ ok, summary, effects[] }`) **sans rien modifier**.
- Avant chaque écriture réelle, la simulation est exécutée automatiquement. `ok: false` (ou une simulation qui
  plante) **bloque** l'exécution (statut `simulation_failed`).
- À la demande : `execute(..., { dryRun: true })` ne fait que simuler ; l'API l'expose via
  `POST /tool-simulations` (permission `agents.invoke`) et la page **Opérations → Journal des outils**.
  Une simulation est journalisée en `mode = dry_run`, statut `simulated`.
- Quand une validation humaine est requise, le résumé de la simulation est joint à la demande présentée au PDG.

## Journal et limites

`tool_executions` est **immuable** (aucune mise à jour ni suppression par l'application, hors finalisation de la
ligne en cours par `tool_finish`). Statuts : `started`, `ok`, `error`, `denied`, `rate_limited`,
`pending_approval`, `simulated`, `simulation_failed`.

Limites par défaut (modifiables via `PUT /tool-limits/:capability` ou la page Journal des outils, permission
`jobs.manage`) : lecture de données 60/min · fichiers 30/min · création de tâche 5/min · mémoire 20/min ·
décision 5/min · consultation d'un agent 10/min · notification 5/min · rapport 3/min · HTTP 10/min ·
escalade 3/min · recherche mémoire 20/min · coordination 20/min (et un plafond horaire pour chacune).
Seuls les appels **réels** comptent contre la limite ; les simulations et les refus ne la consomment pas.

## Ajouter un outil

Écrire un `AgentTool` (nom, capacité, schémas d'entrée/sortie, `effect`, `dryRun` si écriture), l'enregistrer dans
`builtin.ts`, créer la capacité en base (table `capabilities`) et sa ligne `tool_limits`. Rien d'autre :
validation, limites et journal sont automatiques.

## Limites connues

Une action **approuvée** par le PDG n'est pas encore exécutée automatiquement : l'approbation est enregistrée et
l'agent en est informé à sa prochaine invocation (voir `decision_feedback`), mais c'est lui qui relance l'outil.
