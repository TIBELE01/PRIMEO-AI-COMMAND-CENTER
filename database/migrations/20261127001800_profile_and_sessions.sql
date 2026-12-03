-- =============================================================================
-- 1800 — Profil et paramètres utilisateur, sessions actives
--
-- Profil : la personne modifie ELLE-MÊME quatre colonnes de sa ligne `users` (droit de colonne +
-- politique RLS), jamais son rôle, son état actif ni son e-mail. Même principe que le marquage
-- « lu » des notifications (migration 1500).
-- Sessions : lecture et révocation de SES sessions via deux fonctions à droits étendus
-- (le schéma `auth` n'est pas exposé à l'API).
-- =============================================================================

alter table public.users
  add column phone       text,
  add column job_title   text,
  add column preferences jsonb not null default '{}'::jsonb;

alter table public.users
  add constraint users_full_name_length check (length(btrim(full_name)) between 1 and 120),
  add constraint users_phone_length check (phone is null or length(phone) between 3 and 30),
  add constraint users_job_title_length check (job_title is null or length(job_title) between 1 and 100),
  add constraint users_preferences_is_object check (jsonb_typeof(preferences) = 'object'),
  add constraint users_preferences_size check (length(preferences::text) <= 4000);

comment on column public.users.preferences is
  'Préférences d''affichage et de notification (JSON validé par l''API : thème, fuseau horaire, toasts).';

-- La personne ne modifie que ces colonnes, et uniquement sur sa propre ligne.
grant update (full_name, phone, job_title, preferences) on public.users to authenticated;

create policy users_update_own on public.users
  for update to authenticated
  using (id = (select auth.uid()) and is_active)
  with check (id = (select auth.uid()) and is_active);

-- -----------------------------------------------------------------------------
-- Sessions actives
-- -----------------------------------------------------------------------------
create function public.list_my_sessions()
returns table (
  id            uuid,
  created_at    timestamptz,
  last_seen_at  timestamptz,
  user_agent    text,
  ip            text,
  aal           text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    s.id,
    s.created_at,
    coalesce(s.refreshed_at at time zone 'utc', s.updated_at, s.created_at),
    s.user_agent,
    host(s.ip),
    s.aal::text
  from auth.sessions s
  where s.user_id = (select auth.uid())
    and (s.not_after is null or s.not_after > now())
  order by 3 desc;
$$;

-- Révoque UNE session de la personne connectée (jamais celle d'un autre utilisateur).
create function public.revoke_my_session(target uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from auth.sessions where id = target and user_id = (select auth.uid());
  get diagnostics removed = row_count;
  return removed > 0;
end;
$$;

-- Supabase accorde par défaut l'exécution de toute fonction du schéma public à `anon` : on la retire.
revoke all on function public.list_my_sessions() from public, anon;
revoke all on function public.revoke_my_session(uuid) from public, anon;
grant execute on function public.list_my_sessions() to authenticated;
grant execute on function public.revoke_my_session(uuid) to authenticated;
