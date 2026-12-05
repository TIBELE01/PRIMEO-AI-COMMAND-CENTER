import type { MessageSearchHit } from "@primeo/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const search = vi.hoisted(() => vi.fn());
vi.mock("@/services/communication/api", () => ({ searchMessages: search }));

import { GET } from "../../../apps/web/src/app/api/export/messages/route";
import { ApiError } from "../../../apps/web/src/services/api/client";

const hit = (n: number, content = `Message ${n}`): MessageSearchHit => ({
  messageId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  conversationId: "11111111-1111-4111-8111-111111111111",
  conversationTitle: "Budget; T4",
  conversationKind: "direct",
  conversationStatus: "open",
  senderType: n % 2 ? "agent" : "user",
  senderAgentId: null,
  senderName: n % 2 ? "Alice Finance" : null,
  messageKind: null,
  messageType: n === 1 ? "decision" : "message",
  content,
  snippet: content,
  createdAt: "2027-01-01T10:00:00.000Z",
  rank: 0,
});

const call = (query = "") => GET(new Request(`http://localhost:3000/api/export/messages${query}`));

describe("Export des résultats de recherche", () => {
  beforeEach(() => search.mockReset());

  it("CSV : BOM, séparateur « ; », champs échappés, formules neutralisées, en-têtes de téléchargement", async () => {
    search.mockResolvedValue({
      items: [hit(1, '=HYPERLINK("x")'), hit(2, 'Texte; avec "guillemets"')],
      total: 2,
    });
    const response = await call("?q=budget&type=decision&sort=recent");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toMatch(
      /attachment; filename="messages-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = await response.text();
    expect(text.startsWith("Date;Conversation;")).toBe(true);
    expect(text).toContain('"Budget; T4"');
    expect(text).toContain("'=HYPERLINK");
    expect(text).toContain('"Texte; avec ""guillemets"""');
    expect(text).toContain("Décision");
    // Les filtres sont relayés à la recherche.
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({
        q: "budget",
        type: "decision",
        sort: "recent",
        limit: 200,
        offset: 0,
      }),
    );
  });

  it("JSON : total, nombre exporté et résultats", async () => {
    search.mockResolvedValue({ items: [hit(1)], total: 1 });
    const response = await call("?format=json");
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = await response.json();
    expect(body).toMatchObject({ total: 1, exported: 1, truncated: false });
    expect(body.items[0].content).toBe("Message 1");
  });

  it("parcourt les pages de l'API jusqu'au total", async () => {
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => hit(from + i));
    search
      .mockResolvedValueOnce({ items: page(1, 200), total: 250 })
      .mockResolvedValueOnce({ items: page(201, 50), total: 250 });
    const body = await (await call("?format=json")).json();
    expect(body.exported).toBe(250);
    expect(search).toHaveBeenNthCalledWith(2, expect.objectContaining({ offset: 200 }));
  });

  it("filtres invalides : 400 sans appeler l'API ; session expirée : 401 ; panne : 502", async () => {
    expect((await call("?type=autre")).status).toBe(400);
    expect((await call("?q=a")).status).toBe(400);
    expect(search).not.toHaveBeenCalled();
    search.mockRejectedValueOnce(
      new ApiError({
        status: 401,
        code: "unauthorized",
        message: "x",
        userMessage: "Votre session a expiré.",
      }),
    );
    expect((await call()).status).toBe(401);
    search.mockRejectedValueOnce(new Error("boom"));
    expect((await call()).status).toBe(502);
  });
});
