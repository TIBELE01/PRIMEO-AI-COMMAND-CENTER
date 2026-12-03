# Gestion des erreurs

Objectif : **rien ne plante en silence**, l'utilisateur voit un message clair, l'équipe technique a tout ce qu'il faut pour comprendre.

## Modèle d'erreur (`packages/shared/errors`)

- `AppError` : code stable (`validation_error`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `rate_limited`, `payload_too_large`, `dependency_unavailable`, `internal_error`), statut HTTP, **message technique** (journaux) et **message utilisateur** français (`USER_MESSAGES`).
- `normalizeError(valeur)` ramène tout (`Error`, erreur Fastify, `ZodError`, `throw "texte"`, `null`) à une `AppError`. Le message d'une bibliothèque n'est jamais montré tel quel.
- `fingerprintError` regroupe les occurrences d'une même erreur (nombres et UUID neutralisés).

## Côté serveur

| Brique                     | Rôle                                                                                                                                                     |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gestionnaire Fastify       | Réponse uniforme `{ error, message, requestId }` ; détail jamais exposé ; seules les erreurs 5xx sont rapportées                                         |
| Identifiant de requête     | Repris de `x-request-id` s'il est bien formé, sinon généré ; renvoyé en en-tête et dans le corps ; présent dans tous les journaux                        |
| `ErrorReporter`            | Point central : purge des secrets, bornage des tailles, déduplication (60 s) et plafond de débit (60/min), **ne lève jamais**                            |
| Puits                      | `log` (toujours), `supabase` → table `error_events`, `notifications` → alerte aux dirigeants pour les erreurs **fatales** (1 fois par heure et par type) |
| Gestionnaires de processus | `uncaughtException` / `unhandledRejection` → rapport fatal, vidage, arrêt code 1 (le superviseur redémarre) — API et workers                             |
| Garde d'authentification   | Jeton refusé → 401 ; panne de nos clés publiques → 503 rapportée (jamais un faux « session expirée »)                                                    |

## Côté navigateur

- `ErrorMonitor` (layout racine) : `window.onerror` et `unhandledrejection` → `POST /api/client-errors` (même origine) → API `POST /client-errors` → rapporteur.
- Les limites d'erreur (`error.tsx`, `global-error.tsx`) rapportent aussi, avec la référence (`digest`) montrée à l'utilisateur.
- Déduplication par session et plafond de 20 envois ; `keepalive` pour survivre à la fermeture de page ; l'envoi ne lève jamais.
- Point de réception **public** (erreurs possibles avant connexion), donc durci : corps ≤ 16 Ko, schéma strict, 20 requêtes/min/IP côté web, 30/min côté API.
- Serveur Next : `onRequestError` écrit une ligne JSON structurée et purgée de secrets.

## Base de données

Table `error_events` (migration `…001600_error_events.sql`) : insertion par `service_role` uniquement, lecture par les dirigeants actifs (RLS), événements immuables (seule exception : `user_id` mis à NULL à la suppression de l'utilisateur).

## Limites assumées

- Le stockage en base et la notification des dirigeants exigent `SUPABASE_SECRET_KEY` (API / workers) (migrations 1600 et 1700 déjà appliquées sur le projet Supabase). Sans elles, seul le journal structuré est actif ; l'API et les workers le signalent au démarrage.
- Les erreurs du **serveur Next** (rendu) sont journalisées en JSON mais pas encore stockées en base.
- Les rapports du navigateur ne sont pas rattachés à un utilisateur (point public) ; `source` est imposée par le serveur.
- Pas de service tiers (Sentry…) : le rapporteur accepte un puits supplémentaire si besoin.
- Rapport « fatal » = seulement les plantages de processus ; les erreurs 5xx ordinaires sont stockées mais ne notifient pas.

## Tests

`tests/unit/monitoring/` (modèle, rapporteur, puits, gestionnaires, **crash réel en sous-processus**), `tests/integration/api/error-handling.test.ts`, `tests/integration/database/error-events.test.ts`, `tests/unit/web/client-error-reporting.test.tsx`, `tests/e2e/error-handling.spec.ts` (navigateur → web → API).
