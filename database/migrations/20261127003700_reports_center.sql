-- =============================================================================
-- P71 — Reports Center  ·  P72 — Génération automatique des rapports
-- =============================================================================
-- Le Reports Center centralise les rapports produits par les agents (quotidiens, hebdomadaires,
-- mensuels, par direction…). Chaque rapport porte ses métadonnées : auteur, direction, mission
-- source, période, origine (agent, génération automatique, plateforme, réunion), date de publication.
--
-- Génération automatique : une tâche planifiée `director_report` par directeur et par période
-- (quotidien, hebdomadaire, mensuel). Le worker lui transmet les FAITS de la période (agent_period_facts)
-- et lui demande de rédiger son rapport en suivant le format défini dans SES instructions système.
-- Un rapport automatique par directeur, type et période : un second lancement le REMPLACE.
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('reports.read',   'Rapports', 'Consulter, filtrer et exporter les rapports'),
  ('reports.manage', 'Rapports', 'Archiver les rapports et configurer la génération automatique');
insert into public.role_permissions (role, permission) values ('administrator', 'reports.read');

alter table public.reports
  add column source       text not null default 'agent' check (source in ('agent', 'auto', 'system', 'meeting')),
  add column schedule_id  uuid references public.scheduled_tasks (id) on delete set null,
  add column job_id       uuid references public.jobs (id) on delete set null;
create index reports_schedule_id_idx on public.reports (schedule_id) where schedule_id is not null;
create index reports_job_id_idx on public.reports (job_id) where job_id is not null;
create index reports_source_idx on public.reports (source);
-- Un seul rapport automatique par directeur, type et période.
create unique index reports_auto_period_idx on public.reports (author_agent_id, report_type, period_start)
  where source = 'auto';

-- -----------------------------------------------------------------------------
-- Publication (agents, worker, réunions) — remplace les insertions directes
-- -----------------------------------------------------------------------------
create function public.report_publish(
  p_agent_id uuid, p_title text, p_summary text, p_content text, p_type text default 'ad_hoc',
  p_mission_id uuid default null, p_source text default 'agent',
  p_period_start date default null, p_period_end date default null,
  p_schedule_id uuid default null, p_job_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text := btrim(coalesce(p_title, ''));
  v_dept uuid;
  v_id uuid;
  v_created boolean := true;
begin
  perform private.require_agent_invoke();
  if length(v_title) < 3 or length(v_title) > 300 then
    raise exception 'Le titre du rapport doit faire de 3 à 300 caractères.' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_content, ''))) < 10 or length(p_content) > 50000 then
    raise exception 'Le contenu du rapport doit faire de 10 à 50 000 caractères.' using errcode = '22023';
  end if;
  if length(coalesce(p_summary, '')) > 1000 then
    raise exception 'Le résumé est limité à 1 000 caractères.' using errcode = '22023';
  end if;
  if p_type not in ('daily', 'weekly', 'monthly', 'financial', 'commercial', 'marketing', 'operational', 'ad_hoc') then
    raise exception 'Type de rapport invalide.' using errcode = '22023';
  end if;
  if p_source not in ('agent', 'auto', 'system', 'meeting') then
    raise exception 'Origine invalide.' using errcode = '22023';
  end if;
  if p_agent_id is not null then
    select department_id into v_dept from public.agents where id = p_agent_id;
    if not found then raise exception 'Agent introuvable.' using errcode = 'P0002'; end if;
  elsif p_source in ('agent', 'auto') then
    raise exception 'Un rapport d''agent a besoin de son auteur.' using errcode = '22023';
  end if;

  if p_source = 'auto' then
    if p_period_start is null then
      raise exception 'Un rapport automatique porte sur une période.' using errcode = '22023';
    end if;
    select id into v_id from public.reports
    where source = 'auto' and author_agent_id = p_agent_id and report_type = p_type::public.report_type
      and period_start = p_period_start for update;
    if found then
      v_created := false;
      update public.reports set title = v_title, summary = nullif(btrim(p_summary), ''), content = p_content,
        status = 'published', published_at = now(), read_at = null, period_end = p_period_end,
        schedule_id = p_schedule_id, job_id = p_job_id, mission_id = p_mission_id
      where id = v_id;
    end if;
  end if;
  if v_id is null then
    insert into public.reports (report_type, status, title, summary, content, department_id, author_agent_id,
      mission_id, period_start, period_end, published_at, source, schedule_id, job_id)
    values (p_type::public.report_type, 'published', v_title, nullif(btrim(p_summary), ''), p_content, v_dept,
      p_agent_id, p_mission_id, p_period_start, p_period_end, now(), p_source, p_schedule_id, p_job_id)
    returning id into v_id;
  end if;
  insert into public.activity_logs (actor_type, actor_agent_id, action, outcome, entity_type, entity_id,
    mission_id, details)
  values (case when p_agent_id is null then 'system' else 'agent' end::public.actor_type, p_agent_id,
    case when v_created then 'report.published' else 'report.replaced' end, 'success', 'report', v_id, p_mission_id,
    jsonb_build_object('title', left(v_title, 200), 'type', p_type, 'source', p_source));
  perform private.notify_permission_typed('reports.read', 'report_published', 'info',
    'Nouveau rapport : ' || v_title, coalesce(nullif(btrim(p_summary), ''), ''), '/reports?id=' || v_id,
    'report', v_id);
  return jsonb_build_object('id', v_id, 'created', v_created);
end;
$$;

-- -----------------------------------------------------------------------------
-- Lecture
-- -----------------------------------------------------------------------------
create function private.report_json(r public.reports, p_content boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id, 'type', r.report_type, 'status', r.status, 'title', r.title, 'summary', r.summary,
    'source', r.source, 'periodStart', r.period_start, 'periodEnd', r.period_end,
    'publishedAt', r.published_at, 'readAt', r.read_at, 'createdAt', r.created_at,
    'department', (select jsonb_build_object('id', d.id, 'name', d.name) from public.departments d where d.id = r.department_id),
    'author', (select jsonb_build_object('id', a.id, 'name', a.display_name, 'title', a.title)
               from public.agents a where a.id = r.author_agent_id),
    'mission', (select jsonb_build_object('id', m.id, 'reference', m.reference, 'title', m.title)
                from public.missions m where m.id = r.mission_id),
    'scheduleId', r.schedule_id, 'jobId', r.job_id)
  || case when p_content then jsonb_build_object('content', r.content) else '{}'::jsonb end;
$$;
revoke all on function private.report_json(public.reports, boolean) from public, anon, authenticated;

-- p_filter : {types[], departmentId, authorAgentId, missionId, status: published|archived|all, unread,
--             source, from, to (dates de publication), q, limit, offset}
create function public.reports_list(p_filter jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text := coalesce(nullif(p_filter ->> 'status', ''), 'published');
  v_limit integer := coalesce(nullif(p_filter ->> 'limit', '')::integer, 30);
  v_offset integer := coalesce(nullif(p_filter ->> 'offset', '')::integer, 0);
  v_q text := nullif(btrim(p_filter ->> 'q'), '');
  v_types text[] := case when jsonb_typeof(p_filter -> 'types') = 'array'
    then (select array_agg(t) from jsonb_array_elements_text(p_filter -> 'types') t) end;
begin
  perform private.require_human('reports.read');
  if v_status not in ('published', 'archived', 'all') then
    raise exception 'État invalide.' using errcode = '22023';
  end if;
  if v_limit not between 1 and 100 or v_offset < 0 then
    raise exception 'Pagination invalide.' using errcode = '22023';
  end if;
  return (
    with f as (
      select r.* from public.reports r
      where r.status <> 'draft'
        and (v_status = 'all' or r.status::text = v_status)
        and (v_types is null or r.report_type::text = any (v_types))
        and (nullif(p_filter ->> 'departmentId', '') is null or r.department_id = (p_filter ->> 'departmentId')::uuid)
        and (nullif(p_filter ->> 'authorAgentId', '') is null or r.author_agent_id = (p_filter ->> 'authorAgentId')::uuid)
        and (nullif(p_filter ->> 'missionId', '') is null or r.mission_id = (p_filter ->> 'missionId')::uuid)
        and (nullif(p_filter ->> 'source', '') is null or r.source = p_filter ->> 'source')
        and (coalesce((p_filter ->> 'unread')::boolean, false) = false or r.read_at is null)
        and (nullif(p_filter ->> 'from', '') is null or r.published_at >= (p_filter ->> 'from')::date)
        and (nullif(p_filter ->> 'to', '') is null or r.published_at < (p_filter ->> 'to')::date + 1)
        and (v_q is null or r.title ilike '%' || v_q || '%' or r.summary ilike '%' || v_q || '%'
             or r.content ilike '%' || v_q || '%')
    )
    select jsonb_build_object(
      'total', (select count(*) from f),
      'unread', (select count(*) from public.reports where status = 'published' and read_at is null),
      'byType', (select coalesce(jsonb_object_agg(report_type, n), '{}'::jsonb)
                 from (select report_type, count(*) n from f group by report_type) t),
      'items', (select coalesce(jsonb_agg(private.report_json(x, false) order by x.published_at desc, x.id), '[]'::jsonb)
                from (select * from f order by published_at desc nulls last, id limit v_limit offset v_offset) x))
  );
end;
$$;

create function public.report_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r public.reports%rowtype;
begin
  perform private.require_human('reports.read');
  select * into r from public.reports where id = p_id and status <> 'draft';
  if not found then raise exception 'Rapport introuvable.' using errcode = 'P0002'; end if;
  return private.report_json(r, true);
end;
$$;

create function public.report_set_read(p_id uuid, p_read boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_human('reports.read');
  update public.reports set read_at = case when p_read then coalesce(read_at, now()) end
  where id = p_id and status <> 'draft';
  if not found then raise exception 'Rapport introuvable.' using errcode = 'P0002'; end if;
end;
$$;

create function public.report_set_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('reports.manage');
begin
  if p_status not in ('published', 'archived') then
    raise exception 'État invalide.' using errcode = '22023';
  end if;
  update public.reports set status = p_status::public.report_status where id = p_id and status <> 'draft';
  if not found then raise exception 'Rapport introuvable.' using errcode = 'P0002'; end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, case when p_status = 'archived' then 'report.archived' else 'report.restored' end,
    'success', 'report', p_id, '{}'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- Génération automatique : planification par directeur
-- -----------------------------------------------------------------------------
insert into public.job_policies (kind, title, description, max_attempts, backoff_seconds, timeout_seconds) values
  ('director_report', 'Rapport d''un directeur',
   'Le directeur rédige son rapport périodique (format défini dans ses instructions système) et le soumet au PDG.',
   2, 300, 300);

-- Un seul calendrier par directeur et par période.
create unique index scheduled_tasks_director_report_idx on public.scheduled_tasks
  ((payload ->> 'agentId'), (payload ->> 'period')) where kind = 'director_report';

-- Le tic du planificateur transmet désormais l'agent concerné au traitement : arrêt d'urgence et quotas
-- s'appliquent ainsi aussi aux traitements planifiés.
create or replace function public.scheduler_tick()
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
      v_job := private.job_insert(t.kind, t.name, t.payload, 5::smallint, now(),
        nullif(t.payload ->> 'agentId', '')::uuid, null, t.id,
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

create function private.report_schedule_json(t public.scheduled_tasks)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id, 'agentId', (t.payload ->> 'agentId')::uuid, 'period', t.payload ->> 'period',
    'reportType', t.payload ->> 'reportType', 'frequency', t.frequency, 'weekday', t.weekday,
    'monthDay', t.month_day, 'runTime', to_char(t.run_time, 'HH24:MI'), 'timezone', t.timezone,
    'isEnabled', t.is_enabled, 'nextRunAt', t.next_run_at, 'lastRunAt', t.last_run_at,
    'lastStatus', t.last_status, 'lastJobId', t.last_job_id,
    'lastJobStatus', (select j.status from public.jobs j where j.id = t.last_job_id),
    'lastJobError', (select left(j.error, 300) from public.jobs j where j.id = t.last_job_id),
    'consecutiveFailures', t.consecutive_failures);
$$;
revoke all on function private.report_schedule_json(public.scheduled_tasks) from public, anon, authenticated;

create function public.report_schedules_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_human('reports.read');
  return jsonb_build_object('items', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'agentId', a.id, 'name', a.display_name, 'title', a.title, 'department', d.name, 'status', a.status,
      'hasReportInstructions', coalesce(a.system_instructions, '') ~* 'rapport',
      'lastReport', (select jsonb_build_object('id', r.id, 'title', r.title, 'publishedAt', r.published_at, 'type', r.report_type)
                     from public.reports r where r.author_agent_id = a.id and r.source = 'auto'
                     order by r.published_at desc limit 1),
      'schedules', (select coalesce(jsonb_agg(private.report_schedule_json(t) order by t.payload ->> 'period'), '[]'::jsonb)
                    from public.scheduled_tasks t
                    where t.kind = 'director_report' and t.payload ->> 'agentId' = a.id::text))
      order by d.name, a.display_name), '[]'::jsonb)
    from public.agents a join public.departments d on d.id = a.department_id
    where a.status <> 'retired'));
end;
$$;

-- p_data : {agentId, period: daily|weekly|monthly, reportType?, weekday?, monthDay?, runTime?, timezone?}
create function public.report_schedule_save(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('reports.manage');
  v_id uuid := p_id;
  v_agent uuid := nullif(p_data ->> 'agentId', '')::uuid;
  v_period text := p_data ->> 'period';
  v_type text := coalesce(nullif(p_data ->> 'reportType', ''), p_data ->> 'period');
  v_freq text;
  v_weekday smallint := nullif(p_data ->> 'weekday', '')::smallint;
  v_month smallint := nullif(p_data ->> 'monthDay', '')::smallint;
  v_time time := coalesce(nullif(p_data ->> 'runTime', '')::time, '08:00');
  v_tz text := coalesce(nullif(p_data ->> 'timezone', ''), 'Europe/Paris');
  v_name text;
  v_agent_name text;
begin
  if v_period is null or v_period not in ('daily', 'weekly', 'monthly') then
    raise exception 'Période invalide (quotidien, hebdomadaire ou mensuel).' using errcode = '22023';
  end if;
  if v_type not in ('daily', 'weekly', 'monthly', 'financial', 'commercial', 'marketing', 'operational', 'ad_hoc') then
    raise exception 'Type de rapport invalide.' using errcode = '22023';
  end if;
  select display_name into v_agent_name from public.agents where id = v_agent and status <> 'retired';
  if not found then raise exception 'Directeur introuvable.' using errcode = 'P0002'; end if;
  v_freq := v_period;
  if v_period = 'weekly' then
    v_weekday := coalesce(v_weekday, 1);
    v_month := null;
  elsif v_period = 'monthly' then
    v_month := coalesce(v_month, 1);
    v_weekday := null;
  else
    v_weekday := null; v_month := null;
  end if;
  if v_weekday is not null and v_weekday not between 1 and 7 then
    raise exception 'Jour de la semaine invalide.' using errcode = '22023';
  end if;
  if v_month is not null and v_month not between 1 and 28 then
    raise exception 'Jour du mois invalide (1 à 28).' using errcode = '22023';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_tz) then
    raise exception 'Fuseau horaire inconnu.' using errcode = '22023';
  end if;
  v_name := 'Rapport ' || case v_period when 'daily' then 'quotidien' when 'weekly' then 'hebdomadaire' else 'mensuel' end
            || ' — ' || v_agent_name;
  begin
    if v_id is null then
      insert into public.scheduled_tasks (name, kind, payload, frequency, weekday, month_day, run_time, timezone,
        next_run_at, created_by_user_id)
      values (v_name, 'director_report',
        jsonb_build_object('agentId', v_agent, 'period', v_period, 'reportType', v_type),
        v_freq, v_weekday, v_month, v_time, v_tz,
        private.task_next(v_freq, null, v_weekday, v_month, v_time, v_tz, now()), v_user)
      returning id into v_id;
    else
      update public.scheduled_tasks set name = v_name,
        payload = jsonb_build_object('agentId', v_agent, 'period', v_period, 'reportType', v_type),
        frequency = v_freq, weekday = v_weekday, month_day = v_month, run_time = v_time, timezone = v_tz,
        next_run_at = case when is_enabled then private.task_next(v_freq, null, v_weekday, v_month, v_time, v_tz, now()) end
      where id = v_id and kind = 'director_report';
      if not found then raise exception 'Calendrier introuvable.' using errcode = 'P0002'; end if;
    end if;
  exception when unique_violation then
    raise exception 'Ce directeur a déjà un calendrier pour cette période : modifiez-le.' using errcode = '55000';
  end;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'report.schedule_saved', 'success', 'scheduled_task', v_id,
    jsonb_build_object('agentId', v_agent, 'period', v_period));
  return v_id;
end;
$$;

create function public.report_schedule_set_enabled(p_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('reports.manage');
  t public.scheduled_tasks%rowtype;
begin
  select * into t from public.scheduled_tasks where id = p_id and kind = 'director_report' for update;
  if not found then raise exception 'Calendrier introuvable.' using errcode = 'P0002'; end if;
  update public.scheduled_tasks set is_enabled = p_enabled,
    next_run_at = case when p_enabled
      then private.task_next(t.frequency, t.interval_minutes, t.weekday, t.month_day, t.run_time, t.timezone, now()) end,
    consecutive_failures = case when p_enabled then 0 else consecutive_failures end
  where id = p_id;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, case when p_enabled then 'report.schedule_enabled' else 'report.schedule_disabled' end,
    'success', 'scheduled_task', p_id, '{}'::jsonb);
end;
$$;

create function public.report_schedule_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('reports.manage');
begin
  delete from public.scheduled_tasks where id = p_id and kind = 'director_report';
  if not found then raise exception 'Calendrier introuvable.' using errcode = 'P0002'; end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'report.schedule_deleted', 'success', 'scheduled_task', p_id, '{}'::jsonb);
end;
$$;

-- Lancement immédiat (rapport à la demande). Le traitement passe par la file : arrêt d'urgence et quotas
-- de l'agent s'appliquent.
create function public.report_schedule_run_now(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('reports.manage');
  t public.scheduled_tasks%rowtype;
begin
  select * into t from public.scheduled_tasks where id = p_id and kind = 'director_report';
  if not found then raise exception 'Calendrier introuvable.' using errcode = 'P0002'; end if;
  return private.job_insert('director_report', t.name, t.payload, 5::smallint, now(),
    (t.payload ->> 'agentId')::uuid, null, t.id, null, v_user);
end;
$$;

-- -----------------------------------------------------------------------------
-- Faits de la période, transmis au directeur pour rédiger son rapport
-- -----------------------------------------------------------------------------
create function public.agent_period_facts(p_agent_id uuid, p_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  a public.agents%rowtype;
  v_since timestamptz := now() - make_interval(days => greatest(coalesce(p_days, 7), 1));
begin
  if auth.uid() is not null then
    perform private.require_human('reports.manage');
  elsif not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Droit insuffisant pour cette opération.' using errcode = '42501';
  end if;
  if p_days not between 1 and 366 then
    raise exception 'Période invalide.' using errcode = '22023';
  end if;
  select * into a from public.agents where id = p_agent_id;
  if not found then raise exception 'Agent introuvable.' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'agent', jsonb_build_object('name', a.display_name, 'title', a.title,
      'department', (select name from public.departments where id = a.department_id)),
    'period', jsonb_build_object('days', p_days, 'from', v_since, 'to', now()),
    'missions', jsonb_build_object(
      'active', private.metric_value('active_missions', a.id, null, p_days),
      'late', private.metric_value('late_missions', a.id, null, p_days),
      'completedInPeriod', private.metric_value('missions_completed', a.id, null, p_days),
      'onTimeRate', private.metric_value('on_time_rate', a.id, null, p_days),
      'avgCycleDays', private.metric_value('avg_cycle_days', a.id, null, p_days),
      'list', (select coalesce(jsonb_agg(jsonb_build_object('reference', m.reference, 'title', m.title,
                 'status', m.status, 'priority', m.priority, 'dueAt', m.due_at, 'progress', m.progress)
                 order by m.priority desc, m.due_at nulls last), '[]'::jsonb)
               from (select distinct m.* from public.missions m
                     join public.mission_assignments x on x.mission_id = m.id
                     where x.agent_id = a.id
                       and (m.status in ('pending', 'in_progress', 'awaiting_approval', 'blocked')
                            or m.completed_at > v_since or m.created_at > v_since)
                     order by m.priority desc, m.due_at nulls last limit 15) m)),
    'deliverables', jsonb_build_object(
      'submitted', (select count(*) from public.mission_deliverables where author_agent_id = a.id and created_at > v_since),
      'approved', (select count(*) from public.mission_deliverables where author_agent_id = a.id and status = 'approved' and reviewed_at > v_since),
      'revisionRequested', (select count(*) from public.mission_deliverables where author_agent_id = a.id and status = 'revision_requested' and reviewed_at > v_since)),
    'tools', jsonb_build_object(
      'executed', (select count(*) from public.tool_executions where agent_id = a.id and mode = 'real' and created_at > v_since),
      'ok', (select count(*) from public.tool_executions where agent_id = a.id and mode = 'real' and status = 'ok' and created_at > v_since),
      'errors', (select count(*) from public.tool_executions where agent_id = a.id and mode = 'real' and status = 'error' and created_at > v_since),
      'denied', (select count(*) from public.tool_executions where agent_id = a.id and mode = 'real' and status in ('denied', 'rate_limited') and created_at > v_since)),
    'approvals', jsonb_build_object(
      'requested', (select count(*) from public.approval_requests where requested_by_agent_id = a.id and created_at > v_since),
      'pending', (select count(*) from public.approval_requests where requested_by_agent_id = a.id and status = 'pending')),
    'costs', jsonb_build_object('usd', private.metric_value('cost_usd', a.id, null, p_days),
      'calls', private.metric_value('ai_calls', a.id, null, p_days)),
    'alerts', jsonb_build_object(
      'open', (select count(*) from public.alerts where agent_id = a.id and status not in ('resolved', 'dismissed')),
      'raisedInPeriod', (select count(*) from public.alerts where agent_id = a.id and first_seen_at > v_since)),
    'objectives', (select coalesce(jsonb_agg(jsonb_build_object('title', o.title, 'kpis', (
        select coalesce(jsonb_agg(jsonb_build_object('name', k.name, 'unit', k.unit, 'target', k.target_value,
          'value', (select value from public.kpi_measurements where kpi_id = k.id order by measured_at desc, id desc limit 1),
          'status', private.kpi_state(k.direction, k.target_value,
            (select value from public.kpi_measurements where kpi_id = k.id order by measured_at desc, id desc limit 1)) ->> 'status')),
          '[]'::jsonb)
        from public.kpis k where k.objective_id = o.id and k.archived_at is null))), '[]'::jsonb)
      from public.objectives o where o.agent_id = a.id and o.archived_at is null and o.status = 'active'));
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.report_publish(uuid, text, text, text, text, uuid, text, date, date, uuid, uuid)',
    'public.reports_list(jsonb)',
    'public.report_get(uuid)',
    'public.report_set_read(uuid, boolean)',
    'public.report_set_status(uuid, text)',
    'public.report_schedules_list()',
    'public.report_schedule_save(uuid, jsonb)',
    'public.report_schedule_set_enabled(uuid, boolean)',
    'public.report_schedule_delete(uuid)',
    'public.report_schedule_run_now(uuid)',
    'public.agent_period_facts(uuid, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end;
$$;
