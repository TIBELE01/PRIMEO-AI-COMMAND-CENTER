-- =============================================================================
-- 2200 — Fichiers et stockage
--
-- Les fichiers vivent dans un bucket Supabase Storage PRIVÉ (`files`) ; la table `files` en est
-- le référentiel (nom, type, taille, empreinte, catégorie, auteur) et `file_links` rattache un
-- fichier à une entité d'un autre module (rapport, mission, agent, demande de validation).
-- Sécurité :
--   * bucket privé, taille limitée à 25 Mo, liste blanche de types (pas de SVG ni de HTML) ;
--   * accès contrôlé par PERMISSIONS (files.read / files.upload / files.delete), jamais public ;
--   * un objet ne peut être déposé que s'il a été préalablement référencé dans `files`
--     (type, taille et nom déjà validés par la base) ;
--   * dépôts coupés par le réglage `feature.file_uploads` ;
--   * téléchargement par URL signée de courte durée, journalisé.
-- =============================================================================

create type public.file_category as enum ('report', 'mission_attachment', 'agent_document', 'other');

create table public.files (
  id             uuid primary key default gen_random_uuid(),
  storage_path   text not null unique
                   check (storage_path ~ '^[a-z_]+/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'),
  original_name  text not null check (length(btrim(original_name)) between 1 and 255),
  mime_type      text not null check (mime_type in (
                   'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif',
                   'text/plain', 'text/csv', 'text/markdown', 'application/json',
                   'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                   'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                   'application/vnd.openxmlformats-officedocument.presentationml.presentation'
                 )),
  size_bytes     bigint not null check (size_bytes > 0 and size_bytes <= 26214400),
  sha256         text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  category       public.file_category not null default 'other',
  description    text check (description is null or length(description) <= 500),
  uploaded_by    uuid references public.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index files_category_created_idx on public.files (category, created_at desc);
create index files_uploaded_by_idx on public.files (uploaded_by);
create index files_created_at_idx on public.files (created_at desc);

create trigger files_set_updated_at
  before update on public.files
  for each row execute function private.set_updated_at();

create table public.file_links (
  id           uuid primary key default gen_random_uuid(),
  file_id      uuid not null references public.files (id) on delete cascade,
  entity_type  text not null check (entity_type in ('report', 'mission', 'agent', 'approval_request')),
  entity_id    uuid not null,
  created_by   uuid references public.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (file_id, entity_type, entity_id)
);

create index file_links_entity_idx on public.file_links (entity_type, entity_id);
create index file_links_created_by_idx on public.file_links (created_by);

-- Une référence ne peut viser qu'une entité qui existe.
create function private.file_links_check_entity()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_table text;
  v_exists boolean;
begin
  v_table := case new.entity_type
    when 'report' then 'reports'
    when 'mission' then 'missions'
    when 'agent' then 'agents'
    when 'approval_request' then 'approval_requests'
  end;
  if v_table is null then
    raise exception 'Type d''entité inconnu : %', new.entity_type using errcode = 'check_violation';
  end if;
  execute format('select exists (select 1 from public.%I where id = $1)', v_table)
    into v_exists using new.entity_id;
  if not v_exists then
    raise exception 'Entité introuvable (% %).', new.entity_type, new.entity_id using errcode = 'foreign_key_violation';
  end if;
  return new;
end;
$$;

create trigger file_links_check_entity
  before insert on public.file_links
  for each row execute function private.file_links_check_entity();

-- Lit un réglage booléen (faux si absent).
create function private.setting_enabled(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (s.value)::text::boolean from public.app_settings s where s.key = p_key), false);
$$;

-- Vrai si l'objet de stockage correspond à un fichier référencé et déposé par la personne connectée.
create function private.file_is_registered_upload(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.files f where f.storage_path = p_path and f.uploaded_by = auth.uid()
  );
$$;

-- -----------------------------------------------------------------------------
-- Droits et politiques
-- -----------------------------------------------------------------------------
alter table public.files enable row level security;
alter table public.file_links enable row level security;
revoke all on public.files, public.file_links from anon;
revoke insert, update, delete, truncate on public.files, public.file_links from authenticated;
grant select on public.files, public.file_links to authenticated;
grant insert on public.files, public.file_links to authenticated;
grant update (category, description) on public.files to authenticated;
grant delete on public.files, public.file_links to authenticated;

create policy files_select on public.files
  for select to authenticated using ((select private.has_permission('files.read')));
create policy files_insert on public.files
  for insert to authenticated
  with check (
    uploaded_by = (select auth.uid())
    and (select private.has_permission('files.upload'))
    and (select private.setting_enabled('feature.file_uploads'))
  );
create policy files_update on public.files
  for update to authenticated
  using ((select private.has_permission('files.upload')))
  with check ((select private.has_permission('files.upload')));
create policy files_delete on public.files
  for delete to authenticated using ((select private.has_permission('files.delete')));

create policy file_links_select on public.file_links
  for select to authenticated using ((select private.has_permission('files.read')));
create policy file_links_insert on public.file_links
  for insert to authenticated
  with check (created_by = (select auth.uid()) and (select private.has_permission('files.upload')));
create policy file_links_delete on public.file_links
  for delete to authenticated using ((select private.has_permission('files.upload')));

-- Journal d'audit : dépôt, modification, suppression et rattachement sont tracés.
create trigger files_audit
  after insert or update or delete on public.files
  for each row execute function private.audit_row_change();
create trigger file_links_audit
  after insert or update or delete on public.file_links
  for each row execute function private.audit_row_change();

-- Journalise un téléchargement (action de lecture : aucun déclencheur ne peut la voir).
create function public.record_file_download(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_file public.files;
begin
  perform private.require_permission('files.read');
  select * into v_file from public.files where id = p_id;
  if not found then
    raise exception 'Fichier introuvable.' using errcode = 'no_data_found';
  end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values (
    'user', auth.uid(), 'files.downloaded', 'success', 'files', p_id,
    jsonb_build_object('name', v_file.original_name, 'size_bytes', v_file.size_bytes)
  );
end;
$$;

revoke all on function public.record_file_download(uuid) from public, anon;
grant execute on function public.record_file_download(uuid) to authenticated;
revoke execute on all functions in schema private from public;
grant execute on function private.has_permission(text) to authenticated;
grant execute on function private.setting_enabled(text) to authenticated;
grant execute on function private.file_is_registered_upload(text) to authenticated;

-- -----------------------------------------------------------------------------
-- Stockage : bucket privé et politiques sur les objets
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'files', 'files', false, 26214400,
  array[
    'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif',
    'text/plain', 'text/csv', 'text/markdown', 'application/json',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy files_objects_select on storage.objects
  for select to authenticated
  using (bucket_id = 'files' and (select private.has_permission('files.read')));
create policy files_objects_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'files'
    and (select private.has_permission('files.upload'))
    and (select private.file_is_registered_upload(name))
  );
create policy files_objects_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'files' and (select private.has_permission('files.delete')));
