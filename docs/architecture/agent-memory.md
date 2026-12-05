# Mémoire opérationnelle des agents

Chaque agent IA (directeur ou sous-agent) conserve un **contexte persistant** : ce qu'il a échangé,
les missions menées, les décisions prises et ce qu'il a appris. Ce contexte est réinjecté dans les
appels aux modèles. Comme la fenêtre d'un modèle est finie — et chaque jeton coûte —, la mémoire est
**résumée périodiquement** pour ne jamais saturer le contexte.

## Modèle de données

Table `agent_memories` (migrations `0900` et `2400`) :

| Colonne                     | Rôle                                                                         |
| --------------------------- | ---------------------------------------------------------------------------- |
| `kind`                      | `exchange`, `mission`, `decision`, `learning` ou `summary`                   |
| `scope`                     | `working` (court terme) ou `long_term` (résumés et entrées épinglées)        |
| `importance`                | 1 à 5. **5 = épinglé** : jamais résumé, toujours privilégié                  |
| `content`                   | Texte, 1 à 8 000 caractères                                                  |
| `summarized_into`           | Identifiant du résumé qui a absorbé cette entrée (null = encore « vivante ») |
| `covers_from` / `covers_to` | Période couverte (résumés uniquement)                                        |
| `source_count`              | Nombre d'entrées condensées (résumés uniquement)                             |

Règles garanties **par la base** (contraintes et déclencheur) : un résumé est toujours `long_term`,
porte sa période et son nombre de sources ; une entrée ne se rattache qu'à un résumé **du même
agent** ; une entrée ne se rattache pas à elle-même. Lecture : `agents.read` ; écriture :
`agents.manage` (RLS).

## Deux notions : mémoire complète et contexte vivant

- La **mémoire complète** est tout ce qui est en base. Rien n'est jamais perdu par la compaction :
  les entrées résumées restent, rattachées à leur résumé (`summarized_into`), donc **auditables**.
- Le **contexte vivant** est ce qui peut partir vers un modèle : les résumés et les entrées pas encore
  absorbés (`summarized_into is null`). C'est lui qui est borné.

## Construire le contexte envoyé au modèle

`buildMemoryContext(entries, { budgetTokens })` (`packages/agent-system/memory/context.ts`) :

1. ignore les entrées déjà résumées ;
2. place d'abord les **résumés vivants** (mémoire longue, déjà condensée), le plus récent en premier ;
3. ajoute ensuite les entrées brutes par **priorité** : épinglées (importance 5) → importance →
   fraîcheur (demi-vie d'une semaine) ;
4. s'arrête quand le **budget de jetons** est épuisé (6 000 par défaut) — une entrée n'est jamais
   tronquée : elle entre en entier ou pas du tout ;
5. restitue le tout dans l'**ordre chronologique**, sous le titre `## Mémoire opérationnelle`.

Le contexte ne dépasse donc jamais le budget, quelle que soit la taille de la mémoire. L'aperçu exact
est consultable : `GET /agents/:id/memory/context` (et l'onglet « Mémoire » du directeur).

## Résumé périodique (compaction)

### Quand ?

`planCompaction` (fonction pure, `compaction.ts`) se déclenche si **l'une** des conditions est vraie :

| Déclencheur                        | Seuil par défaut | Effet                                           |
| ---------------------------------- | ---------------- | ----------------------------------------------- |
| Volume des entrées brutes vivantes | 8 000 jetons     | Résumé des plus anciennes entrées               |
| Nombre d'entrées brutes vivantes   | 60               | Résumé des plus anciennes entrées               |
| Nombre de résumés vivants          | 6                | **Résumé de résumés** (fusion des plus anciens) |

### Quoi ?

- Les **15 entrées brutes les plus récentes** restent toujours brutes (contexte immédiat).
- Les entrées **épinglées** (importance 5) ne sont jamais résumées.
- Le reste est pris **de la plus ancienne à la plus récente**, par lots d'au plus 12 000 jetons : le texte
  envoyé au modèle de résumé est borné, un gros arriéré se résorbe en plusieurs passes.
- Quand les résumés s'accumulent, la moitié la plus ancienne est fusionnée en un seul résumé : la
  mémoire longue reste de taille bornée, avec une résolution décroissante (précis pour le récent,
  synthétique pour l'ancien).

### Comment ?

`compactMemory` (`compact.ts`) :

1. charge le contexte vivant et planifie ;
2. demande un résumé au `Summarizer` (`createAiSummarizer` : le moteur d'IA, avec le **modèle de
   l'agent**). Le prompt impose de conserver décisions (et leur motif), engagements, chiffres, noms,
   points ouverts, et de **ne rien inventer** ni conseiller ;
3. enregistre le résumé (`kind = summary`, période couverte, nombre de sources, importance héritée des
   sources, plafonnée à 4) **puis** y rattache les sources, en une opération : si le rattachement est
   incomplet ou concurrent, le résumé est supprimé et rien n'a changé ;
4. renvoie un rapport (entrées absorbées, jetons avant/après).

Propriétés : **idempotente** (sous les seuils, ne fait rien), **atomique** (tout ou rien),
**réversible** (supprimer un résumé ramène ses sources dans le contexte vivant) et **sûre en cas
d'échec du modèle** (aucune modification).

## Interface

| Route                                 | Permission      | Rôle                                                         |
| ------------------------------------- | --------------- | ------------------------------------------------------------ |
| `GET /agents/:id/memory`              | `agents.read`   | Entrées (`view=live\|archived\|all`, `kind`) et statistiques |
| `POST /agents/:id/memory`             | `agents.manage` | Ajouter échange, mission, décision, apprentissage            |
| `DELETE /agents/:id/memory/:memoryId` | `agents.manage` | Supprimer une entrée (un résumé libère ses sources)          |
| `GET /agents/:id/memory/context`      | `agents.read`   | Aperçu du contexte réellement envoyé au modèle               |
| `POST /agents/:id/memory/compact`     | `agents.manage` | Lancer la compaction (`force` pour ignorer les seuils)       |

La compaction répond **503** avec un message clair si aucune clé de fournisseur d'IA n'est configurée
(`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` ou `DEEPSEEK_API_KEY`) ou si le fournisseur de l'agent manque.

## Limites connues

- **Écriture par les agents eux-mêmes.** Les agents n'ont pas de session humaine : leurs écritures de
  mémoire (échanges, missions) exigent le backend avec la clé de service (`SUPABASE_SECRET_KEY`), non
  fournie à ce stade. En attendant, la mémoire s'alimente depuis l'interface (PDG) ; la logique de
  contexte et de compaction est prête et testée pour être branchée sur les workers.
- **Planification.** La compaction est déclenchée à la demande (bouton, API). Le déclenchement
  périodique automatique est un job de worker à brancher avec la clé de service ; `compactMemory` est
  conçu pour cela (idempotent, sans état).
- **Estimation des jetons.** Approximation prudente (≈ 3,5 caractères par jeton). Le budget est donc
  respecté avec marge ; il ne dépend pas du tokenizer d'un fournisseur.
- **Pas de recherche sémantique.** La colonne `embedding` existe (pgvector) mais n'est pas utilisée :
  la sélection se fait par importance et fraîcheur.

## Réglages

`DEFAULT_MEMORY_POLICY` (`packages/agent-system/memory/policy.ts`) regroupe tous les seuils ; chaque
appel peut les surcharger. Le budget de contexte (6 000 jetons) laisse l'essentiel de la fenêtre au
prompt, à la conversation et à la réponse.

## Tests

`tests/agents/agent-memory.test.ts` (logique pure, store en mémoire, résumeur adossé à un faux
fournisseur), `tests/integration/api/agent-memory.test.ts` (routes, permissions, 503) et
`tests/integration/database/agents-model.test.ts` (contraintes SQL de la mémoire).
