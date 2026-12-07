import { getAccessToken } from "@/services/auth/access-token";
import { API_URL } from "@/utils/env";

export const dynamic = "force-dynamic";

const fail = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Export des rapports filtrés : le navigateur appelle cette route (même origine, cookies de session) ;
 * elle relaie la demande à l'API avec le jeton de la session et renvoie le fichier tel quel.
 * Les droits et les filtres sont appliqués par l'API.
 */
export async function GET(request: Request) {
  const token = await getAccessToken();
  if (!token) return fail(401, "unauthorized", "Votre session a expiré. Reconnectez-vous.");
  const url = new URL("/reports/export", API_URL);
  for (const [key, value] of new URL(request.url).searchParams) url.searchParams.set(key, value);
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return fail(502, "dependency_unavailable", "L'export est momentanément indisponible.");
  }
  if (!upstream.ok) {
    return fail(upstream.status, "export_failed", "L'export n'a pas pu être produit.");
  }
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const name of ["Content-Type", "Content-Disposition"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { headers });
}
