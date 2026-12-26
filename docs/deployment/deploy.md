# Déploiement

## Architecture de production

| Composant                                        | Hébergement                                | Déploiement                                   |
| ------------------------------------------------ | ------------------------------------------ | --------------------------------------------- |
| `apps/web` (Next.js)                             | Render web service `primeo-command-center` | automatique à chaque push sur `main` (~2 min) |
| `apps/api` (Fastify + exécuteur de jobs intégré) | Render web service `api-primeo-ai-center`  | idem                                          |
| Base de données, Auth, Storage                   | Supabase (projet dédié)                    | **migrations manuelles, avant le push**       |
| n8n                                              | instance au choix du PDG (hors dépôt)      | voir `integrations/n8n/README.md`             |
| Primeo Link (connecteur OpenCode ↔ 24 agents)    | Termux du fondateur (HTTPS sortant seul)   | voir [`primeo-link.md`](primeo-link.md)       |
| Domaine public de la PWA                         | Cloudflare → `command.primeo.ci`           | voir [`primeo-link.md`](primeo-link.md)       |

## Règle d'or : migration AVANT code

Le code poussé sur `main` se déploie seul. Une migration absente en base casse l'API. Donc :

1. appliquer chaque nouveau fichier de `database/migrations/` sur Supabase (contenu **exact**, un fichier = une migration) ;
2. contrôler les avertissements (`get_advisors` sécurité/performance) ;
3. seulement ensuite : `git push origin HEAD:main`.

## Script

```bash
scripts/deploy.sh --check   # typecheck, lint, format, tests, build — ne pousse rien
```

```bash
scripts/deploy.sh           # idem + confirmation « migrations à jour » + push + attente des sondes /health/ready et /login
```

## Variables d'environnement (Render)

Source de vérité : `.env.example` et `packages/security/secrets/catalog.ts` (le démarrage échoue si une variable
requise est invalide). Points d'attention : `SECRETS_ENCRYPTION_KEY` (+ `_VERSION`) — **à sauvegarder hors Render**, sa
perte rend les secrets du coffre illisibles ; `API_PUBLIC_URL` ; clés IA ; n8n / Zoho (facultatifs : sans eux, les
outils correspondants refusent proprement).

## Retour arrière

Code : redéployer le commit précédent depuis Render (_Manual Deploy → commit_). Base : les migrations sont
additives ; ne pas les annuler à la main sans sauvegarde (voir `infrastructure/backups/`).

## Après déploiement

Se connecter, ouvrir `/integrations` et `/executive` ; vérifier que `/health/ready` répond 200. Ouvrir `/team` (Équipe IA) et `/approvals` : si Primeo Link n'est pas encore appairé, générer un jeton dans `/team` puis suivre [`primeo-link.md`](primeo-link.md). La migration `20261128000100_opencode_bridge.sql` doit avoir été appliquée avant le push, et `SUPABASE_SECRET_KEY` être définie côté API.
