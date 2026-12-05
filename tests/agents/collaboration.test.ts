import {
  createBuiltinToolRegistry,
  createConsultHandler,
  invokeAgent,
  parseDeliverable,
  runConsolidation,
  runDeliverable,
  runParallelRound,
  runSequentialRound,
  sanitizeTitle,
  titleConversation,
  type InvocationPorts,
  type InvokeEvent,
  type LoadedAttachment,
  type RoomContext,
  type ToolGrant,
} from "@primeo/agent-system";
import type { Agent, StreamEvent } from "@primeo/shared";
import { describe, expect, it } from "vitest";
import {
  fakeRuntime,
  fakeServices,
  makeAgent,
  MISSION_ID,
  scriptedEngine,
  toolCall,
} from "./runtime-fakes";

const ID = {
  finance: "11111111-1111-4111-8111-111111111111",
  rh: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  tech: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const finance = makeAgent({ id: ID.finance, slug: "directeur-financier" });
const rh = makeAgent({
  id: ID.rh,
  slug: "directeur-rh",
  displayName: "Directrice RH IA",
  title: "Directrice RH",
  departmentName: "Direction RH",
});
const tech = makeAgent({
  id: ID.tech,
  slug: "directeur-technique",
  displayName: "Directeur technique IA",
  title: "Directeur technique",
  departmentName: "Direction technique",
});
const GRANTS: ToolGrant[] = [
  { capability: "database.query", authorizationLevel: 1 },
  { capability: "agents.consult", authorizationLevel: 1 },
];

function setup(
  steps: Parameters<typeof scriptedEngine>[0],
  agents: Agent[] = [finance, rh, tech],
  files: Record<string, LoadedAttachment> = {},
) {
  const rt = fakeRuntime({ agents, files });
  const { engine, requests } = scriptedEngine(steps);
  const ports: InvocationPorts = {
    getAgent: async (id) => agents.find((agent) => agent.id === id) ?? null,
    getGrants: async () => GRANTS,
    listMemory: async () => [],
    runtime: rt.runtime,
    engine,
    registry: createBuiltinToolRegistry(),
    services: fakeServices().services,
  };
  return { rt, ports, requests };
}

const fileRef = (name: string, mimeType = "text/plain") => ({
  fileId: "99999999-9999-4999-8999-999999999999",
  name,
  mimeType,
  sizeBytes: 12,
});

describe("streaming et métadonnées", () => {
  it("émet start, fragments et outils ; renvoie durée, jetons et modèle", async () => {
    const { ports, rt } = setup([
      () => ({ toolCalls: [toolCall("database_query", { dataset: "missions" })] }),
      () => ({ text: "Trois missions en cours." }),
    ]);
    const events: InvokeEvent[] = [];
    const result = await invokeAgent(
      ports,
      { agentId: ID.finance, message: "Où en sommes-nous ?" },
      { onEvent: (event) => events.push(event) },
    );
    expect(events[0]).toMatchObject({ type: "start", userMessageId: result.userMessageId });
    expect(
      events
        .filter((e) => e.type === "delta")
        .map((e) => (e as { text: string }).text)
        .join(""),
    ).toBe("Trois missions en cours.");
    expect(events.some((e) => e.type === "round")).toBe(true);
    expect(events.some((e) => e.type === "tool")).toBe(true);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(result.conversationCreated).toBe(true);
    const stored = rt.messages.find((m) => m.senderType === "agent")!;
    expect(stored.metadata).toMatchObject({
      durationMs: result.durationMs,
      usage: { inputTokens: 200 },
    });
  });

  it("sans onEvent, aucun streaming n'est demandé au fournisseur", async () => {
    const { ports, requests } = setup([() => ({ text: "ok" })]);
    await invokeAgent(ports, { agentId: ID.finance, message: "Salut" });
    expect(requests[0]?.onTextDelta).toBeUndefined();
  });
});

describe("pièces jointes", () => {
  it("insère le texte, transmet les binaires, enregistre les références", async () => {
    const png = { kind: "image" as const, mimeType: "image/png", name: "g.png", data: "QUJD" };
    const { ports, rt, requests } = setup([() => ({ text: "Vu." })], [finance], {
      "99999999-9999-4999-8999-999999999999": {
        kind: "text",
        ref: fileRef("notes.txt"),
        text: "Chiffre d'affaires : 120 k€",
        truncated: false,
      },
      "88888888-8888-4888-8888-888888888888": {
        kind: "binary",
        ref: { ...fileRef("g.png", "image/png"), fileId: "88888888-8888-4888-8888-888888888888" },
        attachment: png,
      },
      "77777777-7777-4777-8777-777777777771": {
        kind: "unsupported",
        ref: {
          ...fileRef("a.docx", "application/vnd.docx"),
          fileId: "77777777-7777-4777-8777-777777777771",
        },
      },
    });
    await invokeAgent(ports, {
      agentId: ID.finance,
      message: "Analyse ceci",
      attachmentIds: [
        "99999999-9999-4999-8999-999999999999",
        "88888888-8888-4888-8888-888888888888",
        "77777777-7777-4777-8777-777777777771",
      ],
    });
    const sent = requests[0]!.messages.at(-1) as { content: string; attachments?: unknown[] };
    expect(sent.content).toContain("Chiffre d'affaires : 120 k€");
    expect(sent.content).toContain("format non lisible");
    expect(sent.attachments).toEqual([png]);
    const user = rt.messages.find((m) => m.senderType === "user")!;
    expect(user.content).toBe("Analyse ceci"); // le texte du fichier n'est pas stocké dans le message
    expect(user.attachments.map((a) => a.name)).toEqual(["notes.txt", "g.png", "a.docx"]);
  });

  it("refuse une pièce jointe introuvable avant tout appel au modèle", async () => {
    const { ports, requests } = setup([() => ({ text: "x" })]);
    await expect(
      invokeAgent(ports, {
        agentId: ID.finance,
        message: "Regarde",
        attachmentIds: ["99999999-9999-4999-8999-999999999999"],
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(requests).toHaveLength(0);
  });

  it("rappelle les pièces jointes passées dans l'historique (relecture via read_file)", async () => {
    const { ports, requests } = setup([() => ({ text: "1" }), () => ({ text: "2" })], [finance], {
      "99999999-9999-4999-8999-999999999999": {
        kind: "text",
        ref: fileRef("notes.txt"),
        text: "contenu",
        truncated: false,
      },
    });
    const first = await invokeAgent(ports, {
      agentId: ID.finance,
      message: "Lis",
      attachmentIds: ["99999999-9999-4999-8999-999999999999"],
    });
    await invokeAgent(ports, {
      agentId: ID.finance,
      conversationId: first.conversationId,
      message: "Et ensuite ?",
    });
    const history = requests[1]!.messages[0] as { content: string };
    expect(history.content).toContain("notes.txt");
    expect(history.content).toContain("read_file");
  });
});

describe("salles partagées", () => {
  const context = (
    agents: Agent[],
    conversationId: string,
    kind: RoomContext["kind"] = "mission",
  ): RoomContext => ({
    conversationId,
    missionId: kind === "mission" ? MISSION_ID : null,
    kind,
    agents,
  });
  const collect = () => {
    const events: StreamEvent[] = [];
    return { events, emit: (event: StreamEvent) => events.push(event) };
  };

  async function pdgMessage(rt: ReturnType<typeof setup>["rt"], text: string) {
    const conversationId = await rt.runtime.startConversation({
      agentId: ID.finance,
      title: "x",
      missionId: MISSION_ID,
    });
    const messageId = await rt.runtime.recordMessage({
      conversationId,
      sender: "user",
      content: text,
    });
    return { conversationId, messageId };
  }

  it("mission multi-directeurs : tous répondent, chacun avec son périmètre, rattachés au message du PDG", async () => {
    const { ports, rt, requests } = setup([
      () => ({ text: "Côté finance : budget OK." }),
      () => ({ text: "Côté RH : deux recrutements." }),
      () => ({ text: "Côté technique : migration prête." }),
    ]);
    const { conversationId, messageId } = await pdgMessage(rt, "Préparez le plan 2027.");
    const { events, emit } = collect();
    const outcomes = await runParallelRound(
      ports,
      context([finance, rh, tech], conversationId),
      { replyTo: messageId },
      emit,
    );
    expect(outcomes).toHaveLength(3);
    const answers = rt.messages.filter((m) => m.senderType === "agent");
    expect(answers).toHaveLength(3);
    expect(answers.every((m) => m.replyTo === messageId)).toBe(true);
    expect(events.filter((e) => e.type === "turn_start")).toHaveLength(3);
    expect(events.filter((e) => e.type === "turn_end")).toHaveLength(3);
    // chaque agent reçoit la liste de ses collègues et la demande du PDG
    for (const request of requests) {
      expect(request.system).toContain("Salle partagée");
      expect(request.system).toContain("slug :");
      expect((request.messages[0] as { content: string }).content).toContain(
        "[PDG] Préparez le plan 2027.",
      );
    }
    // un directeur ne figure pas dans sa propre liste de collègues
    expect(
      requests.some(
        (r) => /slug : directeur-financier/.test(String(r.system)) && r.model.includes("sonnet"),
      ),
    ).toBe(true);
  });

  it("un directeur en échec n'empêche pas les autres de répondre", async () => {
    const down = makeAgent({ ...rh, status: "paused" });
    const { ports, rt } = setup(
      [() => ({ text: "Réponse finance" }), () => ({ text: "Réponse tech" })],
      [finance, down, tech],
    );
    const { conversationId, messageId } = await pdgMessage(rt, "Avis ?");
    const { events, emit } = collect();
    const outcomes = await runParallelRound(
      ports,
      context([finance, down, tech], conversationId),
      { replyTo: messageId },
      emit,
    );
    expect(outcomes).toHaveLength(2);
    const error = events.find((e) => e.type === "error");
    expect(error).toMatchObject({ agentId: ID.rh });
  });

  it("réunion : tour de parole séquentiel, chacun voit les précédents, PASS n'enregistre rien", async () => {
    const { ports, rt, requests } = setup([
      () => ({ text: "Je propose de geler les embauches." }),
      () => ({ text: "PASS" }),
      () => ({ text: "Attention, le gel bloque la migration." }),
    ]);
    const { conversationId, messageId } = await pdgMessage(rt, "Faut-il geler les embauches ?");
    const { events, emit } = collect();
    const outcomes = await runSequentialRound(
      ports,
      context([finance, rh, tech], conversationId, "meeting"),
      { replyTo: messageId },
      emit,
    );
    expect(outcomes.map((o) => o.skipped)).toEqual([false, true, false]);
    expect(rt.messages.filter((m) => m.senderType === "agent")).toHaveLength(2);
    expect(rt.events.some((e) => e.action === "agent.message_skipped" && e.agentId === ID.rh)).toBe(
      true,
    );
    // le 3e directeur voit l'intervention du 1er, attribuée par son nom
    expect((requests[2]!.messages[0] as { content: string }).content).toContain(
      "[Directeur financier IA] Je propose de geler les embauches.",
    );
    expect(requests[0]!.system).toContain("PASS");
    expect(events.filter((e) => e.type === "turn_end")).toHaveLength(3);
  });

  it("réunion : seuls les directeurs cités répondent, et ne peuvent pas passer", async () => {
    const { ports, rt } = setup([() => ({ text: "PASS" })]);
    const { conversationId, messageId } = await pdgMessage(rt, "@directeur-technique ?");
    const { emit } = collect();
    const outcomes = await runSequentialRound(
      ports,
      context([finance, rh, tech], conversationId, "meeting"),
      { replyTo: messageId, mentions: ["directeur-technique"] },
      emit,
    );
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]!.skipped).toBe(false); // cité nommément : PASS non proposé, réponse enregistrée
    expect(rt.messages.filter((m) => m.senderType === "agent")).toHaveLength(1);
  });

  it("synthèse : le directeur pilote consolide, message de nature « synthesis »", async () => {
    const { ports, rt, requests } = setup([
      () => ({ text: "Synthèse : consensus sur le gel partiel." }),
    ]);
    const { conversationId, messageId } = await pdgMessage(rt, "Avis ?");
    await rt.runtime.recordMessage({
      conversationId,
      sender: "agent",
      agentId: ID.rh,
      content: "Pour.",
      replyTo: messageId,
    });
    const { emit } = collect();
    await runConsolidation(
      ports,
      context([finance, rh, tech], conversationId),
      finance,
      "Sois bref",
      emit,
    );
    const last = rt.messages.at(-1)!;
    expect(last.metadata).toMatchObject({ kind: "synthesis" });
    const sent = (requests[0]!.messages.at(-1) as { content: string }).content;
    expect(sent).toContain("Consolide les réponses");
    expect(sent).toContain("Sois bref");
    expect(sent).toContain("[Directrice RH IA] Pour.");
  });
});

describe("collaboration inter-agents (consult_agent)", () => {
  const room = async (steps: Parameters<typeof scriptedEngine>[0]) => {
    const env = setup(steps);
    const conversationId = await env.rt.runtime.startConversation({
      agentId: ID.finance,
      title: "x",
      missionId: MISSION_ID,
    });
    const events: StreamEvent[] = [];
    const handler = createConsultHandler(env.ports, {
      from: finance,
      conversationId,
      missionId: MISSION_ID,
      peers: [finance, rh, tech],
      emit: (event) => events.push(event),
    });
    return { ...env, conversationId, events, handler };
  };

  it("pose la question, enregistre l'échange et renvoie la réponse du collègue", async () => {
    const { handler, rt, events, requests } = await room([
      () => ({ text: "Deux postes ouverts." }),
    ]);
    const answer = await handler({
      agent: "directeur-rh",
      question: "Combien de postes ouverts ?",
    });
    expect(answer).toEqual({ agent: "directeur-rh", answer: "Deux postes ouverts." });
    const [question, reply] = rt.messages;
    expect(question).toMatchObject({
      senderAgentId: ID.finance,
      metadata: { kind: "consultation", to: "directeur-rh" },
    });
    expect(reply).toMatchObject({
      senderAgentId: ID.rh,
      replyTo: question!.id,
      metadata: { kind: "consultation_reply" },
    });
    expect(events.map((e) => (e.type === "consult" ? e.status : e.type))).toEqual([
      "asked",
      "answered",
    ]);
    // le consulté ne reçoit que la question : pas d'historique, pas d'outil de consultation (profondeur 1)
    expect(requests[0]!.messages).toHaveLength(1);
    expect((requests[0]!.messages[0] as { content: string }).content).toContain(
      "Combien de postes ouverts ?",
    );
    expect((requests[0]!.tools ?? []).map((t) => t.name)).not.toContain("consult_agent");
    expect(rt.events.map((e) => e.action)).toEqual(
      expect.arrayContaining(["agent.message_consultation", "agent.message_consultation_reply"]),
    );
  });

  it("n'autorise que les participants de la salle, jamais soi-même", async () => {
    const { handler, rt } = await room([() => ({ text: "x" })]);
    await expect(handler({ agent: "directeur-juridique", question: "?" })).rejects.toThrow(
      /n'est pas un directeur consultable/,
    );
    await expect(handler({ agent: "directeur-financier", question: "?" })).rejects.toThrow(
      /consultable/,
    );
    expect(rt.messages).toHaveLength(0);
  });

  it("limite à 3 consultations et borne la longueur des questions", async () => {
    const { handler } = await room([() => ({ text: "ok" })]);
    await expect(handler({ agent: "directeur-rh", question: "x".repeat(2001) })).rejects.toThrow(
      /1 à 2000/,
    );
    for (let i = 0; i < 3; i += 1) await handler({ agent: "directeur-rh", question: `Q${i}` });
    await expect(handler({ agent: "directeur-technique", question: "Q4" })).rejects.toThrow(
      /Limite de 3/,
    );
  });

  it("signale un refus du collègue (REFUS :)", async () => {
    const { handler, events } = await room([() => ({ text: "REFUS : donnée confidentielle." })]);
    const answer = await handler({ agent: "directeur-technique", question: "Salaires ?" });
    expect(answer.answer).toMatch(/^REFUS/);
    expect(events.at(-1)).toMatchObject({ type: "consult", status: "refused" });
  });

  it("outil proposé seulement dans une salle ; un agent l'utilise de bout en bout", async () => {
    const { ports, rt, requests } = setup([
      // 1) finance appelle consult_agent  2) le collègue répond  3) finance conclut
      () => ({
        toolCalls: [toolCall("consult_agent", { agent: "directeur-rh", question: "Effectifs ?" })],
      }),
      () => ({ text: "42 personnes." }),
      () => ({ text: "Avec 42 personnes, le budget tient." }),
    ]);
    const conversationId = await rt.runtime.startConversation({
      agentId: ID.finance,
      title: "x",
      missionId: MISSION_ID,
    });
    const messageId = await rt.runtime.recordMessage({
      conversationId,
      sender: "user",
      content: "Le budget tient-il ?",
    });
    const { runTurn } = await import("@primeo/agent-system");
    const events: StreamEvent[] = [];
    await runTurn(
      ports,
      { conversationId, missionId: MISSION_ID, kind: "mission", agents: [finance, rh] },
      finance,
      { replyTo: messageId, withConsult: true },
      (event) => events.push(event),
    );
    expect(requests[0]!.tools?.map((t) => t.name)).toContain("consult_agent");
    expect(events.some((e) => e.type === "consult" && e.status === "answered")).toBe(true);
    const finalMessage = rt.messages
      .filter((m) => m.metadata && (m.metadata as { kind?: string }).kind === undefined)
      .at(-1)!;
    expect(finalMessage.content).toBe("Avec 42 personnes, le budget tient.");

    // hors salle : l'outil n'est pas proposé même si la capacité est accordée
    const direct = setup([() => ({ text: "ok" })]);
    await invokeAgent(direct.ports, { agentId: ID.finance, message: "Salut" });
    expect((direct.requests[0]!.tools ?? []).map((t) => t.name)).not.toContain("consult_agent");
  });
});

describe("livrable commun", () => {
  it("extrait le titre et le résumé du livrable rédigé", () => {
    expect(
      parseDeliverable("# Plan 2027\n\nRésumé en deux phrases. Suite.\n\n## Détail\nTexte"),
    ).toEqual({
      title: "Plan 2027",
      summary: "Résumé en deux phrases. Suite.",
    });
    expect(parseDeliverable("Sans titre markdown\nPuis texte").title).toBe("Sans titre markdown");
    expect(parseDeliverable("").title).toBe("Livrable de mission");
  });

  it("le pilote rédige, le livrable est publié comme rapport de la mission", async () => {
    const { ports, rt } = setup([
      () => ({ text: "# Plan 2027\n\nBudget et recrutements alignés.\n\n## Actions\n- …" }),
    ]);
    const conversationId = await rt.runtime.startConversation({
      agentId: ID.finance,
      title: "x",
      missionId: MISSION_ID,
    });
    await rt.runtime.recordMessage({ conversationId, sender: "user", content: "Plan 2027" });
    const events: StreamEvent[] = [];
    const result = await runDeliverable(
      ports,
      { conversationId, missionId: MISSION_ID, kind: "mission", agents: [finance, rh] },
      finance,
      undefined,
      (event) => events.push(event),
    );
    expect(result).toEqual({
      reportId: "77777777-7777-4777-8777-777777777777",
      title: "Plan 2027",
    });
    expect(rt.deliverables[0]).toMatchObject({
      agentId: ID.finance,
      missionId: MISSION_ID,
      title: "Plan 2027",
      summary: "Budget et recrutements alignés.",
    });
    expect(rt.messages.at(-1)!.metadata).toMatchObject({ kind: "deliverable" });
    expect(events.at(-1)).toMatchObject({ type: "deliverable", title: "Plan 2027" });
    expect(rt.events.some((e) => e.action === "agent.mission_deliverable")).toBe(true);
  });

  it("hors mission (groupe), le livrable reste un message sans rapport", async () => {
    const { ports, rt } = setup([() => ({ text: "# Compte rendu\n\nDécisions prises." })]);
    const conversationId = await rt.runtime.startConversation({
      agentId: ID.finance,
      title: "x",
      missionId: null,
    });
    await rt.runtime.recordMessage({ conversationId, sender: "user", content: "CR ?" });
    const result = await runDeliverable(
      ports,
      { conversationId, missionId: null, kind: "group", agents: [finance, rh] },
      finance,
      undefined,
      () => undefined,
    );
    expect(result?.reportId).toBeNull();
    expect(rt.deliverables).toHaveLength(0);
  });
});

describe("titres automatiques", () => {
  it("nettoie la sortie du modèle", () => {
    expect(sanitizeTitle('"Budget annuel 2027."')).toBe("Budget annuel 2027");
    expect(sanitizeTitle("Titre : **Recrutement tech**\nautre ligne")).toBe("Recrutement tech");
    expect(sanitizeTitle("   ")).toBeNull();
    expect(sanitizeTitle("x".repeat(200))?.length).toBe(80);
  });

  it("génère et enregistre un titre ; un échec du modèle n'est pas bloquant", async () => {
    const ok = setup([() => ({ text: "Revue du budget" })]);
    expect(
      await titleConversation(ok.ports, {
        agent: finance,
        conversationId: "c1",
        userText: "Budget ?",
        replyText: "OK",
      }),
    ).toBe("Revue du budget");
    expect(ok.rt.titles).toEqual({ c1: "Revue du budget" });
    expect(ok.rt.usage).toHaveLength(1);

    const failing = setup([
      () => {
        throw new Error("panne");
      },
    ]);
    expect(
      await titleConversation(failing.ports, {
        agent: finance,
        conversationId: "c2",
        userText: "a",
        replyText: "b",
      }),
    ).toBeNull();
    expect(failing.rt.titles).toEqual({});
  });
});
