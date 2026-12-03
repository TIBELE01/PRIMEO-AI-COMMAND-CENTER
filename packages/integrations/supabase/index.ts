// @primeo/integrations/supabase — accès à Supabase partagé par l'API, les workers et le frontend.
export type { Database, Enums, Json, Tables, TablesInsert, TablesUpdate } from "./database.types";
export { Constants } from "./database.types";
export { createServiceClient, createUserClient, type TypedSupabaseClient } from "./clients";
export { DatabaseError, NotFoundError } from "./errors";
export { unwrap, unwrapOne } from "./query";
export {
  createExecutiveDirectory,
  createNotificationReader,
  createNotificationWriter,
  decodeCursor,
  encodeCursor,
  InvalidCursorError,
  type ExecutiveDirectory,
  type NotificationPage,
  type NotificationReader,
  type NotificationRow,
  type NotificationWriter,
} from "./notifications";
export { createProfileStore, type ProfileStore } from "./profile";
