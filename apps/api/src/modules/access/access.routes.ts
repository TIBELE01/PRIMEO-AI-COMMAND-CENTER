import type { AccessStore } from "@primeo/integrations/supabase";
import {
  AppError,
  accessSchema,
  idParamsSchema,
  invitationListSchema,
  invitationSchema,
  inviteInputSchema,
  managedUserListSchema,
  managedUserSchema,
  roleMatrixSchema,
  rolePermissionBodySchema,
  rolePermissionParamsSchema,
  userChangeSchema,
  userRoleSchema,
  type PermissionCode,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type AccessStoreFactory = (accessToken: string) => AccessStore;

/**
 * Utilisateurs humains, invitations, rôles et permissions. Les droits sont vérifiés deux fois :
 * ici (refus net 403) et dans la base (fonctions et RLS), qui reste la dernière barrière.
 */
export const registerAccessRoutes: ApiModule<{ createStore: AccessStoreFactory }> = (
  app,
  { requireUser, requirePermission },
  { createStore },
) => {
  const storeOf = (user: { accessToken: string }) => createStore(user.accessToken);
  const security = [{ bearerAuth: [] }];
  const guard = (code: PermissionCode) => [requireUser, requirePermission(code)];

  app.get(
    "/me/access",
    {
      onRequest: requireUser,
      schema: {
        tags: ["Accès"],
        summary: "Mon rôle et mes permissions",
        description:
          "Sert à adapter l'interface : la base reste l'autorité qui applique les droits.",
        security,
        response: { 200: accessSchema, ...privateErrorResponses() },
      },
    },
    async (request) => {
      const user = request.currentUser!;
      const permissions = (await storeOf(user).myPermissions()).sort();
      return { role: userRoleSchema.parse(user.role), permissions } as never;
    },
  );

  app.get(
    "/users",
    {
      onRequest: guard("users.read"),
      schema: {
        tags: ["Accès"],
        summary: "Utilisateurs",
        security,
        response: { 200: managedUserListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await storeOf(request.currentUser!).listUsers() }),
  );

  app.patch(
    "/users/:id",
    {
      onRequest: guard("users.manage"),
      schema: {
        tags: ["Accès"],
        summary: "Changer le rôle ou l'état d'un utilisateur",
        description:
          "Impossible sur soi-même ; il reste toujours au moins un dirigeant actif. Changement journalisé.",
        security,
        params: idParamsSchema,
        body: userChangeSchema,
        response: {
          200: managedUserSchema,
          ...privateErrorResponses(400, 404),
        },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      const { id } = request.params;
      if (request.body.role !== undefined) await store.setUserRole(id, request.body.role);
      if (request.body.isActive !== undefined) await store.setUserActive(id, request.body.isActive);
      const user = (await store.listUsers()).find((item) => item.id === id);
      if (!user) {
        throw new AppError("not_found", "Utilisateur introuvable.", {
          userMessage: "Cet utilisateur est introuvable.",
        });
      }
      return user;
    },
  );

  app.get(
    "/invitations",
    {
      onRequest: guard("users.read"),
      schema: {
        tags: ["Accès"],
        summary: "Invitations",
        security,
        response: { 200: invitationListSchema, ...privateErrorResponses() },
      },
    },
    async (request) => ({ items: await storeOf(request.currentUser!).listInvitations() }),
  );

  app.post(
    "/invitations",
    {
      onRequest: guard("users.manage"),
      schema: {
        tags: ["Accès"],
        summary: "Inviter un collaborateur",
        description:
          "Enregistre l'invitation (rôle administrateur ou observateur uniquement). La personne obtient ce rôle en créant son compte avec cette adresse ; aucun e-mail n'est envoyé par l'application.",
        security,
        body: inviteInputSchema,
        response: { 201: invitationSchema, ...privateErrorResponses(400, 409) },
      },
    },
    async (request, reply) => {
      const invitation = await storeOf(request.currentUser!).invite(
        request.body.email,
        request.body.role,
      );
      return reply.status(201).send(invitation);
    },
  );

  app.delete(
    "/invitations/:id",
    {
      onRequest: guard("users.manage"),
      schema: {
        tags: ["Accès"],
        summary: "Révoquer une invitation ouverte",
        security,
        params: idParamsSchema,
        response: { 200: z.object({ revoked: z.literal(true) }), ...privateErrorResponses(404) },
      },
    },
    async (request) => {
      const revoked = await storeOf(request.currentUser!).revokeInvitation(request.params.id);
      if (!revoked) {
        throw new AppError("not_found", "Invitation introuvable ou déjà close.", {
          userMessage: "Cette invitation n'est plus ouverte.",
        });
      }
      return { revoked: true as const };
    },
  );

  app.get(
    "/roles",
    {
      onRequest: guard("roles.read"),
      schema: {
        tags: ["Accès"],
        summary: "Rôles et permissions attribuées",
        security,
        response: { 200: roleMatrixSchema, ...privateErrorResponses() },
      },
    },
    async (request) => storeOf(request.currentUser!).roleMatrix(),
  );

  app.put(
    "/roles/:role/permissions/:code",
    {
      onRequest: guard("roles.manage"),
      schema: {
        tags: ["Accès"],
        summary: "Accorder ou retirer une permission à un rôle",
        description:
          "Les permissions du rôle executive ne sont pas modifiables. Changement journalisé.",
        security,
        params: rolePermissionParamsSchema,
        body: rolePermissionBodySchema,
        response: { 200: roleMatrixSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) => {
      const store = storeOf(request.currentUser!);
      const { role, code } = request.params;
      await store.setRolePermission(role, code, request.body.granted);
      return store.roleMatrix();
    },
  );
};
