/**
 * Client Zoho (CRM v6, Books v3). Authentification OAuth 2 par jeton de rafraîchissement : le jeton d'accès
 * (1 h) est obtenu à la demande, gardé en mémoire et renouvelé avant expiration ; un 401 déclenche un unique
 * renouvellement. Les agents n'y accèdent que par les outils `zoho_*` (capacités zoho.read / zoho.write).
 */
export type ZohoDataCenter = "com" | "eu" | "in" | "com.au" | "jp" | "ca" | "sa" | "com.cn";

export class ZohoError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ZohoError";
  }
}

export interface ZohoConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  dataCenter?: ZohoDataCenter | undefined;
  /** Obligatoire pour Zoho Books. */
  booksOrganizationId?: string | undefined;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Modules lisibles et modules où un agent peut créer un enregistrement (liste blanche). */
export const ZOHO_READ_MODULES = ["Leads", "Contacts", "Accounts", "Deals", "Tasks"] as const;
export const ZOHO_WRITE_MODULES = ["Leads", "Contacts", "Tasks"] as const;
export type ZohoReadModule = (typeof ZOHO_READ_MODULES)[number];
export type ZohoWriteModule = (typeof ZOHO_WRITE_MODULES)[number];

export interface ZohoSearch {
  module: ZohoReadModule;
  /** Un et un seul critère. */
  word?: string | undefined;
  email?: string | undefined;
  phone?: string | undefined;
  limit?: number | undefined;
}

export interface ZohoClient {
  crmSearch(search: ZohoSearch): Promise<{ count: number; records: Record<string, unknown>[] }>;
  crmGetRecord(module: ZohoReadModule, id: string): Promise<Record<string, unknown> | null>;
  crmCreateRecord(
    module: ZohoWriteModule,
    data: Record<string, unknown>,
  ): Promise<{ id: string; module: string }>;
  booksListInvoices(input: {
    status?: "sent" | "draft" | "overdue" | "paid" | "unpaid" | "partially_paid" | undefined;
    customerName?: string | undefined;
    limit?: number | undefined;
  }): Promise<{ count: number; invoices: Record<string, unknown>[] }>;
  /** Vérifie les identifiants : obtient un jeton d'accès puis lit l'organisation CRM. */
  check(): Promise<{ ok: boolean; message: string }>;
}

const MAX_RECORDS = 25;

export function createZohoClient(config: ZohoConfig): ZohoClient {
  const fetchImpl = config.fetchImpl ?? fetch;
  const dc = config.dataCenter ?? "com";
  const accounts = `https://accounts.zoho.${dc}`;
  const api = `https://www.zohoapis.${dc}`;
  const timeoutMs = config.timeoutMs ?? 15_000;
  let token: { value: string; expiresAt: number } | null = null;

  const request = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await fetchImpl(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timeout = error instanceof Error && error.name === "TimeoutError";
      throw new ZohoError(
        timeout ? "Zoho n'a pas répondu à temps." : "Zoho est injoignable.",
        true,
      );
    }
  };

  const accessToken = async (force = false): Promise<string> => {
    if (!force && token && token.expiresAt > Date.now() + 60_000) return token.value;
    const response = await request(`${accounts}/oauth/v2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: config.refreshToken,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }),
    });
    const json = (await response.json().catch(() => null)) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    } | null;
    if (!response.ok || !json?.access_token) {
      token = null;
      throw new ZohoError(
        `Authentification Zoho refusée${json?.error ? ` (${json.error})` : ""} : vérifiez le client OAuth, le jeton de rafraîchissement et le centre de données.`,
        response.status >= 500 || response.status === 429,
      );
    }
    token = { value: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
    return token.value;
  };

  const call = async (url: string, init: RequestInit = {}): Promise<unknown> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await request(url, {
        ...init,
        headers: {
          Accept: "application/json",
          Authorization: `Zoho-oauthtoken ${await accessToken(attempt > 0)}`,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
        },
      });
      if (response.status === 401 && attempt === 0) continue;
      if (response.status === 204) return null;
      const text = await response.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      if (response.status === 401) {
        throw new ZohoError("Zoho a refusé le jeton d'accès.", false);
      }
      if (!response.ok) {
        const message = (json as { message?: string; code?: string } | null)?.message;
        throw new ZohoError(
          `Zoho a répondu ${response.status}${message ? ` : ${message}` : ""}.`,
          response.status === 429 || response.status >= 500,
        );
      }
      return json;
    }
    throw new ZohoError("Zoho a refusé le jeton d'accès.", false);
  };

  const booksOrg = (): string => {
    if (!config.booksOrganizationId) {
      throw new ZohoError("Zoho Books n'est pas configuré (ZOHO_BOOKS_ORGANIZATION_ID).", false);
    }
    return config.booksOrganizationId;
  };

  return {
    async crmSearch(search) {
      const criteria = [search.word, search.email, search.phone].filter(Boolean);
      if (criteria.length !== 1)
        throw new ZohoError("Fournissez un seul critère de recherche.", false);
      const params = new URLSearchParams({
        per_page: String(Math.min(search.limit ?? 10, MAX_RECORDS)),
      });
      if (search.word) params.set("word", search.word);
      if (search.email) params.set("email", search.email);
      if (search.phone) params.set("phone", search.phone);
      const json = (await call(`${api}/crm/v6/${search.module}/search?${params}`)) as {
        data?: Record<string, unknown>[];
      } | null;
      const records = (json?.data ?? []).slice(0, MAX_RECORDS);
      return { count: records.length, records };
    },

    async crmGetRecord(module, id) {
      if (!/^\d{5,30}$/.test(id))
        throw new ZohoError("Identifiant d'enregistrement invalide.", false);
      const json = (await call(`${api}/crm/v6/${module}/${id}`)) as {
        data?: Record<string, unknown>[];
      } | null;
      return json?.data?.[0] ?? null;
    },

    async crmCreateRecord(module, data) {
      const json = (await call(`${api}/crm/v6/${module}`, {
        method: "POST",
        body: JSON.stringify({ data: [data], trigger: [] }),
      })) as {
        data?: { code?: string; message?: string; details?: { id?: string } }[];
      } | null;
      const item = json?.data?.[0];
      if (item?.code !== "SUCCESS" || !item.details?.id) {
        throw new ZohoError(
          `Zoho a refusé la création${item?.message ? ` : ${item.message}` : ""}.`,
          false,
        );
      }
      return { id: item.details.id, module };
    },

    async booksListInvoices({ status, customerName, limit }) {
      const params = new URLSearchParams({
        organization_id: booksOrg(),
        per_page: String(Math.min(limit ?? 10, MAX_RECORDS)),
        sort_column: "date",
        sort_order: "D",
      });
      if (status) params.set("status", status);
      if (customerName) params.set("customer_name_contains", customerName);
      const json = (await call(`${api}/books/v3/invoices?${params}`)) as {
        invoices?: Record<string, unknown>[];
      } | null;
      const invoices = (json?.invoices ?? []).slice(0, MAX_RECORDS).map((i) => ({
        invoice_id: i.invoice_id,
        invoice_number: i.invoice_number,
        customer_name: i.customer_name,
        status: i.status,
        date: i.date,
        due_date: i.due_date,
        total: i.total,
        balance: i.balance,
        currency_code: i.currency_code,
      }));
      return { count: invoices.length, invoices };
    },

    async check() {
      try {
        await accessToken(true);
        await call(`${api}/crm/v6/org`);
        return { ok: true, message: "Zoho répond et les identifiants sont valides." };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "Zoho injoignable." };
      }
    },
  };
}
