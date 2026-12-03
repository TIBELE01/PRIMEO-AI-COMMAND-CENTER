-- =============================================================================
-- 1500 — Centre de notifications : dédoublonnage, marquage « lu » par l'utilisateur
--
-- Les notifications sont CRÉÉES par le backend (rôle service_role : API et workers).
-- L'utilisateur peut seulement les lire (RLS : les siennes) et changer leur état lu / non lu.
-- Aucun autre champ n'est modifiable, par personne : déclencheur ci-dessous.
-- =============================================================================

alter table public.notifications add column dedupe_key text;

alter table public.notifications
  add constraint notifications_title_length check (length(title) between 1 and 200),
  add constraint notifications_body_length check (body is null or length(body) <= 2000),
  add constraint notifications_dedupe_key_length check (dedupe_key is null or length(dedupe_key) between 1 and 200),
  -- Chemin interne uniquement : « /missions » oui ; « //site.tld » ou « /\site.tld » non.
  add constraint notifications_link_path_internal
    check (link_path is null or link_path = '/' or link_path ~ '^/[^/\\]');

comment on column public.notifications.dedupe_key is
  'Clé d''idempotence : une même clé n''est créée qu''une fois par utilisateur (ex. une alerte récurrente).';

-- Une seule notification par (utilisateur, clé). Index NON partiel : l'écriture « ignorer les
-- doublons » de PostgREST (ON CONFLICT (user_id, dedupe_key)) ne peut pas cibler un index partiel.
-- Les valeurs NULL restent distinctes : les notifications sans clé ne se dédoublonnent pas.
create unique index notifications_dedupe_idx
  on public.notifications (user_id, dedupe_key);

-- Pagination stable (plus récentes d'abord, départage par identifiant) ; remplace l'index simple.
drop index public.notifications_user_created_at_idx;
create index notifications_user_created_id_idx
  on public.notifications (user_id, created_at desc, id desc);

-- -----------------------------------------------------------------------------
-- Marquage lu / non lu : colonne `read_at` uniquement, sur ses propres lignes.
-- -----------------------------------------------------------------------------
grant update (read_at) on public.notifications to authenticated;

create policy notifications_update_own on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Garantie complémentaire, valable pour TOUS les rôles (service_role compris) :
-- une notification est immuable, sauf son état de lecture.
create function private.notifications_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - 'read_at') is distinct from (to_jsonb(old) - 'read_at') then
    raise exception 'Une notification ne peut pas être modifiée, seul son état de lecture peut changer.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger notifications_guard_update
  before update on public.notifications
  for each row execute function private.notifications_guard_update();
