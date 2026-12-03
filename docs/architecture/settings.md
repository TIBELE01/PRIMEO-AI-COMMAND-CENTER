# Profil et paramètres utilisateur

Espace personnel de la personne connectée, sous `/settings` (Profil · Affichage · Notifications · Sécurité).

## Données

| Donnée                                | Stockage                                                                | Écriture                                                                                                                                                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nom, téléphone, fonction, préférences | `public.users` (`full_name`, `phone`, `job_title`, `preferences jsonb`) | Via l'API, sous le jeton de la personne : droit de colonne `UPDATE` limité à ces 4 colonnes + politique RLS `users_update_own` (sa ligne, compte actif). Rôle, e-mail et état du compte restent inaccessibles. |
| Sessions actives                      | `auth.sessions` (schéma non exposé)                                     | Fonctions `list_my_sessions()` / `revoke_my_session(uuid)` (`SECURITY DEFINER`, filtrées sur `auth.uid()`, exécutables par `authenticated` uniquement).                                                        |
| Mot de passe                          | Supabase Auth                                                           | Action serveur web (voir ci-dessous).                                                                                                                                                                          |

Exception documentée au principe « les écritures passent par le backend » : le service key n'étant pas fourni, ces écritures personnelles s'appuient sur la RLS et des droits de colonne (même démarche que le marquage « lu » des notifications).

## API

`GET /profile`, `PATCH /profile`, `PATCH /profile/preferences` (fusion partielle), `GET /sessions`, `DELETE /sessions/:id`, `POST /sessions/revoke-others`. Détail dans [`docs/api/openapi.json`](../api/openapi.json). La session en cours ne peut pas être fermée depuis la liste (409) : on utilise « Se déconnecter ».

## Préférences

- **Thème** : `system` (suit l'appareil), `light`, `dark`. Mémorisé dans le cookie `primeo-theme` pour être appliqué dès le premier rendu (`data-theme` sur `<html>`).
- **Fuseau horaire** : `Europe/Paris` par défaut ; utilisé pour l'affichage des dates complètes.
- **Bulles de notification** : un interrupteur par type. Ne concerne que les bulles : toutes les notifications restent enregistrées dans le centre et **les alertes critiques s'affichent toujours**.

## Changement de mot de passe

1. Validation (12 caractères minimum, majuscule, minuscule, chiffre ; différent de l'actuel).
2. Vérification de l'ancien mot de passe avec un client Supabase **sans session** (rien n'est lu ni écrit dans les cookies).
3. `updateUser({ password })` sur la session courante.
4. `signOut({ scope: "others" })` : les autres sessions sont fermées.

## Limites connues

- Fermer une session supprime son jeton de renouvellement ; son jeton d'accès déjà émis reste valable jusqu'à son expiration (au plus une heure).
- Le changement d'adresse e-mail n'est pas proposé (flux de confirmation à concevoir).
