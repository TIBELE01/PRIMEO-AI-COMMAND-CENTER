import {
  parsePreferences,
  type ActiveSession,
  type Preferences,
  type Profile,
  type ProfileUpdate,
} from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import type { Json } from "./database.types";
import { unwrap } from "./query";

/** Accès au profil, aux préférences et aux sessions de la personne connectée (sous sa RLS). */
export interface ProfileStore {
  get(): Promise<Profile | null>;
  update(patch: ProfileUpdate): Promise<Profile | null>;
  savePreferences(preferences: Preferences): Promise<Preferences | null>;
  listSessions(): Promise<Omit<ActiveSession, "current">[]>;
  /** Vrai si la session appartenait bien à la personne et a été supprimée. */
  revokeSession(id: string): Promise<boolean>;
}

const COLUMNS = "id, email, full_name, phone, job_title, role, preferences";

type Row = {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  job_title: string | null;
  role: Profile["role"];
  preferences: Json;
};

function toProfile(row: Row): Profile {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    jobTitle: row.job_title,
    role: row.role,
    preferences: parsePreferences(row.preferences),
  };
}

export function createProfileStore(client: TypedSupabaseClient, userId: string): ProfileStore {
  return {
    async get() {
      const row = unwrap(await client.from("users").select(COLUMNS).eq("id", userId).maybeSingle());
      return row ? toProfile(row as Row) : null;
    },

    async update(patch) {
      const changes: { full_name?: string; phone?: string | null; job_title?: string | null } = {};
      if (patch.fullName !== undefined) changes.full_name = patch.fullName;
      if (patch.phone !== undefined) changes.phone = patch.phone;
      if (patch.jobTitle !== undefined) changes.job_title = patch.jobTitle;
      const row = unwrap(
        await client.from("users").update(changes).eq("id", userId).select(COLUMNS).maybeSingle(),
      );
      return row ? toProfile(row as Row) : null;
    },

    async savePreferences(preferences) {
      const row = unwrap(
        await client
          .from("users")
          .update({ preferences: preferences as unknown as NonNullable<Json> })
          .eq("id", userId)
          .select("preferences")
          .maybeSingle(),
      );
      return row ? parsePreferences(row.preferences) : null;
    },

    async listSessions() {
      const rows = unwrap(await client.rpc("list_my_sessions")) ?? [];
      return rows.map((row) => ({
        id: row.id,
        createdAt: new Date(row.created_at).toISOString(),
        lastSeenAt: new Date(row.last_seen_at).toISOString(),
        userAgent: row.user_agent,
        ip: row.ip,
      }));
    },

    async revokeSession(id) {
      return unwrap(await client.rpc("revoke_my_session", { target: id })) === true;
    },
  };
}
