# Mémoire longue durée par agent — RAG (P58)

Conversations, missions, décisions passées, documents et mémoires d'agent sont **indexés** et **cherchables par
similarité** ; l'orchestration fournit à l'agent les passages pertinents avant chaque réponse.

Code : `packages/ai-engine/memory/{embedder,chunker}.ts`, `packages/integrations/supabase/knowledge.ts`,
`packages/orchestration/jobs/handlers.ts` (`knowledge_index`), `packages/agent-system/invocation/extensions.ts`.
Base : `knowledge_sources`, `knowledge_chunks` (`vector(384)` + index HNSW + `tsvector` français),
fonctions `knowledge_pending`, `knowledge_replace`, `knowledge_prune`, `knowledge_search`, `knowledge_stats`.

## Pipeline

1. **Détection** (`knowledge_pending`) : sources nouvelles ou modifiées (comparaison d'un hash de contenu) —
   conversations, missions, décisions (demandes tranchées), documents (fichiers texte), mémoires d'agent.
   Chaque source porte la liste des agents autorisés à la voir.
2. **Découpage** (`chunkText`) : fragments de ~1 200 caractères, coupés aux sauts de ligne puis aux fins de phrase,
   avec 150 caractères de chevauchement, 40 fragments au plus par source.
3. **Vectorisation** (`HashingEmbedder`) : voir « Honnêteté » ci-dessous.
4. **Enregistrement** (`knowledge_replace`) : remplace les fragments de la source ; `knowledge_prune` retire
   les sources disparues.

Le traitement `knowledge_index` est planifié **toutes les 15 minutes** (lots de 25 sources) et lançable à la
demande (`POST /knowledge/reindex`, page **Opérations → Mémoire**). Il est réessayé s'il échoue entièrement.

## Recherche

`knowledge_search` combine **0,65 × similarité vectorielle (cosinus) + 0,35 × plein texte français**
(`ts_rank_cd`), restreint aux sources que l'agent peut voir (`agentId`). Elle est disponible :

- **automatiquement** dans l'orchestration : avant chaque invocation, la demande (et le titre de la mission)
  servent de requête ; les meilleurs passages (≤ 1 500 jetons) entrent dans le prompt (« Souvenirs pertinents ») ;
- **par l'agent** via l'outil `search_knowledge` (capacité `knowledge.search`) ;
- **par le PDG** via `GET /knowledge/search` et la page Mémoire.

Une recherche en échec ne casse jamais la réponse de l'agent (le contexte est simplement plus pauvre).

## Honnêteté : ce que n'est PAS cette vectorisation

`HashingEmbedder` est un **plongement lexical par hachage** (384 dimensions) : jetons français racinisés,
trigrammes de caractères et bigrammes, projetés par « feature hashing » signé puis normalisés. Il rapproche
des textes qui **partagent du vocabulaire** (y compris pluriels, accents, fautes de frappe) ; il ne comprend pas
la **sémantique** (un synonyme sans mot commun n'est pas rapproché). Il a l'avantage d'être gratuit, déterministe,
sans service externe ni clé. La recherche plein texte compense en partie.

Pour un vrai modèle neuronal : implémenter l'interface `Embedder` (`embed(text): number[]`, `dimensions`, `name`) avec
un fournisseur d'embeddings, adapter la dimension de la colonne `vector(...)` par migration et relancer l'indexation.
Le reste du pipeline ne change pas. Le nom du modèle est affiché sur la page Mémoire.
