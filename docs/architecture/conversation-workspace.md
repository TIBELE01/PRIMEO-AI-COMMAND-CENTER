# Espace de travail des conversations

Contrôle de la génération (P36), recherche (P38), modèles de messages (P39), épinglage et dossiers (P40).

## 1. Contrôle de la génération

- **Annuler** : « Arrêter » ferme le flux SSE ; la réponse partielle n'est pas enregistrée.
- **Régénérer** (`POST /conversations/:id/regenerate`, SSE) : rejoue la dernière question du PDG. L'ancienne
  réponse est marquée **remplacée** (`messages.superseded_at`) avant la génération.
- **Modifier un message** (`POST /conversations/:id/edit`, SSE, corps `{messageId, message}`) : seul un message du
  PDG est modifiable ; il et tout ce qui le suit sont remplacés, et la conversation repart de la nouvelle version.
- Rien n'est supprimé : les messages remplacés restent en base (traçabilité) mais disparaissent de l'historique,
  du contexte envoyé au modèle et des recherches. Annuler pendant une régénération laisse donc l'ancienne
  réponse remplacée (relancer « Régénérer »).
- Une conversation vide ou archivée refuse la demande (400 si vide, 409 si archivée).

## 2. Recherche (`GET /messages/search`, page `/communications/search`)

Filtres : mot-clé (plein texte français, extraits avec les mots trouvés), directeur, période (`from` inclus,
`to` exclu), type (`mission`, `report` = synthèses et livrables, `decision`). Tri : pertinence, plus récent,
plus ancien ; pagination `limit`/`offset` avec `total`. **Export** : `/api/export/messages` (CSV avec BOM pour
Excel, ou JSON), mêmes filtres, plafonné à 5 000 lignes (en-têtes `X-Export-Truncated`).

## 3. Modèles de messages

Modèles prédéfinis (rapport hebdomadaire, point sur une mission, demande d'analyse, décision…) et **modèles
personnels** (`/message-templates`, page `/communications/templates`). Variables `{{nom}}` demandées à
l'insertion ; raccourcis : taper `/hebdo` dans la saisie propose le modèle.

## 4. Épinglage et dossiers

`PUT /conversations/:id/organization` (`pinned`, `folderId` ou `folderId: null`) ; dossiers `/conversation-folders`
(création, renommage, couleur, suppression : les conversations reviennent « sans dossier »). La liste met les
conversations épinglées en tête et filtre par dossier ou par épingle (`?pinned=true`, `?folderId=`).

## Fichiers

Migration `20261127002700_conversation_workspace.sql` ; `packages/integrations/supabase/{conversations,workspace}.ts` ;
API `communication.routes.ts`, `workspace.routes.ts` ; web `components/communication/*`, `app/api/export/*`.
Tests : `tests/integration/{database,api}/{conversation-workspace,generation-control,workspace}.test.ts`,
`tests/unit/web/{generation-control-ui,workspace-ui,export-route}.test.tsx`.
