"use server";

import {
  inviteInputSchema,
  rolePermissionBodySchema,
  rolePermissionParamsSchema,
  userChangeSchema,
  idParamsSchema,
  type Invitation,
  type ManagedUser,
  type RoleMatrix,
} from "@primeo/shared";
import { revalidatePath } from "next/cache";
import { runAction, type ActionResult } from "@/services/api/action-result";
import { toFieldErrors } from "@/services/auth/form-state";
import { changeUser, inviteUser, revokeInvitation, setRolePermission } from "./api";

const invalid = (issues: Parameters<typeof toFieldErrors>[0]) => ({
  ok: false as const,
  message: "Vérifiez les champs signalés.",
  fieldErrors: toFieldErrors(issues),
});

export async function changeUserAction(
  id: string,
  change: unknown,
): Promise<ActionResult<ManagedUser>> {
  const parsedId = idParamsSchema.safeParse({ id });
  const parsed = userChangeSchema.safeParse(change);
  if (!parsedId.success || !parsed.success) {
    return { ok: false, message: "Modification invalide." };
  }
  const result = await runAction("access", "Impossible de modifier cet utilisateur.", () =>
    changeUser(parsedId.data.id, parsed.data),
  );
  if (result.ok) revalidatePath("/settings/access");
  return result;
}

export async function inviteUserAction(input: unknown): Promise<ActionResult<Invitation>> {
  const parsed = inviteInputSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error.issues);
  const result = await runAction("access", "Impossible d'enregistrer l'invitation.", () =>
    inviteUser(parsed.data),
  );
  if (result.ok) revalidatePath("/settings/access");
  return result;
}

export async function revokeInvitationAction(id: string): Promise<ActionResult<unknown>> {
  const parsed = idParamsSchema.safeParse({ id });
  if (!parsed.success) return { ok: false, message: "Invitation invalide." };
  const result = await runAction("access", "Impossible de révoquer l'invitation.", () =>
    revokeInvitation(parsed.data.id),
  );
  if (result.ok) revalidatePath("/settings/access");
  return result;
}

export async function setRolePermissionAction(
  role: string,
  code: string,
  granted: boolean,
): Promise<ActionResult<RoleMatrix>> {
  const params = rolePermissionParamsSchema.safeParse({ role, code });
  const body = rolePermissionBodySchema.safeParse({ granted });
  if (!params.success || !body.success) return { ok: false, message: "Modification invalide." };
  return runAction("access", "Impossible de modifier cette permission.", () =>
    setRolePermission(params.data.role, params.data.code, body.data.granted),
  );
}
