# docs/

| Dossier         | Contenu                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------- |
| `architecture/` | Architecture générale, flux entre composants, schéma de données ; décisions dans `decisions/` |
| `api/`          | Référence de l'API `apps/api` : routes, formats, codes d'erreur, authentification             |
| `agents/`       | Fiches des directions et des agents : rôle, objectifs, capacités, niveau d'autorisation       |
| `governance/`   | Niveaux d'autorisation, circuit de validation, sécurité, secrets, traçabilité                 |
| `deployment/`   | Environnements, procédures de déploiement, exploitation et reprise après incident             |

**Socle — lire en premier** : [architecture](./architecture/overview.md) · [conventions de code](./conventions.md) ·
[gestion des erreurs](./architecture/error-handling.md) · [démarrage local](./getting-started.md) ·
[workflow de contribution](./contributing.md).

Schéma de la base de données : [`database-schema.md`](./database-schema.md).
Authentification et accès aux données : [`architecture/authentication.md`](./architecture/authentication.md).
Moteur d'IA multi-fournisseurs : [`architecture/ai-engine.md`](./architecture/ai-engine.md).
Design system et charte graphique : [`design-system.md`](./design-system.md).
Squelette de l'application (navigation, états) : [`architecture/application-shell.md`](./architecture/application-shell.md).
Notifications (toasts + centre persistant) : [`architecture/notifications.md`](./architecture/notifications.md).
Gestion des erreurs et rapport centralisé : [`architecture/error-handling.md`](./architecture/error-handling.md).
API internes (routes typées, erreurs uniformes, OpenAPI) : [`api/README.md`](./api/README.md).
Profil, préférences et sécurité du compte : [`architecture/settings.md`](./architecture/settings.md).

Rôles et permissions des utilisateurs : [`architecture/access-control.md`](./architecture/access-control.md).
Journal d'audit transversal : [`architecture/audit-trail.md`](./architecture/audit-trail.md).
Configuration dynamique : [`architecture/configuration.md`](./architecture/configuration.md).
Fichiers et stockage : [`architecture/files-storage.md`](./architecture/files-storage.md).
Agents IA (modèle, API, interface) : [`architecture/agents.md`](./architecture/agents.md).
Mémoire opérationnelle et résumé périodique : [`architecture/agent-memory.md`](./architecture/agent-memory.md).
Invocation, outils, personnalités, historique d'activité et amorçage : [`architecture/agent-invocation.md`](./architecture/agent-invocation.md).
Communication en direct, conversations, missions multi-directeurs, collaboration inter-agents et groupes : [`architecture/agent-collaboration.md`](./architecture/agent-collaboration.md).

Contrôle de la génération, recherche, modèles de messages, épinglage et dossiers : [`architecture/conversation-workspace.md`](./architecture/conversation-workspace.md).
Missions — cycle de vie, statuts, interfaces, journalisation : [`architecture/missions.md`](./architecture/missions.md).

Orchestration — moteur central, file de traitement, planificateur, surveillance des agents, périmètre d'outils : [`architecture/orchestration.md`](./architecture/orchestration.md).

Sécurité et gouvernance des agents (P56–P60) : [exécution des outils](./architecture/tool-execution.md) · [escalade](./architecture/escalation.md) · [mémoire longue durée](./architecture/knowledge-rag.md) · [coordination](./architecture/coordination.md) · [coûts IA](./architecture/ai-costs.md).

Gouvernance et validation (P61–P65) : [niveaux de permission](./architecture/permission-levels.md) · [Approval Center et workflow](./architecture/approval-workflow.md) · [approbations multi-niveaux](./architecture/multi-level-approvals.md) · [audit de sécurité](./architecture/security-audit.md).

Sécurité et garde-fous (P66–P69) : [sécurité applicative](./security.md) · [arrêt d'urgence, quotas, contrôle des sorties](./architecture/safeguards.md).

Pilotage exécutif (P70–P75) — tableau de bord, rapports, rapports automatiques, performance, réunions, alertes : [`architecture/executive-center.md`](./architecture/executive-center.md).

Hiérarchie PDG → Directeur Général → directeurs → sous-agents : [`architecture/hierarchy.md`](./architecture/hierarchy.md).

Intégrations externes (P76–P77) — n8n, Zoho, MCP, ajout d'un connecteur : [`architecture/integrations.md`](./architecture/integrations.md).

Finalisation (P78) : [guide utilisateur](./user-guide.md) · [déploiement](./deployment/deploy.md) · [démarrer une nouvelle session](./getting-started-new-session.md).

Voix (ElevenLabs) — message vocal et lecture des réponses, configuration requise : [`architecture/voice.md`](./architecture/voice.md).

Cahier des charges initial : [`Contexte.MD`](../Contexte.MD).
Nouvelle décision d'architecture : copier `architecture/decisions/0000-modele.md` sous le numéro suivant.
