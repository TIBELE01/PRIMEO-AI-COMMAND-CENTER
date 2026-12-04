# Démarrage en local

## Prérequis

- Node.js ≥ 22.12 (`.nvmrc` : 22) et pnpm ≥ 10 (`corepack enable`).
- Un projet **Supabase dédié** à Primeo (les migrations de `database/migrations` y sont appliquées).
- Pour les tests de base de données : un PostgreSQL 16+ avec l'extension `vector` (image
  `pgvector/pgvector:pg16`).

## Installation

```bash
pnpm install
```

```bash
cp .env.example .env
```

Renseigner `.env` (un seul fichier, à la racine ; jamais commité). Obligatoires pour démarrer :

| Variable                               | Pour             | Remarque                                       |
| -------------------------------------- | ---------------- | ---------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | web, api         | `https://<ref>.supabase.co`                    |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | web, api         | clé publiable (`sb_publishable_…`), RLS active |
| `NEXT_PUBLIC_API_URL` / `APP_URL`      | web / api (CORS) | défauts : `localhost:4000` / `localhost:3000`  |
| `SUPABASE_SECRET_KEY` (facultative)    | api, workers     | active l'enregistrement des erreurs en base    |

Chaque service **valide ses variables au démarrage** (présence et format) et refuse de démarrer si
l'une est invalide, sans jamais afficher sa valeur. Détail et source de vérité :
`packages/security/secrets/catalog.ts` et `.env.example`.

## Lancer

```bash
pnpm dev
```

| Service | Adresse                           |
| ------- | --------------------------------- |
| Web     | http://localhost:3000             |
| API     | http://localhost:4000/health      |
| OpenAPI | `GET /openapi.json` (authentifié) |

L'inscription se fait **sur invitation uniquement**. Le premier dirigeant (rôle `executive`) est
invité en SQL (voir [authentication.md](./architecture/authentication.md#inviter-un-utilisateur)) ;
il invite ensuite ses collaborateurs depuis Paramètres → Accès.

## Commandes

| Commande                                              | Effet                                             |
| ----------------------------------------------------- | ------------------------------------------------- |
| `pnpm dev`                                            | Web, API et workers en mode développement         |
| `pnpm build`                                          | Compile les applications                          |
| `pnpm format`                                         | Formate (Prettier) ; `pnpm format:check` vérifie  |
| `pnpm lint`                                           | ESLint + analyse des applications                 |
| `pnpm typecheck`                                      | Vérification des types (strict)                   |
| `pnpm test`                                           | Tous les tests (unitaires, API, base, agents)     |
| `pnpm test:unit` / `test:integration` / `test:agents` | Un sous-ensemble                                  |
| `pnpm test:e2e`                                       | Bout en bout (Playwright ; nécessite un Chromium) |
| `pnpm --filter @primeo/api openapi`                   | Régénère `docs/api/openapi.json`                  |

## Base de données de test

Les tests de `tests/integration/database` créent un schéma vierge, appliquent **toutes** les
migrations (avec un « shim » Supabase minimal : rôles, `auth.uid()`, `storage`) et vérifient RLS,
droits, audit, réglages et fichiers. Sans `TEST_DATABASE_URL` ils sont **ignorés** ; la CI les exécute
toujours.

```bash
docker run -d --name primeo-pg -e POSTGRES_PASSWORD=postgres -p 54322:5432 pgvector/pgvector:pg16
```

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54322/postgres pnpm test
```

## Après une migration

1. L'appliquer au projet Supabase (CLI, ou l'outil d'administration utilisé par l'équipe).
2. Régénérer `packages/integrations/supabase/database.types.ts` depuis le projet.
3. `pnpm typecheck` — les écarts de types guident les adaptations des magasins.

## Dépannage

| Symptôme                          | Cause probable                                                              |
| --------------------------------- | --------------------------------------------------------------------------- |
| Un service refuse de démarrer     | Variable obligatoire manquante ou mal formée (le message nomme la variable) |
| 401 partout                       | Session expirée ou `NEXT_PUBLIC_SUPABASE_URL` différente entre web et API   |
| 403 sur une page d'administration | Le rôle n'a pas la permission (Paramètres → Accès → Rôles et permissions)   |
| Dépôt de fichier refusé           | Réglage `feature.file_uploads` désactivé, type non accepté ou > 25 Mo       |
| « tsup: Cannot find module »      | Installation incomplète : `pnpm install --frozen-lockfile`                  |
