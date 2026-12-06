// @vitest-environment jsdom
import type { AuditEvent, AuditList } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AuditDashboard,
  auditExportHref,
  toAuditFilters,
} from "../../../apps/web/src/components/audit/audit-dashboard";
import { expectNoA11yViolations } from "../ui/a11y";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const event = (n: number, over: Partial<AuditEvent> = {}): AuditEvent => ({
  id: `a:${n}`,
  occurredAt: "2027-01-01T10:00:00.000Z",
  source: "activity",
  actorType: "user",
  actorId: null,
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
  rowHash: null,
  ...over,
});
const list = (items: AuditEvent[], total = items.length): AuditList => ({ items, total });
const wrap = (node: ReactNode) => render(<ToastProvider>{node}</ToastProvider>);
const agents = [{ id: "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10", name: "Clara" }];

describe("P65 — tableau de bord de sécurité", () => {
  it("liste horodatage, acteur, nature, décision et justification ; accessible", async () => {
    const { container } = wrap(
      <AuditDashboard
        initial={list([
          event(1),
          event(2, {
            action: "approval.decided",
            decision: "validated",
            outcome: "success",
            justification: "Budget disponible",
            actorName: "Awa",
          }),
        ])}
        agents={agents}
        canExport
        actions={{ refresh: vi.fn(), verify: vi.fn() }}
      />,
    );
    const table = within(screen.getByRole("table"));
    expect(table.getAllByText("Décision du PDG")).toHaveLength(2);
    expect(table.getByText("Refusée")).toBeTruthy();
    expect(table.getByText("Validée")).toBeTruthy();
    expect(table.getByText("Hors périmètre")).toBeTruthy();
    expect(table.getByText("Budget disponible")).toBeTruthy();
    await expectNoA11yViolations(container);
  });

  it("applique des filtres stricts et recharge depuis le début", async () => {
    const refresh = vi.fn(async () => ({ ok: true as const, data: list([event(3)], 1) }));
    wrap(
      <AuditDashboard
        initial={list([event(1)], 120)}
        agents={agents}
        canExport
        actions={{ refresh, verify: vi.fn() }}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText("Décision"), "refused");
    await userEvent.selectOptions(screen.getByLabelText("Niveau"), "3");
    await userEvent.type(screen.getByLabelText("Recherche"), "budget");
    await userEvent.click(screen.getByRole("button", { name: "Appliquer les filtres" }));
    await waitFor(() =>
      expect(refresh).toHaveBeenCalledWith({
        decision: "refused",
        level: 3,
        q: "budget",
        limit: 50,
        offset: 0,
      }),
    );
  });

  it("pagine du plus récent au plus ancien", async () => {
    const refresh = vi.fn(async () => ({ ok: true as const, data: list([event(9)], 120) }));
    wrap(
      <AuditDashboard
        initial={list([event(1)], 120)}
        agents={agents}
        canExport={false}
        actions={{ refresh, verify: vi.fn() }}
      />,
    );
    expect(screen.getByText("1–120 sur 120".replace("1–120", "1–50"))).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Plus anciennes" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledWith({ limit: 50, offset: 50 }));
    expect(screen.getByText("Vous n'avez pas le droit d'exporter.")).toBeTruthy();
  });

  it("vérifie l'intégrité et signale une altération", async () => {
    const verify = vi.fn(async () => ({
      ok: true as const,
      data: { intact: false, checked: 40, brokenIds: [12], headHash: "a".repeat(64) },
    }));
    wrap(
      <AuditDashboard
        initial={list([event(1)])}
        agents={agents}
        canExport
        actions={{ refresh: vi.fn(), verify }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Vérifier l'intégrité" }));
    expect(await screen.findByText(/Altéré \(1 ligne/)).toBeTruthy();
  });

  it("les liens d'export reprennent exactement les filtres appliqués", () => {
    const filters = toAuditFilters({
      from: "2027-01-01",
      to: "2027-01-31",
      agentId: agents[0]!.id,
      action: "approval",
      outcome: "",
      decision: "refused",
      level: "2",
      q: " budget ",
    });
    expect(filters).toMatchObject({
      agentId: agents[0]!.id,
      action: "approval",
      decision: "refused",
      level: 2,
      q: "budget",
    });
    expect(filters.from).toMatch(/^2027-01-01T|^2026-12-31T/);
    const href = auditExportHref("csv", filters);
    expect(href).toContain("/api/export/audit?format=csv");
    expect(href).toContain("decision=refused");
    expect(href).toContain("level=2");
    expect(href).not.toContain("outcome");
  });
});
