import "server-only";

import {
  accessSchema,
  invitationListSchema,
  invitationSchema,
  managedUserListSchema,
  managedUserSchema,
  roleMatrixSchema,
  type InviteInput,
  type UserChange,
} from "@primeo/shared";
import { z } from "zod";
import { callApi } from "@/services/api/client";

export const fetchAccess = () => callApi("/me/access", { schema: accessSchema });
export const fetchUsers = () => callApi("/users", { schema: managedUserListSchema });
export const fetchInvitations = () => callApi("/invitations", { schema: invitationListSchema });
export const fetchRoles = () => callApi("/roles", { schema: roleMatrixSchema });

export const changeUser = (id: string, change: UserChange) =>
  callApi(`/users/${id}`, { schema: managedUserSchema, method: "PATCH", body: change });

export const inviteUser = (input: InviteInput) =>
  callApi("/invitations", { schema: invitationSchema, method: "POST", body: input });

export const revokeInvitation = (id: string) =>
  callApi(`/invitations/${id}`, {
    schema: z.object({ revoked: z.literal(true) }),
    method: "DELETE",
  });

export const setRolePermission = (role: string, code: string, granted: boolean) =>
  callApi(`/roles/${role}/permissions/${code}`, {
    schema: roleMatrixSchema,
    method: "PUT",
    body: { granted },
  });
