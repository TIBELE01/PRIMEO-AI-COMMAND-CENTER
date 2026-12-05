import { getAccessToken } from "@/services/auth/access-token";
import { API_URL } from "@/utils/env";

export const dynamic = "force-dynamic";

const json = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Relais vers l'API vocale (`/voice/transcribe`). Le jeton de session et la clé ElevenLabs restent côté
 * serveur. Réservé aux requêtes de la même origine ; le corps est transmis tel quel (l'API le valide).
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.headers.get("host")) {
    return json(403, "forbidden", "Origine non autorisée.");
  }
  const token = await getAccessToken();
  if (!token) return json(401, "unauthorized", "Votre session a expiré. Reconnectez-vous.");

  let upstream: Response;
  try {
    upstream = await fetch(new URL("/voice/transcribe", API_URL), {
      method: "POST",
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: await request.text(),
      signal: request.signal,
    });
  } catch {
    return json(503, "dependency_unavailable", "Le service vocal est momentanément injoignable.");
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "Content-Type": upstream.headers.get("content-type") ?? "application/json",
      "Cache-Control": "no-store",
    },
  });
}
