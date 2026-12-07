-- =============================================================================
-- P73 — Performance Center
-- =============================================================================
-- Pour chaque directeur IA : des objectifs (période, état) portant des indicateurs MESURABLES
-- (cible, sens favorable, unité). Deux sources de mesure :
--   - AUTOMATIQUE : un indicateur peut être relié à une métrique de la plateforme (`metric` :
--     respect des échéances, missions en retard, coût IA, réussite des outils…), relevée chaque nuit
--     par le planificateur (tâche `kpi_snapshot`) ou à la demande ;
--   - MANUELLE : le PDG saisit une valeur (mesure d'origine « manual », jamais modifiable).
-- Les mesures sont en AJOUT SEUL (déjà garanti par kpi_measurements) : l'historique est fiable.
-- L'archivage est réversible (archived_at) ; rien n'est supprimé.
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('performance.read',   'Performance', 'Consulter les objectifs, indicateurs et comparaisons des directeurs'),
  ('performance.manage', 'Performance', 'Définir, ajuster et archiver les objectifs et indicateurs ; saisir des mesures');
insert into public.role_permissions (role, permission) values ('administrator', 'performance.read');

alter table public.objectives add column archived_at timestamptz;
alter table public.kpis
  add column metric       text check (metric is null or metric in (
    'missions_completed', 'on_time_rate', 'late_missions', 'active_missions', 'avg_cycle_days',
    'tool_success_rate', 'deliverable_approval_rate', 'cost_usd', 'ai_calls', 'alerts_open')),
  add column window_days  smallint not null default 30 check (window_days between 1 and 365),
  add column archived_at  timestamptz,
  add constraint kpis_single_owner check (num_nonnulls(agent_id, department_id) <= 1);
create index kpis_metric_idx on public.kpis (metric) where metric is not null and archived_at is null;

create function private.require_human(p_permission text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not private.has_permission(p_permission) then
    raise exception 'Droit insuffisant pour cette opération.' using errcode = '42501';
  end if;
  return v_user;
end;
$$;
revoke all on function private.require_human(text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Métriques de la plateforme (retour NULL = pas de donnée sur la fenêtre)
-- -----------------------------------------------------------------------------
create function private.metric_value(p_metric text, p_agent uuid, p_department uuid, p_days integer)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_since timestamptz := now() - make_interval(days => greatest(p_days, 1));
  v_agents uuid[];
  v_val numeric;
begin
  v_agents := case
    when p_agent is not null then array[p_agent]
    when p_department is not null then
      (select coalesce(array_agg(id), '{}') from public.agents where department_id = p_department and status <> 'retired')
    else (select coalesce(array_agg(id), '{}') from public.agents where status <> 'retired') end;

  if p_metric = 'missions_completed' then
    select count(distinct m.id) into v_val from public.missions m
    join public.mission_assignments a on a.mission_id = m.id
    where a.agent_id = any (v_agents) and m.status = 'completed' and m.completed_at > v_since;
  elsif p_metric = 'on_time_rate' then
    select round(100.0 * count(*) filter (where completed_at <= due_at) / nullif(count(*), 0), 1) into v_val
    from (select distinct m.id, m.completed_at, m.due_at from public.missions m
          join public.mission_assignments a on a.mission_id = m.id
          where a.agent_id = any (v_agents) and m.status = 'completed' and m.due_at is not null
            and m.completed_at > v_since) x;
  elsif p_metric = 'late_missions' then
    select count(distinct m.id) into v_val from public.missions m
    join public.mission_assignments a on a.mission_id = m.id
    where a.agent_id = any (v_agents) and m.due_at < now() and m.status not in ('completed', 'failed', 'cancelled');
  elsif p_metric = 'active_missions' then
    select count(distinct m.id) into v_val from public.missions m
    join public.mission_assignments a on a.mission_id = m.id
    where a.agent_id = any (v_agents) and m.status in ('pending', 'in_progress', 'awaiting_approval', 'blocked');
  elsif p_metric = 'avg_cycle_days' then
    select round(avg(extract(epoch from (completed_at - coalesce(started_at, created_at))) / 86400.0), 1) into v_val
    from (select distinct m.id, m.completed_at, m.started_at, m.created_at from public.missions m
          join public.mission_assignments a on a.mission_id = m.id
          where a.agent_id = any (v_agents) and m.status = 'completed' and m.completed_at > v_since) x;
  elsif p_metric = 'tool_success_rate' then
    select round(100.0 * count(*) filter (where status = 'ok') / nullif(count(*), 0), 1) into v_val
    from public.tool_executions
    where agent_id = any (v_agents) and mode = 'real' and status in ('ok', 'error') and created_at > v_since;
  elsif p_metric = 'deliverable_approval_rate' then
    select round(100.0 * count(*) filter (where status = 'approved') / nullif(count(*), 0), 1) into v_val
    from public.mission_deliverables
    where author_agent_id = any (v_agents) and status in ('approved', 'revision_requested') and reviewed_at > v_since;
  elsif p_metric = 'cost_usd' then
    select round(coalesce(sum(cost_usd), 0), 4) into v_val from public.ai_usage
    where agent_id = any (v_agents) and created_at > v_since;
  elsif p_metric = 'ai_calls' then
    select count(*) into v_val from public.ai_usage where agent_id = any (v_agents) and created_at > v_since;
  elsif p_metric = 'alerts_open' then
    select count(*) into v_val from public.alerts
    where agent_id = any (v_agents) and status not in ('resolved', 'dismissed');
  else
    raise exception 'Métrique inconnue : %.', p_metric using errcode = '22023';
  end if;
  return v_val;
end;
$$;
revoke all on function private.metric_value(text, uuid, uuid, integer) from public, anon, authenticated;

-- Position d'une valeur par rapport à la cible : on_track | at_risk | off_track | no_data (+ avancement en %).
create function private.kpi_state(p_direction public.kpi_direction, p_target numeric, p_value numeric)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_value is null or p_target is null then jsonb_build_object('status', 'no_data', 'progress', null)
    when p_direction = 'higher_is_better' then jsonb_build_object(
      'status', case when p_value >= p_target then 'on_track' when p_value >= 0.8 * p_target then 'at_risk' else 'off_track' end,
      'progress', case when p_target > 0 then least(round(100 * p_value / p_target, 0), 100) when p_value >= p_target then 100 else 0 end)
    when p_direction = 'lower_is_better' then jsonb_build_object(
      'status', case when p_value <= p_target then 'on_track' when p_value <= 1.25 * p_target
                          or (p_target = 0 and p_value <= 1) then 'at_risk' else 'off_track' end,
      'progress', case when p_value <= p_target then 100
                       when p_value > 0 then greatest(least(round(100 * p_target / p_value, 0), 99), 0) else 0 end)
    else jsonb_build_object(
      'status', case when abs(p_value - p_target) <= 0.05 * greatest(abs(p_target), 1) then 'on_track'
                     when abs(p_value - p_target) <= 0.15 * greatest(abs(p_target), 1) then 'at_risk' else 'off_track' end,
      'progress', greatest(round(100 - 100 * abs(p_value - p_target) / greatest(abs(p_target), 1), 0), 0))
  end;
$$;

-- -----------------------------------------------------------------------------
-- Mesures
-- -----------------------------------------------------------------------------
create function private.kpi_measure(p_kpi uuid, p_force boolean default false)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  k public.kpis%rowtype;
  v_value numeric;
begin
  select * into k from public.kpis where id = p_kpi;
  if not found or k.metric is null or k.archived_at is not null or not k.is_active then
    return false;
  end if;
  if not p_force and exists (select 1 from public.kpi_measurements m
                             where m.kpi_id = k.id and m.source = 'system' and m.measured_at > now() - interval '6 hours') then
    return false;
  end if;
  v_value := private.metric_value(k.metric, k.agent_id, k.department_id, k.window_days);
  if v_value is null then
    return false;
  end if;
  insert into public.kpi_measurements (kpi_id, value, measured_at, source, metadata)
  values (k.id, v_value, now(), 'system', jsonb_build_object('metric', k.metric, 'windowDays', k.window_days));
  return true;
end;
$$;
revoke all on function private.kpi_measure(uuid, boolean) from public, anon, authenticated;

-- Relevé de tous les indicateurs automatiques (nuit : planificateur ; à la demande : PDG).
create function public.performance_snapshot(p_force boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_measured integer := 0;
  v_total integer := 0;
  r record;
begin
  if auth.uid() is not null then
    perform private.require_human('performance.manage');
  elsif not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Droit insuffisant pour cette opération.' using errcode = '42501';
  end if;
  for r in select id from public.kpis where metric is not null and archived_at is null and is_active loop
    v_total := v_total + 1;
    if private.kpi_measure(r.id, coalesce(p_force, false)) then
      v_measured := v_measured + 1;
    end if;
  end loop;
  return jsonb_build_object('indicators', v_total, 'measured', v_measured);
end;
$$;

create function public.kpi_record(p_kpi uuid, p_value numeric, p_measured_at timestamptz default null, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('performance.manage');
  k public.kpis%rowtype;
  v_at timestamptz := coalesce(p_measured_at, now());
begin
  select * into k from public.kpis where id = p_kpi;
  if not found then raise exception 'Indicateur introuvable.' using errcode = 'P0002'; end if;
  if k.archived_at is not null then
    raise exception 'Cet indicateur est archivé.' using errcode = '55000';
  end if;
  if p_value is null or abs(p_value) > 1e12 then
    raise exception 'Valeur invalide.' using errcode = '22023';
  end if;
  if v_at > now() + interval '5 minutes' then
    raise exception 'La date de mesure ne peut pas être dans le futur.' using errcode = '22023';
  end if;
  insert into public.kpi_measurements (kpi_id, value, measured_at, source, metadata)
  values (k.id, p_value, v_at, 'manual',
    jsonb_build_object('note', left(nullif(btrim(p_note), ''), 500), 'userId', v_user));
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'performance.measurement_recorded', 'success', 'kpi', k.id,
    jsonb_build_object('kpi', k.name, 'value', p_value));
end;
$$;

-- -----------------------------------------------------------------------------
-- Objectifs et indicateurs : définition, ajustement, archivage
-- -----------------------------------------------------------------------------
-- p_data : {agentId | departmentId, title, description?, status?, periodStart, periodEnd}
create function public.objective_save(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('performance.manage');
  v_id uuid := p_id;
  v_title text := btrim(coalesce(p_data ->> 'title', ''));
  v_agent uuid := nullif(p_data ->> 'agentId', '')::uuid;
  v_dept uuid := nullif(p_data ->> 'departmentId', '')::uuid;
  v_status text := coalesce(nullif(p_data ->> 'status', ''), 'active');
  v_start date := nullif(p_data ->> 'periodStart', '')::date;
  v_end date := nullif(p_data ->> 'periodEnd', '')::date;
begin
  if length(v_title) < 3 or length(v_title) > 200 then
    raise exception 'Le titre de l''objectif doit faire de 3 à 200 caractères.' using errcode = '22023';
  end if;
  if v_status not in ('draft', 'active', 'achieved', 'missed', 'cancelled') then
    raise exception 'État invalide.' using errcode = '22023';
  end if;
  if v_start is null or v_end is null or v_end < v_start then
    raise exception 'Période invalide.' using errcode = '22023';
  end if;
  if num_nonnulls(v_agent, v_dept) <> 1 and p_id is null then
    raise exception 'Un objectif concerne un directeur OU une direction.' using errcode = '22023';
  end if;
  if v_agent is not null and not exists (select 1 from public.agents where id = v_agent) then
    raise exception 'Agent introuvable.' using errcode = 'P0002';
  end if;
  if v_dept is not null and not exists (select 1 from public.departments where id = v_dept) then
    raise exception 'Direction introuvable.' using errcode = 'P0002';
  end if;
  if v_id is null then
    insert into public.objectives (agent_id, department_id, title, description, status, period_start, period_end)
    values (v_agent, v_dept, v_title, nullif(btrim(p_data ->> 'description'), ''), v_status::public.objective_status,
      v_start, v_end)
    returning id into v_id;
  else
    update public.objectives set title = v_title, description = nullif(btrim(p_data ->> 'description'), ''),
      status = v_status::public.objective_status, period_start = v_start, period_end = v_end
    where id = v_id;
    if not found then raise exception 'Objectif introuvable.' using errcode = 'P0002'; end if;
  end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, case when p_id is null then 'performance.objective_created' else 'performance.objective_updated' end,
    'success', 'objective', v_id, jsonb_build_object('title', left(v_title, 200), 'status', v_status));
  return v_id;
end;
$$;

create function public.objective_archive(p_id uuid, p_archived boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('performance.manage');
begin
  update public.objectives set archived_at = case when p_archived then now() end where id = p_id;
  if not found then raise exception 'Objectif introuvable.' using errcode = 'P0002'; end if;
  -- Les indicateurs d'un objectif archivé le sont avec lui (et reviennent avec lui).
  update public.kpis set archived_at = case when p_archived then now() end where objective_id = p_id;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, case when p_archived then 'performance.objective_archived' else 'performance.objective_restored' end,
    'success', 'objective', p_id, '{}'::jsonb);
end;
$$;

-- p_data : {name, description?, unit, direction, targetValue?, agentId?, departmentId?, objectiveId?, metric?, windowDays?}
create function public.kpi_save(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('performance.manage');
  v_id uuid := p_id;
  v_name text := btrim(coalesce(p_data ->> 'name', ''));
  v_unit text := btrim(coalesce(p_data ->> 'unit', ''));
  v_dir text := coalesce(nullif(p_data ->> 'direction', ''), 'higher_is_better');
  v_target numeric := nullif(p_data ->> 'targetValue', '')::numeric;
  v_agent uuid := nullif(p_data ->> 'agentId', '')::uuid;
  v_dept uuid := nullif(p_data ->> 'departmentId', '')::uuid;
  v_obj uuid := nullif(p_data ->> 'objectiveId', '')::uuid;
  v_metric text := nullif(p_data ->> 'metric', '');
  v_window integer := coalesce(nullif(p_data ->> 'windowDays', '')::integer, 30);
  o public.objectives%rowtype;
  v_slug text;
begin
  if length(v_name) < 3 or length(v_name) > 200 then
    raise exception 'Le nom de l''indicateur doit faire de 3 à 200 caractères.' using errcode = '22023';
  end if;
  if length(v_unit) not between 1 and 20 then
    raise exception 'Indiquez l''unité (20 caractères au plus).' using errcode = '22023';
  end if;
  if v_dir not in ('higher_is_better', 'lower_is_better', 'target_is_best') then
    raise exception 'Sens invalide.' using errcode = '22023';
  end if;
  if v_target is null then
    raise exception 'Fixez une cible : sans elle, l''indicateur ne peut pas être évalué.' using errcode = '22023';
  end if;
  if v_window not between 1 and 365 then
    raise exception 'La fenêtre de mesure va de 1 à 365 jours.' using errcode = '22023';
  end if;
  if num_nonnulls(v_agent, v_dept) > 1 then
    raise exception 'Un indicateur concerne un directeur OU une direction.' using errcode = '22023';
  end if;
  if v_obj is not null then
    select * into o from public.objectives where id = v_obj;
    if not found then raise exception 'Objectif introuvable.' using errcode = 'P0002'; end if;
    -- L'indicateur hérite du propriétaire de son objectif.
    v_agent := o.agent_id;
    v_dept := o.department_id;
  end if;
  if v_id is null then
    v_slug := trim(both '-' from regexp_replace(lower(translate(v_name,
      'àâäéèêëîïôöùûüçÀÂÄÉÈÊËÎÏÔÖÙÛÜÇ', 'aaaeeeeiioouuucAAAEEEEIIOOUUUC')), '[^a-z0-9]+', '-', 'g'));
    v_slug := left(coalesce(nullif(v_slug, ''), 'indicateur'), 60) || '-' || substr(md5(random()::text), 1, 6);
    insert into public.kpis (slug, name, description, unit, direction, target_value, department_id, agent_id,
      objective_id, metric, window_days)
    values (v_slug, v_name, nullif(btrim(p_data ->> 'description'), ''), v_unit, v_dir::public.kpi_direction, v_target,
      v_dept, v_agent, v_obj, v_metric, v_window)
    returning id into v_id;
  else
    update public.kpis set name = v_name, description = nullif(btrim(p_data ->> 'description'), ''), unit = v_unit,
      direction = v_dir::public.kpi_direction, target_value = v_target, department_id = v_dept, agent_id = v_agent,
      objective_id = v_obj, metric = v_metric, window_days = v_window
    where id = v_id;
    if not found then raise exception 'Indicateur introuvable.' using errcode = 'P0002'; end if;
  end if;
  -- Un indicateur automatique reçoit tout de suite sa première mesure.
  perform private.kpi_measure(v_id, true);
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, case when p_id is null then 'performance.kpi_created' else 'performance.kpi_updated' end,
    'success', 'kpi', v_id, jsonb_build_object('name', left(v_name, 200), 'target', v_target, 'metric', v_metric));
  return v_id;
end;
$$;

create function public.kpi_archive(p_id uuid, p_archived boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('performance.manage');
begin
  update public.kpis set archived_at = case when p_archived then now() end where id = p_id;
  if not found then raise exception 'Indicateur introuvable.' using errcode = 'P0002'; end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, case when p_archived then 'performance.kpi_archived' else 'performance.kpi_restored' end,
    'success', 'kpi', p_id, '{}'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- Lecture : vue d'ensemble, série, comparaison
-- -----------------------------------------------------------------------------
create function private.kpi_json(k public.kpis, p_points integer default 30)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with m as (
    select value, measured_at, source from public.kpi_measurements
    where kpi_id = k.id order by measured_at desc, id desc limit greatest(p_points, 2)
  ),
  latest as (select * from m order by measured_at desc limit 1),
  prev as (select * from m order by measured_at desc offset 1 limit 1)
  select jsonb_build_object(
    'id', k.id, 'name', k.name, 'description', k.description, 'unit', k.unit, 'direction', k.direction,
    'targetValue', k.target_value, 'metric', k.metric, 'windowDays', k.window_days,
    'objectiveId', k.objective_id, 'archivedAt', k.archived_at,
    'latest', (select jsonb_build_object('value', value, 'at', measured_at, 'source', source) from latest),
    'previous', (select jsonb_build_object('value', value, 'at', measured_at) from prev),
    'state', private.kpi_state(k.direction, k.target_value, (select value from latest)),
    'series', coalesce((select jsonb_agg(jsonb_build_object('at', measured_at, 'value', value) order by measured_at)
                        from m), '[]'::jsonb));
$$;
revoke all on function private.kpi_json(public.kpis, integer) from public, anon, authenticated;

create function private.perf_scope(
  p_kind text, p_id uuid, p_name text, p_title text, p_department text, p_include_archived boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_objectives jsonb;
  v_loose jsonb;
  v_counts jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'title', o.title, 'description', o.description, 'status', o.status,
      'periodStart', o.period_start, 'periodEnd', o.period_end, 'archivedAt', o.archived_at,
      'kpis', (select coalesce(jsonb_agg(private.kpi_json(k) order by k.name), '[]'::jsonb)
               from public.kpis k where k.objective_id = o.id and (p_include_archived or k.archived_at is null)))
    order by o.archived_at is not null, o.period_end desc, o.title), '[]'::jsonb)
  into v_objectives
  from public.objectives o
  where (case p_kind when 'agent' then o.agent_id = p_id when 'department' then o.department_id = p_id else false end)
    and (p_include_archived or o.archived_at is null);

  select coalesce(jsonb_agg(private.kpi_json(k) order by k.name), '[]'::jsonb) into v_loose
  from public.kpis k
  where k.objective_id is null and (p_include_archived or k.archived_at is null)
    and (case p_kind when 'agent' then k.agent_id = p_id when 'department' then k.department_id = p_id
                     else k.agent_id is null and k.department_id is null end);

  select jsonb_build_object(
    'onTrack', count(*) filter (where s = 'on_track'), 'atRisk', count(*) filter (where s = 'at_risk'),
    'offTrack', count(*) filter (where s = 'off_track'), 'noData', count(*) filter (where s = 'no_data'),
    'score', case when count(*) filter (where s <> 'no_data') = 0 then null
      else round(100.0 * (count(*) filter (where s = 'on_track') + 0.5 * count(*) filter (where s = 'at_risk'))
                 / count(*) filter (where s <> 'no_data'), 0) end)
  into v_counts
  from (
    select k -> 'state' ->> 'status' as s
    from jsonb_array_elements(v_loose) k
    union all
    select k -> 'state' ->> 'status'
    from jsonb_array_elements(v_objectives) o, jsonb_array_elements(o -> 'kpis') k
    where o ->> 'archivedAt' is null and (k ->> 'archivedAt') is null
  ) x;

  return jsonb_build_object('kind', p_kind, 'id', p_id, 'name', p_name, 'title', p_title, 'department', p_department,
    'objectives', v_objectives, 'looseKpis', v_loose, 'summary', v_counts);
end;
$$;
revoke all on function private.perf_scope(text, uuid, text, text, text, boolean) from public, anon, authenticated;

create function public.performance_overview(p_include_archived boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_human('performance.read');
  return jsonb_build_object(
    'scopes', (
      select coalesce(jsonb_agg(s order by ord, nm), '[]'::jsonb) from (
        select private.perf_scope('agent', a.id, a.display_name, a.title, d.name, p_include_archived) as s, 1 as ord, a.display_name as nm
        from public.agents a join public.departments d on d.id = a.department_id where a.status <> 'retired'
        union all
        select private.perf_scope('department', d.id, d.name, null, d.name, p_include_archived), 2, d.name
        from public.departments d
        where d.is_active and (exists (select 1 from public.objectives o where o.department_id = d.id)
                               or exists (select 1 from public.kpis k where k.department_id = d.id))
        union all
        select private.perf_scope('company', null, 'Primeo', 'Indicateurs globaux', null, p_include_archived), 3, 'Primeo'
        where exists (select 1 from public.kpis k where k.agent_id is null and k.department_id is null)
      ) z),
    'generatedAt', now());
end;
$$;

create function public.kpi_series(p_kpi uuid, p_days integer default 90)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  k public.kpis%rowtype;
begin
  perform private.require_human('performance.read');
  if p_days not between 1 and 730 then
    raise exception 'Période invalide.' using errcode = '22023';
  end if;
  select * into k from public.kpis where id = p_kpi;
  if not found then raise exception 'Indicateur introuvable.' using errcode = 'P0002'; end if;
  return jsonb_build_object('kpiId', k.id, 'name', k.name, 'unit', k.unit, 'targetValue', k.target_value,
    'direction', k.direction,
    'points', (select coalesce(jsonb_agg(jsonb_build_object('at', measured_at, 'value', value, 'source', source)
                                         order by measured_at), '[]'::jsonb)
               from public.kpi_measurements
               where kpi_id = k.id and measured_at > now() - make_interval(days => p_days)));
end;
$$;

-- Comparaison des directeurs sur les métriques de la plateforme (fenêtre commune).
create function public.performance_compare(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_metrics text[] := array['missions_completed', 'on_time_rate', 'late_missions', 'active_missions',
    'avg_cycle_days', 'tool_success_rate', 'deliverable_approval_rate', 'cost_usd', 'ai_calls', 'alerts_open'];
begin
  perform private.require_human('performance.read');
  if p_days not between 1 and 365 then
    raise exception 'La fenêtre va de 1 à 365 jours.' using errcode = '22023';
  end if;
  return jsonb_build_object('days', p_days, 'metrics', to_jsonb(v_metrics),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
        'agentId', a.id, 'name', a.display_name, 'title', a.title, 'department', d.name,
        'values', (select jsonb_object_agg(m, private.metric_value(m, a.id, null, p_days)) from unnest(v_metrics) m))
        order by d.name, a.display_name), '[]'::jsonb)
      from public.agents a join public.departments d on d.id = a.department_id where a.status <> 'retired'));
end;
$$;

-- -----------------------------------------------------------------------------
-- Objectifs types : un ensemble de départ mesurable pour chaque directeur
-- -----------------------------------------------------------------------------
create function private.perf_defaults(p_agent uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.agents%rowtype;
  v_start date := date_trunc('quarter', current_date)::date;
  v_end date := (date_trunc('quarter', current_date) + interval '3 months - 1 day')::date;
  v_o1 uuid;
  v_o2 uuid;
  v_budget numeric;
  v_created integer := 0;
begin
  select * into v_a from public.agents where id = p_agent;
  if not found then return 0; end if;
  if exists (select 1 from public.objectives where agent_id = p_agent) then
    return 0;
  end if;
  v_budget := coalesce(v_a.monthly_budget_usd, 10);

  insert into public.objectives (agent_id, title, description, status, period_start, period_end)
  values (p_agent, 'Tenir les engagements', 'Mener les missions à terme dans les délais.', 'active', v_start, v_end)
  returning id into v_o1;
  insert into public.objectives (agent_id, title, description, status, period_start, period_end)
  values (p_agent, 'Fiabilité et maîtrise des coûts', 'Des livrables acceptés du premier coup, des outils fiables, des coûts IA maîtrisés.',
    'active', v_start, v_end)
  returning id into v_o2;

  insert into public.kpis (slug, name, unit, direction, target_value, agent_id, objective_id, metric, window_days)
  select 'def-' || m.k || '-' || substr(md5(p_agent::text || m.k), 1, 8), m.n, m.u, m.d::public.kpi_direction, m.t, p_agent,
         m.o, m.k, 30
  from (values
    ('on_time_rate', 'Respect des échéances', '%', 'higher_is_better', 90::numeric, v_o1),
    ('late_missions', 'Missions en retard', 'missions', 'lower_is_better', 0::numeric, v_o1),
    ('missions_completed', 'Missions menées à terme (30 j)', 'missions', 'higher_is_better', 1::numeric, v_o1),
    ('tool_success_rate', 'Réussite des outils', '%', 'higher_is_better', 95::numeric, v_o2),
    ('deliverable_approval_rate', 'Livrables approuvés du premier coup', '%', 'higher_is_better', 80::numeric, v_o2),
    ('cost_usd', 'Coût IA (30 j)', 'USD', 'lower_is_better', v_budget, v_o2)
  ) as m(k, n, u, d, t, o);
  get diagnostics v_created = row_count;
  return v_created;
end;
$$;
revoke all on function private.perf_defaults(uuid) from public, anon, authenticated;

create function public.performance_apply_defaults(p_agent_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('performance.manage');
  v_n integer;
begin
  if not exists (select 1 from public.agents where id = p_agent_id) then
    raise exception 'Agent introuvable.' using errcode = 'P0002';
  end if;
  v_n := private.perf_defaults(p_agent_id);
  if v_n = 0 then
    raise exception 'Ce directeur a déjà des objectifs : archivez-les avant de repartir du modèle.'
      using errcode = '55000';
  end if;
  perform private.kpi_measure(k.id, true) from public.kpis k where k.agent_id = p_agent_id and k.metric is not null;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'performance.defaults_applied', 'success', 'agent', p_agent_id,
    jsonb_build_object('indicators', v_n));
  return v_n;
end;
$$;

-- Ensemble de départ pour les directeurs actuels (idempotent) et première mesure.
do $$
declare
  r record;
begin
  for r in select id from public.agents where status in ('active', 'paused', 'draft') loop
    perform private.perf_defaults(r.id);
  end loop;
  perform private.kpi_measure(k.id, true) from public.kpis k where k.metric is not null;
end;
$$;

-- Relevé nocturne.
insert into public.job_policies (kind, title, description, max_attempts, backoff_seconds, timeout_seconds) values
  ('kpi_snapshot', 'Relevé des indicateurs', 'Mesure les indicateurs automatiques des objectifs des directeurs.', 3, 120, 120);
insert into public.scheduled_tasks (name, kind, payload, frequency, run_time, timezone, next_run_at)
values ('Relevé nocturne des indicateurs', 'kpi_snapshot', '{}'::jsonb, 'daily', '03:30', 'Europe/Paris',
        private.task_next('daily', null, null, null, '03:30'::time, 'Europe/Paris', now()));

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.performance_snapshot(boolean)',
    'public.kpi_record(uuid, numeric, timestamptz, text)',
    'public.objective_save(uuid, jsonb)',
    'public.objective_archive(uuid, boolean)',
    'public.kpi_save(uuid, jsonb)',
    'public.kpi_archive(uuid, boolean)',
    'public.performance_overview(boolean)',
    'public.kpi_series(uuid, integer)',
    'public.performance_compare(integer)',
    'public.performance_apply_defaults(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end;
$$;
