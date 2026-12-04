# Fichiers et stockage

Module **Documents** (`/files`) : dépôt, téléchargement, catégorisation et rattachement de fichiers,
sur Supabase Storage, de façon privée.

## Données

| Élément       | Détail                                                                                                                                                                                                               |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bucket        | `files`, **privé**, 25 Mo, types autorisés : PDF, PNG/JPEG/WebP/GIF, texte, CSV, Markdown, JSON, Word/Excel/PowerPoint (OpenXML). **SVG et HTML exclus** (script embarqué)                                           |
| Table `files` | `storage_path` (`<catégorie>/<uuid>/<nom>`), `original_name`, `mime_type`, `size_bytes` (≤ 25 Mo), `sha256`, `category` (`report` · `mission_attachment` · `agent_document` · `other`), `description`, `uploaded_by` |
| `file_links`  | rattache un fichier à un **rapport, une mission, un agent ou une demande de validation** (existence vérifiée par déclencheur ; unique par fichier et entité)                                                         |

## Sécurité

1. **Aucun accès public** : pas d'URL permanente ; le téléchargement passe par une **URL signée de
   60 secondes**, générée au nom de la personne, et **journalisé** (`files.downloaded`).
2. **Droits** : `files.read` (voir/télécharger), `files.upload` (déposer, reclasser, rattacher),
   `files.delete` (supprimer) — RLS sur les lignes **et** sur `storage.objects`.
3. **Pas d'objet sans ligne** : la politique du bucket n'accepte un dépôt que si l'objet est déjà
   enregistré dans `files` par la même personne, avec `files.upload` et `feature.file_uploads` actif.
   L'API enregistre donc la ligne d'abord, puis envoie l'objet ; en cas d'échec la ligne est retirée.
4. **Contrôles de l'API** : le type déclaré doit être autorisé **et cohérent avec le contenu**
   (signature des premiers octets ; texte sans octet nul ; pas de HTML/SVG déguisé), nom nettoyé
   (chemin, caractères de contrôle, longueur), empreinte SHA-256 calculée, 25 Mo maximum (413 au-delà).
5. Chaque dépôt, modification, rattachement et suppression est **audité**.

## API

`GET /files` (filtres `category`, `entityType`, `entityId`) · `POST /files` (multipart : `category`,
`description`, puis `file`) · `GET|PATCH|DELETE /files/:id` · `GET /files/:id/download` ·
`POST /files/:id/links` · `DELETE /files/:id/links/:linkId`. Côté web : `/files` et `/files/:id/download`
(redirection vers l'URL signée).

## Référencer un fichier depuis un autre module

Le module concerné appelle `POST /files/:id/links` avec `{ entityType, entityId }` (ou l'interface du
module le fait pour l'utilisateur), et liste ses fichiers avec `GET /files?entityType=…&entityId=…`.
Pour un nouveau type d'entité : étendre `file_links_check_entity` (migration) et `FILE_LINK_ENTITIES`.

## Limites connues

- **Pas d'analyse antivirus** des fichiers déposés (à brancher si des fichiers externes sont acceptés).
- Si l'entité liée est supprimée, le lien reste (pas de clé étrangère polymorphe) : le fichier n'est
  alors plus rattaché qu'à une entité absente.
- Le contenu des fichiers Office n'est reconnu qu'au niveau « archive zip » (un zip renommé
  `.docx` passe) ; il reste isolé car jamais servi en ligne (téléchargement forcé).
- Dépôt en une requête (pas de reprise ni de dépôt fractionné) : adapté à 25 Mo.
