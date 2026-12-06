import { createHash } from "node:crypto";
import type { AuditEvent } from "@primeo/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const events = vi.hoisted(() => vi.fn());
const integrity = vi.hoisted(() => vi.fn());
const record = vi.hoisted(() => vi.fn());
vi.mock("@/services/governance/api", () => ({
  fetchAuditEvents: events,
  fetchAuditIntegrity: integrity,
  recordAuditExport: record,
}));

import { GET } from "../../../apps/web/src/app/api/export/audit/route";
import { ApiError } from "../../../apps/web/src/services/api/client";

const event = (n: number, over: Partial<AuditEvent> = {}): AuditEvent => ({
  id: `a:${n}`,
  occurredAt: "2027-01-01T10:00:00.000Z",
  source: "activity",
  actorType: "user",
  actorId: "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10",
  actorName: "Moussa PDG",
  action: "approval.decided",
  outcome: "denied",
  decision: "refused",
  justification: "Hors périmètre",
  level: 2,
  missionId: null,
  missionReference: "M-2027-000001",
  approvalId: null,
  approvalReference: "V-2027-000001",
  details: {},
  rowHash: "f".repeat(64),
  ...over,
});

const call = (query = "") => GET(new Request(`http://localhost:3000/api/export/audit${query}`));

describe("P65 — export du journal d'audit", () => {
  beforeEach(() => {
    events.mockReset();
    integrity.mockReset().mockResolvedValue({
      intact: true,
      checked: 10,
      brokenIds: [],
      headHash: "a".repeat(64),
    });
    record.mockReset().mockResolvedValue({ ok: true });
  });

  it("CSV : colonnes lisibles, formules neutralisées, empreinte du fichier, export tracé avant remise", async () => {
    events.mockResolvedValue({
      items: [event(1, { justification: '=HYPERLINK("x")' }), event(2)],
      total: 2,
    });
    const response = await call("?decision=refused&level=2");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toMatch(
      /attachment; filename="audit-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const bytes = Buffer.from(await response.clone().arrayBuffer());
    const text = await response.text();
    expect(text).toContain("Horodatage;Acteur;");
    expect(text).toContain("Décision du PDG");
    expect(text).toContain("Refusée");
    expect(text).toContain("'=HYPERLINK");
    const sha = createHash("sha256").update(bytes).digest("hex");
    expect(response.headers.get("x-export-sha256")).toBe(sha);
    expect(response.headers.get("x-audit-chain-intact")).toBe("true");
    expect(record).toHaveBeenCalledWith({
      format: "csv",
      filters: { decision: "refused", level: 2 },
      rows: 2,
      sha256: sha,
      truncated: false,
    });
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ decision: "refused", level: 2 }));
  });

  it("JSON : filtres, intégrité et lignes brutes", async () => {
    events.mockResolvedValue({ items: [event(1)], total: 1 });
    const response = await call("?format=json&agentId=6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10");
    const body = await response.json();
    expect(body).toMatchObject({
      total: 1,
      exported: 1,
      truncated: false,
      integrity: { intact: true },
      items: [{ id: "a:1" }],
    });
  });

  it("filtres invalides : refus avant tout accès aux données", async () => {
    for (const bad of [
      "?decision=x",
      "?level=7",
      "?action=DROP%20TABLE",
      "?format=xml",
      "?from=hier",
    ]) {
      expect((await call(bad)).status, bad).toBe(400);
    }
    expect(events).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it("si la trace de l'export échoue, le fichier n'est pas remis", async () => {
    events.mockResolvedValue({ items: [event(1)], total: 1 });
    record.mockRejectedValue(new Error("base indisponible"));
    const response = await call();
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("Moussa");
  });

  it("session expirée ou droit manquant : message clair", async () => {
    events.mockRejectedValue(
      new ApiError({
        status: 401,
        code: "unauthorized",
        message: "x",
        userMessage: "Session expirée.",
      }),
    );
    expect((await call()).status).toBe(401);
  });
});
