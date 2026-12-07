# Guide de démarrage d'une nouvelle session de développement

1. **Contexte** : lire `Contexte.MD` (cahier des charges), `docs/architecture/overview.md`, ce guide, puis
   `docs/conventions.md` et `docs/security.md`.
2. **Environnement** : Node 22, pnpm 10 (`corepack enable`), `pnpm install`, `cp .env.example .env`
   (voir `docs/getting-started.md`). Base de tests : PostgreSQL 16 + pgvector, puis
   `export TEST_DATABASE_URL=postgresql://…`.
3. **Vérifier l'état** : `pnpm run typecheck && pnpm run lint && pnpm run test` doivent être verts avant de toucher à quoi que ce soit.
4. **Structure** : `apps/web` (Next.js), `apps/api` (Fastify, routes sans préfixe d'URL), `packages/` (`shared`
   schémas zod, `agent-system` outils, `orchestration` jobs/exécution, `integrations` clients externes,
   `security`, `ui`), `database/migrations`, `tests/`, `docs/`.
5. **Règles du projet**
   - Chaque fonctionnalité doit réellement fonctionner et être testée ; pas d'intégration factice.
   - Toute règle d'accès vit en base (RLS, RPC `SECURITY DEFINER` avec `search_path=''`) ; chaque clé étrangère est indexée.
   - Nouvelle route : metas OpenAPI sans suffixe « Input », puis `pnpm --filter @primeo/api openapi`.
   - Chaque outil d'agent a une capacité **unique** (`public.capabilities`) ; niveau 2 pour toute écriture.
   - Jamais de secret dans le dépôt ; ne jamais contourner l'audit append-only.
   - **Migration appliquée avant le push** (voir `docs/deployment/deploy.md`).
6. **Livrer** : commit, `scripts/deploy.sh`, puis vérification en ligne.
7. **Où est quoi** : intégrations → `docs/architecture/integrations.md` ; sécurité des outils →
   `docs/architecture/tool-execution.md` ; pilotage → `docs/architecture/executive-center.md`.
