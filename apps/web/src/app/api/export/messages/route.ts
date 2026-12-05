import {
  CONVERSATION_KIND_LABELS,
  MESSAGE_TYPE_LABELS,
  messageSearchQuerySchema,
  toCsv,
  type MessageSearchHit,
} from "@primeo/shared";
import { z } from "zod";
import { ApiError } from "@/services/api/client";
import { searchMessages } from "@/services/communication/api";

export const dynamic = "force-dynamic";

const PAGE = 200;
/** Plafond d'un export : au-delà, affinez la recherche (période, directeur, type). */
const MAX_ROWS = 5000;

const querySchema = z.intersection(
  messageSearchQuerySchema,
  z.object({ format: z.enum(["csv", "json"]).default("csv") }),
);

const fail = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status, headers: { "Cache-Control": "no-store" } });

const stamp = () => new Date().toISOString().slice(0, 10);

/**
 * Export des résultats d'une recherche (CSV pour tableur, JSON brut). Les mêmes filtres que la
 * recherche ; l'export parcourt les pages de l'API (jeton de session côté serveur uniquement).
 */
export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = querySchema.safeParse(params);
  if (!parsed.success) {
    return fail(400, "validation_error", parsed.error.issues[0]?.message ?? "Filtres invalides.");
  }
  const { format, ...filters } = parsed.data;

  const hits: MessageSearchHit[] = [];
  let total = 0;
  try {
    while (hits.length < MAX_ROWS) {
      const page = await searchMessages({ ...filters, limit: PAGE, offset: hits.length });
      total = page.total;
      hits.push(...page.items);
      if (page.items.length < PAGE || hits.length >= page.total) break;
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return fail(401, "unauthorized", "Votre session a expiré. Reconnectez-vous.");
    }
    if (error instanceof ApiError && error.isClientFault) {
      return fail(error.status ?? 400, error.code, error.userMessage);
    }
    console.error("[export] recherche impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return fail(502, "dependency_unavailable", "L'export est momentanément indisponible.");
  }
  const rows = hits.slice(0, MAX_ROWS);
  const truncated = total > rows.length;
  const headers = {
    "Cache-Control": "no-store",
    "X-Export-Rows": String(rows.length),
    "X-Export-Truncated": String(truncated),
  };

  if (format === "json") {
    return new Response(
      JSON.stringify({ total, exported: rows.length, truncated, items: rows }, null, 2),
      {
        headers: {
          ...headers,
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="messages-${stamp()}.json"`,
        },
      },
    );
  }
  const csv = toCsv(
    [
      "Date",
      "Conversation",
      "Type de conversation",
      "Expéditeur",
      "Nature",
      "Message",
      "Identifiant de la conversation",
    ],
    rows.map((hit) => [
      hit.createdAt,
      hit.conversationTitle ?? "Sans titre",
      CONVERSATION_KIND_LABELS[hit.conversationKind],
      hit.senderType === "user" ? "PDG" : (hit.senderName ?? "Directeur"),
      MESSAGE_TYPE_LABELS[hit.messageType],
      hit.content,
      hit.conversationId,
    ]),
  );
  return new Response(csv, {
    headers: {
      ...headers,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="messages-${stamp()}.csv"`,
    },
  });
}
