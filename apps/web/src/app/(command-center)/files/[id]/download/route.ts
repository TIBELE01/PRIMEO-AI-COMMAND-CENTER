import { NextResponse } from "next/server";
import { idParamsSchema } from "@primeo/shared";
import { ApiError } from "@/services/api/client";
import { fetchDownload } from "@/services/files/api";

/**
 * Téléchargement : l'API (au nom de la personne connectée) produit un lien signé de 60 secondes
 * et journalise le téléchargement ; la personne y est redirigée. Aucun fichier ne transite par ici.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const parsed = idParamsSchema.safeParse(await context.params);
  if (!parsed.success) return new NextResponse("Fichier introuvable.", { status: 404 });
  try {
    const link = await fetchDownload(parsed.data.id);
    return NextResponse.redirect(link.url, {
      status: 303,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return new NextResponse("Fichier introuvable.", { status: 404 });
    }
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      return new NextResponse("Accès refusé.", { status: error.status });
    }
    console.error("[files] téléchargement impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return new NextResponse("Service momentanément indisponible.", { status: 503 });
  }
}
