# Permissions à trois niveaux (P61)

Chaque action d'un agent est rattachée à l'un de trois niveaux. Le niveau est **résolu côté serveur avant toute
exécution** ; ni le modèle ni l'interface ne peuvent le contourner. Code : `packages/agent-system/permissions/levels.ts`
(`resolveLevel`), `packages/agent-system/tools/registry.ts` (porte d'exécution), table `permission_levels`.

| Niveau | Code             | Effet                                                                                       |
| -----: | ---------------- | ------------------------------------------------------------------------------------------- |
|      1 | `autonomous`     | l'agent exécute seul ; l'appel est journalisé                                               |
|      2 | `pdg_validation` | l'action est **suspendue** : une demande d'approbation est créée, le PDG décide             |
|      3 | `human_decision` | idem, mais la décision exige un humain **identifié** et un **commentaire de justification** |

## Comment le niveau est déterminé

`resolveLevel(outil, autorisation)` :

1. un outil de **lecture** est toujours de niveau 1, sauf si l'outil déclare un plancher `minLevel` ;
2. un outil d'**écriture** prend `max(niveau accordé à l'agent pour la capacité, minLevel de l'outil)` ;
3. la porte est `execute` pour le niveau 1, `approval` pour 2 et 3.

Le niveau accordé à l'agent par capacité est celui déjà configuré dans ses permissions (trigger de base de données
existant). Le plancher `minLevel` empêche d'« alléger » un outil sensible : aujourd'hui `create_task` est au minimum de niveau 2.

## Application stricte par le moteur

Dans `registry.execute`, si la porte vaut `approval` et que l'appel ne porte pas de justificatif d'approbation :

1. une simulation (dry-run) est produite ;
2. une demande est créée via `agent_request_approval` (niveau, recommandation issue de la simulation, urgence) ;
3. l'outil renvoie `pending_approval` — **aucun effet de bord** n'a eu lieu ;
4. le journal des outils (`tool_executions`) enregistre l'appel en attente.

Seul le moteur d'approbation (`executeApprovedAction`, voir [workflow](./approval-workflow.md)) peut passer le contexte
`approval: { approvalId }` qui franchit la porte, après vérification en base que la demande est approuvée, non exécutée
et intacte (empreinte SHA-256).

## Limites connues

- Seuls les outils d'**écriture** sont soumis au niveau accordé ; les lectures restent autonomes par nature.
- Un seul outil a aujourd'hui un plancher explicite (`create_task`) ; les autres suivent le niveau de leur capacité.
