# Rôles et permissions des utilisateurs

Gouverne les **utilisateurs humains** (pas les agents IA, qui ont leurs propres niveaux
d'autorisation dans `@primeo/security`). Même avec un seul utilisateur aujourd'hui, le socle permet
d'inviter des collaborateurs aux droits limités.

## Modèle

- **Rôles** : `executive` (dirigeant), `administrator`, `observer` — l'énumération `user_role` existante.
- **Permissions** : catalogue `permissions` (code, catégorie, libellé) ; attribution rôle → permission
  dans `role_permissions`.
- Le catalogue côté code est `PERMISSION_DEFINITIONS` (`packages/shared/schemas/permissions.ts`) ; un test
  vérifie qu'il est identique à la table.

| Permission        | Donne le droit de…                                  |
| ----------------- | --------------------------------------------------- |
| `users.read`      | voir utilisateurs et invitations                    |
| `users.manage`    | inviter, changer un rôle, activer/désactiver        |
| `roles.read`      | consulter les rôles et leurs permissions            |
| `roles.manage`    | modifier les permissions d'un rôle                  |
| `settings.read`   | consulter la configuration                          |
| `settings.manage` | modifier la configuration                           |
| `files.read`      | consulter et télécharger les fichiers               |
| `files.upload`    | déposer, reclasser, rattacher des fichiers          |
| `files.delete`    | supprimer des fichiers                              |
| `agents.read`     | consulter les agents IA, objectifs, outils, mémoire |
| `agents.manage`   | créer, modifier, retirer, supprimer des agents IA   |
| `agents.invoke`   | faire travailler un agent (invocation, outils)      |
| `audit.read`      | consulter le journal d'audit                        |

Attributions initiales : `executive` = **toutes** ; `administrator` = users.read, roles.read,
settings.read/manage, files.read/upload/delete, agents.read, audit.read ; `observer` = settings.read, files.read.

## Garanties (appliquées par la base)

- Le rôle **executive** possède toujours toutes les permissions et **n'est pas modifiable**.
- On ne peut pas modifier **son propre** rôle ni l'état de **son propre** compte.
- Il reste toujours **au moins un dirigeant actif**.
- Le rôle executive **ne s'attribue pas par invitation**.
- Chaque changement (rôle, activation, permission, invitation) est **journalisé** (voir [audit-trail.md](./audit-trail.md)).

## Où c'est appliqué

| Couche | Mécanisme                                                                                                                                                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Base   | `private.has_permission(code)`, `private.require_permission(code)` ; fonctions `set_user_role`, `set_user_active`, `set_role_permission`, `invite_user`, `revoke_invitation` (`SECURITY DEFINER`, vérifient la permission) ; politiques RLS de lecture |
| API    | `requirePermission("code")` après `requireUser` (403 sinon) ; permissions lues via `my_permissions()` au nom de la personne, une fois par requête                                                                                                      |
| Web    | `GET /me/access` : adapte la navigation (Paramètres → Accès / Configuration) ; la base reste l'autorité                                                                                                                                                |

## API

`GET /me/access` · `GET /users` · `PATCH /users/:id` · `GET|POST /invitations` · `DELETE /invitations/:id` ·
`GET /roles` · `PUT /roles/:role/permissions/:code`. Détail : [`../api/openapi.json`](../api/openapi.json).

## Inviter un collaborateur

Paramètres → Accès → Invitations : adresse + rôle. L'invitation expire après 14 jours et sert une
fois. **Aucun e-mail n'est envoyé** par l'application : la personne s'inscrit sur `/signup` avec
l'adresse invitée et reçoit automatiquement le rôle prévu.

## Ajouter une permission

1. Migration : `insert into permissions …` et attributions ; donner la permission à `executive`.
2. Ajouter le code à `PERMISSION_DEFINITIONS`.
3. Protéger la route (`requirePermission`) **et** la table/fonction côté base.

## Limites connues

- Pas de rôles personnalisés : les trois rôles sont fixes, seules leurs permissions varient.
- Pas de permission par ressource (par exemple « seulement ses fichiers ») : le modèle est global.
- Les fonctions `SECURITY DEFINER` exposées apparaissent comme avertissements du conseiller Supabase :
  c'est voulu, chacune vérifie la permission dans son corps.
