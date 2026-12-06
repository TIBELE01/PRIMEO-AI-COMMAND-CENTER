# Escalade et blocage (P57)

Un agent qui ne peut pas avancer **ne devine pas** : il signale un blocage et demande l'intervention du PDG via
le système d'approbations existant (page **Validations**). Code : outil `raise_blocker`
(`packages/agent-system/tools/builtin.ts`), fonctions `agent_raise_blocker` et `approval_decide`, déclenchement
automatique dans `invokeAgent`.

## Règles de déclenchement

L'agent est invité (section « Escalade » de son prompt, si l'outil lui est accordé) à utiliser `raise_blocker` dans six cas :

| Type                  | Quand                                               |
| --------------------- | --------------------------------------------------- |
| `ambiguous`           | la demande peut se comprendre de plusieurs façons   |
| `uncertain`           | il n'est pas assez sûr pour trancher ou agir        |
| `out_of_scope`        | la demande dépasse son périmètre ou ses permissions |
| `missing_information` | il manque une donnée qu'il ne peut pas obtenir      |
| `risk`                | l'action serait irréversible, coûteuse ou sensible  |
| `conflict`            | deux consignes se contredisent                      |

**Déclenchement automatique** (filet de sécurité, indépendant de la bonne volonté du modèle), à la fin d'une invocation :

- **≥ 3 appels d'outils refusés** (`denied`) dans la même invocation → escalade `out_of_scope` ;
- **limite de tours atteinte** alors que des actions restaient à exécuter → escalade `uncertain`.

L'escalade automatique ne bloque pas la mission et ne fait jamais échouer la réponse déjà produite.

## Ce que fait l'escalade

1. Crée une demande dans `approval_requests` (type `escalation`, niveau 3 — décision humaine), avec titre,
   description, **question précise** et options.
2. Option `blockMission` (défaut : oui pour l'outil) : la mission passe en `blocked` avec la raison ; elle reprend
   à la réponse du PDG.
3. **Anti-doublon** : un blocage identique encore ouvert (même agent, même mission, même type) n'est pas recréé
   (`duplicate: true`).
4. Notifie le PDG et journalise (`agent.escalation_raised`).
5. Permission d'agent : `escalation.raise` ; l'agent doit être affecté à la mission qu'il bloque.

## Réponse du PDG

`POST /approvals/:id/decision` (`approvals.decide`) — `approved` / `rejected` / `changes_requested`, avec
commentaire (**obligatoire** : pour répondre à une escalade, et pour refuser ou demander une modification d'une action).
Une escalade tranchée **débloque la mission** (`missionResumed`). La réponse est conservée et réinjectée dans le
contexte de l'agent (section « Réponses récentes du PDG à tes demandes », 14 jours) : il ne repose pas la même
question et la décision fait foi.

Une action à valider (autonomie 2/3) suit le même circuit ; la fiche affiche la simulation préalable.
