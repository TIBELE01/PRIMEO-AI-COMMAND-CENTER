import type { Invitation, ManagedUser, RoleMatrix, UserRoleValue } from "@primeo/shared";
import type { TypedSupabaseClient } from "./clients";
import { DatabaseError } from "./errors";
import { unwrap } from "./query";

/** Gestion des utilisateurs humains, des invitations et des rôles (sous la RLS de la personne). */
export interface AccessStore {
  myPermissions(): Promise<string[]>;
  listUsers(): Promise<ManagedUser[]>;
  setUserRole(userId: string, role: UserRoleValue): Promise<void>;
  setUserActive(userId: string, active: boolean): Promise<void>;
  listInvitations(): Promise<Invitation[]>;
  invite(email: string, role: "administrator" | "observer"): Promise<Invitation>;
  /** Vrai si une invitation ouverte a été révoquée. */
  revokeInvitation(id: string): Promise<boolean>;
  roleMatrix(): Promise<RoleMatrix>;
  setRolePermission(role: UserRoleValue, code: string, granted: boolean): Promise<void>;
}

type InvitationRow = {
  id: string;
  email: string;
  role: UserRoleValue;
  expires_at: string;
  created_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
};

const INVITATION_COLUMNS = "id, email, role, expires_at, created_at, accepted_at, revoked_at";

function toInvitation(row: InvitationRow, now = Date.now()): Invitation {
  const status = row.accepted_at
    ? "accepted"
    : row.revoked_at
      ? "revoked"
      : new Date(row.expires_at).getTime() < now
        ? "expired"
        : "open";
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    expiresAt: new Date(row.expires_at).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
    status,
  };
}

export function createAccessStore(client: TypedSupabaseClient): AccessStore {
  return {
    async myPermissions() {
      return unwrap(await client.rpc("my_permissions")) ?? [];
    },

    async listUsers() {
      const rows =
        unwrap(
          await client
            .from("users")
            .select("id, email, full_name, job_title, role, is_active, last_seen_at")
            .order("full_name"),
        ) ?? [];
      return rows.map((row) => ({
        id: row.id,
        email: row.email,
        fullName: row.full_name,
        jobTitle: row.job_title,
        role: row.role,
        isActive: row.is_active,
        lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
      }));
    },

    async setUserRole(userId, role) {
      unwrap(await client.rpc("set_user_role", { p_user: userId, p_role: role }));
    },

    async setUserActive(userId, active) {
      unwrap(await client.rpc("set_user_active", { p_user: userId, p_active: active }));
    },

    async listInvitations() {
      const rows =
        unwrap(
          await client
            .from("user_invitations")
            .select(INVITATION_COLUMNS)
            .order("created_at", { ascending: false })
            .limit(100),
        ) ?? [];
      return rows.map((row) => toInvitation(row as InvitationRow));
    },

    async invite(email, role) {
      const id = unwrap(await client.rpc("invite_user", { p_email: email, p_role: role }));
      if (!id) throw new DatabaseError({ message: "Invitation non créée." });
      const row = unwrap(
        await client.from("user_invitations").select(INVITATION_COLUMNS).eq("id", id).single(),
      );
      return toInvitation(row as InvitationRow);
    },

    async revokeInvitation(id) {
      return unwrap(await client.rpc("revoke_invitation", { p_id: id })) === true;
    },

    async roleMatrix() {
      const rows = unwrap(await client.from("role_permissions").select("role, permission")) ?? [];
      const byRole = new Map<UserRoleValue, string[]>([
        ["executive", []],
        ["administrator", []],
        ["observer", []],
      ]);
      for (const row of rows) byRole.get(row.role)?.push(row.permission);
      return {
        roles: [...byRole].map(([role, permissions]) => ({
          role,
          permissions: permissions.sort() as RoleMatrix["roles"][number]["permissions"],
        })),
      };
    },

    async setRolePermission(role, code, granted) {
      unwrap(
        await client.rpc("set_role_permission", {
          p_role: role,
          p_permission: code,
          p_granted: granted,
        }),
      );
    },
  };
}
