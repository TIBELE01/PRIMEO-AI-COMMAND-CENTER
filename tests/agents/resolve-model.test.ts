import { AIProviderError, describeProviderError, kindFromStatus } from "@primeo/ai-engine";
import { resolveAgentModel } from "@primeo/agent-system";
import { describe, expect, it } from "vitest";

const engine = (providers: string[]) => ({
  providerIds: providers as never,
  isAvailable: (reference: string) => providers.includes(reference.split("/")[0]!),
});
const agent = { modelProvider: "anthropic", modelName: "claude-sonnet-5-5" };

describe("resolveAgentModel", () => {
  it("garde le modèle de l'agent quand son fournisseur est configuré", () => {
    expect(resolveAgentModel(engine(["anthropic", "deepseek"]), agent)).toEqual({
      model: "anthropic/claude-sonnet-5-5",
      fellBack: false,
    });
  });

  it("bascule sur un autre fournisseur configuré (cas : seule la clé DeepSeek existe)", () => {
    expect(resolveAgentModel(engine(["deepseek"]), agent)).toEqual({
      model: "deepseek/deepseek-chat",
      fellBack: true,
    });
  });

  it("renvoie null quand aucun fournisseur n'est utilisable", () => {
    expect(resolveAgentModel(engine([]), agent)).toBeNull();
  });
});

describe("describeProviderError", () => {
  it("explique un compte sans crédit (402) et une clé refusée", () => {
    const billing = new AIProviderError({
      provider: "deepseek",
      kind: kindFromStatus(402),
      message: "402",
    });
    expect(describeProviderError(billing)).toContain("n'a plus de crédit");
    const auth = new AIProviderError({
      provider: "deepseek",
      kind: "authentication",
      message: "401",
    });
    expect(describeProviderError(auth)).toContain("clé API");
  });
});
