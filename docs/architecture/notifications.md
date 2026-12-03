# Notifications

Deux niveaux, volontairement distincts :

| Niveau                    | Usage                                      | Stockage                              |
| ------------------------- | ------------------------------------------ | ------------------------------------- |
| **Toast** (`useToast`)    | Retour immédiat d'une action ponctuelle    | Aucun (éphémère)                      |
| **Notification** (centre) | Événement important, à retrouver plus tard | Table `notifications` (Supabase, RLS) |

## Chaîne de bout en bout

```
événement (validation, alerte, rapport…)
  → NotificationPublisher (packages/orchestration/event-manager)
  → NotificationWriter + ExecutiveDirectory (packages/integrations/supabase, clé de service)
  → table notifications (dédoublonnage par user_id + dedupe_key)
  → API Fastify  GET /notifications · /notifications/unread-count · POST /notifications/mark-read · /mark-unread
  → application web : cloche + pastille (barre du haut), compteur dans la navigation, page /notifications
```

- **Création** : réservée au backend (clé de service). Le navigateur ne peut jamais insérer.
- **Lecture / marquage « lu »** : sous le jeton de l'utilisateur (RLS) ; seul `read_at` est modifiable.
- **Validation** : schémas partagés (`packages/shared/schemas/notifications.ts`) côté API et web ; lien interne uniquement (`/…`).
- **Pagination** : curseur `(created_at, id)` encodé en base64url, validé strictement avant tout usage.

## Côté interface

- `NotificationsProvider` sonde l'API toutes les 30 s (pause onglet masqué, reprise immédiate au retour,
  délai doublé après un échec jusqu'à 5 min). Les notifications **déjà présentes** au chargement ne déclenchent
  pas de toast ; les nouvelles oui (les alertes critiques restent affichées jusqu'à fermeture).
- Les actions serveur renvoient un `ActionResult` (jamais d'exception vers le navigateur) ; marquage lu/non lu et
  « tout marquer comme lu » sont optimistes, annulés avec message si l'API échoue.

## Limites assumées

- **Sondage, pas de temps réel** (Supabase Realtime pourra le remplacer sans changer l'interface).
- Écriture de notifications depuis les agents : nécessite `SUPABASE_SECRET_KEY` côté backend.
- Migration `…001500_notifications_center.sql` appliquée sur le projet Supabase « Primeo AI Command Center » (vérifiée : colonnes, politiques, droits, déclencheur).

## Tests

`tests/integration/database/notifications.test.ts` (RLS, garde de colonnes, dédoublonnage, liens),
`tests/unit/notifications/` (schémas, accès PostgREST, publication), `tests/integration/api/notifications.test.ts`,
`tests/unit/web/notifications-ui.test.tsx` (sondage, toasts, liste optimiste, accessibilité axe).
