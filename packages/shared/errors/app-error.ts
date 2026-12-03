import { ZodError } from "zod";

/** Codes d'erreur stables, partagés entre l'API, les workers et l'interface. */
export const ERROR_CODES = [
  "validation_error",
  "unauthorized",
  "forbidden",
  "not_found",
  "conflict",
  "rate_limited",
  "payload_too_large",
  "dependency_unavailable",
  "internal_error",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  validation_error: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  payload_too_large: 413,
  dependency_unavailable: 503,
  internal_error: 500,
};

/** Messages affichables tels quels à l'utilisateur : clairs, en français, sans détail technique. */
export const USER_MESSAGES: Record<ErrorCode, string> = {
  validation_error: "Les informations envoyées ne sont pas valides. Vérifiez-les et réessayez.",
  unauthorized: "Votre session a expiré ou est invalide. Reconnectez-vous.",
  forbidden: "Vous n'avez pas le droit d'effectuer cette action.",
  not_found: "L'élément demandé est introuvable.",
  conflict: "Cette action est en conflit avec l'état actuel. Actualisez la page et réessayez.",
  rate_limited: "Trop de requêtes en peu de temps. Patientez un instant puis réessayez.",
  payload_too_large: "Les données envoyées sont trop volumineuses.",
  dependency_unavailable:
    "Un service nécessaire est momentanément indisponible. Réessayez dans quelques instants.",
  internal_error: "Une erreur inattendue est survenue. L'équipe technique en a été informée.",
};

/** Un champ refusé et la raison, renvoyés au client pour afficher l'erreur au bon endroit. */
export interface FieldIssue {
  field: string;
  message: string;
}

export interface AppErrorOptions {
  /** Champs invalides (erreurs de validation), exposés au client. */
  details?: FieldIssue[];
  /** Message destiné à l'utilisateur ; à défaut, le message standard du code. */
  userMessage?: string;
  /** Contexte technique (journalisé, jamais envoyé au client). */
  context?: Record<string, unknown>;
  cause?: unknown;
}

/**
 * Erreur applicative : porte un code stable, un statut HTTP et un message sûr pour l'utilisateur.
 * `message` reste technique (journaux) ; `userMessage` est le seul texte montré à l'utilisateur.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly userMessage: string;
  readonly context: Record<string, unknown>;
  readonly details: FieldIssue[] | undefined;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.statusCode = STATUS_BY_CODE[code];
    this.userMessage = options.userMessage ?? USER_MESSAGES[code];
    this.context = options.context ?? {};
    this.details = options.details;
  }

  /** Une erreur 5xx est un défaut du système : elle est rapportée. Une 4xx est une erreur d'usage. */
  get isServerFault(): boolean {
    return this.statusCode >= 500;
  }
}

function codeFromStatus(status: number): ErrorCode {
  switch (status) {
    case 400:
    case 422:
      return "validation_error";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 413:
      return "payload_too_large";
    case 429:
      return "rate_limited";
    case 502:
    case 503:
    case 504:
      return "dependency_unavailable";
    default:
      return status >= 400 && status < 500 ? "validation_error" : "internal_error";
  }
}

function statusOf(value: unknown): number | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const status = (value as { statusCode?: unknown }).statusCode;
  return typeof status === "number" && Number.isInteger(status) ? status : undefined;
}

/**
 * Ramène n'importe quelle valeur levée (`throw "texte"`, `null`, erreur de bibliothèque…) à une
 * `AppError`. Un message d'erreur 4xx d'une bibliothèque (ex. corps JSON invalide) n'est jamais
 * montré tel quel : seul le message standard du code l'est.
 */
export function normalizeError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) {
    return new AppError("validation_error", "Données invalides.", {
      cause: error,
      context: { issues: error.issues.map((issue) => ({ path: issue.path, code: issue.code })) },
    });
  }
  const status = statusOf(error);
  const code = status === undefined ? "internal_error" : codeFromStatus(status);
  if (error instanceof Error) {
    return new AppError(code, error.message || error.name, { cause: error });
  }
  return new AppError(code, describeThrown(error), { cause: error });
}

/** Décrit une valeur levée qui n'est pas une `Error`, sans jamais lever elle-même. */
export function describeThrown(value: unknown): string {
  if (value === null || value === undefined) return `Valeur levée : ${String(value)}`;
  if (typeof value === "string") return value;
  try {
    return `Valeur levée non standard : ${JSON.stringify(value)}`;
  } catch {
    return "Valeur levée non sérialisable";
  }
}

/** Corps de réponse d'erreur, identique pour toute l'API. */
export interface ErrorResponseBody {
  error: ErrorCode | string;
  message: string;
  requestId?: string;
  details?: FieldIssue[];
}

export function toErrorResponse(error: AppError, requestId?: string): ErrorResponseBody {
  return {
    error: error.code,
    message: error.userMessage,
    ...(requestId ? { requestId } : {}),
    ...(error.details ? { details: error.details } : {}),
  };
}

/**
 * Empreinte stable d'une erreur : même type + même message normalisé + même première ligne de pile.
 * Sert à regrouper les occurrences et à ne pas inonder les journaux ni les notifications.
 * Les nombres et identifiants sont neutralisés pour que « mission 42 » et « mission 43 » se regroupent.
 */
export function fingerprintError(name: string, message: string, stack?: string): string {
  const normalized = message
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>")
    .replace(/\d+/g, "<n>")
    .slice(0, 200);
  const frame =
    stack
      ?.split("\n")
      .find((line) => line.trim().startsWith("at "))
      ?.trim() ?? "";
  const raw = `${name}|${normalized}|${frame.replace(/:\d+:\d+\)?$/, "")}`;
  // FNV-1a 32 bits : suffisant pour regrouper, sans dépendance cryptographique (isomorphe).
  let hash = 0x811c9dc5;
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
