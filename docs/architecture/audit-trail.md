# Journal d'audit transversal

Toute action sensible est enregistrée **par la base elle-même** : l'audit ne dépend pas de la bonne
volonté du code applicatif.

## Stockage

Le journal est `activity_logs` (ajout seul, chaîné par empreintes SHA-256 ; vérification :
`select * from private.verify_activity_logs_chain();`). Voir [database-schema.md](../database-schema.md) §13.

## Ce qui est enregistré automatiquement

Un déclencheur générique `private.audit_row_change()` (migration `…001900_audit_trail.sql`) journalise
les **créations, modifications et suppressions** de : `users`, `user_invitations`, `departments`,
`agents`, `capabilities`, `agent_permissions`, `integrations`, `integration_secrets`, `missions`,
`approval_requests`, `reports`, `objectives`, `kpis`, ainsi que `permissions`, `role_permissions`,
`app_settings` et `files` / `file_links`.

Les tables à fort volume ou déjà en ajout seul (messages, notifications, jobs, événements de
mission, usage IA, erreurs) ne le sont volontairement pas.

| Champ  | Contenu                                                                                                                                      |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Qui    | `auth.uid()` ; à défaut le réglage `app.actor_user_id` (backend) ; à défaut « système »                                                      |
| Quand  | horodatage de la base                                                                                                                        |
| Entité | `entity_type` (table) + `entity_id` ; `details.ref` pour les tables sans `id` (clé de réglage…)                                              |
| Détail | `details` : `{ table, operation, changes {old,new} \| after \| before }` ; requête : `request_id`                                            |
| Action | `<table>.created\|updated\|deleted`, et des actions dédiées : `users.role_changed`, `users.activation_changed`, `approval_requests.<statut>` |

**Confidentialité** : les colonnes secrètes ne sont jamais copiées (`redact:` : seul « a changé » est
noté — secrets d'intégration, configuration, résultat de mission) ; le bruit est ignoré (`ignore:` :
`last_seen_at`, `progress`…) ; les textes de plus de 300 caractères sont tronqués.

## Actions qui ne sont pas des écritures

`public.record_activity(...)` (réservée au `service_role`) enregistre une action métier explicite
(validation, refus, envoi…). Le téléchargement d'un fichier est journalisé par `record_file_download`
(`files.downloaded`).

## Lire le journal

La permission `audit.read` ouvre la lecture de `activity_logs` (politique RLS). **L'écran dédié (module
« Activity Logs ») n'est pas encore construit** : le journal est prêt à être exposé.

## Ajouter une table à l'audit

```sql
create trigger ma_table_audit
  after insert or update or delete on public.ma_table
  for each row execute function private.audit_row_change('redact:colonne_secrete');
```

Et un test dans `tests/integration/database/audit-trail.test.ts`.

## Limites connues

- Une écriture faite avec un compte privilégié qui désactive les déclencheurs n'est pas journalisée
  (mais la chaîne d'empreintes détecte une falsification **a posteriori** du journal).
- `record_activity` n'est utilisable par le backend qu'avec `SUPABASE_SECRET_KEY`.
- Pas de politique de conservation encore définie (RGPD) : à décider avec le volume réel.
