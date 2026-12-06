# Gestion des coûts IA (P60)

**Chaque appel à un modèle est enregistré** (`ai_usage`) : fournisseur, modèle, jetons en entrée / sortie /
en cache, latence, succès, usage (`operation`), agent, mission et **coût estimé**. Les appels de l'invocation
d'agent, des titres automatiques de conversation et des résumés de mémoire sont tous enregistrés.

Code : fonction `ai_record_usage` (calcule le coût à l'écriture avec `ai_model_prices`), `ai_budget_status`,
`ai_costs_overview`, `ai_price_save` ; garde-fou `createRuntimeExtensions().budget` ; traitement `budget_check` ;
page **Opérations → Coûts**.

## Coût = estimation

Le coût vient de la table `ai_model_prices` (dollars par million de jetons, entrée et sortie), saisie par le
PDG sur la page Coûts ou `PUT /costs/prices`. Tarifs initiaux (6 décembre 2026) : Anthropic — Sonnet 5.5 2/10,
Opus 5.5 4/20, Haiku 5.5 0,1/0,5, Fable 5.2 8/40 ; DeepSeek — flash 0,3/1,2, v4-pro 1,32/3,96 (tarif de pointe).
**Ce sont des estimations** : pas de tarification du cache, DeepSeek supposé au tarif de pointe, tarifs à vérifier
sur les sites des fournisseurs et à corriger dans l'application. Un appel dont le modèle n'a pas de tarif est
compté « sans tarif » (`unpricedCalls`) au lieu d'être valorisé à zéro en silence.

## Budget

Réglages (`app_settings`, modifiables dans Administration) :

| Clé                           | Défaut | Rôle                                                                     |
| ----------------------------- | ------ | ------------------------------------------------------------------------ |
| `ai.monthly_budget_usd`       | 20     | budget mensuel en dollars (0 = pas de budget)                            |
| `ai.budget_alert_percent`     | 80     | seuil d'avertissement                                                    |
| `feature.ai_budget_hard_stop` | faux   | si vrai : les appels aux modèles sont refusés une fois le budget dépassé |

La vue **Coûts** montre : dépense du mois, budget, % consommé, **projection** de fin de mois, coût par jour,
par modèle, par agent, par usage et les missions les plus coûteuses, et la table des tarifs.

Le traitement planifié `budget_check` (toutes les heures) crée une notification **d'avertissement** au seuil et
**critique** au dépassement, dédoublonnées par mois (`ai-budget:{warning|exceeded}:AAAA-MM`).
Avec l'arrêt strict, `invokeAgent` refuse l'appel au modèle (erreur `forbidden` avec message explicite) ; l'état
du budget est mis en cache 30 s. Une lecture du budget en échec ne bloque pas le travail.

Permission de lecture : `costs.read` ; modification des tarifs : `jobs.manage`.
