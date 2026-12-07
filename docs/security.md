# Sécurité applicative

Ce document décrit ce que Primeo applique **réellement** pour protéger l'application, et ce qu'il ne fait pas.
Les garde-fous propres aux agents (arrêt d'urgence, quotas, contrôle des sorties) sont détaillés dans
[architecture/safeguards.md](./architecture/safeguards.md).

## 1. Principe : le serveur décide, jamais le navigateur

- **Authentification** : chaque route de l'API (hors santé et remontée d'erreurs du navigateur) exige un jeton Supabase
  vérifié côté serveur (signature, émetteur, audience, expiration). Un jeton falsifié ou absent donne `401`.
- **Autorisation** : chaque route protégée déclare le droit qu'elle exige (`requirePermission("…")`) ; le droit est relu
  en base à chaque requête (pas de cache côté navigateur, pas de rôle porté par le jeton). Droit manquant : `403`.
- **Défense en profondeur** : les fonctions SQL `SECURITY DEFINER` revérifient le droit (`private.has_permission`) ; la
  RLS reste active sur toutes les tables. Même un appel direct à la base avec un jeton valide ne contourne rien.
- **Masquage côté interface** : l'interface cache les actions non permises par confort, jamais par sécurité. Les actions
  serveur du site web (`"use server"`) appellent l'API avec le jeton de la personne connectée.
- **Test de couverture** : `tests/integration/api/route-authorization.test.ts` parcourt TOUTES les routes documentées
  (OpenAPI) et vérifie qu'une requête anonyme ou à jeton falsifié reçoit `401`. Ajouter une route publique oblige à
  l'inscrire dans la liste blanche du test.

## 2. Limitation de débit et protection contre les abus

Implémentation : `apps/api/src/middleware/abuse-protection.ts` (+ `@fastify/rate-limit` sur quelques routes).

| Protection                                                                                                         | Valeur par défaut                  |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| Requêtes par adresse (toutes routes, hors `/health`)                                                               | 300 / minute                       |
| Actions sensibles par adresse (arrêt d'urgence, secrets, quotas, règles, décisions d'approbation, accès, réglages) | 40 / minute                        |
| Actions sensibles par utilisateur connecté                                                                         | 60 / minute                        |
| Échecs `401`/`403` par adresse                                                                                     | 25 / 5 minutes → blocage           |
| Dépassements de limite répétés                                                                                     | 5 / 10 minutes → blocage           |
| Durée de blocage                                                                                                   | 15 minutes (`429` + `Retry-After`) |
| Secrets : écriture / suppression / rotation                                                                        | 20 · 20 · 5 par minute             |
| Taille maximale d'un corps de requête                                                                              | 1 Mio                              |

- Chaque dépassement important est journalisé (`security.rate_limited`, `security.abuse_blocked`) avec une **empreinte**
  de l'adresse (jamais l'adresse), au plus un événement par adresse et par type toutes les 5 minutes.
- En production, l'API est derrière le proxy de l'hébergeur : `trustProxy` ne fait confiance qu'à **un** saut, pour que
  l'adresse client ne soit pas falsifiable via `X-Forwarded-For`.

**Limites honnêtes** : les compteurs sont **en mémoire, par instance** de l'API. Avec plusieurs instances, chacune
applique ses propres compteurs (la limite effective est multipliée) et un redémarrage les remet à zéro. Pour une
protection forte (attaque distribuée, nombreux nœuds), il faut un magasin partagé (Redis) ou un pare-feu applicatif en
amont (CDN/WAF) ; ce n'est pas en place aujourd'hui.

## 3. Secrets

- **Variables d'environnement** : validées au démarrage par `@primeo/security/secrets` ; l'application refuse de démarrer
  mal configurée, sans jamais afficher une valeur. Les journaux et rapports d'erreur masquent les secrets
  (`redactSecrets`).
- **Coffre chiffré en base** : table `integration_secrets`. Chiffrement **AES-256-GCM** côté serveur (clé maîtresse
  `SECRETS_ENCRYPTION_KEY`, hors base, versionnée par `SECRETS_ENCRYPTION_KEY_VERSION`). La base ne voit jamais un secret
  en clair ; la RLS interdit tout accès aux utilisateurs (seul le serveur, par clé de service, y accède).
- **Écriture seule** : l'API (`PUT /secrets/:intégration/:nom`) ne renvoie jamais une valeur, seulement des métadonnées
  (nom, version de clé, dates). Écriture, suppression et rotation sont tracées au journal d'audit **sans la valeur**.
- **Rotation** : incrémenter `SECRETS_ENCRYPTION_KEY_VERSION` avec la nouvelle clé (garder l'ancienne dans le trousseau),
  puis `POST /secrets/rotate` rechiffre les secrets de l'ancienne version.
- **Droit requis** : `secrets.manage` (PDG uniquement par défaut).

**Limites honnêtes** : (1) les clés des fournisseurs d'IA et de la voix sont **toujours lues depuis l'environnement** du
serveur ; le coffre est un ajout, pas encore leur source. (2) La sauvegarde de `SECRETS_ENCRYPTION_KEY` est
indispensable : sans elle, les secrets du coffre sont définitivement illisibles. (3) Un secret n'est jamais relu par
l'interface, mais une personne ayant accès au serveur et à la clé maîtresse pourrait les déchiffrer.

## 4. Données et base

- RLS active partout ; fonctions sensibles en `SECURITY DEFINER` avec `search_path` vide.
- Journal d'activité **non modifiable** (ajout seul, chaîne d'empreintes SHA-256, vérifiable depuis l'interface).
- Aucune donnée personnelle ni secret dans les journaux applicatifs ; erreurs techniques jamais montrées à l'utilisateur
  (message français standard + identifiant de requête).
- En-têtes de sécurité (Helmet) et CORS limité à l'origine du site.

## 5. Bonnes pratiques pour contribuer

1. Toute nouvelle route : `requireUser` + `requirePermission(...)` ; la fonction SQL derrière revérifie le droit.
2. Toute nouvelle permission : l'ajouter à `PERMISSION_DEFINITIONS` ET à la table `permissions` (un test les compare).
3. Ne jamais faire confiance à un champ envoyé par le client pour décider d'un droit ou d'une identité.
4. Jamais de secret dans le code, les tests, les journaux ni un fichier versionné.
5. Route sensible (écriture à fort enjeu) : l'ajouter à `SENSITIVE` dans `abuse-protection.ts` pour la limiter plus
   strictement.
6. Toute action sensible écrit au journal d'audit (action au format `domaine.verbe`).
7. Un défaut de sécurité d'un contrôle doit **refuser** (fermé par défaut), jamais laisser passer.

## 6. Ce qui reste à faire (non couvert aujourd'hui)

- Limites partagées entre instances (Redis) ; WAF/CDN devant l'API.
- Authentification multi-facteur imposée à tous les rôles (aujourd'hui exigée selon le rôle).
- Activation de la protection contre les mots de passe compromis côté Supabase Auth (réglage du projet Supabase).
- Source unique des clés des fournisseurs dans le coffre chiffré.

## Intégrations externes (P76–P77)

- Appels n8n signés HMAC-SHA256 (horodatage, tolérance 5 min) ; le rappel public `/integrations/n8n/callback/{runId}`
  vérifie la signature sur le corps brut, est limité en débit et répond 503 sans secret configuré.
- MCP : HTTPS + adresse publique uniquement (anti-SSRF), liste blanche d'outils, jeton dans le coffre chiffré.
- Zoho : identifiants uniquement dans l'environnement de l'API ; écriture limitée à Leads/Contacts/Tasks, niveau 2.
- Toute écriture externe (`run_workflow`, `zoho_create_record`, `mcp_act`) est de niveau 2 par défaut : validation du PDG.
- Détails : [`architecture/integrations.md`](./architecture/integrations.md).
