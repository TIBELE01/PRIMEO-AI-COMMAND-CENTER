# Architecture du socle

Vue d'ensemble de ce qui est construit. Les détails de chaque brique sont dans les documents liés.

## Les trois services

| Service  | Dossier        | Rôle                                                                                                   |
| -------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| Frontend | `apps/web`     | Interface du PDG (Next.js 16, React 19, Tailwind 4). Rendu serveur, actions serveur, aucun secret      |
| API      | `apps/api`     | Point d'entrée **unique** des opérations métier (Fastify 5, routes typées zod, OpenAPI)                |
| Workers  | `apps/workers` | Exécution de fond 24/7 (agents, tâches planifiées, rapports, surveillance) — socle seulement à ce jour |

Les données vivent dans **Supabase** (PostgreSQL 17, Auth, Storage), projet dédié à Primeo.

## Flux d'une action

```
Navigateur ──(session Supabase, cookie)──▶ Next.js (action serveur / page)
                                              │  jeton d'accès de la personne
                                              ▼
                                         API Fastify ──(jeton de la personne)──▶ Supabase (RLS)
```

1. Le navigateur ne parle **jamais** à l'API directement : Next.js lit la session côté serveur et
   appelle l'API avec le jeton de la personne (`apps/web/src/services/api/client.ts`, `callApi`).
2. L'API vérifie le jeton (signatures ES256 via les clés publiques du projet), charge le profil,
   puis vérifie la **permission** de la route (`requirePermission`).
3. L'API accède à la base **au nom de la personne** (son jeton est transmis à Supabase) : la RLS
   s'applique, et l'identité est connue de la base pour l'audit (`auth.uid()`).
4. La base est la dernière barrière : RLS, droits de colonne et fonctions `SECURITY DEFINER` qui
   revérifient la permission. Une faille dans l'API ne suffit donc pas à contourner les droits.

> Exception documentée : en l'absence de `SUPABASE_SECRET_KEY` (clé de service), les écritures
> aujourd'hui nécessaires (profil, notifications lues, accès, configuration, fichiers) reposent sur la
> RLS, des droits de colonne et des fonctions qui vérifient la permission. Les écritures réservées au
> backend (erreurs, création de notifications, `record_activity`) s'activeront avec cette clé.

## Principes

1. **La gouvernance est appliquée par le code, jamais par le modèle d'IA** (`@primeo/security`).
2. **Les agents sont des données** (`@primeo/agent-system`).
3. **Aucun fournisseur d'IA imposé** : tout passe par `@primeo/ai-engine`.
4. **Secrets centralisés** (`@primeo/security/secrets`), jamais exposés au navigateur ni aux agents.
5. **Rien de simulé** : une fonctionnalité n'est livrée qu'opérationnelle et testée.
6. **La base fait respecter ses règles** : contraintes, RLS, déclencheurs d'audit, validation des
   réglages — quel que soit le chemin d'écriture.

## Briques transverses (socle)

| Brique                                  | Document                                       |
| --------------------------------------- | ---------------------------------------------- |
| Authentification et accès aux données   | [authentication.md](./authentication.md)       |
| Rôles et permissions des utilisateurs   | [access-control.md](./access-control.md)       |
| Journal d'audit transversal             | [audit-trail.md](./audit-trail.md)             |
| Configuration dynamique                 | [configuration.md](./configuration.md)         |
| Fichiers et stockage                    | [files-storage.md](./files-storage.md)         |
| Gestion des erreurs                     | [error-handling.md](./error-handling.md)       |
| Notifications                           | [notifications.md](./notifications.md)         |
| Profil et paramètres personnels         | [settings.md](./settings.md)                   |
| Squelette de l'application (navigation) | [application-shell.md](./application-shell.md) |
| API (routes, erreurs, OpenAPI)          | [../api/README.md](../api/README.md)           |
| Schéma de données                       | [../database-schema.md](../database-schema.md) |
| Design system                           | [../design-system.md](../design-system.md)     |

## Structure des dossiers

```
apps/
  web/src/
    app/            Routes Next.js ; (command-center)/ = pages protégées, une par module
    components/     Composants de l'application (settings/, files/, shell/, notifications/…)
    config/modules.ts   SOURCE UNIQUE des modules : navigation, titres, fil d'Ariane
    services/       Appels serveur : api/ (callApi, runAction), puis un dossier par domaine
    layouts/ contexts/ hooks/ stores/ utils/ styles/
  api/src/
    app.ts          Assemblage : dépendances injectables + un registre par module
    core/           ApiModule, API_TAGS, réponses d'erreur, OpenAPI, erreurs de base
    guards/         authenticate.ts (401/403), permissions.ts (403 par permission)
    middleware/     Gestion d'erreurs centrale, sécurité (CORS, en-têtes)
    modules/<nom>/  Un dossier par module : <nom>.routes.ts (+ éventuels services)
  workers/          Processus de fond
packages/
  shared/           Schémas zod, types, erreurs (AppError), utilitaires — consommés partout
  integrations/     Accès Supabase (clients, magasins par domaine), supervision
  security/         Secrets, niveaux d'autorisation, validations
  ai-engine/ agent-system/ orchestration/   Moteur d'IA, agents, workflows
  ui/               Design system et composants (@primeo/ui)
database/           migrations/ (SQL versionné), seeds/
docs/               Cette documentation ; api/openapi.json est GÉNÉ (voir api/README.md)
tests/              unit/ integration/ (api, database) agents/ e2e/
infrastructure/     Docker, déploiement, sauvegardes
```

Le découpage ci-dessus est **imposé** : un nouveau code trouve sa place dans un dossier existant,
on ne crée pas de nouveau paquet de premier niveau.

## Ajouter un module

1. **Base** : migration SQL (tables, RLS, déclencheur d'audit, permissions éventuelles).
2. **Contrat** : schémas zod dans `packages/shared/schemas/`, exportés par `index.ts`.
3. **Accès aux données** : magasin dans `packages/integrations/supabase/` (interface + fabrique).
4. **API** : `apps/api/src/modules/<nom>/<nom>.routes.ts` (type `ApiModule`), enregistré dans
   `app.ts` ; schémas de réponse avec `privateErrorResponses(...)` ; régénérer l'OpenAPI.
5. **Web** : entrée dans `config/modules.ts`, page dans `app/(command-center)/<nom>/`, service
   (`api.ts` + `actions.ts`), composants à actions injectables (testables sans réseau).
6. **Tests** : base, API (magasins en mémoire), composants (jsdom + accessibilité).
7. **Documentation** : une page dans `docs/architecture/`, lignes dans `database-schema.md`.
