import type {
  KillSwitchActivate,
  KillSwitchActivationResult,
  KillSwitchStatus,
  OutputValidationList,
  OutputValidationQuery,
  QuotaOverview,
  QuotaWrite,
  SecretList,
  SecretMeta,
  SecretRotationResult,
} from "@primeo/shared";
import type { SecretCipher } from "@primeo/security/secrets";
import type { TypedSupabaseClient } from "./clients";
import { callRpc } from "./agent-runtime";
import { unwrap } from "./query";

export interface SavedOutputRule {
  rule: string;
  mode: "block" | "warn" | "off";
  params: Record<string, unknown>;
}

/** Arrêt d'urgence (P67), quotas (P68) et contrôle des sorties (P69) — la base applique les règles. */
export interface SafeguardsStore {
  killSwitchStatus(): Promise<KillSwitchStatus>;
  activateKillSwitch(input: KillSwitchActivate): Promise<KillSwitchActivationResult>;
  releaseKillSwitch(id: string, reason: string): Promise<void>;
  quotaOverview(): Promise<QuotaOverview>;
  saveQuota(agentId: string | null, data: QuotaWrite): Promise<void>;
  outputRules(): Promise<SavedOutputRule[]>;
  saveOutputRule(rule: string, mode: string, params: Record<string, unknown>): Promise<void>;
  listOutputValidations(query: OutputValidationQuery): Promise<OutputValidationList>;
}

export function createSafeguardsStore(client: TypedSupabaseClient): SafeguardsStore {
  return {
    killSwitchStatus: () => callRpc<KillSwitchStatus>(client, "kill_switch_status"),
    activateKillSwitch: (input) =>
      callRpc<KillSwitchActivationResult>(client, "kill_switch_activate", {
        p_scope: input.scope,
        p_target: input.targetId ?? null,
        p_reason: input.reason,
      }),
    releaseKillSwitch: async (id, reason) => {
      await callRpc(client, "kill_switch_release", { p_id: id, p_reason: reason });
    },
    quotaOverview: () => callRpc<QuotaOverview>(client, "quota_overview"),
    saveQuota: async (agentId, data) => {
      await callRpc(client, "quota_save", { p_agent_id: agentId, p_data: data });
    },
    outputRules: async () => {
      const rows = await callRpc<SavedOutputRule[]>(client, "output_rules_get");
      return Array.isArray(rows) ? rows : [];
    },
    saveOutputRule: async (rule, mode, params) => {
      await callRpc(client, "output_rule_save", { p_rule: rule, p_mode: mode, p_params: params });
    },
    listOutputValidations: (query) =>
      callRpc<OutputValidationList>(client, "output_validations_list", {
        p_limit: query.limit,
        p_offset: query.offset,
        p_verdict: query.verdict ?? null,
        p_agent_id: query.agentId ?? null,
      }),
  };
}

// ---------------------------------------------------------------------------
// Coffre de secrets chiffrés (P66) : client de SERVICE uniquement (la RLS interdit tout aux
// utilisateurs). Le texte en clair n'existe qu'en mémoire du serveur, le temps du chiffrement.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
interface UntypedTable {
  select(columns: string): UntypedBuilder;
  upsert(values: Row, options: { onConflict: string }): UntypedBuilder;
  update(values: Row): UntypedBuilder;
  delete(): UntypedBuilder;
}
interface UntypedBuilder extends PromiseLike<{ data: unknown; error: unknown }> {
  eq(column: string, value: unknown): UntypedBuilder;
  order(column: string, options?: { ascending: boolean }): UntypedBuilder;
  select(columns?: string): UntypedBuilder;
}
const table = (client: TypedSupabaseClient, name: string): UntypedTable =>
  (client as unknown as { from(name: string): UntypedTable }).from(name);

const toHex = (value: Buffer): string => `\\x${value.toString("hex")}`;
const fromBytea = (value: unknown): Buffer => {
  if (typeof value !== "string" || !value.startsWith("\\x")) {
    throw new Error("Valeur chiffrée illisible.");
  }
  return Buffer.from(value.slice(2), "hex");
};

export interface SecretVault {
  list(): Promise<SecretList>;
  put(input: { integration: string; name: string; value: string; actorId: string }): Promise<void>;
  remove(input: { integration: string; name: string; actorId: string }): Promise<boolean>;
  /** Rechiffre avec la clé courante tous les secrets chiffrés avec une ancienne version. */
  rotate(actorId: string): Promise<SecretRotationResult>;
  /**
   * Valeur en clair d'un secret, pour un connecteur côté serveur UNIQUEMENT (jamais renvoyée à une route :
   * les routes de l'API n'exposent que `list`). `null` si le secret n'existe pas.
   */
  reveal(input: { integration: string; name: string }): Promise<string | null>;
}

export function createSecretVault(options: {
  client: TypedSupabaseClient;
  cipher: SecretCipher | null;
  currentKeyVersion: number;
}): SecretVault {
  const { client, cipher, currentKeyVersion } = options;
  const audit = (action: string, outcome: string, actorId: string, details: Row) =>
    callRpc(client, "security_event_record", {
      p_action: action,
      p_outcome: outcome,
      p_actor_user_id: actorId,
      p_details: details,
    }).catch(() => undefined);
  const needCipher = (): SecretCipher => {
    if (!cipher) {
      throw new Error("SECRETS_ENCRYPTION_KEY n'est pas configurée : le coffre est désactivé.");
    }
    return cipher;
  };
  const integrationId = async (slug: string): Promise<string | null> => {
    const rows = unwrap(
      (await table(client, "integrations").select("id").eq("slug", slug)) as never,
    ) as Row[];
    return rows[0] ? String(rows[0].id) : null;
  };

  return {
    async list() {
      const integrations = unwrap(
        (await table(client, "integrations")
          .select("id, slug, name")
          .order("name", { ascending: true })) as never,
      ) as Row[];
      const secrets = unwrap(
        (await table(client, "integration_secrets")
          .select("integration_id, name, key_version, updated_at, rotated_at")
          .order("updated_at", { ascending: false })) as never,
      ) as Row[];
      const byId = new Map(integrations.map((i) => [String(i.id), i]));
      const items: SecretMeta[] = secrets.flatMap((s) => {
        const integration = byId.get(String(s.integration_id));
        if (!integration) return [];
        return [
          {
            integration: String(integration.slug),
            integrationName: String(integration.name),
            name: String(s.name),
            keyVersion: Number(s.key_version),
            updatedAt: String(s.updated_at),
            rotatedAt: s.rotated_at ? String(s.rotated_at) : null,
            outdated: Number(s.key_version) < currentKeyVersion,
          },
        ];
      });
      return {
        enabled: cipher !== null,
        currentKeyVersion,
        integrations: integrations.map((i) => ({ slug: String(i.slug), name: String(i.name) })),
        items,
      };
    },

    async put({ integration, name, value, actorId }) {
      const id = await integrationId(integration);
      if (!id) throw new Error("Intégration introuvable.");
      const encrypted = needCipher().encrypt(value);
      unwrap(
        (await table(client, "integration_secrets").upsert(
          {
            integration_id: id,
            name,
            ciphertext: toHex(encrypted.ciphertext),
            iv: toHex(encrypted.iv),
            auth_tag: toHex(encrypted.authTag),
            key_version: encrypted.keyVersion,
            fingerprint: encrypted.fingerprint,
          },
          { onConflict: "integration_id,name" },
        )) as never,
      );
      // Jamais la valeur, ni son empreinte : seulement ce qui a changé.
      await audit("secrets.updated", "success", actorId, {
        integration,
        name,
        keyVersion: encrypted.keyVersion,
      });
    },

    async remove({ integration, name, actorId }) {
      const id = await integrationId(integration);
      if (!id) return false;
      const rows = unwrap(
        (await table(client, "integration_secrets")
          .delete()
          .eq("integration_id", id)
          .eq("name", name)
          .select("name")) as never,
      ) as Row[];
      if (rows.length === 0) return false;
      await audit("secrets.deleted", "success", actorId, { integration, name });
      return true;
    },

    async reveal({ integration, name }) {
      const id = await integrationId(integration);
      if (!id) return null;
      const rows = unwrap(
        (await table(client, "integration_secrets")
          .select("ciphertext, iv, auth_tag, key_version")
          .eq("integration_id", id)
          .eq("name", name)) as never,
      ) as Row[];
      const row = rows[0];
      if (!row) return null;
      return needCipher().decrypt({
        ciphertext: fromBytea(row.ciphertext),
        iv: fromBytea(row.iv),
        authTag: fromBytea(row.auth_tag),
        keyVersion: Number(row.key_version),
      });
    },

    async rotate(actorId) {
      const active = needCipher();
      const rows = unwrap(
        (await table(client, "integration_secrets").select(
          "id, integration_id, name, ciphertext, iv, auth_tag, key_version",
        )) as never,
      ) as Row[];
      let rotated = 0;
      for (const row of rows) {
        if (Number(row.key_version) >= currentKeyVersion) continue;
        const plain = active.decrypt({
          ciphertext: fromBytea(row.ciphertext),
          iv: fromBytea(row.iv),
          authTag: fromBytea(row.auth_tag),
          keyVersion: Number(row.key_version),
        });
        const next = active.encrypt(plain);
        unwrap(
          (await table(client, "integration_secrets")
            .update({
              ciphertext: toHex(next.ciphertext),
              iv: toHex(next.iv),
              auth_tag: toHex(next.authTag),
              key_version: next.keyVersion,
              fingerprint: next.fingerprint,
              rotated_at: new Date().toISOString(),
            })
            .eq("id", row.id)) as never,
        );
        rotated += 1;
      }
      await audit("secrets.rotated", "success", actorId, {
        rotated,
        keyVersion: currentKeyVersion,
      });
      return { rotated, keyVersion: currentKeyVersion };
    },
  };
}
