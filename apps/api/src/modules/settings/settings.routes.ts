import type { AppSettingsStore } from "@primeo/integrations/supabase";
import {
  AppError,
  appSettingListSchema,
  appSettingSchema,
  settingKeyParamsSchema,
  settingValueBodySchema,
} from "@primeo/shared";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type AppSettingsStoreFactory = (accessToken: string) => AppSettingsStore;

/**
 * Configuration dynamique. La validation de la valeur (type, bornes, plage horaire) est faite par
 * la base elle-même : aucune écriture, d'où qu'elle vienne, ne peut y déposer une valeur invalide.
 */
export const registerSettingsRoutes: ApiModule<{ createStore: AppSettingsStoreFactory }> = (
  app,
  { requireUser, requirePermission },
  { createStore },
) => {
  const security = [{ bearerAuth: [] }];
  const notFound = () =>
    new AppError("not_found", "Réglage introuvable.", {
      userMessage: "Ce réglage n'existe pas.",
    });

  app.get(
    "/settings",
    {
      onRequest: [requireUser, requirePermission("settings.read")],
      schema: {
        tags: ["Configuration"],
        summary: "Réglages de l'application",
        security,
        response: { 200: appSettingListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await createStore(request.currentUser!.accessToken).list() }),
  );

  app.put(
    "/settings/:key",
    {
      onRequest: [requireUser, requirePermission("settings.manage")],
      schema: {
        tags: ["Configuration"],
        summary: "Modifier un réglage",
        description:
          "La clé, le type et les bornes d'un réglage sont fixés par l'application ; seule la valeur change. Changement journalisé.",
        security,
        params: settingKeyParamsSchema,
        body: settingValueBodySchema,
        response: { 200: appSettingSchema, ...privateErrorResponses(400, 404) },
      },
    },
    async (request) => {
      const store = createStore(request.currentUser!.accessToken);
      const setting = await store.set(request.params.key, request.body.value);
      if (!setting) throw notFound();
      return setting;
    },
  );

  app.post(
    "/settings/:key/reset",
    {
      onRequest: [requireUser, requirePermission("settings.manage")],
      schema: {
        tags: ["Configuration"],
        summary: "Rétablir la valeur par défaut d'un réglage",
        security,
        params: settingKeyParamsSchema,
        response: { 200: appSettingSchema, ...privateErrorResponses(404) },
      },
    },
    async (request) => {
      const setting = await createStore(request.currentUser!.accessToken).reset(request.params.key);
      if (!setting) throw notFound();
      return setting;
    },
  );
};
