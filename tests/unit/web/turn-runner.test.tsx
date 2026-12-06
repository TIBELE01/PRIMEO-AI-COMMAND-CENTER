// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useTurnRunner } from "../../../apps/web/src/components/communication/use-turn-runner";

const AGENT = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";

describe("useTurnRunner", () => {
  it("garde visible l'erreur d'un directeur (clé API manquante) après la fin du flux", async () => {
    const streamer = (async (_path: string, _body: unknown, onEvent: (event: never) => void) => {
      onEvent({ type: "turn_start", agentId: AGENT, agentName: "Directeur financier IA" } as never);
      onEvent({
        type: "error",
        agentId: AGENT,
        code: "dependency_unavailable",
        message: "Le fournisseur « anthropic » n'est pas configuré.",
      } as never);
      onEvent({ type: "done" } as never);
    }) as never;
    const { result } = renderHook(() => useTurnRunner(streamer));
    await act(async () => {
      await result.current.run("agents/x", { message: "Bonjour" });
    });
    expect(result.current.live).toBeNull();
    expect(result.current.error).toBe("Le fournisseur « anthropic » n'est pas configuré.");
  });
});
