# API interne — conventions

Toute l'API (`apps/api`, Fastify) repose sur un socle commun : **chaque module futur l'utilise tel quel**.

## Principes

| Sujet            | Règle                                                                                                                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routes typées    | Un module est une fonction `ApiModule` (`apps/api/src/core/module.ts`) qui enregistre ses routes sur l'application typée (`fastify-type-provider-zod`). Types de `request.body/query/params` déduits des schémas.                      |
| Validation       | Schémas **zod** partagés dans `packages/shared/schemas`, utilisés par l'API ET par le web. Entrée invalide → `400 validation_error` avec `details: [{ field, message }]`.                                                              |
| Réponses         | Chaque code de réponse est déclaré par un schéma ; la réponse est **sérialisée et vérifiée** (un écart renvoie une 500 plutôt que de fuiter un champ).                                                                                 |
| Erreurs          | Format unique `ErrorResponse` : `{ error, message, requestId, details? }`. Les erreurs métier sont des `AppError` ; tout le reste devient une 500 générique (aucun détail interne). Seules les 5xx sont rapportées au suivi d'erreurs. |
| Authentification | `requireUser` (hook **`onRequest`**) : 401 sans jeton valide, 403 compte inactif. Il doit rester en `onRequest` : la validation s'exécute avant `preHandler`, sinon un appel non authentifié recevrait un 400 au lieu d'un 401.        |
| Documentation    | OpenAPI 3.1 générée depuis les schémas des routes.                                                                                                                                                                                     |

## Ajouter un module

1. Déclarer les schémas dans `packages/shared/schemas/<module>.ts` et les exporter.
2. Créer `apps/api/src/modules/<module>/<module>.routes.ts` :

   ```ts
   export const registerMonModule: ApiModule<{ store: MonStore }> = (
     app,
     { requireUser },
     deps,
   ) => {
     app.get(
       "/ma-route",
       {
         onRequest: requireUser,
         schema: {
           tags: ["MonTag"], // à ajouter dans API_TAGS
           summary: "Phrase courte",
           security: [{ bearerAuth: [] }],
           response: { 200: maReponseSchema, ...privateErrorResponses(404) },
         },
       },
       async (request) => {
         /* ... */
       },
     );
   };
   ```

3. L'enregistrer dans `apps/api/src/app.ts` (dépendances injectées pour les tests).
4. Régénérer la documentation : `pnpm --filter @primeo/api openapi`, puis committer `docs/api/openapi.json`.
5. Côté web, appeler l'API via `callApi` (`apps/web/src/services/api/client.ts`) avec le schéma de réponse, et les actions serveur via `runAction`.

## Documentation des endpoints

- Fichier versionné : [`openapi.json`](./openapi.json). Un test (`api-conventions.test.ts`) échoue s'il n'est pas à jour.
- Servie en direct par `GET /openapi.json`, réservée aux personnes authentifiées.
- Le même test vérifie que chaque route a un résumé, une étiquette, les réponses 429/500 et, si elle est privée, 401/403.
