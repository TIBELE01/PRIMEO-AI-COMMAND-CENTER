# Conventions de code

## Langue

- **Interface, messages d'erreur, documentation, commentaires** : français.
- **Identifiants du code** (variables, fonctions, colonnes, routes) : anglais, `camelCase` en
  TypeScript, `snake_case` en SQL, URL au pluriel et en minuscules (`/files`, `/users/:id`).

## TypeScript

- Mode strict, y compris `exactOptionalPropertyTypes` et `noUncheckedIndexedAccess` : on ne passe pas
  `undefined` à une propriété optionnelle (utiliser `...(x ? { x } : {})`) et on traite l'absence d'un
  élément d'index.
- Pas de `any` (ESLint) ; `unknown` puis validation zod aux frontières (entrées HTTP, réponses d'API,
  JSON de la base). Un `as` est un signal : justifié par un commentaire ou remplacé par une validation.
- `import type` pour les imports de types uniquement (ESLint).
- Pas de `console.log` : `console.warn` / `console.error` seulement (journaux serveur structurés,
  sans secret ni donnée personnelle superflue).
- Les paquets internes sont consommés **en TypeScript source** (`transpilePackages`) : pas d'étape de
  build intermédiaire.

## Contrats et validation

- Les schémas zod de `packages/shared` sont la **source unique** : l'API les utilise pour valider et
  documenter (OpenAPI), le web pour valider la réponse (`callApi({ schema })`) et les formulaires.
- Une réponse de l'API non conforme à son contrat est une erreur (jamais ignorée en silence).
- Les valeurs métier bornées (types de fichier, plages, rôles) sont validées **deux fois** : API et
  base. Le message de la base est repris s'il est écrit pour l'utilisateur.

## API (`apps/api`)

- Un module = `registerXxxRoutes: ApiModule<Dépendances>` ; les dépendances (magasins, clients) sont
  **injectées** par `app.ts`, ce qui permet les tests sans réseau.
- Auth en `onRequest` (pas `preHandler`) : `onRequest: [requireUser, requirePermission("x.y")]`.
  Une personne non connectée reçoit 401, jamais le détail d'un schéma.
- Chaque route déclare `tags`, `summary`, `security`, et **toutes** ses réponses
  (`privateErrorResponses(400, 404…)`). L'OpenAPI est régénéré (`pnpm --filter @primeo/api openapi`)
  et un test vérifie qu'il est à jour.
- On lève des `AppError` (jamais de réponse d'erreur construite à la main) ; les erreurs de base
  (`DatabaseError`) sont traduites centralement (`core/database-errors.ts`).

## Web (`apps/web`)

- Composants serveur par défaut ; `"use client"` seulement pour l'interactif.
- Les appels réseau passent par `services/<domaine>/api.ts` (serveur uniquement : `import "server-only"`)
  et `actions.ts` (`"use server"`). Une action **ne lève jamais** vers le navigateur : elle renvoie un
  `ActionResult` via `runAction`.
- Les composants interactifs reçoivent leurs actions **en propriétés** (injectables) : on les teste
  avec jsdom sans serveur.
- Style : classes Tailwind avec les jetons de la charte Primeo (`@primeo/ui`) ; pas de couleur en dur.
- Accessibilité : libellés reliés aux champs, rôles ARIA justes ; les tests de composants incluent
  `expectNoA11yViolations`.

## SQL (`database/migrations`)

- Fichier `AAAAMMJJHHMMSS_sujet.sql`, **jamais modifié après application** : on ajoute une migration.
- Toute nouvelle table : RLS activée (la migration RLS échoue sinon), droits `revoke`/`grant` explicites,
  index des clés étrangères, déclencheur d'audit si la table est sensible.
- Fonctions : `set search_path = ''` et noms qualifiés ; `SECURITY DEFINER` seulement pour une raison
  écrite, avec vérification de permission **dans** la fonction ; droits d'exécution révoqués à `public`.
- Après une migration : régénérer `packages/integrations/supabase/database.types.ts`.

## Tests

- `tests/unit` (logique pure, composants jsdom), `tests/integration/api` (API avec magasins en
  mémoire et vraie vérification de jeton), `tests/integration/database` (vraie base PostgreSQL),
  `tests/e2e` (Playwright), `tests/agents`.
- Un test décrit un **comportement** en français (« refuse un contenu qui ne correspond pas au type »).
- Les faux secrets de test sont construits à l'exécution (un test d'analyse refuse les clés littérales).
- Une fonctionnalité est livrée **avec** ses tests de refus (401, 403, 400, 404), pas seulement du cas nominal.

## Formatage et analyse

Prettier (formatage), ESLint 9 (règles ci-dessus), `tsc` strict. `pnpm format`, `pnpm lint` et
`pnpm typecheck` doivent passer ; la CI les exécute.
