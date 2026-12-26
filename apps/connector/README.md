# @primeo/connector — Primeo Link

Connecteur **sortant** exécuté sur le Termux du fondateur. Il relie le Command Center (Render + Supabase) aux **24 agents OpenCode** locaux (`dg-ia`, 7 `direction/*`, 16 `operationnel/*`) et à l'espace de travail `~/primeo-ai-team`.

- **Aucune écoute réseau** : le connecteur ne fait que des appels HTTPS sortants vers `PRIMEO_API_URL` (jeton `Authorization: Bearer prl_…`).
- **OpenCode reste local** : l'URL découverte via `opencode service status` (ou `OPENCODE_SERVER_URL`) est vérifiée en boucle locale (`127.0.0.1` / `localhost` / `::1`). Authentification HTTP Basic `opencode:<mot de passe>` (lu dans `~/.config/opencode/service.json` ou `OPENCODE_SERVER_PASSWORD`).
- **Boucle** :
  - battement de cœur toutes les 20 s ;
  - récupération des commandes toutes les 3 s (`prompt`, `permission_reply`, `interrupt`, `sync`, `decision_write`) ;
  - permissions OpenCode toutes les 10 s ;
  - synchronisation complète toutes les 45 s (agents, instantané de l'espace, demandes de validation) ;
  - suivi asynchrone des réponses par session (`streaming` → `done` / `error`).
- **Gouvernance** : seules les réponses `once` / `reject` sont acceptées pour les permissions (`always` refusé) ; l'écriture de décisions est limitée à `workspace/90-partage/decisions/*.md` (atomique, sans écrasement, chemin contrôlé) — jamais de JSON sous `workspace/99-validations/decisions/`.

## Structure

| Fichier                  | Rôle                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `src/main.ts`            | Point d'entrée : configuration, découverte loopback, journaux pino expurgés, arrêt propre |
| `src/config.ts`          | Validation via le catalogue `@primeo/security/secrets` (service `connector`)              |
| `src/discovery.ts`       | Découverte de l'URL OpenCode et lecture du mot de passe ; refus des URL non loopback      |
| `src/opencode-client.ts` | Client HTTP de l'API locale OpenCode v2                                                   |
| `src/workspace.ts`       | Lecture seule de `primeo-ai-team` + écriture gouvernée des décisions                      |
| `src/api-client.ts`      | Client des routes `/connector/*` du Command Center                                        |
| `src/runner.ts`          | Boucle du connecteur, exécution des commandes, suivi des réponses                         |

## Lancer

Voir le guide complet : [`docs/deployment/primeo-link.md`](../../docs/deployment/primeo-link.md).

```bash
corepack pnpm --filter @primeo/connector build
./scripts/primeo-link-termux.sh
# développement : corepack pnpm --filter @primeo/connector dev
```

Variables : `PRIMEO_API_URL`, `PRIMEO_CONNECTOR_TOKEN` (obligatoire), `PRIMEO_CONNECTOR_NAME`, `PRIMEO_TEAM_DIR`, `OPENCODE_SERVER_URL` (facultative), `OPENCODE_SERVER_PASSWORD` (facultative), `NODE_ENV`, `LOG_LEVEL`.

## Tests

```bash
corepack pnpm exec vitest run tests/unit/connector
```
