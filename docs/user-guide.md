# Guide utilisateur — Primeo AI Command Center

Public : le PDG. Chaque module est dans le menu latéral.

| Module                          | À quoi il sert                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------- |
| **Executive Dashboard**         | Vue d'ensemble : alertes, missions, validations, coûts ; widgets réordonnables (boutons ↑ ↓). |
| **Mission Control**             | Créer, suivre et clôturer des missions confiées à un ou plusieurs directeurs.                 |
| **Approval Center**             | Valider/refuser les actions de niveau 2 (avec double validation si exigée).                   |
| **Communication Center**        | Converser avec un directeur (texte, voix), conversations de groupe, modèles de messages.      |
| **AI Directors**                | Fiche, mémoire, permissions et outils de chaque directeur.                                    |
| **Performance Center**          | Objectifs, KPI et mesures par directeur.                                                      |
| **Reports Center**              | Rapports (manuels ou produits automatiquement par les directeurs).                            |
| **Alerts Center**               | Anomalies à qualifier, traiter ou escalader.                                                  |
| **Integrations**                | n8n, Zoho, MCP : état, tests, workflows, exécutions.                                          |
| **Executive Meetings**          | Réunions de direction : ordre du jour, tours de parole, compte-rendu, actions.                |
| **Security Audit / Safeguards** | Journal d'audit, arrêt d'urgence, quotas, contrôle des sorties.                               |
| **Orchestration**               | File de tâches, planificateur, surveillance des agents.                                       |
| **Administration**              | Utilisateurs, rôles, configuration, secrets.                                                  |

## Organigramme, directeurs et sous-agents

- **Missions stratégiques** : vous les confiez au Directeur Général. Il les découpe pour les directeurs de département, qui les répartissent à leur équipe de sous-agents. Les résultats remontent niveau par niveau (chaque responsable valide ou renvoie), puis vous recevez le rapport final dans **Validations**.
- **Organigramme** (menu Organisation) : toute la chaîne, la disponibilité de chacun ; cliquez sur un agent pour voir ses tâches en cours, son historique et ses résultats.
- **Mon Équipe** : sur la fiche d'un directeur, onglet qui liste ses sous-agents et permet d'en ajouter (nom, fonction précise, instructions). Un directeur ne peut confier du travail qu'à ses propres sous-agents.
- Couleurs : violet = directeurs, bleu = sous-agents, vert = terminé, orange = en attente.

## Niveaux d'autorisation

1 = l'agent agit seul ; 2 = **vous validez** avant l'action ; 3 = action humaine uniquement. Tout ce qui écrit
vers l'extérieur (workflow, Zoho, MCP « action ») démarre au niveau 2.

## Connecter un service externe

1. **Integrations** : vérifier la pastille « Configuré » du connecteur et cliquer _Tester la connexion_.
2. Déclarer un workflow n8n ou un serveur MCP (formulaires de la page).
3. **AI Directors → permissions** : accorder au directeur la capacité voulue et son périmètre.
4. Surveiller **Exécutions récentes** ; annuler une exécution bloquée.

## En cas de problème

Connecteur « Non configuré » : variables manquantes côté API (voir `docs/deployment/deploy.md`).
Action en attente : regarder l'Approval Center. Tout est tracé dans Security Audit.
