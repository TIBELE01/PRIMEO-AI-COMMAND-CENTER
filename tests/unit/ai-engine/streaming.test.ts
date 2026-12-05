import { AnthropicProvider, createOpenAIProvider } from "@primeo/ai-engine";
import { describe, expect, it } from "vitest";

/** `fetch` simulé qui répond en flux SSE et garde le corps de la requête. */
function sseFetch(events: Array<{ event?: string; data: unknown }>) {
  const bodies: Array<Record<string, unknown>> = [];
  const fake = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const text = events
      .map(
        ({ event, data }) =>
          `${event ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`,
      )
      .join("");
    return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  return { fetch: fake, bodies };
}

describe("Streaming Anthropic", () => {
  const events = [
    {
      event: "message_start",
      data: {
        type: "message_start",
        message: {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 11, output_tokens: 1 },
        },
      },
    },
    {
      event: "content_block_start",
      data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    },
    {
      event: "content_block_delta",
      data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Bon" } },
    },
    {
      event: "content_block_delta",
      data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "jour" } },
    },
    { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
    {
      event: "message_delta",
      data: {
        type: "message_delta",
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: { output_tokens: 4 },
      },
    },
    { event: "message_stop", data: { type: "message_stop" } },
  ];

  it("transmet chaque fragment puis renvoie la réponse complète", async () => {
    const fake = sseFetch(events);
    const provider = new AnthropicProvider({ apiKey: "cle", maxRetries: 0, fetch: fake.fetch });
    const deltas: string[] = [];
    const result = await provider.generate({
      model: "claude-opus-5-5",
      messages: [{ role: "user", content: "Salut" }],
      onTextDelta: (delta) => deltas.push(delta),
    });
    expect(deltas).toEqual(["Bon", "jour"]);
    expect(result.text).toBe("Bonjour");
    expect(result.finishReason).toBe("stop");
    expect(result.usage.inputTokens).toBe(11);
    expect(result.usage.outputTokens).toBe(4);
    expect(fake.bodies[0]?.stream).toBe(true);
  });

  it("envoie images et PDF en blocs base64", async () => {
    const fake = sseFetch(events);
    const provider = new AnthropicProvider({ apiKey: "cle", maxRetries: 0, fetch: fake.fetch });
    await provider.generate({
      model: "claude-opus-5-5",
      messages: [
        {
          role: "user",
          content: "Que montrent ces pièces ?",
          attachments: [
            { kind: "image", mimeType: "image/png", name: "a.png", data: "QUJD" },
            { kind: "document", mimeType: "application/pdf", name: "b.pdf", data: "REVG" },
          ],
        },
      ],
      onTextDelta: () => undefined,
    });
    const content = (
      fake.bodies[0]?.messages as Array<{ content: Array<Record<string, unknown>> }>
    )[0]!.content;
    expect(content.map((block) => block.type)).toEqual(["image", "document", "text"]);
  });
});

describe("Streaming OpenAI-compatible", () => {
  const chunk = (
    delta: Record<string, unknown>,
    finish: string | null = null,
    usage?: unknown,
  ) => ({
    data: {
      id: "c1",
      object: "chat.completion.chunk",
      created: 0,
      model: "gpt-test",
      choices: [{ index: 0, delta, finish_reason: finish }],
      ...(usage ? { usage } : {}),
    },
  });

  it("recompose texte, appels d'outils et consommation", async () => {
    const fake = sseFetch([
      chunk({ role: "assistant", content: "Je " }),
      chunk({ content: "calcule." }),
      chunk({
        tool_calls: [
          {
            index: 0,
            id: "call_1",
            type: "function",
            function: { name: "lire", arguments: '{"id":' },
          },
        ],
      }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: '"R-1"}' } }] }, "tool_calls"),
      {
        data: {
          id: "c1",
          object: "chat.completion.chunk",
          created: 0,
          model: "gpt-test",
          choices: [],
          usage: { prompt_tokens: 20, completion_tokens: 7, total_tokens: 27 },
        },
      },
      { data: "[DONE]" },
    ]);
    const provider = createOpenAIProvider({ apiKey: "cle", maxRetries: 0, fetch: fake.fetch });
    const deltas: string[] = [];
    const result = await provider.generate({
      model: "gpt-test",
      messages: [{ role: "user", content: "Salut" }],
      onTextDelta: (delta) => deltas.push(delta),
    });
    expect(deltas.join("")).toBe("Je calcule.");
    expect(result.toolCalls).toEqual([
      { id: "call_1", name: "lire", arguments: { id: "R-1" }, rawArguments: '{"id":"R-1"}' },
    ]);
    expect(result.finishReason).toBe("tool_calls");
    expect(result.usage).toMatchObject({ inputTokens: 20, outputTokens: 7 });
    expect(fake.bodies[0]?.stream_options).toEqual({ include_usage: true });
  });

  it("signale en texte une pièce jointe non lisible par le modèle", async () => {
    const fake = sseFetch([chunk({ content: "ok" }, "stop"), { data: "[DONE]" }]);
    const { createDeepSeekProvider } = await import("@primeo/ai-engine");
    const provider = createDeepSeekProvider({ apiKey: "cle", maxRetries: 0, fetch: fake.fetch });
    await provider.generate({
      model: "deepseek-chat",
      messages: [
        {
          role: "user",
          content: "Regarde",
          attachments: [{ kind: "image", mimeType: "image/png", name: "a.png", data: "QUJD" }],
        },
      ],
      onTextDelta: () => undefined,
    });
    const messages = fake.bodies[0]?.messages as Array<{ content: unknown }>;
    expect(JSON.stringify(messages.at(-1)?.content)).toContain("non lisible");
  });
});
