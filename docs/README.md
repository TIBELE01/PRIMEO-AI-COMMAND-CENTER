# docs/

| Dossier         | Contenu                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------- |
| `architecture/` | Architecture générale, flux entre composants, schéma de données ; décisions dans `decisions/` |
| `api/`          | Référence de l'API `apps/api` : routes, formats, codes d'erreur, authentification             |
| `agents/`       | Fiches des directions et des agents : rôle, objectifs, capacités, niveau d'autorisation       |
| `governance/`   | Niveaux d'autorisation, circuit de validation, sécurité, secrets, traçabilité                 |
| `deployment/`   | Environnements, procédures de déploiement, exploitation et reprise après incident             |

Schéma de la base de données : [`database-schema.md`](./database-schema.md).
Authentification et accès aux données : [`architecture/authentication.md`](./architecture/authentication.md).
Moteur d'IA multi-fournisseurs : [`architecture/ai-engine.md`](./architecture/ai-engine.md).
Design system et charte graphique : [`design-system.md`](./design-system.md).
Squelette de l'application (navigation, états) : [`architecture/application-shell.md`](./architecture/application-shell.md).
Notifications (toasts + centre persistant) : [`architecture/notifications.md`](./architecture/notifications.md).
Gestion des erreurs et rapport centralisé : [`architecture/error-handling.md`](./architecture/error-handling.md).
API internes (routes typées, erreurs uniformes, OpenAPI) : [`api/README.md`](./api/README.md).
Profil, préférences et sécurité du compte : [`architecture/settings.md`](./architecture/settings.md).

Cahier des charges initial : [`Contexte.MD`](../Contexte.MD).
Nouvelle décision d'architecture : copier `architecture/decisions/0000-modele.md` sous le numéro suivant.
