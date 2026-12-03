import { InvalidCursorError, type NotificationReader } from "@primeo/integrations/supabase";
import {
  AppError,
  listNotificationsQuerySchema,
  markNotificationsResultSchema,
  markNotificationsSchema,
  markNotificationsUnreadSchema,
  notificationListSchema,
  unreadCountSchema,
} from "@primeo/shared";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

/** Fabrique d'un lecteur agissant AU NOM de l'utilisateur (RLS : il ne voit que ses notifications). */
export type NotificationReaderFactory = (accessToken: string) => NotificationReader;

/**
 * Notifications de l'utilisateur connecté. Les notifications sont créées par le backend
 * (NotificationPublisher) ; ici, lecture et marquage lu / non lu uniquement.
 */
export const registerNotificationRoutes: ApiModule<{ createReader: NotificationReaderFactory }> = (
  app,
  { requireUser },
  { createReader },
) => {
  const common = { onRequest: requireUser, security: [{ bearerAuth: [] }] };

  app.get(
    "/notifications",
    {
      onRequest: common.onRequest,
      schema: {
        tags: ["Notifications"],
        summary: "Lister mes notifications",
        description:
          "Plus récentes d'abord, pagination par curseur opaque (`nextCursor`). Inclut le nombre total de non lues.",
        security: common.security,
        querystring: listNotificationsQuerySchema,
        response: { 200: notificationListSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => {
      const { filter, limit, cursor } = request.query;
      const reader = createReader(request.currentUser!.accessToken);
      try {
        const [page, unreadCount] = await Promise.all([
          reader.list({ unreadOnly: filter === "unread", limit, cursor }),
          reader.countUnread(),
        ]);
        return { items: page.items, nextCursor: page.nextCursor, unreadCount };
      } catch (error) {
        if (error instanceof InvalidCursorError) {
          throw new AppError("validation_error", error.message, {
            userMessage: "Le curseur de pagination est invalide.",
            details: [{ field: "cursor", message: "Curseur invalide." }],
          });
        }
        throw error;
      }
    },
  );

  app.get(
    "/notifications/unread-count",
    {
      onRequest: common.onRequest,
      schema: {
        tags: ["Notifications"],
        summary: "Nombre de notifications non lues",
        security: common.security,
        response: { 200: unreadCountSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({
      unreadCount: await createReader(request.currentUser!.accessToken).countUnread(),
    }),
  );

  app.post(
    "/notifications/mark-read",
    {
      onRequest: common.onRequest,
      schema: {
        tags: ["Notifications"],
        summary: "Marquer comme lues",
        description: "Soit une liste d'identifiants (`ids`, 100 au plus), soit `all: true`.",
        security: common.security,
        body: markNotificationsSchema,
        response: { 200: markNotificationsResultSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => {
      const body = request.body;
      const reader = createReader(request.currentUser!.accessToken);
      const updated = body.all
        ? await reader.markAllRead()
        : await reader.markRead(body.ids ?? [], true);
      return { updated, unreadCount: await reader.countUnread() };
    },
  );

  app.post(
    "/notifications/mark-unread",
    {
      onRequest: common.onRequest,
      schema: {
        tags: ["Notifications"],
        summary: "Marquer comme non lues",
        security: common.security,
        body: markNotificationsUnreadSchema,
        response: { 200: markNotificationsResultSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => {
      const reader = createReader(request.currentUser!.accessToken);
      const updated = await reader.markRead(request.body.ids, false);
      return { updated, unreadCount: await reader.countUnread() };
    },
  );
};
