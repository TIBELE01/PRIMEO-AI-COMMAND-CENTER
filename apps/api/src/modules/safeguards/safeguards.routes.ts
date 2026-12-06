import {
  OUTPUT_RULES,
  OUTPUT_RULE_IDS,
  resolveSettings,
  validateOutput,
} from "@primeo/agent-system";
import type { SafeguardsStore, SecretVault } from "@primeo/integrations/supabase";
import {
  AppError,
  idParamsSchema,
  killSwitchActivateSchema,
  killSwitchActivationResultSchema,
  killSwitchReleaseSchema,
  killSwitchStatusSchema,
  outputCheckInputSchema,
  outputCheckResultSchema,
  outputRuleWriteSchema,
  outputRulesSchema,
  outputValidationListSchema,
  outputValidationQuerySchema,
  quotaOverviewSchema,
  quotaWriteSchema,
  secretListSchema,
  secretParamsSchema,
  secretRotationResultSchema,
  secretWriteSchema,
  type OutputRules,
  type PermissionCode,
} from "@primeo/shared";
import { z } from "zod";
import type { ApiModule } from "../../core/module";
import { privateErrorResponses } from "../../core/responses";

export type SafeguardsStoreFactory = (accessToken: string) => SafeguardsStore;
/** `null` quand l'API n'a pas la clé de service : le coffre de secrets est alors indisponible. */
export type SecretVaultProvider = () => SecretVault | null;

const okSchema = z.object({ ok: z.literal(true) }).meta({ id: "SafeguardsOk" });
const ruleParamsSchema = z.object({ rule: z.enum(OUTPUT_RULE_IDS) });
const agentParamsSchema = z.object({ agentId: z.uuid() });

/**
 * Garde-fous : arrêt d'urgence (P67), quotas (P68), contrôle des sorties (P69), coffre de secrets
 * chiffrés (P66). Les règles sont appliquées par la base (fonctions SECURITY DEFINER qui revérifient
 * le droit) ; ici : droits d'accès, formats et présentation.
 */
export const registerSafeguardsRoutes: ApiModule<{
  createStore: SafeguardsStoreFactory;
  vault: SecretVaultProvider;
}> = (app, { requireUser, requirePermission }, { createStore, vault }) => {
  const security = [{ bearerAuth: [] }];
  const guard = (code: PermissionCode) => [requireUser, requirePermission(code)];
  const tags = ["Garde-fous"];

  // ------------------------------------------------------------------ Arrêt d'urgence
  app.get(
    "/kill-switch",
    {
      onRequest: guard("killswitch.read"),
      schema: {
        tags,
        summary: "État de l'arrêt d'urgence",
        description:
          "Arrêts actifs (agent, direction, système), historique récent et dernières tentatives bloquées.",
        security,
        response: { 200: killSwitchStatusSchema, ...privateErrorResponses() },
      },
    },
    async (request) => createStore(request.currentUser!.accessToken).killSwitchStatus(),
  );

  app.post(
    "/kill-switch",
    {
      onRequest: guard("killswitch.trigger"),
      schema: {
        tags,
        summary: "Activer un arrêt d'urgence",
        description:
          "Suspend immédiatement un agent, une direction entière ou tout le système. Motif obligatoire ; l'action est journalisée et réversible.",
        security,
        body: killSwitchActivateSchema,
        response: {
          201: killSwitchActivationResultSchema,
          ...privateErrorResponses(400, 403, 404, 409),
        },
      },
    },
    async (request, reply) => {
      const result = await createStore(request.currentUser!.accessToken).activateKillSwitch(
        request.body,
      );
      return reply.status(201).send(result);
    },
  );

  app.post(
    "/kill-switch/:id/release",
    {
      onRequest: guard("killswitch.trigger"),
      schema: {
        tags,
        summary: "Lever un arrêt d'urgence",
        description: "Rétablit l'activité. Motif obligatoire ; l'historique est conservé.",
        security,
        params: idParamsSchema,
        body: killSwitchReleaseSchema,
        response: { 200: okSchema, ...privateErrorResponses(400, 403, 404, 409) },
      },
    },
    async (request) => {
      await createStore(request.currentUser!.accessToken).releaseKillSwitch(
        request.params.id,
        request.body.reason,
      );
      return { ok: true as const };
    },
  );

  // ------------------------------------------------------------------ Quotas
  app.get(
    "/quotas",
    {
      onRequest: guard("quotas.read"),
      schema: {
        tags,
        summary: "Quotas par agent",
        description:
          "Valeurs par défaut, limites effectives, consommation courante et dépassements tentés.",
        security,
        response: { 200: quotaOverviewSchema, ...privateErrorResponses() },
      },
    },
    async (request) => createStore(request.currentUser!.accessToken).quotaOverview(),
  );

  app.put(
    "/quotas/defaults",
    {
      onRequest: guard("quotas.manage"),
      schema: {
        tags,
        summary: "Modifier les quotas par défaut",
        description: "Un champ absent est inchangé ; `null` supprime la limite.",
        security,
        body: quotaWriteSchema,
        response: { 200: okSchema, ...privateErrorResponses(400, 403) },
      },
    },
    async (request) => {
      await createStore(request.currentUser!.accessToken).saveQuota(null, request.body);
      return { ok: true as const };
    },
  );

  app.put(
    "/quotas/agents/:agentId",
    {
      onRequest: guard("quotas.manage"),
      schema: {
        tags,
        summary: "Modifier les quotas d'un agent",
        description: "Un champ absent est inchangé ; `null` revient à la valeur par défaut.",
        security,
        params: agentParamsSchema,
        body: quotaWriteSchema,
        response: { 200: okSchema, ...privateErrorResponses(400, 403, 404) },
      },
    },
    async (request) => {
      await createStore(request.currentUser!.accessToken).saveQuota(
        request.params.agentId,
        request.body,
      );
      return { ok: true as const };
    },
  );

  // ------------------------------------------------------------------ Contrôle des sorties
  const loadRules = async (accessToken: string): Promise<OutputRules> => {
    const saved = await createStore(accessToken).outputRules();
    const settings = resolveSettings(saved);
    return {
      rules: OUTPUT_RULE_IDS.map((id) => {
        const definition = OUTPUT_RULES[id];
        return {
          rule: id,
          title: definition.title,
          description: definition.description,
          mode: settings[id].mode,
          defaultMode: definition.defaultMode,
          params: settings[id].params,
          paramsHelp: definition.paramsHelp ?? null,
          surfaces: definition.surfaces,
        };
      }),
    };
  };

  app.get(
    "/output-rules",
    {
      onRequest: guard("outputs.read"),
      schema: {
        tags,
        summary: "Règles de contrôle des sorties",
        description: "Chaque règle, son mode (bloquer, avertir, désactivé) et ses paramètres.",
        security,
        response: { 200: outputRulesSchema, ...privateErrorResponses() },
      },
    },
    async (request) => loadRules(request.currentUser!.accessToken),
  );

  app.put(
    "/output-rules/:rule",
    {
      onRequest: guard("outputs.configure"),
      schema: {
        tags,
        summary: "Régler une règle de contrôle",
        security,
        params: ruleParamsSchema,
        body: outputRuleWriteSchema,
        response: { 200: okSchema, ...privateErrorResponses(400, 403) },
      },
    },
    async (request) => {
      await createStore(request.currentUser!.accessToken).saveOutputRule(
        request.params.rule,
        request.body.mode,
        request.body.params ?? {},
      );
      return { ok: true as const };
    },
  );

  app.post(
    "/output-rules/check",
    {
      onRequest: guard("outputs.read"),
      schema: {
        tags,
        summary: "Essayer un texte contre les règles",
        description:
          "Applique les règles actuelles à un texte, sans rien enregistrer : sert à tester un réglage.",
        security,
        body: outputCheckInputSchema,
        response: { 200: outputCheckResultSchema, ...privateErrorResponses(400, 403) },
      },
    },
    async (request) => {
      const settings = resolveSettings(
        await createStore(request.currentUser!.accessToken).outputRules(),
      );
      return validateOutput(
        { surface: request.body.surface, subject: "essai", text: request.body.text },
        settings,
      );
    },
  );

  app.get(
    "/output-validations",
    {
      onRequest: guard("outputs.read"),
      schema: {
        tags,
        summary: "Sorties bloquées ou signalées",
        description: "Journal (non modifiable) des sorties d'agents bloquées ou signalées.",
        security,
        querystring: outputValidationQuerySchema,
        response: { 200: outputValidationListSchema, ...privateErrorResponses(400) },
      },
    },
    async (request) =>
      createStore(request.currentUser!.accessToken).listOutputValidations(request.query),
  );

  // ------------------------------------------------------------------ Coffre de secrets
  const needVault = (): SecretVault => {
    const instance = vault();
    if (!instance) {
      throw new AppError(
        "dependency_unavailable",
        "Coffre indisponible (clé de service absente).",
        {
          userMessage: "Le coffre de secrets n'est pas disponible sur ce serveur.",
        },
      );
    }
    return instance;
  };

  app.get(
    "/secrets",
    {
      onRequest: guard("secrets.manage"),
      schema: {
        tags,
        summary: "Secrets chiffrés (métadonnées)",
        description: "Liste les secrets stockés. Les valeurs ne sont jamais renvoyées.",
        security,
        response: { 200: secretListSchema, ...privateErrorResponses() },
      },
    },
    async () => needVault().list(),
  );

  app.put(
    "/secrets/:integration/:name",
    {
      onRequest: guard("secrets.manage"),
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
      schema: {
        tags,
        summary: "Enregistrer un secret",
        description:
          "Chiffre (AES-256-GCM) et enregistre un secret. Écriture seule : la valeur ne peut plus être relue.",
        security,
        params: secretParamsSchema,
        body: secretWriteSchema,
        response: { 200: okSchema, ...privateErrorResponses(400, 403, 404) },
      },
    },
    async (request) => {
      await needVault().put({
        integration: request.params.integration,
        name: request.params.name,
        value: request.body.value,
        actorId: request.currentUser!.id,
      });
      return { ok: true as const };
    },
  );

  app.delete(
    "/secrets/:integration/:name",
    {
      onRequest: guard("secrets.manage"),
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
      schema: {
        tags,
        summary: "Supprimer un secret",
        security,
        params: secretParamsSchema,
        response: { 200: okSchema, ...privateErrorResponses(403, 404) },
      },
    },
    async (request) => {
      const removed = await needVault().remove({
        integration: request.params.integration,
        name: request.params.name,
        actorId: request.currentUser!.id,
      });
      if (!removed) throw new AppError("not_found", "Secret introuvable.");
      return { ok: true as const };
    },
  );

  app.post(
    "/secrets/rotate",
    {
      onRequest: guard("secrets.manage"),
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
      schema: {
        tags,
        summary: "Rechiffrer avec la clé courante",
        description:
          "Après une rotation de la clé maîtresse : rechiffre les secrets encore protégés par une ancienne version.",
        security,
        response: { 200: secretRotationResultSchema, ...privateErrorResponses(403) },
      },
    },
    async (request) => needVault().rotate(request.currentUser!.id),
  );
};
