import {
  MAX_NOTIFICATION_PAGE_SIZE,
  type Notification,
  type NotificationSeverity,
  type NotificationType,
  type ValidNotificationDraft,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import { unwrap } from "./query";

/** Résultat d'une page de notifications. */
export interface NotificationPage {
  items: Notification[];
  nextCursor: string | null;
}

/** Lecture et marquage des notifications DE L'UTILISATEUR connecté (client utilisateur : RLS). */
export interface NotificationReader {
  list(options: {
    unreadOnly: boolean;
    limit: number;
    cursor?: string | undefined;
  }): Promise<NotificationPage>;
  countUnread(): Promise<number>;
  /** Marque lues (`read = true`) ou non lues ; renvoie le nombre de lignes modifiées. */
  markRead(ids: string[], read: boolean): Promise<number>;
  markAllRead(): Promise<number>;
}

/** Création de notifications (client de SERVICE) ; renvoie le nombre de lignes créées. */
export interface NotificationWriter {
  insertMany(rows: NotificationRow[]): Promise<number>;
}

export interface NotificationRow extends ValidNotificationDraft {
  userId: string;
}

/** Annuaire des destinataires « dirigeants ». */
export interface ExecutiveDirectory {
  listExecutiveIds(): Promise<string[]>;
}

const COLUMNS =
  "id, type, severity, title, body, link_path, entity_type, entity_id, read_at, created_at";
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvalidCursorError extends Error {
  constructor() {
    super("Curseur de pagination invalide.");
    this.name = "InvalidCursorError";
  }
}

/** Curseur opaque : horodatage + identifiant de la dernière notification renvoyée. */
export function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(`${createdAt}|${id}`, "utf8").toString("base64url");
}

/**
 * Décode ET VALIDE strictement un curseur : il est injecté dans un filtre PostgREST, donc toute
 * valeur qui n'est pas exactement « horodatage ISO | UUID » est refusée (pas d'injection de filtre).
 */
export function decodeCursor(cursor: string): { createdAt: string; id: string } {
  const [createdAt, id, ...rest] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  if (rest.length > 0 || !createdAt || !id || !ISO_TIMESTAMP.test(createdAt) || !UUID.test(id)) {
    throw new InvalidCursorError();
  }
  return { createdAt, id };
}

type Row = {
  id: string;
  type: NotificationType;
  severity: NotificationSeverity;
  title: string;
  body: string | null;
  link_path: string | null;
  entity_type: string | null;
  entity_id: string | null;
  read_at: string | null;
  created_at: string;
};

function toNotification(row: Row): Notification {
  return {
    id: row.id,
    type: row.type,
    severity: row.severity,
    title: row.title,
    body: row.body,
    linkPath: row.link_path,
    entityType: row.entity_type,
    entityId: row.entity_id,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

export function createNotificationReader(client: TypedSupabaseClient): NotificationReader {
  return {
    async list({ unreadOnly, limit, cursor }) {
      const pageSize = Math.min(Math.max(1, limit), MAX_NOTIFICATION_PAGE_SIZE);
      let query = client
        .from("notifications")
        .select(COLUMNS)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(pageSize + 1);
      if (unreadOnly) {
        query = query.is("read_at", null);
      }
      if (cursor) {
        const { createdAt, id } = decodeCursor(cursor);
        query = query.or(`created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${id})`);
      }
      const rows = (unwrap(await query) ?? []) as Row[];
      const hasMore = rows.length > pageSize;
      const page = rows.slice(0, pageSize);
      const last = page.at(-1);
      return {
        items: page.map(toNotification),
        nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null,
      };
    },

    async countUnread() {
      const response = await client
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .is("read_at", null);
      unwrap(response);
      return response.count ?? 0;
    },

    async markRead(ids, read) {
      let query = client
        .from("notifications")
        .update({ read_at: read ? new Date().toISOString() : null })
        .in("id", ids);
      // Ne touche que les lignes qui changent d'état : le décompte renvoyé est exact.
      query = read ? query.is("read_at", null) : query.not("read_at", "is", null);
      return (unwrap(await query.select("id")) ?? []).length;
    },

    async markAllRead() {
      const rows = unwrap(
        await client
          .from("notifications")
          .update({ read_at: new Date().toISOString() })
          .is("read_at", null)
          .select("id"),
      );
      return (rows ?? []).length;
    },
  };
}

export function createNotificationWriter(client: TypedSupabaseClient): NotificationWriter {
  return {
    async insertMany(rows) {
      if (rows.length === 0) return 0;
      const inserted = unwrap(
        await client
          .from("notifications")
          .upsert(
            rows.map((row) => ({
              user_id: row.userId,
              type: row.type,
              severity: row.severity,
              title: row.title,
              body: row.body ?? null,
              link_path: row.linkPath ?? null,
              entity_type: row.entityType ?? null,
              entity_id: row.entityId ?? null,
              dedupe_key: row.dedupeKey ?? null,
            })),
            { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
          )
          .select("id"),
      );
      return (inserted ?? []).length;
    },
  };
}

export function createExecutiveDirectory(client: TypedSupabaseClient): ExecutiveDirectory {
  return {
    async listExecutiveIds() {
      const rows = unwrap(
        await client.from("users").select("id").eq("role", "executive").eq("is_active", true),
      );
      return (rows ?? []).map((row) => row.id);
    },
  };
}
