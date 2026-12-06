-- =============================================================================
-- 3100 — Orchestration : file de traitement, planificateur, surveillance, périmètre d'outils
-- =============================================================================
-- - jobs / job_logs / job_policies : file de traitement des tâches longues ou planifiées, avec statut,
--   heartbeat, journal et politique de relance configurable par type de tâche ;
-- - scheduled_tasks : planificateur (rapports périodiques, surveillance d'indicateurs, contrôles de
--   cohérence, orchestrations récurrentes) ; les missions récurrentes restent dans mission_schedules et
--   sont créées par le même `scheduler_tick()` ;
-- - agent_runtime_overview() : santé des agents qui travaillent en arrière-plan ;
-- - nouvelles capacités d'outils (notifications, rapports, API externes) et `constraints` exploitées par
--   le registre d'outils ;
-- - le rôle de service (worker) peut agir pour le compte du dirigeant actif : il porte les traitements de fond.
-- Lecture : `jobs.read` ; gestion : `jobs.manage` (écritures par fonctions SECURITY DEFINER).
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('jobs.read',   'Opérations', 'Consulter la file de traitement, le planificateur et la surveillance des agents'),
  ('jobs.manage', 'Opérations', 'Lancer, annuler et relancer des traitements ; gérer le planificateur et les politiques de relance');
insert into public.role_permissions (role, permission) values ('administrator', 'jobs.read');

-- -----------------------------------------------------------------------------
-- Identité d'exécution des traitements de fond
-- -----------------------------------------------------------------------------
create function private.system_actor()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.users where role = 'executive' and is_active order by created_at limit 1;
$$;

create function private.is_service_role()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  ) = 'service_role';
$$;

-- Appel sans identité HTTP (pg_cron, éditeur SQL) : ni jeton, ni rôle d'API.
create function private.is_database_session()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
  ) is null
  and session_user in ('postgres', 'supabase_admin');
$$;

-- Le rôle de service agit pour le compte du dirigeant actif (utilisateur du traitement).
create or replace function private.require_agent_invoke()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null and private.is_service_role() then
    v_user := private.system_actor();
    if v_user is null then
      raise exception 'Aucun dirigeant actif pour porter le traitement.' using errcode = '42501';
    end if;
    return v_user;
  end if;
  if v_user is null or not private.has_permission('agents.invoke') then
    raise exception 'Droit insuffisant pour faire travailler un agent.' using errcode = '42501';
  end if;
  return v_user;
end;
$$;

-- Dirigeant avec la permission demandée, ou traitement de fond (service / session base de données).
create function private.require_jobs_actor(p_permission text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is not null then
    if not private.has_permission(p_permission) then
      raise exception 'Droit insuffisant pour cette opération.' using errcode = '42501';
    end if;
    return v_user;
  end if;
  if private.is_service_role() or private.is_database_session() then
    return private.system_actor();
  end if;
  raise exception 'Droit insuffisant pour cette opération.' using errcode = '42501';
end;
$$;

-- Réservé aux workers (rôle de service) et aux sessions base de données.
create function private.require_worker()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null or not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Réservé au moteur de traitement.' using errcode = '42501';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Politiques de relance, par type de tâche
-- -----------------------------------------------------------------------------
create table public.job_policies (
  kind                       text primary key check (kind ~ '^[a-z][a-z0-9_]{1,40}$'),
  title                      text not null,
  description                text,
  is_enabled                 boolean not null default true,
  retry_enabled              boolean not null default true,
  max_attempts               integer not null default 3 check (max_attempts between 1 and 20),
  backoff_seconds            integer not null default 60 check (backoff_seconds between 1 and 86400),
  backoff_factor             numeric not null default 2 check (backoff_factor between 1 and 10),
  max_backoff_seconds        integer not null default 3600 check (max_backoff_seconds between 1 and 604800),
  timeout_seconds            integer not null default 300 check (timeout_seconds between 5 and 7200),
  heartbeat_timeout_seconds  integer not null default 90 check (heartbeat_timeout_seconds between 10 and 3600),
  notify_on_failure          boolean not null default true,
  updated_at                 timestamptz not null default now()
);
create trigger job_policies_set_updated_at
  before update on public.job_policies
  for each row execute function private.set_updated_at();

insert into public.job_policies (kind, title, description, max_attempts, backoff_seconds, timeout_seconds) values
  ('orchestrate',       'Orchestration d''une demande', 'Mission, message ou événement confié à un ou plusieurs directeurs IA.', 3, 60, 600),
  ('periodic_report',   'Rapport périodique',           'Synthèse chiffrée de l''activité (jour, semaine ou mois), publiée dans les rapports.', 3, 120, 120),
  ('indicator_watch',   'Surveillance d''indicateur',   'Compare un indicateur à son seuil et alerte le PDG en cas de dépassement.', 3, 60, 60),
  ('consistency_check', 'Contrôle de cohérence',        'Cherche les incohérences : missions sans directeur, livrables orphelins, traitements bloqués.', 3, 120, 120);

-- -----------------------------------------------------------------------------
-- Planificateur
-- -----------------------------------------------------------------------------
create table public.scheduled_tasks (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null check (length(btrim(name)) between 1 and 200),
  kind                  text not null references public.job_policies (kind) on delete restrict,
  payload               jsonb not null default '{}'::jsonb,
  frequency             text not null check (frequency in ('interval', 'daily', 'weekly', 'monthly')),
  interval_minutes      integer check (interval_minutes between 5 and 10080),
  weekday               smallint check (weekday between 1 and 7),
  month_day             smallint check (month_day between 1 and 31),
  run_time              time not null default '08:00',
  timezone              text not null default 'Europe/Paris',
  is_enabled            boolean not null default true,
  next_run_at           timestamptz,
  last_run_at           timestamptz,
  last_status           text check (last_status in ('queued', 'succeeded', 'failed')),
  last_job_id           uuid,
  consecutive_failures  integer not null default 0,
  created_by_user_id    uuid references public.users (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint scheduled_tasks_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint scheduled_tasks_frequency_complete check (
    (frequency <> 'interval' or interval_minutes is not null)
    and (frequency <> 'weekly' or weekday is not null)
    and (frequency <> 'monthly' or month_day is not null)
  )
);
create index scheduled_tasks_due_idx on public.scheduled_tasks (next_run_at) where is_enabled;
create index scheduled_tasks_kind_idx on public.scheduled_tasks (kind);
create index scheduled_tasks_created_by_idx on public.scheduled_tasks (created_by_user_id);
create trigger scheduled_tasks_set_updated_at
  before update on public.scheduled_tasks
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- File de traitement
-- -----------------------------------------------------------------------------
-- La table `jobs` du socle (migration 0500) n'a jamais été utilisée (vide, aucune référence) : elle est
-- remplacée par la file complète ci-dessous (statut, heartbeat, journal, politique de relance).
drop table public.jobs;

create table public.jobs (
  id                  uuid primary key default gen_random_uuid(),
  kind                text not null references public.job_policies (kind) on delete restrict,
  status              text not null default 'queued'
                        check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  priority            smallint not null default 5 check (priority between 1 and 9),
  title               text not null check (length(btrim(title)) between 1 and 300),
  payload             jsonb not null default '{}'::jsonb,
  result              jsonb,
  error               text check (error is null or length(error) <= 4000),
  attempts            integer not null default 0 check (attempts >= 0),
  max_attempts        integer not null check (max_attempts between 1 and 20),
  run_at              timestamptz not null default now(),
  locked_by           text,
  heartbeat_at        timestamptz,
  started_at          timestamptz,
  finished_at         timestamptz,
  agent_id            uuid references public.agents (id) on delete set null,
  mission_id          uuid references public.missions (id) on delete set null,
  scheduled_task_id   uuid references public.scheduled_tasks (id) on delete set null,
  idempotency_key     text unique check (idempotency_key is null or length(idempotency_key) <= 200),
  created_by_user_id  uuid references public.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint jobs_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint jobs_running_locked check ((status = 'running') = (locked_by is not null)),
  constraint jobs_finished_consistent check (
    (status in ('succeeded', 'failed', 'cancelled')) = (finished_at is not null)
  )
);
create index jobs_queue_idx on public.jobs (priority, run_at, created_at) where status = 'queued';
create index jobs_running_idx on public.jobs (heartbeat_at) where status = 'running';
create index jobs_recent_idx on public.jobs (created_at desc);
create index jobs_kind_idx on public.jobs (kind);
create index jobs_agent_id_idx on public.jobs (agent_id);
create index jobs_mission_id_idx on public.jobs (mission_id);
create index jobs_scheduled_task_id_idx on public.jobs (scheduled_task_id);
create index jobs_created_by_idx on public.jobs (created_by_user_id);
create trigger jobs_set_updated_at
  before update on public.jobs
  for each row execute function private.set_updated_at();

create table public.job_logs (
  id       bigint generated always as identity primary key,
  job_id   uuid not null references public.jobs (id) on delete cascade,
  at       timestamptz not null default now(),
  level    text not null default 'info' check (level in ('info', 'warn', 'error')),
  step     text not null default 'job' check (length(step) between 1 and 40),
  message  text not null check (length(message) between 1 and 2000),
  data     jsonb not null default '{}'::jsonb
);
create index job_logs_job_idx on public.job_logs (job_id, id);

-- Lecture sous permission ; toute écriture passe par les fonctions ci-dessous.
alter table public.job_policies enable row level security;
alter table public.scheduled_tasks enable row level security;
alter table public.jobs enable row level security;
alter table public.job_logs enable row level security;
create policy job_policies_select on public.job_policies
  for select to authenticated using ((select private.has_permission('jobs.read')));
create policy scheduled_tasks_select on public.scheduled_tasks
  for select to authenticated using ((select private.has_permission('jobs.read')));
create policy jobs_select on public.jobs
  for select to authenticated using ((select private.has_permission('jobs.read')));
create policy job_logs_select on public.job_logs
  for select to authenticated using ((select private.has_permission('jobs.read')));


-- Présence des moteurs de traitement (un battement toutes les ~15 s) : permet d'afficher « moteur actif ».
create table public.engine_heartbeats (
  worker   text primary key check (length(worker) between 1 and 100),
  beat_at  timestamptz not null default now(),
  info     jsonb not null default '{}'::jsonb
);
alter table public.engine_heartbeats enable row level security;
create policy engine_heartbeats_select on public.engine_heartbeats
  for select to authenticated using ((select private.has_permission('jobs.read')));

create function public.engine_beat(p_worker text, p_info jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_worker();
  insert into public.engine_heartbeats (worker, beat_at, info)
  values (left(p_worker, 100), now(), coalesce(p_info, '{}'::jsonb))
  on conflict (worker) do update set beat_at = now(), info = coalesce(p_info, '{}'::jsonb);
  delete from public.engine_heartbeats where beat_at < now() - interval '7 days';
end;
$$;

-- Journal d'un traitement (interne).
create function private.job_log(
  p_job uuid, p_level text, p_step text, p_message text, p_data jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.job_logs (job_id, level, step, message, data)
  values (p_job, p_level, p_step, left(p_message, 2000), coalesce(p_data, '{}'::jsonb));
$$;

-- -----------------------------------------------------------------------------
-- Prochaine échéance d'une tâche planifiée
-- -----------------------------------------------------------------------------
create function private.task_next(
  p_frequency text, p_interval integer, p_weekday smallint, p_month_day smallint,
  p_run_time time, p_timezone text, p_after timestamptz
)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_frequency = 'interval' then
    return p_after + make_interval(mins => p_interval);
  end if;
  return private.mission_schedule_next(p_frequency, p_weekday, p_month_day, p_run_time, p_timezone, p_after);
end;
$$;

-- -----------------------------------------------------------------------------
-- Mise en file
-- -----------------------------------------------------------------------------
create function private.job_insert(
  p_kind text, p_title text, p_payload jsonb, p_priority smallint, p_run_at timestamptz,
  p_agent uuid, p_mission uuid, p_task uuid, p_key text, p_user uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  pol public.job_policies%rowtype;
  v_id uuid;
begin
  select * into pol from public.job_policies where kind = p_kind;
  if not found then
    raise exception 'Type de traitement inconnu.' using errcode = 'P0002';
  end if;
  if not pol.is_enabled then
    raise exception 'Ce type de traitement est désactivé.' using errcode = '55000';
  end if;
  if p_key is not null then
    select id into v_id from public.jobs where idempotency_key = p_key;
    if found then return v_id; end if;
  end if;
  insert into public.jobs (
    kind, title, payload, priority, run_at, max_attempts, agent_id, mission_id, scheduled_task_id,
    idempotency_key, created_by_user_id
  ) values (
    p_kind, left(btrim(p_title), 300), coalesce(p_payload, '{}'::jsonb), coalesce(p_priority, 5),
    coalesce(p_run_at, now()), case when pol.retry_enabled then pol.max_attempts else 1 end,
    p_agent, p_mission, p_task, p_key, p_user
  ) returning id into v_id;
  perform private.job_log(v_id, 'info', 'queue', 'Traitement mis en file.',
    jsonb_build_object('kind', p_kind, 'priority', coalesce(p_priority, 5)));
  return v_id;
end;
$$;

create function public.job_enqueue(
  p_kind     text,
  p_title    text,
  p_payload  jsonb default '{}'::jsonb,
  p_priority smallint default 5,
  p_run_at   timestamptz default null,
  p_agent_id uuid default null,
  p_mission_id uuid default null,
  p_key      text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_jobs_actor('jobs.manage');
begin
  if nullif(btrim(p_title), '') is null then
    raise exception 'Donnez un titre au traitement.' using errcode = '22023';
  end if;
  if p_priority is not null and p_priority not between 1 and 9 then
    raise exception 'Priorité invalide (1 à 9).' using errcode = '22023';
  end if;
  if p_agent_id is not null and not exists (select 1 from public.agents where id = p_agent_id) then
    raise exception 'Agent introuvable.' using errcode = 'P0002';
  end if;
  if p_mission_id is not null and not exists (select 1 from public.missions where id = p_mission_id) then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  return private.job_insert(p_kind, p_title, p_payload, p_priority, p_run_at, p_agent_id, p_mission_id,
    null, p_key, v_user);
end;
$$;

-- -----------------------------------------------------------------------------
-- Fonctions du worker : prise en charge, battement, journal, fin
-- -----------------------------------------------------------------------------
create function public.job_claim(p_worker text, p_kinds text[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.jobs%rowtype;
begin
  perform private.require_worker();
  select jb.* into j
  from public.jobs jb
  join public.job_policies pol on pol.kind = jb.kind and pol.is_enabled
  where jb.status = 'queued' and jb.run_at <= now() and (p_kinds is null or jb.kind = any (p_kinds))
  order by jb.priority, jb.run_at, jb.created_at
  limit 1
  for update of jb skip locked;
  if not found then
    return null;
  end if;
  update public.jobs set
    status = 'running', attempts = attempts + 1, locked_by = left(p_worker, 100),
    heartbeat_at = now(), started_at = now(), finished_at = null, error = null
  where id = j.id
  returning * into j;
  perform private.job_log(j.id, 'info', 'claim',
    format('Pris en charge par %s (tentative %s/%s).', j.locked_by, j.attempts, j.max_attempts));
  return to_jsonb(j);
end;
$$;

-- Vrai tant que le traitement est toujours le nôtre ; faux s'il a été annulé ou repris : le worker s'arrête.
create function public.job_heartbeat(p_id uuid, p_worker text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_worker();
  update public.jobs set heartbeat_at = now()
  where id = p_id and status = 'running' and locked_by = left(p_worker, 100);
  return found;
end;
$$;

create function public.job_log_add(
  p_id uuid, p_level text, p_step text, p_message text, p_data jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_worker();
  if p_level not in ('info', 'warn', 'error') then
    raise exception 'Niveau de journal invalide.' using errcode = '22023';
  end if;
  perform private.job_log(p_id, p_level, coalesce(nullif(left(p_step, 40), ''), 'job'), p_message, p_data);
end;
$$;

create function public.job_complete(p_id uuid, p_worker text, p_result jsonb default '{}'::jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.jobs%rowtype;
begin
  perform private.require_worker();
  update public.jobs set
    status = 'succeeded', result = coalesce(p_result, '{}'::jsonb), error = null,
    finished_at = now(), locked_by = null
  where id = p_id and status = 'running' and locked_by = left(p_worker, 100)
  returning * into j;
  if not found then
    return false;
  end if;
  perform private.job_log(p_id, 'info', 'done', 'Traitement terminé.');
  if j.scheduled_task_id is not null then
    update public.scheduled_tasks set
      last_status = 'succeeded', last_job_id = j.id, consecutive_failures = 0
    where id = j.scheduled_task_id;
  end if;
  return true;
end;
$$;

-- Échec : relance avec délai croissant tant que la politique le permet, sinon échec définitif.
create function private.job_fail(p_id uuid, p_error text, p_retryable boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  j public.jobs%rowtype;
  pol public.job_policies%rowtype;
  v_delay integer;
begin
  select * into j from public.jobs where id = p_id for update;
  if not found or j.status <> 'running' then
    return coalesce(j.status, 'failed');
  end if;
  select * into pol from public.job_policies where kind = j.kind;
  if p_retryable and pol.retry_enabled and pol.is_enabled and j.attempts < j.max_attempts then
    v_delay := least(pol.max_backoff_seconds,
      ceil(pol.backoff_seconds * power(pol.backoff_factor, j.attempts - 1))::integer);
    update public.jobs set
      status = 'queued', run_at = now() + make_interval(secs => v_delay), locked_by = null,
      error = left(p_error, 4000)
    where id = p_id;
    perform private.job_log(p_id, 'warn', 'retry',
      format('Échec (%s). Nouvelle tentative dans %s s (%s/%s).', left(p_error, 300), v_delay,
        j.attempts + 1, j.max_attempts));
    return 'queued';
  end if;
  update public.jobs set
    status = 'failed', error = left(p_error, 4000), finished_at = now(), locked_by = null
  where id = p_id;
  perform private.job_log(p_id, 'error', 'failed', format('Échec définitif : %s', left(p_error, 500)));
  if j.scheduled_task_id is not null then
    update public.scheduled_tasks set
      last_status = 'failed', last_job_id = j.id, consecutive_failures = consecutive_failures + 1
    where id = j.scheduled_task_id;
  end if;
  return 'failed';
end;
$$;

create function public.job_fail(p_id uuid, p_worker text, p_error text, p_retryable boolean default true)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_worker();
  if not exists (select 1 from public.jobs where id = p_id and status = 'running'
                 and locked_by = left(p_worker, 100)) then
    return 'ignored';
  end if;
  return private.job_fail(p_id, p_error, p_retryable);
end;
$$;

-- -----------------------------------------------------------------------------
-- Gestion par le dirigeant : annuler, relancer
-- -----------------------------------------------------------------------------
create function public.job_cancel(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  perform private.require_jobs_actor('jobs.manage');
  select status into v_status from public.jobs where id = p_id for update;
  if not found then
    raise exception 'Traitement introuvable.' using errcode = 'P0002';
  end if;
  if v_status not in ('queued', 'running') then
    raise exception 'Ce traitement est déjà terminé.' using errcode = '55000';
  end if;
  update public.jobs set status = 'cancelled', finished_at = now(), locked_by = null where id = p_id;
  perform private.job_log(p_id, 'warn', 'cancel', 'Traitement annulé.');
end;
$$;

create function public.job_retry(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  perform private.require_jobs_actor('jobs.manage');
  select status into v_status from public.jobs where id = p_id for update;
  if not found then
    raise exception 'Traitement introuvable.' using errcode = 'P0002';
  end if;
  if v_status not in ('failed', 'cancelled') then
    raise exception 'Seul un traitement échoué ou annulé peut être relancé.' using errcode = '55000';
  end if;
  update public.jobs set
    status = 'queued', attempts = 0, run_at = now(), error = null, result = null,
    finished_at = null, locked_by = null
  where id = p_id;
  perform private.job_log(p_id, 'info', 'retry', 'Relance manuelle demandée.');
end;
$$;

-- Traitements dont le worker ne donne plus de nouvelles (heartbeat) ou qui dépassent leur délai.
create function public.jobs_reap_stale()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  j record;
  v_count integer := 0;
  v_reason text;
begin
  perform private.require_jobs_actor('jobs.manage');
  for j in
    select jb.id, jb.heartbeat_at, jb.started_at, pol.heartbeat_timeout_seconds, pol.timeout_seconds
    from public.jobs jb join public.job_policies pol on pol.kind = jb.kind
    where jb.status = 'running'
      and (jb.heartbeat_at < now() - make_interval(secs => pol.heartbeat_timeout_seconds)
           or jb.started_at < now() - make_interval(secs => pol.timeout_seconds))
    for update of jb skip locked
  loop
    v_reason := case
      when j.started_at < now() - make_interval(secs => j.timeout_seconds)
        then format('Délai dépassé (%s s).', j.timeout_seconds)
      else format('Heartbeat perdu (aucune nouvelle depuis plus de %s s).', j.heartbeat_timeout_seconds)
    end;
    perform private.job_fail(j.id, v_reason, true);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- Planificateur : enregistrement des tâches et tic
-- -----------------------------------------------------------------------------
-- p_data = {name, kind, payload, frequency, intervalMinutes, weekday, monthDay, runTime, timezone}
create function public.scheduled_task_save(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_jobs_actor('jobs.manage');
  v_id uuid := p_id;
  v_kind text := p_data ->> 'kind';
  v_freq text := p_data ->> 'frequency';
  v_interval integer := nullif(p_data ->> 'intervalMinutes', '')::integer;
  v_weekday smallint := nullif(p_data ->> 'weekday', '')::smallint;
  v_month smallint := nullif(p_data ->> 'monthDay', '')::smallint;
  v_time time := coalesce(nullif(p_data ->> 'runTime', '')::time, '08:00');
  v_tz text := coalesce(nullif(p_data ->> 'timezone', ''), 'Europe/Paris');
  v_payload jsonb := coalesce(p_data -> 'payload', '{}'::jsonb);
  v_next timestamptz;
begin
  if nullif(btrim(p_data ->> 'name'), '') is null then
    raise exception 'Donnez un nom à la tâche planifiée.' using errcode = '22023';
  end if;
  if v_kind is null or not exists (select 1 from public.job_policies where kind = v_kind) then
    raise exception 'Type de traitement inconnu.' using errcode = 'P0002';
  end if;
  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'Paramètres invalides.' using errcode = '22023';
  end if;
  if v_freq is null or v_freq not in ('interval', 'daily', 'weekly', 'monthly') then
    raise exception 'Fréquence invalide.' using errcode = '22023';
  end if;
  if v_freq = 'interval' and (v_interval is null or v_interval not between 5 and 10080) then
    raise exception 'L''intervalle doit être de 5 minutes à 7 jours.' using errcode = '22023';
  end if;
  if v_freq = 'weekly' and v_weekday is null then
    raise exception 'Choisissez le jour de la semaine.' using errcode = '22023';
  end if;
  if v_freq = 'monthly' and v_month is null then
    raise exception 'Choisissez le jour du mois.' using errcode = '22023';
  end if;
  if v_freq <> 'interval' then v_interval := null; end if;
  if v_freq <> 'weekly' then v_weekday := null; end if;
  if v_freq <> 'monthly' then v_month := null; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_tz) then
    raise exception 'Fuseau horaire inconnu.' using errcode = '22023';
  end if;
  v_next := private.task_next(v_freq, v_interval, v_weekday, v_month, v_time, v_tz, now());

  if v_id is null then
    insert into public.scheduled_tasks (
      name, kind, payload, frequency, interval_minutes, weekday, month_day, run_time, timezone,
      next_run_at, created_by_user_id
    ) values (
      btrim(p_data ->> 'name'), v_kind, v_payload, v_freq, v_interval, v_weekday, v_month, v_time, v_tz,
      v_next, v_user
    ) returning id into v_id;
  else
    update public.scheduled_tasks set
      name = btrim(p_data ->> 'name'), kind = v_kind, payload = v_payload, frequency = v_freq,
      interval_minutes = v_interval, weekday = v_weekday, month_day = v_month, run_time = v_time,
      timezone = v_tz, next_run_at = case when is_enabled then v_next end
    where id = v_id;
    if not found then
      raise exception 'Tâche planifiée introuvable.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$$;

create function public.scheduled_task_set_enabled(p_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.scheduled_tasks%rowtype;
begin
  perform private.require_jobs_actor('jobs.manage');
  select * into t from public.scheduled_tasks where id = p_id for update;
  if not found then
    raise exception 'Tâche planifiée introuvable.' using errcode = 'P0002';
  end if;
  update public.scheduled_tasks set
    is_enabled = p_enabled,
    next_run_at = case when p_enabled
      then private.task_next(t.frequency, t.interval_minutes, t.weekday, t.month_day, t.run_time, t.timezone, now())
      end,
    consecutive_failures = case when p_enabled then 0 else consecutive_failures end
  where id = p_id;
end;
$$;

create function public.scheduled_task_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_jobs_actor('jobs.manage');
  delete from public.scheduled_tasks where id = p_id;
  if not found then
    raise exception 'Tâche planifiée introuvable.' using errcode = 'P0002';
  end if;
end;
$$;

create function public.scheduled_task_run_now(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_jobs_actor('jobs.manage');
  t public.scheduled_tasks%rowtype;
begin
  select * into t from public.scheduled_tasks where id = p_id;
  if not found then
    raise exception 'Tâche planifiée introuvable.' using errcode = 'P0002';
  end if;
  return private.job_insert(t.kind, t.name, t.payload, 5::smallint, now(), null, null, t.id, null, v_user);
end;
$$;

-- Tic du planificateur : reprend les traitements bloqués, met en file les tâches échues (une par
-- échéance ; les créneaux manqués pendant une longue interruption sont sautés) et crée les
-- occurrences de missions récurrentes. Appelé chaque minute par pg_cron et par le worker.
create function public.scheduler_tick()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.scheduled_tasks%rowtype;
  v_actor uuid := private.require_jobs_actor('jobs.manage');
  v_enqueued integer := 0;
  v_reaped integer := 0;
  v_missions integer := 0;
  v_slot timestamptz;
  v_job uuid;
begin
  v_reaped := public.jobs_reap_stale();

  for t in
    select * from public.scheduled_tasks
    where is_enabled and next_run_at <= now()
    order by next_run_at
    for update skip locked
  loop
    v_slot := t.next_run_at;
    begin
      v_job := private.job_insert(t.kind, t.name, t.payload, 5::smallint, now(), null, null, t.id,
        'task:' || t.id || ':' || extract(epoch from v_slot)::bigint, v_actor);
      v_enqueued := v_enqueued + 1;
      update public.scheduled_tasks set last_run_at = now(), last_status = 'queued', last_job_id = v_job
      where id = t.id;
    exception when others then
      update public.scheduled_tasks set last_run_at = now(), last_status = 'failed',
        consecutive_failures = consecutive_failures + 1 where id = t.id;
    end;
    update public.scheduled_tasks set
      next_run_at = private.task_next(t.frequency, t.interval_minutes, t.weekday, t.month_day,
        t.run_time, t.timezone, greatest(now(), v_slot))
    where id = t.id;
  end loop;

  v_missions := public.mission_schedules_run_due();
  return jsonb_build_object('enqueued', v_enqueued, 'reaped', v_reaped, 'missionOccurrences', v_missions);
end;
$$;

-- -----------------------------------------------------------------------------
-- Surveillance : santé des agents en arrière-plan
-- -----------------------------------------------------------------------------
create function public.agent_runtime_overview()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(row_data order by (row_data ->> 'name')), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'agentId', a.id,
      'name', a.display_name,
      'title', a.title,
      'running', count(j.id) filter (where j.status = 'running'),
      'queued', count(j.id) filter (where j.status = 'queued'),
      'succeeded24h', count(j.id) filter (where j.status = 'succeeded' and j.finished_at > now() - interval '24 hours'),
      'failed24h', count(j.id) filter (where j.status = 'failed' and j.finished_at > now() - interval '24 hours'),
      'lastHeartbeatAt', max(j.heartbeat_at) filter (where j.status = 'running'),
      'lastFinishedAt', max(j.finished_at),
      'lastError', (array_agg(j.error order by j.finished_at desc)
                      filter (where j.status = 'failed' and j.error is not null))[1],
      'health', case
        when count(j.id) filter (where j.status = 'running' and j.heartbeat_at < now() - interval '2 minutes') > 0 then 'stalled'
        when count(j.id) filter (where j.status = 'running') > 0 then 'working'
        when count(j.id) filter (where j.status = 'failed' and j.finished_at > now() - interval '24 hours') > 0
             and count(j.id) filter (where j.status = 'succeeded' and j.finished_at > now() - interval '24 hours') = 0 then 'failing'
        else 'idle' end
    ) as row_data
    from public.agents a
    left join public.jobs j on j.agent_id = a.id
    where a.status = 'active'
    group by a.id, a.display_name, a.title
  ) s;
$$;

-- -----------------------------------------------------------------------------
-- Indicateurs surveillés et contrôle de cohérence
-- -----------------------------------------------------------------------------
create function public.indicator_evaluate(p_indicator text, p_operator text, p_threshold numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_value numeric;
begin
  perform private.require_jobs_actor('jobs.read');
  if p_operator not in ('gt', 'lt') then
    raise exception 'Opérateur invalide (gt ou lt).' using errcode = '22023';
  end if;
  v_value := case p_indicator
    when 'late_missions' then (select count(*) from public.missions
      where due_at < now() and status not in ('completed', 'failed', 'cancelled'))
    when 'blocked_missions' then (select count(*) from public.missions where status = 'blocked')
    when 'awaiting_validation' then (select count(*) from public.missions where status = 'awaiting_approval')
    when 'failed_jobs_24h' then (select count(*) from public.jobs
      where status = 'failed' and finished_at > now() - interval '24 hours')
    when 'on_time_rate_30d' then (select round(100.0 * count(*) filter (where completed_at <= due_at)
      / nullif(count(*), 0), 1) from public.missions
      where status = 'completed' and due_at is not null and completed_at > now() - interval '30 days')
    else null end;
  if p_indicator not in ('late_missions', 'blocked_missions', 'awaiting_validation', 'failed_jobs_24h', 'on_time_rate_30d') then
    raise exception 'Indicateur inconnu.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'indicator', p_indicator, 'operator', p_operator, 'threshold', p_threshold, 'value', v_value,
    'breached', v_value is not null
      and ((p_operator = 'gt' and v_value > p_threshold) or (p_operator = 'lt' and v_value < p_threshold))
  );
end;
$$;

create function public.consistency_check()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_findings jsonb := '[]'::jsonb;
  r record;
begin
  perform private.require_jobs_actor('jobs.read');
  for r in
    select m.id, m.reference, m.title from public.missions m
    where m.status in ('pending', 'in_progress', 'awaiting_approval', 'blocked')
      and not exists (select 1 from public.mission_assignments a where a.mission_id = m.id)
  loop
    v_findings := v_findings || jsonb_build_object('code', 'mission_without_assignee', 'severity', 'warning',
      'entity', 'mission', 'entityId', r.id, 'message', format('%s « %s » est ouverte sans directeur assigné.', r.reference, r.title));
  end loop;
  for r in
    select m.id, m.reference, m.title from public.missions m
    where m.status = 'awaiting_approval'
      and not exists (select 1 from public.mission_deliverables d where d.mission_id = m.id and d.status = 'submitted')
  loop
    v_findings := v_findings || jsonb_build_object('code', 'awaiting_without_deliverable', 'severity', 'warning',
      'entity', 'mission', 'entityId', r.id, 'message', format('%s « %s » attend une validation sans livrable à examiner.', r.reference, r.title));
  end loop;
  for r in
    select d.id, m.reference, d.title from public.mission_deliverables d
    join public.missions m on m.id = d.mission_id
    where d.status = 'submitted' and m.status <> 'awaiting_approval'
  loop
    v_findings := v_findings || jsonb_build_object('code', 'orphan_deliverable', 'severity', 'warning',
      'entity', 'deliverable', 'entityId', r.id, 'message', format('Le livrable « %s » (%s) est en attente alors que la mission n''attend plus de validation.', r.title, r.reference));
  end loop;
  for r in
    select m.id, m.reference, m.title from public.missions m
    where m.status in ('pending', 'in_progress') and m.due_at < now() - interval '7 days'
  loop
    v_findings := v_findings || jsonb_build_object('code', 'mission_overdue_week', 'severity', 'critical',
      'entity', 'mission', 'entityId', r.id, 'message', format('%s « %s » dépasse son échéance depuis plus de 7 jours.', r.reference, r.title));
  end loop;
  for r in
    select j.id, j.title from public.jobs j
    where j.status = 'running' and j.heartbeat_at < now() - interval '5 minutes'
  loop
    v_findings := v_findings || jsonb_build_object('code', 'job_stalled', 'severity', 'critical',
      'entity', 'job', 'entityId', r.id, 'message', format('Le traitement « %s » ne donne plus signe de vie.', r.title));
  end loop;
  for r in
    select a.id, a.display_name from public.agents a
    where a.status = 'active'
      and not exists (select 1 from public.agent_permissions p where p.agent_id = a.id and p.revoked_at is null)
  loop
    v_findings := v_findings || jsonb_build_object('code', 'agent_without_tools', 'severity', 'info',
      'entity', 'agent', 'entityId', r.id, 'message', format('%s est actif mais n''a aucun outil autorisé.', r.display_name));
  end loop;
  return jsonb_build_object('checkedAt', now(), 'count', jsonb_array_length(v_findings), 'findings', v_findings);
end;
$$;

-- -----------------------------------------------------------------------------
-- Politique de relance : modification
-- -----------------------------------------------------------------------------
create function public.job_policy_save(p_kind text, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_jobs_actor('jobs.manage');
  update public.job_policies set
    is_enabled = coalesce((p_data ->> 'isEnabled')::boolean, is_enabled),
    retry_enabled = coalesce((p_data ->> 'retryEnabled')::boolean, retry_enabled),
    max_attempts = coalesce((p_data ->> 'maxAttempts')::integer, max_attempts),
    backoff_seconds = coalesce((p_data ->> 'backoffSeconds')::integer, backoff_seconds),
    backoff_factor = coalesce((p_data ->> 'backoffFactor')::numeric, backoff_factor),
    max_backoff_seconds = coalesce((p_data ->> 'maxBackoffSeconds')::integer, max_backoff_seconds),
    timeout_seconds = coalesce((p_data ->> 'timeoutSeconds')::integer, timeout_seconds),
    heartbeat_timeout_seconds = coalesce((p_data ->> 'heartbeatTimeoutSeconds')::integer, heartbeat_timeout_seconds),
    notify_on_failure = coalesce((p_data ->> 'notifyOnFailure')::boolean, notify_on_failure)
  where kind = p_kind;
  if not found then
    raise exception 'Type de traitement inconnu.' using errcode = 'P0002';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Outils des agents : nouvelles capacités
-- -----------------------------------------------------------------------------
insert into public.capabilities (slug, name, description, category, default_authorization_level) values
  ('notifications.send', 'Envoyer une notification',
   'Notifier le PDG d''une information importante (centre de notifications).', 'Communication', 1),
  ('reports.generate', 'Générer un rapport',
   'Rédiger et publier un rapport dans la bibliothèque de rapports.', 'Rapports', 2),
  ('http.fetch', 'Appeler une API externe',
   'Lire (GET) une API externe en HTTPS, uniquement sur les domaines autorisés pour cet agent.', 'Intégrations', 2)
on conflict (slug) do nothing;

-- -----------------------------------------------------------------------------
-- Droits d'exécution
-- -----------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  -- Dirigeant (jetons utilisateur) et traitements de fond.
  foreach fn in array array[
    'public.job_enqueue(text, text, jsonb, smallint, timestamptz, uuid, uuid, text)',
    'public.job_cancel(uuid)',
    'public.job_retry(uuid)',
    'public.jobs_reap_stale()',
    'public.scheduled_task_save(uuid, jsonb)',
    'public.scheduled_task_set_enabled(uuid, boolean)',
    'public.scheduled_task_delete(uuid)',
    'public.scheduled_task_run_now(uuid)',
    'public.scheduler_tick()',
    'public.job_policy_save(text, jsonb)',
    'public.indicator_evaluate(text, text, numeric)',
    'public.consistency_check()',
    'public.agent_runtime_overview()'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
  -- Moteur de traitement uniquement.
  foreach fn in array array[
    'public.job_claim(text, text[])',
    'public.job_heartbeat(uuid, text)',
    'public.job_log_add(uuid, text, text, text, jsonb)',
    'public.job_complete(uuid, text, jsonb)',
    'public.job_fail(uuid, text, text, boolean)',
    'public.engine_beat(text, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

-- Planification automatique (pg_cron, si l'extension est disponible).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.schedule('primeo-scheduler', '* * * * *', 'select public.scheduler_tick()');
    exception when others then
      raise notice 'pg_cron non activé : %', sqlerrm;
    end;
  end if;
end;
$$;
