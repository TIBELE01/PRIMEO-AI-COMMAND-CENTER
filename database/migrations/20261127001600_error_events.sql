-- =============================================================================
-- 1600 — Journal centralisé des erreurs (error_events)
--
-- Reçoit les erreurs rapportées par l'API, les workers et le navigateur (via l'API).
-- Écriture : backend uniquement (service_role). Lecture : dirigeants actifs.
-- Un événement est immuable ; les messages et piles y arrivent déjà purgés de tout secret.
-- =============================================================================

create table public.error_events (
  id           bigint generated always as identity primary key,
  occurred_at  timestamptz not null default now(),
  source       text not null check (source in ('api', 'workers', 'web-server', 'web-client')),
  severity     text not null check (severity in ('error', 'fatal')),
  fingerprint  text not null check (length(fingerprint) between 1 and 64),
  name         text not null check (length(name) between 1 and 200),
  message      text not null check (length(message) <= 2000),
  stack        text check (stack is null or length(stack) <= 8000),
  code         text check (code is null or length(code) <= 100),
  request_id   text check (request_id is null or length(request_id) <= 100),
  user_id      uuid references public.users (id) on delete set null,
  route        text check (route is null or length(route) <= 300),
  -- Nombre d'occurrences regroupées dans cet événement (déduplication côté rapporteur).
  occurrences  integer not null default 1 check (occurrences >= 1),
  context      jsonb not null default '{}'::jsonb check (jsonb_typeof(context) = 'object')
);

comment on table public.error_events is
  'Erreurs du système (API, workers, navigateur). Insertion par le backend uniquement.';

create index error_events_occurred_at_idx on public.error_events (occurred_at desc);
create index error_events_fingerprint_idx on public.error_events (fingerprint, occurred_at desc);
create index error_events_user_id_idx on public.error_events (user_id);
create index error_events_fatal_idx on public.error_events (occurred_at desc) where severity = 'fatal';

alter table public.error_events enable row level security;

create policy error_events_select_executive on public.error_events
  for select to authenticated
  using ((select private.is_executive()));

grant select on public.error_events to authenticated;
revoke all on public.error_events from anon;

-- Immuable pour tous les rôles. Seule exception : la mise à NULL de `user_id` quand l'utilisateur
-- est supprimé (clé étrangère `on delete set null`), qui ne change rien d'autre.
create function private.error_events_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is null and (to_jsonb(new) - 'user_id') = (to_jsonb(old) - 'user_id') then
    return new;
  end if;
  raise exception 'Un événement d''erreur ne peut pas être modifié.'
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger error_events_immutable
  before update on public.error_events
  for each row execute function private.error_events_immutable();
