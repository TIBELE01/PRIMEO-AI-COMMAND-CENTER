/**
 * Exécuté une fois au démarrage du serveur Next.js : la configuration de l'interface est
 * validée par le module central. En cas d'erreur, le serveur s'arrête avec un message clair.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  const { loadEnvironment } = await import("@primeo/security/secrets");
  loadEnvironment("web");
}

/**
 * Appelé par Next.js pour TOUTE erreur survenue côté serveur (rendu, action serveur, route).
 * Écrit une ligne JSON structurée, purgée des secrets, avec la référence (`digest`) affichée à
 * l'utilisateur pour retrouver l'erreur.
 */
export async function onRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routerKind: string; routePath: string; routeType: string },
) {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    console.error(error);
    return;
  }
  const { redactSecrets } = await import("@primeo/security/secrets");
  const err = error instanceof Error ? error : new Error(String(error));
  console.error(
    JSON.stringify({
      level: "error",
      source: "web-server",
      msg: redactSecrets(err.message),
      name: err.name,
      digest: (error as { digest?: string } | null)?.digest,
      stack: err.stack ? redactSecrets(err.stack).split("\n").slice(0, 12).join("\n") : undefined,
      request: { method: request.method, path: request.path.split("?")[0] },
      route: { path: context.routePath, type: context.routeType, router: context.routerKind },
    }),
  );
}
