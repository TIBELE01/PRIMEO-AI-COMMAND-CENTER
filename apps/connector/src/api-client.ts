import type { ConnectorCommand, OpenCodeSnapshot } from "@primeo/shared";

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface SyncAgentInput {
  opencodeId: string;
  name: string;
  displayName: string;
  description: string | null;
  role: "dg" | "direction" | "operationnel";
  direction: string | null;
  mode: string | null;
  modelProvider: string | null;
  modelName: string | null;
  color: string | null;
  sortOrder: number;
  isPrimary: boolean;
  metadata: Record<string, unknown>;
}

export interface SyncRequestInput {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  priority: string | null;
  sourceFile: string | null;
  metadata: Record<string, unknown>;
}

export interface SyncPermissionInput {
  requestId: string;
  sessionId: string;
  action: string;
  resources: string[];
  message: string | null;
  agentOpencodeId: string | null;
  metadata: Record<string, unknown>;
}

export interface PushMessageInput {
  id?: string | undefined;
  opencodeMessageId?: string | null | undefined;
  role: "user" | "assistant" | "system";
  content: string;
  status: "queued" | "sent" | "streaming" | "done" | "error";
  metadata: Record<string, unknown>;
}

export interface BoundThread {
  threadId: string;
  sessionId: string;
  agentOpenCodeId: string;
  lastMessageAt: string | null;
}

export interface HeartbeatResult {
  connectorId: string;
  name: string;
  serverTime: string;
  heartbeatSeconds: number;
  pollSeconds: number;
  syncSeconds: number;
}

/** Client des routes /connector/* de l'API du Command Center (HTTPS sortant, jeton connecteur). */
export class PrimeoApiClient {
  private readonly baseUrl: string;

  constructor(
    private readonly options: {
      baseUrl: string;
      token: string;
      fetchImpl?: FetchLike;
      timeoutMs?: number;
    },
  ) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
  }

  private get fetchImpl(): FetchLike {
    return this.options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.options.token}`,
      Accept: "application/json",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 30_000),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "erreur réseau";
      throw new ApiError(0, `API Command Center injoignable (${reason}).`);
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
      let message = `HTTP ${response.status}`;
      if (parsed && typeof parsed === "object" && parsed !== null) {
        const record = parsed as { message?: unknown; error?: unknown };
        if (typeof record.message === "string") message = record.message;
        else if (typeof record.error === "string") message = record.error;
      }
      throw new ApiError(response.status, `API (${response.status}) : ${message}`);
    }
    return parsed as T;
  }

  heartbeat(input: {
    version: string;
    metadata: Record<string, unknown>;
  }): Promise<HeartbeatResult> {
    return this.request("POST", "/connector/heartbeat", input);
  }

  async claimCommands(limit = 3): Promise<ConnectorCommand[]> {
    const result = await this.request<{ commands?: ConnectorCommand[] }>(
      "POST",
      "/connector/commands/claim",
      { limit },
    );
    return result.commands ?? [];
  }

  completeCommand(
    commandId: string,
    input: { status: "done" | "error"; result?: Record<string, unknown>; error?: string },
  ): Promise<{ ok: true }> {
    return this.request(
      "POST",
      `/connector/commands/${encodeURIComponent(commandId)}/complete`,
      input,
    );
  }

  syncAgents(input: {
    agents: SyncAgentInput[];
    snapshot: OpenCodeSnapshot;
  }): Promise<{ ok: true; count: number }> {
    return this.request("POST", "/connector/agents/sync", input);
  }

  syncRequests(requests: SyncRequestInput[]): Promise<{ ok: true; count: number }> {
    return this.request("POST", "/connector/requests/sync", { requests });
  }

  syncPermissions(permissions: SyncPermissionInput[]): Promise<{ ok: true; count: number }> {
    return this.request("POST", "/connector/permissions/sync", { permissions });
  }

  watchdogMissions(): Promise<{ ok: true; flagged: number }> {
    return this.request("POST", "/connector/missions/watchdog", {});
  }

  pushMessages(input: {
    threadId: string;
    sessionId?: string | undefined;
    messages: PushMessageInput[];
  }): Promise<{ ok: true; ids: string[] }> {
    return this.request("POST", "/connector/messages", input);
  }

  async listBoundThreads(): Promise<BoundThread[]> {
    const result = await this.request<{ items?: BoundThread[] }>("GET", "/connector/threads");
    return result.items ?? [];
  }
}
