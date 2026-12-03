import type { ProfileStore } from "@primeo/integrations/supabase";
import {
  AppError,
  mergePreferences,
  preferencesPatchSchema,
  preferencesSchema,
  profileSchema,
  profileUpdateSchema,
  revokedSessionsSchema,
  sessionListSchema,
  sessionParamsSchema,
} from "@primeo/shared";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

/** Fabrique d'un accès au profil agissant AU NOM de la personne (RLS : sa propre ligne uniquement). */
export type ProfileStoreFactory = (accessToken: string, userId: string) => ProfileStore;

const notFound = () =>
  new AppError("not_found", "Profil introuvable ou non modifiable.", {
    userMessage: "Votre profil est introuvable.",
  });

/**
 * Profil, préférences et sessions de la personne connectée. Chaque route agit exclusivement sur
 * le compte du jeton : aucun identifiant d'utilisateur n'est accepté en entrée.
 */
export const registerProfileRoutes: ApiModule<{ createStore: ProfileStoreFactory }> = (
  app,
  { requireUser },
  { createStore },
) => {
  const storeOf = (user: { accessToken: string; id: string }) =>
    createStore(user.accessToken, user.id);
  const security = [{ bearerAuth: [] }];

  app.get(
    "/profile",
    {
      onRequest: requireUser,
      schema: {
        tags: ["Profil"],
        summary: "Mon profil",
        description:
          "Informations personnelles et préférences. L'e-mail et le rôle sont en lecture seule.",
        security,
        response: { 200: profileSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => {
      const profile = await storeOf(request.currentUser!).get();
      if (!profile) throw notFound();
      return profile;
    },
  );

  app.patch(
    "/profile",
    {
      onRequest: requireUser,
      schema: {
        tags: ["Profil"],
        summary: "Modifier mes informations personnelles",
        description:
          "Nom, téléphone et fonction. L'e-mail, le rôle et l'état du compte ne sont pas modifiables ici.",
        security,
        body: profileUpdateSchema,
        response: { 200: profileSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const profile = await storeOf(request.currentUser!).update(request.body);
      if (!profile) throw notFound();
      return profile;
    },
  );

  app.patch(
    "/profile/preferences",
    {
      onRequest: requireUser,
      schema: {
        tags: ["Profil"],
        summary: "Modifier mes préférences",
        description:
          "Modification partielle : seuls les champs fournis changent (thème, fuseau horaire, bulles de notification).",
        security,
        body: preferencesPatchSchema,
        response: { 200: preferencesSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      const current = await store.get();
      if (!current) throw notFound();
      const saved = await store.savePreferences(
        mergePreferences(current.preferences, request.body),
      );
      if (!saved) throw notFound();
      return saved;
    },
  );

  app.get(
    "/sessions",
    {
      onRequest: requireUser,
      schema: {
        tags: ["Sécurité"],
        summary: "Mes sessions actives",
        description:
          "Appareils connectés au compte, la plus récente d'abord. `current` marque la session en cours.",
        security,
        response: { 200: sessionListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      const sessions = await storeOf(user).listSessions();
      return {
        items: sessions.map((session) => ({ ...session, current: session.id === user.sessionId })),
      };
    },
  );

  app.delete(
    "/sessions/:id",
    {
      onRequest: requireUser,
      schema: {
        tags: ["Sécurité"],
        summary: "Fermer une session",
        description:
          "Ferme une autre session du compte : elle ne pourra plus se renouveler (son jeton d'accès reste valable jusqu'à son expiration, au plus une heure). La session en cours se ferme par la déconnexion.",
        security,
        params: sessionParamsSchema,
        response: { 200: revokedSessionsSchema, ...privateErrorResponses(400, 404, 409) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      if (request.params.id === user.sessionId) {
        throw new AppError("conflict", "Tentative de fermer la session en cours.", {
          userMessage: "C'est votre session actuelle : utilisez « Se déconnecter ».",
        });
      }
      const removed = await storeOf(user).revokeSession(request.params.id);
      if (!removed) {
        throw new AppError("not_found", "Session introuvable.", {
          userMessage: "Cette session n'existe plus.",
        });
      }
      return { revoked: 1 };
    },
  );

  app.post(
    "/sessions/revoke-others",
    {
      onRequest: requireUser,
      schema: {
        tags: ["Sécurité"],
        summary: "Fermer toutes les autres sessions",
        description:
          "Conserve uniquement la session en cours. Même limite que la fermeture d'une session.",
        security,
        response: { 200: revokedSessionsSchema, ...privateErrorResponses(409) },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      if (!user.sessionId) {
        throw new AppError("conflict", "Session courante inconnue.", {
          userMessage: "Impossible d'identifier votre session actuelle. Reconnectez-vous.",
        });
      }
      const store = storeOf(user);
      const others = (await store.listSessions()).filter(
        (session) => session.id !== user.sessionId,
      );
      let revoked = 0;
      for (const session of others) {
        if (await store.revokeSession(session.id)) revoked += 1;
      }
      return { revoked };
    },
  );
};
