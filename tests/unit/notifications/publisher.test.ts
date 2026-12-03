import {
  InvalidNotificationError,
  NotificationPublisher,
  type NotificationRowInput,
} from "@primeo/orchestration";
import { describe, expect, it, vi } from "vitest";

const ALICE = "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10";
const BOB = "0b8d4e7a-2f0b-4c55-9a1e-6f1c2a8e3b7d";

function setup(
  options: {
    executives?: string[];
    insert?: (rows: NotificationRowInput[]) => Promise<number>;
    onError?: (e: unknown) => void;
  } = {},
) {
  const inserted: NotificationRowInput[][] = [];
  const publisher = new NotificationPublisher({
    directory: { listExecutiveIds: async () => options.executives ?? [ALICE, BOB] },
    writer: {
      insertMany: async (rows) => {
        inserted.push(rows);
        return options.insert ? options.insert(rows) : rows.length;
      },
    },
    ...(options.onError ? { onError: options.onError } : {}),
  });
  return { publisher, inserted };
}

describe("NotificationPublisher", () => {
  it("diffuse à tous les dirigeants actifs par défaut", async () => {
    const { publisher, inserted } = setup();
    const result = await publisher.publish({
      type: "approval_required",
      severity: "warning",
      title: "Validation requise",
      linkPath: "/approvals",
    });
    expect(result).toEqual({ recipients: 2, created: 2, failed: false });
    expect(inserted[0]!.map((row) => row.userId)).toEqual([ALICE, BOB]);
    expect(inserted[0]![0]).toMatchObject({
      type: "approval_required",
      severity: "warning",
      linkPath: "/approvals",
    });
  });

  it("cible des utilisateurs précis, sans doublon", async () => {
    const { publisher, inserted } = setup();
    const result = await publisher.publish(
      { type: "system", title: "Bienvenue" },
      { userIds: [ALICE, ALICE] },
    );
    expect(result.recipients).toBe(1);
    expect(inserted[0]).toHaveLength(1);
  });

  it("rapporte les notifications déjà existantes (dédoublonnage)", async () => {
    const { publisher } = setup({ insert: async () => 1 });
    const result = await publisher.publish({
      type: "alert",
      title: "Alerte",
      dedupeKey: "erreur-1",
    });
    expect(result).toEqual({ recipients: 2, created: 1, failed: false });
  });

  it("ne fait rien, sans erreur, s'il n'y a aucun destinataire", async () => {
    const { publisher, inserted } = setup({ executives: [] });
    expect(await publisher.publish({ type: "system", title: "Personne" })).toEqual({
      recipients: 0,
      created: 0,
      failed: false,
    });
    expect(inserted).toHaveLength(0);
  });

  it("refuse une notification invalide, toujours en levant une erreur", async () => {
    const { publisher, inserted } = setup({ onError: () => undefined });
    await expect(publisher.publish({ type: "alert", title: "" })).rejects.toThrow(
      InvalidNotificationError,
    );
    await expect(
      publisher.publish({ type: "alert", title: "T", linkPath: "https://site.test" }),
    ).rejects.toThrow(/linkPath/);
    expect(inserted).toHaveLength(0);
  });

  it("confie une panne d'enregistrement à onError sans la propager", async () => {
    const onError = vi.fn();
    const { publisher } = setup({
      insert: async () => Promise.reject(new Error("base indisponible")),
      onError,
    });
    const result = await publisher.publish({
      type: "alert",
      title: "Alerte critique",
      severity: "critical",
    });
    expect(result).toEqual({ recipients: 0, created: 0, failed: true });
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]![1]).toEqual({ title: "Alerte critique" });
  });

  it("relance l'erreur sans onError : rien ne disparaît en silence", async () => {
    const { publisher } = setup({
      insert: async () => Promise.reject(new Error("base indisponible")),
    });
    await expect(publisher.publish({ type: "alert", title: "Alerte" })).rejects.toThrow(
      "base indisponible",
    );
  });
});
