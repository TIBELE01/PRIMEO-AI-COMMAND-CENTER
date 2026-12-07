import {
  createBuiltinToolRegistry,
  createMemoryToolJournal,
  type ToolGrant,
} from "@primeo/agent-system";
import { describe, expect, it } from "vitest";
import { AGENT_ID, fakeServices, toolCall } from "./runtime-fakes";

const SUB_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";
const MISSION = "33333333-3333-4333-8333-333333333333";

const grants: ToolGrant[] = [
  "hierarchy.subordinates",
  "hierarchy.delegate",
  "hierarchy.report",
  "hierarchy.review",
  "hierarchy.inspect",
].map((capability) => ({ capability, authorizationLevel: 1 }));

describe("outils de la hiérarchie", () => {
  const registry = createBuiltinToolRegistry();
  const setup = () => {
    const delegated: unknown[] = [];
    const { services } = fakeServices({
      async listSubordinates() {
        return [
          {
            id: SUB_ID,
            name: "Analyste RH",
            title: "Recrutement",
            kind: "specialist",
            availability: "busy",
            openTasks: 2,
          },
        ];
      },
      async delegateMission(input) {
        delegated.push(input);
        return { missionId: MISSION, reference: "M-1", level: 3, assignee: "Analyste RH" };
      },
      async submitMissionResult(input) {
        return { missionId: input.missionId, status: "awaiting_approval", level: 3 };
      },
      async reviewMissionResult(input) {
        return { missionId: input.missionId, status: "completed" };
      },
      async missionReport() {
        return { reference: "M-1", children: [] };
      },
    });
    return {
      delegated,
      ctx: {
        agentId: AGENT_ID,
        missionId: null,
        conversationId: null,
        services,
        journal: createMemoryToolJournal(),
      },
    };
  };

  it("liste les subordonnés avec disponibilité et charge", async () => {
    const { ctx } = setup();
    const r = await registry.execute(toolCall("list_subordinates", {}), grants, ctx);
    expect(r).toMatchObject({
      status: "ok",
      output: { subordinates: [{ id: SUB_ID, availability: "busy", openTasks: 2 }] },
    });
  });

  it("délègue à un subordonné ; la simulation refuse tout autre destinataire", async () => {
    const { ctx, delegated } = setup();
    const ok = await registry.execute(
      toolCall("delegate_mission", {
        parentMissionId: MISSION,
        assigneeId: SUB_ID,
        title: "Trier les candidatures",
      }),
      grants,
      ctx,
    );
    expect(ok.status).toBe("ok");
    expect(delegated).toHaveLength(1);

    const refused = await registry.execute(
      toolCall("delegate_mission", {
        parentMissionId: MISSION,
        assigneeId: OTHER_ID,
        title: "Hors équipe",
      }),
      grants,
      ctx,
    );
    expect(refused.status).not.toBe("ok");
    expect(delegated).toHaveLength(1);
  });

  it("exige une note pour renvoyer un résultat, valide sans note", async () => {
    const { ctx } = setup();
    const noNote = await registry.execute(
      toolCall("review_mission_result", { missionId: MISSION, decision: "revise" }),
      grants,
      ctx,
    );
    expect(noNote.status).not.toBe("ok");
    const approve = await registry.execute(
      toolCall("review_mission_result", { missionId: MISSION, decision: "approve" }),
      grants,
      ctx,
    );
    expect(approve.status).toBe("ok");
  });

  it("remet un résultat et lit un rapport ; sans capacité, tout est refusé", async () => {
    const { ctx } = setup();
    const sub = await registry.execute(
      toolCall("submit_mission_result", {
        missionId: MISSION,
        summary: "Dix candidatures retenues sur trente.",
      }),
      grants,
      ctx,
    );
    expect(sub).toMatchObject({ status: "ok", output: { status: "awaiting_approval" } });
    const rep = await registry.execute(
      toolCall("get_mission_report", { missionId: MISSION }),
      grants,
      ctx,
    );
    expect(rep.status).toBe("ok");
    const denied = await registry.execute(toolCall("list_subordinates", {}), [], ctx);
    expect(denied.status).toBe("denied");
  });
});
