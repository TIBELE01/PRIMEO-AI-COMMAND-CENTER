# Intégrations externes (P76–P77) : n8n, Zoho, MCP

Les directeurs IA agissent sur le monde extérieur par **trois connecteurs**, tous soumis au même cadre que
les autres outils (capacité par agent, niveau 1/2/3, limites, journal, validation des sorties, arrêt
d'urgence). Aucun connecteur n'a d'accès propre : tout passe par `tool-execution` (voir
[`tool-execution.md`](./tool-execution.md)).

Page web : **Intégrations** (`/integrations`) — état des connecteurs, test de connexion, catalogue des
workflows, exécutions, serveurs MCP. Lecture : permission `integrations.read` ; gestion : `integrations.manage`.

## 1. n8n — orchestration de workflows

Primeo ne code pas les intégrations métier : il **déclenche des workflows n8n** déclarés dans un catalogue
(`workflow_definitions`) et en récupère le résultat. n8n porte la connexion Zoho, les services externes et
les notifications (e-mail, Slack, WhatsApp…).

### Contrat (HMAC-SHA256 dans les deux sens)

Primeo → n8n : `POST {N8N_BASE_URL}/webhook/{chemin}`

```json
{
  "runId": "…",
  "workflow": "slug",
  "input": {},
  "callbackUrl": "https://api…/integrations/n8n/callback/{runId}",
  "requestedAt": "…"
}
```

En-têtes `X-Primeo-Timestamp` (secondes) et `X-Primeo-Signature: sha256=<HMAC(secret, "{timestamp}.{corps brut}")>`.
Tolérance 5 minutes (anti-rejeu). Le workflow **doit vérifier la signature** avant d'agir.

n8n → Primeo, deux modes :

- **Synchrone** : le nœud « Respond to Webhook » renvoie `{ "status": "succeeded" | "failed", "output": …, "error"?: … }`.
- **Asynchrone** : n8n répond 202 (ou 200 sans statut final) puis rappelle `callbackUrl` avec le même corps et la
  même signature. L'exécution reste « en cours » jusqu'au rappel (route publique, vérifiée HMAC, limitée en débit).

### Cycle d'une exécution

`workflow_run_start` (contrôle : workflow actif, champs requis, agent autorisé) → job `workflow_run` →
`workflow_run_begin` → appel n8n → `workflow_run_finish`. Les échecs réseau/5xx sont rejoués par la file de jobs ;
404 / 401 / 4xx ne le sont pas. Annulation possible par le PDG. **Limite connue** : une exécution asynchrone dont
le rappel n'arrive jamais n'expire pas automatiquement ; le PDG l'annule depuis la page.

### Outils des agents

| Outil                 | Capacité           | Niveau par défaut      | Effet                           |
| --------------------- | ------------------ | ---------------------- | ------------------------------- |
| `list_workflows`      | `workflows.read`   | 1                      | lit le catalogue autorisé       |
| `run_workflow`        | `workflows.run`    | **2** (validation PDG) | déclenche un workflow           |
| `get_workflow_result` | `workflows.result` | 1                      | lit le résultat d'une exécution |

Le périmètre d'un agent se règle dans ses contraintes d'outils : `workflows` (liste de slugs autorisés).
Aucune permission n'est accordée automatiquement : le PDG les attribue agent par agent.

### Cas d'usage prioritaires

1. **Notifier l'équipe** (pilote, livré) : message vers Slack/e-mail/WhatsApp — `integrations/n8n/`.
2. **Création/mise à jour de fiche CRM Zoho** depuis une conversation client.
3. **Relance de factures impayées** : lecture Zoho Books → brouillon de relance → validation PDG → envoi.
4. **Rapport hebdomadaire** : consolidation de sources externes puis dépôt dans le Reports Center.
5. **Veille** : collecte planifiée et alerte `raise_alert` sur seuil.

### Mise en route du pilote

Voir [`integrations/n8n/README.md`](../../integrations/n8n/README.md).

## 2. Zoho (CRM, Books) — connecteur natif V1

Client direct (`packages/integrations/zoho`), OAuth par jeton de rafraîchissement, centre de données configurable.

| Outil                | Capacité        | Niveau | Détail                                                  |
| -------------------- | --------------- | ------ | ------------------------------------------------------- |
| `zoho_search`        | `zoho.read`     | 1      | Leads, Contacts, Accounts, Deals, Tasks (lecture)       |
| `zoho_list_invoices` | `zoho.invoices` | 1      | Zoho Books ; nécessite `ZOHO_BOOKS_ORGANIZATION_ID`     |
| `zoho_create_record` | `zoho.write`    | **2**  | création Leads, Contacts, Tasks (jamais de suppression) |

Périmètre par agent : contrainte `zohoModules`. Variables : `ZOHO_DATA_CENTER`, `ZOHO_CLIENT_ID`,
`ZOHO_CLIENT_SECRET`, `ZOHO_REFRESH_TOKEN`, `ZOHO_BOOKS_ORGANIZATION_ID` (API Render). Test : bouton de la page.

**Feuille de route** (hors V1) : RH (Zoho People/Recruit), écriture Books (brouillons de facture), Deals en
écriture, webhooks Zoho → Primeo. Pour tout ce qui n'est pas critique en V1, passer par n8n (§1) ou MCP (§3).

## 3. MCP (Model Context Protocol)

Client Streamable HTTP (JSON-RPC, protocole 2025-06-18 ; `initialize`, `tools/list`, `tools/call`).
Les serveurs se déclarent dans la page (table `mcp_servers`) :

- **HTTPS et adresse publique uniquement** (anti-SSRF : résolution DNS revérifiée, pas de redirection) ;
- **liste blanche d'outils** par serveur ; `readTools` ⊂ `allowedTools` ;
- jeton Bearer dans le **coffre chiffré** (intégration `mcp`, nom du secret = `secretName`), jamais affiché.

| Outil            | Capacité       | Niveau | Usage                                   |
| ---------------- | -------------- | ------ | --------------------------------------- |
| `mcp_list_tools` | `mcp.discover` | 1      | liste les outils autorisés d'un serveur |
| `mcp_read`       | `mcp.read`     | 1      | appelle un outil déclaré « lecture »    |
| `mcp_act`        | `mcp.act`      | **2**  | appelle un outil « action »             |

Périmètre par agent : contrainte `mcpServers`. Réponses tronquées et bornées en taille et en durée.

## 4. Ajouter un nouveau connecteur

1. **Client** : `packages/integrations/<nom>/` (fonctions pures, `fetchImpl` injectable, erreurs typées avec
   `retryable`). Réutiliser `packages/integrations/net` pour toute URL fournie par un utilisateur.
2. **Secrets** : ajouter les variables dans `packages/security/secrets/catalog.ts` **et** `.env.example`
   (le test de synchronisation échoue sinon).
3. **Capacités** : migration SQL — lignes dans `public.capabilities` (UNIQUE par outil) et `tool_limits` ; niveau 2
   pour toute écriture. Ne rien accorder automatiquement.
4. **Outil** : `packages/agent-system/tools/integration-tools.ts` (schéma d'entrée/sortie zod, `effect`,
   capacité) puis `registerIntegrationTools` ; le service d'exécution dans
   `packages/orchestration/runtime/integration-services.ts`.
5. **Contraintes** : étendre `toolConstraintsSchema` (`packages/shared/schemas/operations.ts`) si un périmètre est utile.
6. **API/UI** (si besoin) : route dans `integrations.routes.ts` (metas OpenAPI sans suffixe « Input »), puis
   `pnpm --filter @primeo/api openapi`; section dans `integrations-center.tsx`.
7. **Tests** : unitaire du client (faux `fetch`), du service, test d'API ; mettre à jour les listes attendues
   (`agent-runtime.test.ts`, `schema.test.ts`). Appliquer la migration **avant** de pousser.

## Honnêteté sur la validation

- n8n : vérifié contre une **vraie instance n8n** locale (signature, réponse synchrone, rejet des signatures falsifiées).
- Zoho et MCP : vérifiés contre des **simulations** (faux serveurs/`fetch`), pas contre de vrais comptes.
- Rappel asynchrone : tests unitaires et de routes ; pas encore observé de bout en bout contre n8n.
