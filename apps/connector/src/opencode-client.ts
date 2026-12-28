/**
 * Client minimal de l'API locale OpenCode v2 (boucle locale, authentification HTTP Basic).
 * Le connecteur est le seul à parler à OpenCode : le navigateur et l'API distante n'y accèdent jamais.
 */

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export class OpenCodeError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly errorType?: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "OpenCodeError";
  }
}

export interface OpenCodeModelRef {
  id?: string;
  modelID?: string;
  providerID?: string;
  variant?: string;
}

export interface OpenCodeAgentInfo {
  id: string;
  name: string;
  description?: string;
  mode?: string;
  hidden?: boolean;
  color?: string;
  model?: OpenCodeModelRef;
}

export interface OpenCodeErrorInfo {
  type?: string;
  message?: string;
  status?: number;
  retryAfterMs?: number;
}

export interface OpenCodeAssistantMessage {
  id: string;
  type: "assistant";
  agent?: string;
  model?: OpenCodeModelRef;
  content?: Array<{ type: string; text?: string }>;
  finish?: string;
  error?: OpenCodeErrorInfo;
  time?: { created?: number; completed?: number };
}

export interface OpenCodeUserMessage {
  id: string;
  type: "user";
  text?: string;
  time?: { created?: number };
}

export interface OpenCodeIdleMessage {
  id: string;
  type: "idle";
  outcome?: "succeeded" | "failed" | string;
  error?: OpenCodeErrorInfo;
  time?: { created?: number };
}

export interface OpenCodeSyntheticMessage {
  id: string;
  type: "synthetic";
  text?: string;
  description?: string;
  time?: { created?: number };
}

export type OpenCodeMessage =
  | OpenCodeAssistantMessage
  | OpenCodeUserMessage
  | OpenCodeIdleMessage
  | OpenCodeSyntheticMessage
  | { id: string; type: string };

export interface OpenCodeSessionInfo {
  id: string;
  parentID?: string | null;
  agent?: string;
  model?: OpenCodeModelRef;
  outcome?: string | null;
  title?: string;
  time?: { created?: number; updated?: number; busy?: number; idle?: number | null };
}

export interface OpenCodeForm {
  id: string;
  sessionID?: string;
  sessionId?: string;
  action?: string;
  type?: string;
  title?: string;
  message?: string;
}

/** Modèles gratuits du fournisseur `opencode` (coût 0, aucun DeepSeek payant), par ordre de repli. */
export const OPENCODE_FREE_FALLBACK_MODELS: OpenCodeModelRef[] = [
  { providerID: "opencode", modelID: "big-pickle" },
  { providerID: "opencode", modelID: "nemotron-3.5-lightning-free" },
  { providerID: "opencode", modelID: "flint-v1.1-free" },
  { providerID: "opencode", modelID: "muse-ember-1.1-free" },
  { providerID: "opencode", modelID: "hy4-flash-free" },
  { providerID: "opencode", modelID: "iceman-free" },
  { providerID: "opencode", modelID: "nemotron-3.5-super-vl-free" },
  { providerID: "opencode", modelID: "mimo-v2.6-flash-free" },
];

export function freeLimitInfo(error: unknown): { retryAfterMs: number | null; message: string } | null {
  const candidate = error as
    | {
        status?: number;
        message?: string;
        errorType?: string;
        retryAfterMs?: number;
        error?: OpenCodeErrorInfo;
      }
    | null
    | undefined;
  const info = candidate?.error ?? (candidate as OpenCodeErrorInfo | null | undefined);
  const text = `${candidate?.message ?? ""} ${info?.message ?? ""}`;
  const isFreeLimit =
    info?.type === "provider.free-limit" ||
    candidate?.errorType === "provider.free-limit" ||
    info?.status === 429 ||
    candidate?.status === 429 ||
    /free usage limit|provider\.free-limit/i.test(text);
  if (!isFreeLimit) return null;
  const retry =
    (typeof info?.retryAfterMs === "number" && info.retryAfterMs > 0 ? info.retryAfterMs : null) ??
    (typeof candidate?.retryAfterMs === "number" && candidate.retryAfterMs > 0
      ? candidate.retryAfterMs
      : null);
  return {
    retryAfterMs: retry,
    message: info?.message || candidate?.message || "Limite d'usage gratuite atteinte (HTTP 429).",
  };
}

export interface OpenCodePermissionRequest {
  id: string;
  sessionID: string;
  action: string;
  resources: string[];
  message?: string;
  metadata?: Record<string, unknown>;
}

export interface OpenCodeMcpServer {
  name: string;
  status?: unknown;
  title?: string;
}

export interface OpenCodeAutomationInfo {
  id: string;
  name: string;
  status?: unknown;
  running?: boolean;
  lastOutcome?: unknown;
}

export type OpenCodePermissionReply = "once" | "reject";

interface RequestOptions {
  query?: Record<string, string | undefined> | undefined;
  body?: unknown;
  timeoutMs?: number | undefined;
}

export class OpenCodeClient {
  private readonly authHeader: string;

  constructor(
    private readonly options: {
      baseUrl: string;
      password: string;
      teamDir: string;
      fetchImpl?: FetchLike;
      defaultTimeoutMs?: number;
    },
  ) {
    this.authHeader = `Basic ${Buffer.from(`opencode:${options.password}`, "utf8").toString("base64")}`;
  }

  private get fetchImpl(): FetchLike {
    return this.options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const url = new URL(path, `${this.options.baseUrl}/`);
    for (const [key, value] of Object.entries(opts.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, value);
    }
    const headers: Record<string, string> = {
      Authorization: this.authHeader,
      Accept: "application/json",
    };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method,
        headers,
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        signal: AbortSignal.timeout(opts.timeoutMs ?? this.options.defaultTimeoutMs ?? 30_000),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "erreur réseau";
      throw new OpenCodeError(0, `API OpenCode injoignable (${reason}).`);
    }
    const text = await response.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!response.ok) {
      const body =
        parsed && typeof parsed === "object" && parsed !== null
          ? (parsed as Record<string, unknown>)
          : {};
      const nested =
        body.error && typeof body.error === "object" && body.error !== null
          ? (body.error as Record<string, unknown>)
          : {};
      const rawMessage = body.message ?? nested.message;
      const message =
        typeof rawMessage === "string" && rawMessage.length > 0
          ? rawMessage
          : `HTTP ${response.status}`;
      const rawRetry = nested.retryAfterMs ?? body.retryAfterMs;
      const retryAfterMs =
        typeof rawRetry === "number" && Number.isFinite(rawRetry) && rawRetry > 0
          ? rawRetry
          : undefined;
      const errorType =
        typeof (nested.type ?? body.type) === "string"
          ? String(nested.type ?? body.type)
          : undefined;
      throw new OpenCodeError(response.status, `OpenCode : ${message}`, errorType, retryAfterMs);
    }
    return parsed as T;
  }

  private locationQuery() {
    return { "location[directory]": this.options.teamDir };
  }

  async listAgents(): Promise<OpenCodeAgentInfo[]> {
    const result = await this.request<{ data?: OpenCodeAgentInfo[] }>("GET", "/api/agent", {
      query: this.locationQuery(),
    });
    return result.data ?? [];
  }

  async createSession(input: { title: string; agent: string }): Promise<string> {
    // Laisse OpenCode générer l'identifiant de session : les identifiants imposés par le client
    // se heurtent au quota des modèles gratuits (HTTP 429 provider.free-limit).
    const result = await this.request<{ data?: { id?: string } }>("POST", "/api/session", {
      body: {
        title: input.title,
        agent: input.agent,
        location: { directory: this.options.teamDir },
      },
    });
    const id = result.data?.id;
    if (!id) throw new OpenCodeError(500, "OpenCode n'a pas renvoyé d'identifiant de session.");
    return id;
  }

  async sendPrompt(
    sessionId: string,
    input: { id: string; text: string; model?: OpenCodeModelRef | undefined },
  ): Promise<void> {
    const body: Record<string, unknown> = { id: input.id, text: input.text };
    if (input.model) body.model = input.model;
    await this.request<unknown>("POST", `/api/session/${encodeURIComponent(sessionId)}/prompt`, {
      body,
    });
  }

  /**
   * Lit les messages les plus récents (order=desc) puis les remet dans l'ordre chronologique :
   * évite d'être aveugle quand une session dépasse la limite de lecture de l'API.
   */
  async getMessages(sessionId: string, limit = 100): Promise<OpenCodeMessage[]> {
    const result = await this.request<{ data?: OpenCodeMessage[] }>(
      "GET",
      `/api/session/${encodeURIComponent(sessionId)}/message`,
      { query: { limit: String(limit), order: "desc" } },
    );
    return [...(result.data ?? [])].reverse();
  }

  async listSessions(input: { parentID?: string; limit?: number } = {}): Promise<OpenCodeSessionInfo[]> {
    const result = await this.request<{ data?: OpenCodeSessionInfo[] }>("GET", "/api/session", {
      query: {
        ...this.locationQuery(),
        ...(input.parentID ? { parentID: input.parentID } : {}),
        ...(input.limit ? { limit: String(input.limit) } : {}),
      },
    });
    return result.data ?? [];
  }

  async listForms(): Promise<OpenCodeForm[]> {
    const result = await this.request<{ data?: OpenCodeForm[] }>("GET", "/api/form", {
      query: this.locationQuery(),
    });
    return result.data ?? [];
  }

  /** Annule une form orpheline (question bloquante) en laissant un message explicite dans la session. */
  async cancelForm(sessionId: string, formId: string, message?: string): Promise<void> {
    await this.request<unknown>(
      "DELETE",
      `/api/session/${encodeURIComponent(sessionId)}/form/${encodeURIComponent(formId)}`,
      { query: message ? { message } : undefined },
    );
  }

  async listInbox(sessionId: string): Promise<unknown[]> {
    const result = await this.request<{ data?: unknown[] }>(
      "GET",
      `/api/session/${encodeURIComponent(sessionId)}/inbox`,
    );
    return result.data ?? [];
  }

  async getActiveSessions(): Promise<Record<string, unknown>> {
    const result = await this.request<{ data?: Record<string, unknown> }>(
      "GET",
      "/api/session/active",
    );
    return result.data ?? {};
  }

  async interrupt(sessionId: string): Promise<{ interrupted: boolean }> {
    const result = await this.request<{ interrupted?: boolean }>(
      "POST",
      `/api/session/${encodeURIComponent(sessionId)}/interrupt`,
    );
    return { interrupted: result.interrupted === true };
  }

  async listPermissions(): Promise<OpenCodePermissionRequest[]> {
    const result = await this.request<{ data?: OpenCodePermissionRequest[] }>(
      "GET",
      "/api/permission/request",
      { query: this.locationQuery() },
    );
    return result.data ?? [];
  }

  /** Répond à une demande de permission : « once » ou « reject » uniquement (jamais « always »). */
  async replyPermission(input: {
    sessionId: string;
    requestId: string;
    decision: OpenCodePermissionReply;
    message?: string | null;
  }): Promise<void> {
    if (input.decision !== "once" && input.decision !== "reject") {
      throw new Error(
        "Décision de permission interdite : seules « once » et « reject » sont autorisées.",
      );
    }
    const body: Record<string, unknown> = { decision: input.decision };
    if (input.message) body.message = input.message;
    await this.request<unknown>(
      "POST",
      `/api/session/${encodeURIComponent(input.sessionId)}/permission/${encodeURIComponent(input.requestId)}/reply`,
      { body },
    );
  }

  async listMcpServers(): Promise<OpenCodeMcpServer[]> {
    const result = await this.request<{ data?: OpenCodeMcpServer[] }>("GET", "/api/mcp", {
      query: this.locationQuery(),
    });
    return result.data ?? [];
  }

  async listAutomations(): Promise<OpenCodeAutomationInfo[]> {
    const result = await this.request<{ data?: OpenCodeAutomationInfo[] }>(
      "GET",
      "/api/experimental/automation",
      { query: { directory: this.options.teamDir } },
    );
    return result.data ?? [];
  }
}
