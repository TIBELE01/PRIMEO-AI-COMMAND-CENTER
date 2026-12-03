import { InvalidCursorError, type NotificationReader } from "@primeo/integrations/supabase";
import {
  listNotificationsQuerySchema,
  markNotificationsSchema,
  type NotificationList,
} from "@primeo/shared";
import type { FastifyInstance, FastifyReply, preHandlerAsyncHookHandler } from "fastify";
import { z } from "zod";

/** Fabrique d'un lecteur agissant AU NOM de l'utilisateur (RLS : il ne voit que ses notifications). */
export type NotificationReaderFactory = (accessToken: string) => NotificationReader;

function invalidRequest(reply: FastifyReply, issues: z.core.$ZodIssue[]) {
  return reply.status(400).send({
    error: "invalid_request",
    message: "Requête invalide.",
    details: issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })),
  });
}

const markUnreadSchema = z.object({ ids: z.array(z.uuid()).min(1).max(100) });

/**
 * Notifications de l'utilisateur connecté. Les notifications sont créées par le backend
 * (NotificationPublisher) ; ici, lecture et marquage lu / non lu uniquement.
 */
export function registerNotificationRoutes(
  app: FastifyInstance,
  requireAuthenticatedUser: preHandlerAsyncHookHandler,
  createReader: NotificationReaderFactory,
): void {
  const options = { preHandler: requireAuthenticatedUser };

  app.get("/notifications", options, async (request, reply) => {
    const query = listNotificationsQuerySchema.safeParse(request.query);
    if (!query.success) {
      return invalidRequest(reply, query.error.issues);
    }
    const reader = createReader(request.currentUser!.accessToken);
    try {
      const [page, unreadCount] = await Promise.all([
        reader.list({
          unreadOnly: query.data.filter === "unread",
          limit: query.data.limit,
          cursor: query.data.cursor,
        }),
        reader.countUnread(),
      ]);
      const body: NotificationList = {
        items: page.items,
        nextCursor: page.nextCursor,
        unreadCount,
      };
      return body;
    } catch (error) {
      if (error instanceof InvalidCursorError) {
        return reply.status(400).send({ error: "invalid_cursor", message: error.message });
      }
      throw error;
    }
  });

  app.get("/notifications/unread-count", options, async (request) => {
    const unreadCount = await createReader(request.currentUser!.accessToken).countUnread();
    return { unreadCount };
  });

  app.post("/notifications/mark-read", options, async (request, reply) => {
    const body = markNotificationsSchema.safeParse(request.body ?? {});
    if (!body.success) {
      return invalidRequest(reply, body.error.issues);
    }
    const reader = createReader(request.currentUser!.accessToken);
    const updated = body.data.all
      ? await reader.markAllRead()
      : await reader.markRead(body.data.ids ?? [], true);
    return { updated, unreadCount: await reader.countUnread() };
  });

  app.post("/notifications/mark-unread", options, async (request, reply) => {
    const body = markUnreadSchema.safeParse(request.body ?? {});
    if (!body.success) {
      return invalidRequest(reply, body.error.issues);
    }
    const reader = createReader(request.currentUser!.accessToken);
    const updated = await reader.markRead(body.data.ids, false);
    return { updated, unreadCount: await reader.countUnread() };
  });
}
