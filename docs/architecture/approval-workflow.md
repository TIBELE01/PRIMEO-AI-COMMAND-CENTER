# Approval Center et workflow d'approbation (P62–P63)

## Cycle de vie d'une demande

1. **Création** — `agent_request_approval` (outil gelé par la porte de niveau 2/3, `propose_decision`, `raise_blocker`).
   Un déclencheur calcule l'**urgence** (`critical|high|normal|low`) depuis la priorité de la mission, le niveau 3 et le
   caractère bloquant, puis fige la politique d'approbation applicable (nombre de validations, approbateur désigné).
2. **Notification** — notification in-app au(x) approbateur(s) (le désigné s'il y en a un, sinon tous les porteurs de
   `approvals.decide`) et ligne `approval.requested` dans le journal d'activité.
3. **Traitement** — le PDG ouvre **Validations** : demandes groupées par urgence, par agent émetteur ou par type
   d'action, avec contexte complet, recommandation de l'agent (et sa source : agent / simulation / aucune) et trois
   actions : **approuver**, **refuser**, **demander une modification** (commentaire obligatoire pour le niveau 3).
4. **Exécution** — une approbation d'action d'outil met en file le job `approval_execute` (clé d'idempotence
   `approval-exec:<id>`). Le worker appelle `approval_execution_claim` (vérifie approuvée / non exécutée / hash intact /
   commentaire humain niveau 3), exécute l'outil avec le justificatif, puis `approval_execution_finish`.
5. **Retour à l'agent** — `agent_decision_feedback` renvoie à l'agent la décision, le commentaire, et le résultat
   d'exécution (`executed`, `executionSummary`, `executionError`) ; la mission reprend si elle était bloquée.
6. **Journalisation** — `approval.requested`, `approval.decided`, `approval.vote_recorded`, `approval.executed` /
   `approval.execution_failed`, plus les événements de mission. Le tout dans `activity_logs` (chaîne SHA-256).

Un refus ou une demande de modification **n'exécute rien** et notifie l'agent. Un échec d'exécution est consigné
(`execution_error`) et le job est rejoué selon sa politique ; l'idempotence empêche toute double exécution.

## Interface

`apps/web/src/components/approvals/approvals-board.tsx` : boutons de regroupement, badges urgence/niveau, détails
(contexte, action, simulation), encadré de recommandation, état des votes, statut d'exécution. Les règles
d'approbation se règlent dans `approval-rules-panel.tsx` (permission `approvals.configure`).
