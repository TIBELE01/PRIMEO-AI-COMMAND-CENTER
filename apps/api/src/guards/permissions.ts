import { AppError, type PermissionCode } from "@primeo/shared";
import type { FastifyRequest } from "fastify";

/** Charge les permissions de la personne (au nom de son jeton, donc sous sa RLS). */
export type PermissionLoader = (accessToken: string) => Promise<string[]>;

const cache = new WeakMap<FastifyRequest, Promise<string[]>>();

export function createPermissionGuard(loadPermissions: PermissionLoader) {
  return (code: PermissionCode) =>
    async function requirePermission(request: FastifyRequest) {
      const user = request.currentUser;
      if (!user) {
        throw new AppError("unauthorized", "Garde de permission sans authentification.");
      }
      let pending = cache.get(request);
      if (!pending) {
        pending = loadPermissions(user.accessToken);
        cache.set(request, pending);
      }
      const granted = await pending;
      if (!granted.includes(code)) {
        throw new AppError("forbidden", `Permission manquante : ${code}.`, {
          userMessage: "Vous n'avez pas la permission d'effectuer cette action.",
          context: { permission: code, userId: user.id },
        });
      }
    };
}
