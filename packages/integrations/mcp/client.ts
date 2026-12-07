import { assertPublicHttpsUrl } from "../net";

/**
 * Client MCP (Model Context Protocol) — transport « Streamable HTTP » : JSON-RPC 2.0 par POST, réponse en
 * JSON ou en flux SSE. Fonctions : initialize, tools/list, tools/call. Pas de ressources ni de prompts (V1).
 *
 * Sécurité : URL HTTPS publique uniquement (anti-SSRF, résolution revérifiée), pas de redirection, délai et
 * taille de réponse bornés, jeton « Bearer » issu du coffre (jamais journalisé).
 */
export const MCP_PROTOCOL_VERSION = "2025-06-18";

export class McpError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "McpError";
  }
}

export interface McpTool {
  name: string;
  description?: string | undefined;
  inputSchema?: Record<string, unknown> | undefined;
}

export interface McpCallResult {
  isError: boolean;
  text: string;
  truncated: boolean;
}

export interface McpClientOptions {
  url: string;
  bearerToken?: string | undefined;
  fetchImpl?: typeof fetch;
  resolve?: (hostname: string) => Promise<string[]>;
  timeoutMs?: number;
  maxChars?: number;
  /** Tests locaux uniquement : saute le contrôle « adresse publique ». */
  allowPrivateNetwork?: boolean;
}

interface RpcResponse {
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const MAX_BODY_BYTES = 2_000_000;

/** Extrait de la réponse (JSON direct ou flux SSE) le message JSON-RPC portant l'identifiant demandé. */
export function parseRpcBody(contentType: string, body: string, id: number): RpcResponse | null {
  if (contentType.includes("text/event-stream")) {
    for (const block of body.split(/\r?\n\r?\n/)) {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (!data) continue;
      try {
        const message = JSON.parse(data) as RpcResponse;
        if (message.id === id) return message;
      } catch {
        continue;
      }
    }
    return null;
  }
  try {
    const parsed = JSON.parse(body) as RpcResponse | RpcResponse[];
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.find((m) => m.id === id) ?? null;
  } catch {
    return null;
  }
}

export interface McpSession {
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<McpCallResult>;
}

/** Ouvre une session MCP (initialize + notifications/initialized) puis l'expose. */
export async function openMcpSession(options: McpClientOptions): Promise<McpSession> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const maxChars = options.maxChars ?? 20_000;
  const target = options.allowPrivateNetwork
    ? new URL(options.url)
    : await assertPublicHttpsUrl(options.url, options.resolve);
  let nextId = 1;
  let sessionId: string | null = null;

  const post = async (
    payload: unknown,
    expectResponse: boolean,
    id = 0,
  ): Promise<RpcResponse | null> => {
    let response: Response;
    try {
      response = await fetchImpl(target, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
          "User-Agent": "PrimeoCommandCenter/1.0",
          ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
          ...(options.bearerToken ? { Authorization: `Bearer ${options.bearerToken}` } : {}),
        },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      const timeout = error instanceof Error && error.name === "TimeoutError";
      throw new McpError(
        timeout ? "Le serveur MCP n'a pas répondu à temps." : "Le serveur MCP est injoignable.",
        true,
      );
    }
    sessionId = response.headers.get("mcp-session-id") ?? sessionId;
    if (response.status === 401 || response.status === 403) {
      throw new McpError("Le serveur MCP a refusé l'authentification.", false);
    }
    if (response.status === 429 || response.status >= 500) {
      throw new McpError(`Le serveur MCP a répondu ${response.status}.`, true);
    }
    if (!response.ok) throw new McpError(`Le serveur MCP a répondu ${response.status}.`, false);
    if (!expectResponse) return null;
    const text = (await response.text()).slice(0, MAX_BODY_BYTES);
    const message = parseRpcBody(response.headers.get("content-type") ?? "", text, id);
    if (!message) throw new McpError("Réponse MCP illisible.", false);
    if (message.error)
      throw new McpError(`Erreur MCP : ${message.error.message}`.slice(0, 300), false);
    return message;
  };

  const rpc = async (method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    const id = nextId++;
    return (await post({ jsonrpc: "2.0", id, method, params }, true, id))?.result;
  };

  await rpc("initialize", {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "primeo-command-center", version: "1.0.0" },
  });
  await post({ jsonrpc: "2.0", method: "notifications/initialized" }, false);

  return {
    async listTools() {
      const tools: McpTool[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 5; page += 1) {
        const result = (await rpc("tools/list", cursor ? { cursor } : {})) as {
          tools?: McpTool[];
          nextCursor?: string;
        } | null;
        for (const tool of result?.tools ?? []) {
          if (typeof tool?.name === "string") {
            tools.push({
              name: tool.name,
              description:
                typeof tool.description === "string" ? tool.description.slice(0, 500) : undefined,
              inputSchema: tool.inputSchema,
            });
          }
        }
        cursor = result?.nextCursor;
        if (!cursor) break;
      }
      return tools;
    },

    async callTool(name, args) {
      const result = (await rpc("tools/call", { name, arguments: args })) as {
        content?: { type?: string; text?: string }[];
        isError?: boolean;
        structuredContent?: unknown;
      } | null;
      const parts = (result?.content ?? []).map((part) =>
        part.type === "text" && typeof part.text === "string"
          ? part.text
          : `[contenu ${part.type ?? "inconnu"} non affiché]`,
      );
      if (parts.length === 0 && result?.structuredContent !== undefined) {
        parts.push(JSON.stringify(result.structuredContent));
      }
      const text = parts.join("\n");
      return {
        isError: result?.isError === true,
        text: text.slice(0, maxChars),
        truncated: text.length > maxChars,
      };
    },
  };
}
