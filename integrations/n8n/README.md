# Workflow pilote n8n — « Notifier l'équipe »

Fichier : `primeo-notifier-equipe.workflow.json`. Il vérifie la signature Primeo, envoie le message vers un
webhook de notification (Slack, Mattermost, Zapier… au choix) et répond `{status, output}`.

## Mise en place

1. n8n → _Import from file_ → `primeo-notifier-equipe.workflow.json`, puis **activer** le workflow.
2. Variables d'environnement **de n8n** :
   - `PRIMEO_WEBHOOK_SECRET` — même valeur que `N8N_WEBHOOK_SIGNING_SECRET` côté API ;
   - `PRIMEO_NOTIFY_WEBHOOK_URL` — URL du webhook de destination ;
   - `NODE_FUNCTION_ALLOW_BUILTIN=crypto` et `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` (nécessaires au nœud de vérification).
3. API Primeo (Render) : `N8N_BASE_URL`, `N8N_WEBHOOK_SIGNING_SECRET`, `API_PUBLIC_URL` (URL publique de l'API,
   sert à construire `callbackUrl`) ; `N8N_API_KEY` facultative (améliore le test de connexion).
4. Page **Intégrations** → « Déclarer un workflow » : identifiant `notifier-equipe`, chemin du webhook
   `primeo/notifier-equipe`, champ `message:string:requis`.
5. « Tester la connexion » puis « Essayer » avec `{"message": "Bonjour"}`.
6. Accorder aux agents voulus les capacités `workflows.read` / `workflows.run` (+ contrainte `workflows`).

Un appel sans signature valide est refusé par le workflow (aucun message envoyé).
