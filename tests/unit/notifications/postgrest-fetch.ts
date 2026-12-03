/** `fetch` simulé pour PostgREST : capture chaque requête et renvoie les réponses prévues dans l'ordre. */
export interface CapturedRequest {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

export function createPostgrestFetch(
  responses: Array<{ status?: number; body?: unknown; headers?: Record<string, string> }>,
) {
  const requests: CapturedRequest[] = [];
  const queue = [...responses];

  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value;
    });
    requests.push({
      method: init?.method ?? "GET",
      url,
      headers,
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
    });
    const next = queue.shift();
    if (!next) throw new Error("Aucune réponse simulée restante.");
    return new Response(next.body === undefined ? null : JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { "content-type": "application/json", ...next.headers },
    });
  }) as typeof fetch;

  return { fetch: fakeFetch, requests };
}
