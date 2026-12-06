import { createHash } from "node:crypto";
import {
  AUDIT_DECISION_LABELS,
  AUDIT_OUTCOME_LABELS,
  auditFilterSchema,
  describeAuditAction,
  toCsv,
  type AuditEvent,
} from "@primeo/shared";
import { z } from "zod";
import { ApiError } from "@/services/api/client";
import {
  fetchAuditEvents,
  fetchAuditIntegrity,
  recordAuditExport,
} from "@/services/governance/api";

export const dynamic = "force-dynamic";

const PAGE = 200;
/** Plafond d'un export : au-delà, affinez les filtres (période, agent, action). */
const MAX_ROWS = 5000;

const querySchema = z.intersection(
  auditFilterSchema,
  z.object({ format: z.enum(["csv", "json"]).default("csv") }),
);

const fail = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status, headers: { "Cache-Control": "no-store" } });

const stamp = () => new Date().toISOString().slice(0, 10);

/**
 * Export du journal d'audit (CSV pour tableur, JSON brut). Mêmes filtres stricts que la consultation.
 * Le fichier est accompagné de son empreinte SHA-256 et de l'état d'intégrité du journal ; l'export
 * lui-même est écrit au journal (qui, quand, quels filtres, combien de lignes, quelle empreinte) AVANT
 * d'être remis : si cette trace échoue, rien n'est livré.
 */
export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = querySchema.safeParse(params);
  if (!parsed.success) {
    return fail(400, "validation_error", parsed.error.issues[0]?.message ?? "Filtres invalides.");
  }
  const { format, ...filters } = parsed.data;

  const events: AuditEvent[] = [];
  let total = 0;
  let integrity;
  try {
    while (events.length < MAX_ROWS) {
      const page = await fetchAuditEvents({ ...filters, limit: PAGE, offset: events.length });
      total = page.total;
      events.push(...page.items);
      if (page.items.length < PAGE || events.length >= page.total) break;
    }
    integrity = await fetchAuditIntegrity();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return fail(401, "unauthorized", "Votre session a expiré. Reconnectez-vous.");
    }
    if (error instanceof ApiError && error.isClientFault) {
      return fail(error.status ?? 400, error.code, error.userMessage);
    }
    console.error("[export-audit] lecture impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return fail(502, "dependency_unavailable", "L'export est momentanément indisponible.");
  }
  const rows = events.slice(0, MAX_ROWS);
  const truncated = total > rows.length;

  const body =
    format === "json"
      ? JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            filters,
            total,
            exported: rows.length,
            truncated,
            integrity,
            items: rows,
          },
          null,
          2,
        )
      : toCsv(
          [
            "Horodatage",
            "Acteur",
            "Type d'acteur",
            "Nature de l'action",
            "Action (code)",
            "Issue",
            "Décision",
            "Justification",
            "Niveau",
            "Mission",
            "Demande de validation",
            "Empreinte",
          ],
          rows.map((event) => [
            event.occurredAt,
            event.actorName,
            event.actorType,
            describeAuditAction(event.action),
            event.action,
            AUDIT_OUTCOME_LABELS[event.outcome as keyof typeof AUDIT_OUTCOME_LABELS] ??
              event.outcome,
            event.decision
              ? (AUDIT_DECISION_LABELS[event.decision as keyof typeof AUDIT_DECISION_LABELS] ??
                event.decision)
              : "",
            event.justification ?? "",
            event.level,
            event.missionReference ?? "",
            event.approvalReference ?? "",
            event.rowHash ?? "",
          ]),
        );
  const sha256 = createHash("sha256").update(body).digest("hex");

  try {
    await recordAuditExport({
      format,
      filters: filters as Record<string, unknown>,
      rows: rows.length,
      sha256,
      truncated,
    });
  } catch (error) {
    if (error instanceof ApiError && error.isClientFault) {
      return fail(error.status ?? 403, error.code, error.userMessage);
    }
    console.error("[export-audit] trace de l'export impossible", {
      message: error instanceof Error ? error.message : String(error),
    });
    return fail(
      502,
      "dependency_unavailable",
      "L'export n'a pas pu être tracé : il n'est pas remis.",
    );
  }

  return new Response(body, {
    headers: {
      "Cache-Control": "no-store",
      "X-Export-Rows": String(rows.length),
      "X-Export-Truncated": String(truncated),
      "X-Export-Sha256": sha256,
      "X-Audit-Chain-Intact": String(integrity.intact),
      "Content-Type":
        format === "json" ? "application/json; charset=utf-8" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="audit-${stamp()}.${format}"`,
    },
  });
}
