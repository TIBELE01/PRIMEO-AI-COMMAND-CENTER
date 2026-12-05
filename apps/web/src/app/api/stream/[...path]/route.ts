import { getAccessToken } from "@/services/auth/access-token";
import { API_URL } from "@/utils/env";

export const dynamic = "force-dynamic";

const ID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

/** Seuls ces chemins sont relayés vers l'API : liste blanche, jamais de chemin libre. */
const TARGETS: { pattern: RegExp; to: (match: RegExpMatchArray) => string }[] = [
  { pattern: new RegExp(`^agents/(${ID})$`), to: (m) => `/agents/${m[1]}/invoke/stream` },
  {
    pattern: new RegExp(
      `^conversations/(${ID})/(messages|consolidate|deliverable|regenerate|edit)$`,
    ),
    to: (m) => `/conversations/${m[1]}/${m[2]}`,
  },
  { pattern: /^missions$/, to: () => "/missions/team" },
];

const json = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Relais du flux de réponse (SSE) entre le navigateur et l'API. Le jeton de session reste côté
 * serveur : le navigateur ne le voit jamais. Réservé aux requêtes de la même origine.
 */
export async function POST(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.headers.get("host")) {
    return json(403, "forbidden", "Origine non autorisée.");
  }
  const { path } = await context.params;
  const joined = path.join("/");
  const target = TARGETS.map((entry) => {
    const match = joined.match(entry.pattern);
    return match ? entry.to(match) : null;
  }).find((value): value is string => value !== null);
  if (!target) return json(404, "not_found", "Ressource introuvable.");

  const token = await getAccessToken();
  if (!token) return json(401, "unauthorized", "Votre session a expiré. Reconnectez-vous.");

  let upstream: Response;
  try {
    upstream = await fetch(new URL(target, API_URL), {
      method: "POST",
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: await request.text(),
      signal: request.signal,
    });
  } catch {
    return json(
      503,
      "dependency_unavailable",
      "Le service est momentanément injoignable. Réessayez dans un instant.",
    );
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "Content-Type": upstream.headers.get("content-type") ?? "application/json",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
