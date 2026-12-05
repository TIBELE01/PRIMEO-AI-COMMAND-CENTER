// @vitest-environment jsdom
import type { AgentActivity, InvokeResult } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentActivityLog } from "../../../apps/web/src/components/agents/agent-activity";
import { AgentChat } from "../../../apps/web/src/components/agents/agent-chat";
import { composeBehavior } from "../../../apps/web/src/components/agents/agent-profile-form";
import { DirectorsList } from "../../../apps/web/src/components/agents/directors-list";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

const entry = (id: number, action: string, outcome = "success"): AgentActivity => ({
  id,
  occurredAt: "2026-12-01T10:00:00.000Z",
  action,
  outcome,
  entityType: null,
  entityId: null,
});

describe("AgentActivityLog", () => {
  it("affiche les actions avec leur libellé et filtre par type via le serveur", async () => {
    const loadActivity = vi.fn(async () => ({
      ok: true as const,
      data: { items: [entry(2, "agent.tool_called")], nextBefore: null },
    }));
    render(
      <AgentActivityLog
        activity={[entry(1, "agent.message_sent"), entry(2, "agent.tool_called")]}
        nextBefore={null}
        loadActivity={loadActivity}
      />,
    );
    expect(screen.getByText("Message envoyé")).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText("Type d'action"), "tool");
    await userEvent.click(screen.getByRole("button", { name: "Filtrer" }));
    await waitFor(() => expect(loadActivity).toHaveBeenCalledTimes(1));
    const query = (loadActivity.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(query.type).toBe("tool");
    await waitFor(() => expect(screen.queryByText("Message envoyé")).toBeNull());
    expect(screen.getByText("Outil appelé")).toBeTruthy();
  });
});

describe("AgentChat", () => {
  const result: InvokeResult = {
    conversationId: "11111111-1111-4111-8111-111111111111",
    userMessageId: "22222222-2222-4222-8222-222222222222",
    messageId: "33333333-3333-4333-8333-333333333333",
    reply: "Voici la synthèse.",
    model: "claude-test",
    finishReason: "stop",
    rounds: 1,
    usage: { inputTokens: 10, outputTokens: 5 },
    durationMs: 1200,
    toolCalls: [{ tool: "database_query", status: "ok", summary: "3 missions" }],
    memoryEntriesUsed: 0,
    contextTokens: 100,
  };

  it("envoie le message, affiche la réponse et réutilise la conversation", async () => {
    const invoke = vi.fn(async () => ({ ok: true as const, data: result }));
    render(<AgentChat agentName="Directeur financier IA" canInvoke active invoke={invoke} />);
    await userEvent.type(screen.getByLabelText("Votre message"), "Bilan ?");
    await userEvent.click(screen.getByRole("button", { name: "Envoyer" }));
    expect(await screen.findByText("Voici la synthèse.")).toBeTruthy();
    expect(screen.getByText(/database_query/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Votre message"), "Et ensuite ?");
    await userEvent.click(screen.getByRole("button", { name: "Envoyer" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke.mock.calls[1]).toEqual([
      { message: "Et ensuite ?", conversationId: result.conversationId },
    ]);
  });

  it("refuse de converser sans droit ou si l'agent est inactif", () => {
    const invoke = vi.fn();
    render(<AgentChat agentName="X" canInvoke={false} active invoke={invoke} />);
    expect(screen.getByText(/pas le droit/)).toBeTruthy();
  });
});

describe("composeBehavior", () => {
  it("fusionne les règles (une par ligne, 10 au plus) et retire les vides", () => {
    expect(composeBehavior({ tone: "direct" }, " a \n\n b ")).toEqual({
      tone: "direct",
      customRules: ["a", "b"],
    });
    expect(composeBehavior({ tone: "direct", customRules: ["old"] }, "")).toEqual({
      tone: "direct",
    });
    expect(
      composeBehavior({}, Array.from({ length: 15 }, (_, i) => `r${i}`).join("\n")).customRules,
    ).toHaveLength(10);
  });
});

describe("Amorçage depuis la liste vide", () => {
  it("lance l'amorçage et recharge les données", async () => {
    const bootstrap = vi.fn(async () => ({
      ok: true as const,
      data: {
        created: [{ slug: "a", displayName: "A", department: "d" }],
        skipped: [],
        failed: [],
      },
    }));
    const onBootstrapped = vi.fn();
    render(
      <ToastProvider>
        <DirectorsList
          initialAgents={[]}
          departments={[]}
          canManage
          actions={{ setStatus: vi.fn(), bootstrap }}
          onBootstrapped={onBootstrapped}
        />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Initialiser les 7 directions" }));
    await waitFor(() => expect(onBootstrapped).toHaveBeenCalled());
    expect(bootstrap).toHaveBeenCalledTimes(1);
  });
});
