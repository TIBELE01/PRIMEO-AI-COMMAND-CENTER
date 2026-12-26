# Primeo Link — Équipe IA OpenCode, Termux et PWA

Primeo Link relie le **Command Center** (PWA + API sur Render Free, Supabase) aux **24 agents OpenCode** qui tournent sur le téléphone/terminal **Termux** du fondateur. Le navigateur ne parle jamais à OpenCode, et aucune API locale n'est exposée : le connecteur initie lui-même toutes ses connexions en **HTTPS sortant**.

```
Navigateur (PWA Android / desktop)
        │  HTTPS + session Supabase
        ▼
Render Free : primeo-command-center (Next.js) + api-primeo-ai-center (Fastify)
        │  service_role (RLS sans politique pour les tables du pont)
        ▼
Supabase : opencode_* / team_* ── file de commandes ──┐
        ▲                                             │ HTTPS sortant (jeton prl_…)
        │ battement, messages, validations            ▼
        └──────────────────────────── Termux « Primeo Link »
                                                      │ HTTP Basic, 127.0.0.1 uniquement
                                                      ▼
                                          OpenCode local (~/.config/opencode)
                                          workspace : ~/primeo-ai-team
```

## 1. Gouvernance (non négociable)

- **Aucune exécution N1/N2 sans décision du fondateur.** Les validations remontées dans `/approvals` et `/team` sont des demandes ; elles ne remplacent pas les décisions JSON de gouvernance attendues par le plugin OpenCode dans `workspace/99-validations/decisions/`.
- Les décisions prises depuis le Command Center sont **uniquement** tracées en Markdown partagé dans `workspace/90-partage/decisions/` (écriture atomique, sans écrasement, sans sortie de ce dossier). Le connecteur n'écrit **jamais** de JSON sous `workspace/99-validations/decisions/`.
- Réponses aux permissions d'outils OpenCode : **`once`** (Autoriser une fois) ou **`reject`** (Refuser). **`always` est refusé** côté API, côté connecteur et dans l'interface.
- Aucun secret, jeton ou mot de passe dans Git. Le jeton du connecteur (`prl_…`, affiché une seule fois) est stocké **haché SHA-256** dans `opencode_connectors`. Le mot de passe OpenCode reste dans `~/.config/opencode/service.json`.
- OpenCode reste lié à la **boucle locale** (`127.0.0.1` / `localhost`). Le connecteur refuse toute URL non loopback ; ne créez aucun tunnel public vers OpenCode.
- MCP : les serveurs restent appelés par OpenCode localement ; le navigateur ne les appelle jamais.

## 2. Base Supabase — migration AVANT tout push

Le code poussé sur `main` se déploie automatiquement sur Render. La migration du pont doit être appliquée **avant** le push :

```bash
# Toutes les migrations sont additives. Appliquer dans l'ordre sur le projet Supabase dédié.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/20261127004100_subagents_hierarchy.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f database/migrations/20261128000100_opencode_bridge.sql
# (ou via SQL Editor Supabase, fichier par fichier, contenu exact)
```

La migration `20261128000100_opencode_bridge.sql` :

- ajoute les permissions `opencode.read` et `opencode.manage` (accordées automatiquement au rôle `executive` par le trigger existant ; `administrator` et `observer` n'y ont pas accès par défaut) ;
- crée `opencode_connectors`, `opencode_agents`, `opencode_threads`, `opencode_messages`, `opencode_commands`, `opencode_permission_requests`, `team_requests`, `team_decisions`, `opencode_snapshots` ;
- active la RLS et ne donne accès qu'au rôle `service_role` (l'API applique les permissions) ;
- crée `opencode_claim_commands` (réclamation atomique des commandes, reprise des commandes bloquées > 5 min, 5 tentatives maximum).

Contrôle rapide ensuite : dans Supabase, `select code from public.permissions where code like 'opencode.%';` retourne 2 lignes ; `select count(*) from public.opencode_connectors;` doit fonctionner avec la clé de service.

## 3. Render Free

`render.yaml` décrit les deux services gratuits (`primeo-command-center` et `api-primeo-ai-center`) et les variables attendues. Points clés :

| Variable                                                           | Service   | Valeur                                                                                      |
| ------------------------------------------------------------------ | --------- | ------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                         | web + api | `production`                                                                                |
| `NEXT_PUBLIC_APP_URL`                                              | web       | `https://command.primeo.ci`                                                                 |
| `NEXT_PUBLIC_API_URL`                                              | web       | URL publique de l'API (`https://api-primeo-ai-center.onrender.com` ou domaine personnalisé) |
| `APP_URL`                                                          | api       | `https://command.primeo.ci` (origine CORS de la PWA)                                        |
| `API_HOST`                                                         | api       | `0.0.0.0` (Render impose son propre port via `PORT`)                                        |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | web + api | projet Supabase dédié                                                                       |
| `SUPABASE_SECRET_KEY`                                              | api       | **obligatoire** pour activer le pont Primeo Link                                            |
| `SECRETS_ENCRYPTION_KEY` (+ `_VERSION`)                            | api       | à sauvegarder hors Render                                                                   |

Sans `SUPABASE_SECRET_KEY`, les routes `/opencode/*` répondent `503 dependency_unavailable` et l'interface affiche que Primeo Link n'est pas configuré.

### Cloudflare — `command.primeo.ci`

`command.primeo.ci` n'est pas encore résolu. Mise en place (une seule fois) :

1. Render → service `primeo-command-center` → **Settings → Custom Domains → Add Custom Domain** : `command.primeo.ci`. Render indique la cible CNAME (ex. `primeo-command-center.onrender.com`) et émet le certificat TLS.
2. Cloudflare → zone `primeo.ci` → **DNS → Records → Add record** :
   - Type `CNAME`, Name `command`, Target `<cible fournie par Render>`, Proxy status **DNS only** (nuage gris) pour laisser Render gérer TLS (ou Proxied avec SSL/TLS **Full (strict)**).
3. Supabase → **Authentication → URL Configuration** : ajouter `https://command.primeo.ci/auth/callback` dans les Redirect URLs, et `https://command.primeo.ci` en Site URL.
4. Vérifier : `curl -I https://command.primeo.ci/login` → `200`, puis installer la PWA sur Android (Chrome → menu → _Installer l'application_).

Si l'API utilise un domaine personnalisé, répéter l'opération (ex. `api.command.primeo.ci`) et mettre à jour `NEXT_PUBLIC_API_URL` sur Render **avant** le build web (les variables `NEXT_PUBLIC_*` sont figées au build).

## 4. Appairer Primeo Link (jeton connecteur)

1. Se connecter au Command Center avec le compte fondateur (`executive`), ouvrir **Équipe IA** (`/team`).
2. Section **Appairer ou réinitialiser le connecteur Termux** : saisir un nom (ex. `termux`) puis **Générer un jeton**.
3. Copier le jeton `prl_…` immédiatement : il n'est affiché qu'une seule fois et n'est stocké que haché.

Provisionnement manuel équivalent (SQL Editor Supabase, jamais dans le code) :

```sql
-- Remplacer le jeton par un secret généré localement (32+ caractères), ex. openssl rand -hex 24
insert into public.opencode_connectors (name, token_hash)
values ('termux', encode(extensions.digest('prl_remplacer_par_le_jeton', 'sha256'), 'hex'))
on conflict (name) do update
  set token_hash = excluded.token_hash, updated_at = now();
```

Note : le hachage SQL doit être exactement `SHA-256(jeton)` en hexadécimal minuscule, comme `hashConnectorToken` dans l'API (`createHash("sha256").update(token).digest("hex")`). Sur Supabase, l'extension `pgcrypto` est installée dans le schéma `extensions` (`extensions.digest`).

Créer un second connecteur (autre appareil) est possible avec un autre nom ; un seul connecteur actif suffit pour les 24 agents.

## 5. Installer et lancer Primeo Link sur Termux

Prérequis téléphone :

- OpenCode installé et son service local démarré (API sur `http://127.0.0.1:<port>`, mot de passe dans `~/.config/opencode/service.json`).
- Le dépôt `primeo-ai-team` dans `~/primeo-ai-team` (source des missions, demandes, rapports, synthèses, journal).
- Node.js ≥ 22 et pnpm sur Termux ; batterie autorisée sans restriction et `termux-wake-lock` activé pour que le téléphone reste joignable.

```bash
pkg install -y nodejs-lts git
termux-wake-lock

# Une seule fois : récupérer le Command Center (ou utiliser le clone existant)
git clone https://github.com/TIBELE01/PRIMEO-AI-COMMAND-CENTER.git ~/primeo-command-center
cd ~/primeo-command-center
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @primeo/connector build
```

Créer `~/primeo-command-center/.env` (ou exporter ces variables dans le shell) — **ne jamais committer ce fichier** :

```bash
# Obligatoires
PRIMEO_API_URL=https://api-primeo-ai-center.onrender.com
PRIMEO_CONNECTOR_TOKEN=prl_jeton_copie_depuis_le_command_center
# Recommandées
PRIMEO_CONNECTOR_NAME=termux
PRIMEO_TEAM_DIR=/data/data/com.termux/files/home/primeo-ai-team
NODE_ENV=production
LOG_LEVEL=info
# Facultatives : découverte automatique sinon
# OPENCODE_SERVER_URL=http://127.0.0.1:49374
# OPENCODE_SERVER_PASSWORD=...
```

Vérifier que l'API OpenCode locale écoute bien uniquement sur la boucle locale :

```bash
opencode service status          # donne l'URL http://127.0.0.1:<port> et l'état du service
ss -ltnp 2>/dev/null | grep -E 'node|opencode'   # l'adresse doit être 127.0.0.1 / [::1], jamais 0.0.0.0
```

Lancer le connecteur :

```bash
cd ~/primeo-command-center
./scripts/primeo-link-termux.sh
# ou : corepack pnpm --filter @primeo/connector start
```

Le connecteur :

- envoie un **battement de cœur** toutes les 20 s (en ligne si vu < 75 s) ;
- récupère les **commandes** toutes les 3 s (prompt, réponse de permission `once`/`reject`, interruption, synchronisation, écriture de décision) ;
- **synchronise l'espace de travail** toutes les 45 s (24 agents, 7 directions, 16 opérationnels, missions, rapports, synthèses, journal, décisions, automatisations, serveurs MCP, demandes de validation) ;
- suit les réponses des agents en interrogeant l'API locale (mise à jour `streaming` → `done`/`error`, jamais les messages utilisateur en double) ;
- remonte les demandes de permission OpenCode toutes les 10 s.

Pour un démarrage au boot Termux, utiliser `termux-services`/`sv` ou un script `~/.termux/boot/` qui exécute `termux-wake-lock` puis `scripts/primeo-link-termux.sh` en arrière-plan. Consulter `~/.primeo-link.log` en cas de souci.

## 6. Utilisation depuis le Command Center

- **Tableau de bord** (`/`) : bloc **Équipe IA OpenCode** (état de Primeo Link, 24 agents, validations et permissions en attente, missions actives, derniers rapports).
- **Équipe IA** (`/team`) : les 24 agents (DG IA en interlocuteur principal, 7 directions, 16 opérationnels) ; appairage du connecteur ; bouton _Synchroniser maintenant_.
- **Conversation directe** (`/team/<agentId>`) : message → file Primeo Link → OpenCode local → réponse affichée par sondage toutes les 3 s (streaming puis finale ou erreur lisible). Bouton _Interrompre l'agent_. Les permissions en attente s'affichent dans la conversation avec _Autoriser une fois_ / _Refuser_.
- **Validations** (`/approvals`) : en plus des validations historiques, sections **Équipe IA — validations N1/N2** (demandes de `primeo-ai-team` + tâches fondateur) et **Équipe IA — permissions d'outils**. Une décision de validation crée une trace Markdown partagée écrite par Primeo Link.
- **PWA Android** : installer depuis Chrome une fois `command.primeo.ci` servi en HTTPS. Le service worker ne met en cache que les actifs statiques publics (icônes, polices, scripts `/_next/static`) ; aucune page privée ni réponse d'API n'est mise en cache. En cas de mise à jour, recharger deux fois pour activer le nouveau service worker.

## 7. Dépannage

| Symptôme                                                 | Piste                                                                                                                                                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Badge « Primeo Link hors ligne »                         | Termux endormi/déconnecté, OpenCode arrêté, jeton invalide ou `PRIMEO_API_URL` incorrecte. Vérifier les logs du connecteur, régénérer un jeton si besoin (l'ancien est aussitôt invalidé). |
| `/opencode/*` répond 503                                 | `SUPABASE_SECRET_KEY` absente côté API (et migration appliquée ?).                                                                                                                         |
| Statut connecteur « non appairé »                        | Aucun jeton créé dans `/team` ou aucun battement reçu.                                                                                                                                     |
| Message bloqué en « En file d'attente »                  | Primeo Link hors ligne. Dès son retour, la commande est réclamée (au plus 5 tentatives, reprise après 5 min).                                                                              |
| Réponse « Quota du fournisseur d'IA atteint (HTTP 429) » | Limite du modèle gratuit OpenCode (`provider.free-limit`) : réessayer plus tard ou choisir un modèle disponible dans OpenCode.                                                             |
| Erreur d'écriture de décision                            | Le dossier `~/primeo-ai-team` doit contenir `.opencode/` et `workspace/` ; vérifier les droits d'écriture sur `workspace/90-partage/decisions/`.                                           |
| Permission bloquée                                       | Le fondateur doit répondre _Autoriser une fois_ ou _Refuser_ ; `always` est interdit.                                                                                                      |
| OpenCode renvoie sans réponse                            | Vérifier `opencode service status`, le dossier `location[directory]` = `~/primeo-ai-team` et les logs OpenCode (`~/.local/share/opencode/log/`).                                           |
