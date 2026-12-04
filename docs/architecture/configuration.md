# Configuration dynamique

Réglages de l'application modifiables **sans redéploiement** : feature flags, préférences globales,
seuils d'alerte, plages horaires d'exécution des agents. Interface : **Paramètres → Configuration**
(permission `settings.read` pour voir, `settings.manage` pour modifier).

## Données

Table `app_settings` (migration `…002100_app_settings.sql`) : `key`, `category`
(`feature_flag` · `preference` · `threshold` · `schedule`), `label`, `description`, `value_type`
(`boolean` · `number` · `text` · `time_window`), `value`, `default_value`, `constraints`, `updated_at`, `updated_by`.

- Les réglages sont **déclarés par migration** : l'interface modifie la **valeur**, jamais la
  définition (clé, type, bornes, défaut — immuables, vérifié par déclencheur).
- La **valeur est validée par la base** (type, bornes `min`/`max`, longueur, liste fermée, format
  `HH:MM`, jours 1–7, début ≠ fin) : aucune écriture ne peut déposer une valeur invalide. L'API
  renvoie le message de la base.
- Écriture via `set_app_setting` / `reset_app_setting` (vérifient `settings.manage`) ; chaque
  changement est journalisé (`app_settings.updated`).

| Clé                                    | Type          | Défaut                                              |
| -------------------------------------- | ------------- | --------------------------------------------------- |
| `feature.agent_execution`              | booléen       | désactivé (aucune exécution automatique des agents) |
| `feature.report_generation`            | booléen       | activé                                              |
| `feature.file_uploads`                 | booléen       | activé                                              |
| `general.organization_name`            | texte         | « Primeo »                                          |
| `general.default_time_zone`            | texte         | Europe/Paris                                        |
| `threshold.error_alert_per_hour`       | nombre        | 20                                                  |
| `threshold.approval_wait_hours`        | nombre        | 24                                                  |
| `threshold.agent_budget_alert_percent` | nombre        | 80                                                  |
| `schedule.agent_execution_window`      | plage horaire | 07:00–20:00, lun–ven, Europe/Paris                  |

## Utilisation par le code

- API : `GET /settings`, `PUT /settings/:key`, `POST /settings/:key/reset`.
- Un réglage lu par le code existant : `feature.file_uploads` (bloque le dépôt, vérifié par l'API
  **et** par la politique RLS de `files`).
- `isWithinTimeWindow(fenêtre, date)` (`@primeo/shared`) dit si un instant tombe dans une plage
  (jours ISO, fuseau, plages passant minuit) — prévu pour les workers.

## Ajouter un réglage

Une migration `insert into app_settings …` (valeur, défaut, contraintes) ; si le type est nouveau,
étendre `private.setting_value_error` **et** l'éditeur de `configuration-panel.tsx`.

## Limites connues

- Les seuils et la plage d'exécution sont **stockés et modifiables mais pas encore consommés** : les
  workers et la supervision qui les liront n'existent pas encore (seul `feature.file_uploads` est actif).
- Pas de lecture en cache : chaque lecture interroge la base (volume négligeable aujourd'hui).
