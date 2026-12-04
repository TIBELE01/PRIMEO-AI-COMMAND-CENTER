# Workflow de contribution

## Branche

Le dépôt n'utilise **qu'une branche : `main`**. Pas de branche parallèle sauf demande explicite.
Le travail est poussé sur `main` par petits lots cohérents (une fonctionnalité, ou une couche
d'une fonctionnalité : base → API → interface).

## Avant de pousser

Tout doit passer, dans cet ordre :

```bash
pnpm format && pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

La CI rejoue formatage, lint, types, tests (avec une vraie base PostgreSQL) et build, puis les tests
de bout en bout. Un lot qui casse l'un d'eux n'est pas poussé.

## Définition de « terminé »

- La fonctionnalité fonctionne **réellement** (pas d'intégration simulée) et est **testée**, cas de
  refus compris (non connecté, droits insuffisants, entrée invalide, élément absent).
- Le contrat (schémas zod) et l'OpenAPI sont à jour.
- Les règles sont dans la **base** quand elles protègent des données (RLS, contraintes, audit).
- Les états de l'interface sont couverts : chargement, vide, erreur, succès ; accessibilité vérifiée.
- La charte graphique Primeo est respectée (composants `@primeo/ui`, jetons).
- La documentation est mise à jour (`docs/`) ; les limites connues y sont écrites, pas cachées.

## Messages de commit

Format : `type(portée): résumé à l'impératif, en français`, puis un corps expliquant le **pourquoi**.

| Type       | Usage                                           |
| ---------- | ----------------------------------------------- |
| `feat`     | Nouvelle fonctionnalité                         |
| `fix`      | Correction                                      |
| `refactor` | Restructuration sans changement de comportement |
| `docs`     | Documentation seule                             |
| `test`     | Tests seuls                                     |
| `chore`    | Outillage, dépendances                          |

Portées usuelles : `database`, `api`, `web`, `shared`, `integrations`, `ui`, `docs`.

## Migrations

- Une migration appliquée n'est **jamais modifiée** : on en ajoute une.
- Elle est testée localement (base de test) **avant** d'être appliquée au projet Supabase.
- Après application : types régénérés, `docs/database-schema.md` mis à jour (table des migrations).

## Dépendances

Versions **exactes** (`--save-exact`), pas de plage. Une dépendance se justifie ; ajouter un paquet
n'est pas anodin (surface de sécurité). Le lockfile est commité.

## Secrets

Jamais dans le code, les tests, les journaux ni les messages de commit. Les variables vont dans
`.env` (ignoré) ou chez l'hébergeur ; le catalogue `packages/security/secrets/catalog.ts` est la source
de vérité. Un test d'analyse refuse les clés littérales.

## Revue

Pour relire un lot : la base d'abord (les règles), puis le contrat, puis l'API, puis l'interface.
Vérifier en particulier : la permission de chaque route, la RLS de chaque table, l'absence de
donnée sensible dans les messages d'erreur et les journaux.
