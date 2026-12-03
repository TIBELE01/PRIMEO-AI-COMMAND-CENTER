import { clientErrorReportSchema, MAX_CLIENT_ERROR_BODY_BYTES } from "@primeo/shared";

/** Fenêtre glissante simple, en mémoire : suffit comme première barrière (l'API limite aussi). */
export function createRateLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const current = now();
    const recent = (hits.get(key) ?? []).filter((time) => current - time < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(current);
    hits.set(key, recent);
    if (hits.size > 5000) {
      const oldest = hits.keys().next().value;
      if (oldest !== undefined) hits.delete(oldest);
    }
    return true;
  };
}

export interface ForwardDependencies {
  apiUrl: string;
  allow: (clientKey: string) => boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Reçoit un rapport d'erreur du navigateur (même origine, donc sans CORS), le valide et le
 * transmet à l'API, qui le purge, le stocke et le journalise. Ne lève jamais d'exception.
 */
export async function forwardClientError(
  request: Request,
  dependencies: ForwardDependencies,
): Promise<Response> {
  const clientKey = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "inconnu";
  if (!dependencies.allow(clientKey)) {
    return Response.json({ error: "rate_limited" }, { status: 429 });
  }

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_CLIENT_ERROR_BODY_BYTES) {
    return Response.json({ error: "payload_too_large" }, { status: 413 });
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return Response.json({ error: "validation_error" }, { status: 400 });
  }
  if (text.length > MAX_CLIENT_ERROR_BODY_BYTES) {
    return Response.json({ error: "payload_too_large" }, { status: 413 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return Response.json({ error: "validation_error" }, { status: 400 });
  }
  const parsed = clientErrorReportSchema.safeParse(payload);
  if (!parsed.success) {
    return Response.json({ error: "validation_error" }, { status: 400 });
  }

  try {
    const response = await (dependencies.fetchImpl ?? fetch)(
      `${dependencies.apiUrl}/client-errors`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
        signal: AbortSignal.timeout(3_000),
      },
    );
    return Response.json({ accepted: response.ok }, { status: response.ok ? 202 : 502 });
  } catch (error) {
    // L'API est injoignable : l'erreur du navigateur reste au moins dans le journal du serveur web.
    console.error(
      JSON.stringify({
        level: "error",
        msg: "Rapport d'erreur client non transmis à l'API",
        reason: error instanceof Error ? error.message : String(error),
        report: { name: parsed.data.name, message: parsed.data.message, route: parsed.data.route },
      }),
    );
    return Response.json({ accepted: false }, { status: 502 });
  }
}
