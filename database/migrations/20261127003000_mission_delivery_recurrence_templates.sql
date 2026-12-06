-- =============================================================================
-- 3000 — Missions : livrables, modèles, récurrence, fils de discussion, analytique
-- =============================================================================
-- - mission_deliverables : livrables remis (rapport, document, analyse, plan d'action) et leur
--   validation par le PDG (la décision pilote le cycle de vie de la mission) ;
-- - mission_templates : modèles réutilisables, par direction ;
-- - mission_schedules : récurrence quotidienne / hebdomadaire / mensuelle, occurrences créées
--   automatiquement (`mission_schedules_run_due`, planifiée par pg_cron quand l'extension existe) ;
-- - mission_comments : fils de discussion (commentaire racine + réponses) du PDG et des agents ;
-- - mission_analytics : indicateurs agrégés (statuts, directeurs, périodes, échéances, délais).
-- Lecture : `missions.read` ; écriture : fonctions SECURITY DEFINER gardées par `missions.manage`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Livrables
-- -----------------------------------------------------------------------------
create table public.mission_deliverables (
  id                    uuid primary key default gen_random_uuid(),
  mission_id            uuid not null references public.missions (id) on delete cascade,
  version               integer not null check (version >= 1),
  kind                  text not null check (kind in ('report', 'document', 'analysis', 'action_plan')),
  title                 text not null check (length(btrim(title)) between 1 and 300),
  content               text not null check (length(btrim(content)) between 1 and 100000),
  status                text not null default 'submitted'
                          check (status in ('submitted', 'approved', 'revision_requested')),
  author_agent_id       uuid references public.agents (id) on delete restrict,
  submitted_by_user_id  uuid references public.users (id) on delete restrict,
  review_note           text check (review_note is null or length(review_note) <= 4000),
  reviewed_by_user_id   uuid references public.users (id) on delete restrict,
  reviewed_at           timestamptz,
  created_at            timestamptz not null default now(),
  unique (mission_id, version),
  constraint mission_deliverables_review_consistent check (
    (status = 'submitted') = (reviewed_at is null)
  )
);
create index mission_deliverables_status_idx on public.mission_deliverables (status, created_at desc);
create index mission_deliverables_author_agent_id_idx on public.mission_deliverables (author_agent_id);
create index mission_deliverables_submitted_by_idx on public.mission_deliverables (submitted_by_user_id);
create index mission_deliverables_reviewed_by_idx on public.mission_deliverables (reviewed_by_user_id);

-- -----------------------------------------------------------------------------
-- Modèles de mission
-- -----------------------------------------------------------------------------
create table public.mission_templates (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null check (length(btrim(name)) between 1 and 200),
  description         text check (description is null or length(description) <= 2000),
  department_id       uuid references public.departments (id) on delete set null,
  title               text not null check (length(btrim(title)) between 1 and 300),
  mission_description text check (mission_description is null or length(mission_description) <= 20000),
  objective           text check (objective is null or length(objective) <= 2000),
  deliverable         text check (deliverable is null or length(deliverable) <= 2000),
  priority            public.mission_priority not null default 'normal',
  due_offset_days     integer check (due_offset_days is null or due_offset_days between 1 and 730),
  assignments         jsonb not null default '[]'::jsonb,
  created_by_user_id  uuid references public.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint mission_templates_assignments_array check (jsonb_typeof(assignments) = 'array')
);
create index mission_templates_department_id_idx on public.mission_templates (department_id);
create index mission_templates_created_by_idx on public.mission_templates (created_by_user_id);
create trigger mission_templates_set_updated_at
  before update on public.mission_templates
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- Récurrence : extension de mission_schedules
-- -----------------------------------------------------------------------------
alter table public.mission_schedules
  alter column agent_id drop not null,
  alter column mission_template drop not null,
  alter column created_by_user_id drop not null,
  add column template_id uuid references public.mission_templates (id) on delete cascade,
  add column frequency   text check (frequency in ('daily', 'weekly', 'monthly')),
  add column weekday     smallint check (weekday between 1 and 7),
  add column month_day   smallint check (month_day between 1 and 31),
  add column run_time    time not null default '08:00',
  add column occurrences integer not null default 0,
  add constraint mission_schedules_recurrence_complete check (
    template_id is null or (
      frequency is not null
      and (frequency <> 'weekly' or weekday is not null)
      and (frequency <> 'monthly' or month_day is not null)
    )
  );
create index mission_schedules_template_id_idx on public.mission_schedules (template_id);

-- -----------------------------------------------------------------------------
-- Fils de discussion
-- -----------------------------------------------------------------------------
create table public.mission_comments (
  id               uuid primary key default gen_random_uuid(),
  mission_id       uuid not null references public.missions (id) on delete cascade,
  parent_id        uuid references public.mission_comments (id) on delete cascade,
  author_type      text not null check (author_type in ('user', 'agent')),
  author_user_id   uuid references public.users (id) on delete restrict,
  author_agent_id  uuid references public.agents (id) on delete restrict,
  body             text not null check (length(btrim(body)) between 1 and 4000),
  created_at       timestamptz not null default now(),
  constraint mission_comments_author_consistent check (
    (author_type = 'user' and author_user_id is not null and author_agent_id is null)
    or (author_type = 'agent' and author_agent_id is not null and author_user_id is null)
  )
);
create index mission_comments_mission_idx on public.mission_comments (mission_id, created_at);
create index mission_comments_parent_idx on public.mission_comments (parent_id);
create index mission_comments_author_user_idx on public.mission_comments (author_user_id);
create index mission_comments_author_agent_idx on public.mission_comments (author_agent_id);

-- -----------------------------------------------------------------------------
-- RLS : lecture selon `missions.read` ; toute écriture passe par les fonctions
-- -----------------------------------------------------------------------------
alter table public.mission_deliverables enable row level security;
alter table public.mission_templates enable row level security;
alter table public.mission_comments enable row level security;
create policy mission_deliverables_select_permission on public.mission_deliverables
  for select to authenticated using ((select private.has_permission('missions.read')));
create policy mission_templates_select_permission on public.mission_templates
  for select to authenticated using ((select private.has_permission('missions.read')));
create policy mission_comments_select_permission on public.mission_comments
  for select to authenticated using ((select private.has_permission('missions.read')));
create policy mission_schedules_select_permission on public.mission_schedules
  for select to authenticated using ((select private.has_permission('missions.read')));

-- -----------------------------------------------------------------------------
-- Cycle de vie : le livrable en attente suit la décision prise sur la mission
-- -----------------------------------------------------------------------------
create or replace function public.mission_transition(
  p_id             uuid,
  p_to             public.mission_status,
  p_note           text default null,
  p_result_summary text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
  v_m public.missions%rowtype;
  v_note text := nullif(btrim(p_note), '');
  v_summary text := nullif(btrim(p_result_summary), '');
begin
  select * into v_m from public.missions where id = p_id for update;
  if not found then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  if not private.mission_transition_allowed(v_m.status, p_to) then
    raise exception 'Transition impossible : % → %.', v_m.status, p_to using errcode = '55000';
  end if;

  if p_to = 'pending' and not exists (select 1 from public.mission_assignments where mission_id = p_id) then
    raise exception 'Assignez au moins un directeur avant de lancer la mission.' using errcode = '55000';
  end if;
  if p_to = 'awaiting_approval' and coalesce(v_summary, v_m.result_summary) is null then
    raise exception 'Décrivez le livrable remis pour soumettre la mission.' using errcode = '55000';
  end if;
  if p_to in ('blocked', 'failed', 'cancelled') and v_note is null then
    raise exception 'Indiquez le motif.' using errcode = '55000';
  end if;
  if p_to = 'in_progress' and v_m.status in ('awaiting_approval', 'validated') and v_note is null then
    raise exception 'Indiquez ce qui doit être repris.' using errcode = '55000';
  end if;

  update public.missions set
    status = p_to,
    started_at = case when p_to = 'in_progress' then coalesce(started_at, now()) else started_at end,
    result_summary = case when p_to = 'awaiting_approval' then left(coalesce(v_summary, result_summary), 1000)
                          else result_summary end,
    submitted_at = case when p_to = 'awaiting_approval' then now()
                        when p_to = 'in_progress' and v_m.status in ('awaiting_approval', 'validated') then null
                        else submitted_at end,
    validated_at = case when p_to = 'validated' then now()
                        when p_to = 'in_progress' and v_m.status = 'validated' then null
                        else validated_at end,
    validated_by_user_id = case when p_to = 'validated' then v_user
                                when p_to = 'in_progress' and v_m.status = 'validated' then null
                                else validated_by_user_id end,
    progress = case when p_to = 'completed' then 100 else progress end,
    completed_at = case when p_to in ('completed', 'failed', 'cancelled') then now() else completed_at end
  where id = p_id;

  -- Le livrable en attente suit la décision, quel que soit le chemin (bouton ou espace de validation).
  if v_m.status = 'awaiting_approval' and p_to in ('validated', 'in_progress') then
    update public.mission_deliverables set
      status = case when p_to = 'validated' then 'approved' else 'revision_requested' end,
      review_note = coalesce(review_note, left(v_note, 4000)),
      reviewed_by_user_id = coalesce(reviewed_by_user_id, v_user),
      reviewed_at = coalesce(reviewed_at, now())
    where mission_id = p_id and status = 'submitted';
  end if;

  perform private.mission_log(
    p_id,
    case p_to
      when 'pending' then 'ready'
      when 'in_progress' then case when v_m.status in ('awaiting_approval', 'validated') then 'revision_requested'
                                   when v_m.status = 'blocked' then 'unblocked' else 'started' end
      when 'awaiting_approval' then 'submitted'
      when 'validated' then 'validated'
      when 'completed' then 'closed'
      else 'status_changed' end,
    v_m.status, p_to, v_note, v_user,
    case when p_to = 'completed' then 100::smallint else v_m.progress end
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Livrables : remise
-- -----------------------------------------------------------------------------
create function public.mission_deliverable_submit(
  p_mission  uuid,
  p_kind     text,
  p_title    text,
  p_content  text,
  p_summary  text default null,
  p_agent_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
  v_status public.mission_status;
  v_id uuid;
  v_version integer;
begin
  select status into v_status from public.missions where id = p_mission for update;
  if not found then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  if v_status <> 'in_progress' then
    raise exception 'Un livrable se remet pour une mission en cours.' using errcode = '55000';
  end if;
  if p_kind is null or p_kind not in ('report', 'document', 'analysis', 'action_plan') then
    raise exception 'Type de livrable invalide.' using errcode = '22023';
  end if;
  if nullif(btrim(p_title), '') is null or nullif(btrim(p_content), '') is null then
    raise exception 'Le titre et le contenu du livrable sont obligatoires.' using errcode = '22023';
  end if;
  if p_agent_id is not null and not exists (
    select 1 from public.mission_assignments where mission_id = p_mission and agent_id = p_agent_id
  ) then
    raise exception 'Cet agent n''est pas assigné à la mission.' using errcode = '22023';
  end if;

  select coalesce(max(version), 0) + 1 into v_version
  from public.mission_deliverables where mission_id = p_mission;
  insert into public.mission_deliverables (
    mission_id, version, kind, title, content, author_agent_id, submitted_by_user_id
  ) values (
    p_mission, v_version, p_kind, btrim(p_title), btrim(p_content), p_agent_id, v_user
  ) returning id into v_id;

  perform public.mission_transition(
    p_mission, 'awaiting_approval', null,
    coalesce(nullif(btrim(p_summary), ''), btrim(p_title))
  );
  return v_id;
end;
$$;

-- Décision du PDG : approuver (→ validée) ou demander une reprise (→ en cours, motif obligatoire).
create function public.mission_deliverable_review(
  p_id       uuid,
  p_decision text,
  p_note     text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
  v_d public.mission_deliverables%rowtype;
  v_status public.mission_status;
begin
  select * into v_d from public.mission_deliverables where id = p_id for update;
  if not found then
    raise exception 'Livrable introuvable.' using errcode = 'P0002';
  end if;
  if v_d.status <> 'submitted' then
    raise exception 'Ce livrable a déjà été examiné.' using errcode = '55000';
  end if;
  select status into v_status from public.missions where id = v_d.mission_id for update;
  if v_status <> 'awaiting_approval' then
    raise exception 'La mission n''attend plus de validation.' using errcode = '55000';
  end if;
  if p_decision is null or p_decision not in ('approve', 'revise') then
    raise exception 'Décision invalide.' using errcode = '22023';
  end if;
  if p_decision = 'revise' and nullif(btrim(p_note), '') is null then
    raise exception 'Indiquez ce qui doit être repris.' using errcode = '22023';
  end if;

  update public.mission_deliverables set
    status = case p_decision when 'approve' then 'approved' else 'revision_requested' end,
    review_note = nullif(left(btrim(p_note), 4000), ''),
    reviewed_by_user_id = v_user,
    reviewed_at = now()
  where id = p_id;

  perform public.mission_transition(
    v_d.mission_id,
    case p_decision when 'approve' then 'validated' else 'in_progress' end::public.mission_status,
    nullif(btrim(p_note), '')
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Création d'une mission depuis un modèle (partagée par l'API et la récurrence)
-- -----------------------------------------------------------------------------
create function private.mission_from_template(
  p_template uuid,
  p_user     uuid,
  p_due      timestamptz,
  p_suffix   text,
  p_metadata jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.mission_templates%rowtype;
  v_id uuid;
  v_title text;
  v_assign jsonb := '[]'::jsonb;
  v_item jsonb;
begin
  select * into t from public.mission_templates where id = p_template;
  if not found then
    raise exception 'Modèle introuvable.' using errcode = 'P0002';
  end if;
  v_title := left(t.title || coalesce(' — ' || nullif(btrim(p_suffix), ''), ''), 300);

  -- Seuls les agents encore actifs sont repris ; le premier devient responsable si besoin.
  for v_item in select * from jsonb_array_elements(t.assignments) loop
    if exists (select 1 from public.agents a where a.id = (v_item ->> 'agentId')::uuid and a.status = 'active') then
      v_assign := v_assign || jsonb_build_array(v_item);
    end if;
  end loop;

  insert into public.missions (
    title, description, objective, priority, status, due_at, deliverable, metadata, created_by_user_id
  ) values (
    v_title, t.mission_description, t.objective, t.priority, 'draft',
    coalesce(p_due, case when t.due_offset_days is not null then now() + make_interval(days => t.due_offset_days) end),
    t.deliverable,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('templateId', t.id),
    p_user
  ) returning id into v_id;
  perform private.mission_log(v_id, 'created', null, 'draft',
    'Mission créée depuis le modèle « ' || t.name || ' ».', p_user);

  if jsonb_array_length(v_assign) > 0 then
    perform private.mission_apply_assignments(v_id, v_assign, p_user);
    update public.missions set status = 'pending' where id = v_id;
    perform private.mission_log(v_id, 'ready', 'draft', 'pending', null, p_user);
  end if;
  return v_id;
end;
$$;

create function public.mission_template_launch(p_template uuid, p_due_at timestamptz default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
begin
  if p_due_at is not null and p_due_at <= now() then
    raise exception 'L''échéance doit être dans le futur.' using errcode = '22023';
  end if;
  return private.mission_from_template(p_template, v_user, p_due_at, null, '{}'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- Modèles : enregistrement, depuis une mission, suppression
-- p_data = {name, description, departmentId, title, missionDescription, objective, deliverable,
--           priority, dueOffsetDays, assignments:[{agentId, role}]}
-- -----------------------------------------------------------------------------
create function public.mission_template_save(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
  v_id uuid := p_id;
  v_assign jsonb := coalesce(p_data -> 'assignments', '[]'::jsonb);
  v_item jsonb;
  v_leads integer := 0;
  v_ids uuid[] := '{}';
  v_agent uuid;
begin
  if jsonb_typeof(p_data) <> 'object' then
    raise exception 'Modèle invalide.' using errcode = '22023';
  end if;
  if nullif(btrim(p_data ->> 'name'), '') is null or nullif(btrim(p_data ->> 'title'), '') is null then
    raise exception 'Le nom et le titre du modèle sont obligatoires.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_assign) <> 'array' or jsonb_array_length(v_assign) > 12 then
    raise exception 'La liste des directeurs est invalide (12 au plus).' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(v_assign) loop
    v_agent := (v_item ->> 'agentId')::uuid;
    if v_agent = any (v_ids) then
      raise exception 'Un agent ne peut figurer qu''une fois.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.agents a where a.id = v_agent) then
      raise exception 'Un des agents est introuvable.' using errcode = 'P0002';
    end if;
    v_ids := v_ids || v_agent;
    if coalesce(v_item ->> 'role', 'contributor') = 'lead' then v_leads := v_leads + 1; end if;
  end loop;
  if v_leads > 1 then
    raise exception 'Un modèle a un seul responsable.' using errcode = '22023';
  end if;
  if nullif(p_data ->> 'departmentId', '') is not null
     and not exists (select 1 from public.departments where id = (p_data ->> 'departmentId')::uuid) then
    raise exception 'Direction introuvable.' using errcode = 'P0002';
  end if;

  if v_id is null then
    insert into public.mission_templates (
      name, description, department_id, title, mission_description, objective, deliverable,
      priority, due_offset_days, assignments, created_by_user_id
    ) values (
      btrim(p_data ->> 'name'), nullif(btrim(p_data ->> 'description'), ''),
      nullif(p_data ->> 'departmentId', '')::uuid, btrim(p_data ->> 'title'),
      nullif(btrim(p_data ->> 'missionDescription'), ''), nullif(btrim(p_data ->> 'objective'), ''),
      nullif(btrim(p_data ->> 'deliverable'), ''),
      coalesce(nullif(p_data ->> 'priority', ''), 'normal')::public.mission_priority,
      nullif(p_data ->> 'dueOffsetDays', '')::integer, v_assign, v_user
    ) returning id into v_id;
  else
    update public.mission_templates set
      name = btrim(p_data ->> 'name'),
      description = nullif(btrim(p_data ->> 'description'), ''),
      department_id = nullif(p_data ->> 'departmentId', '')::uuid,
      title = btrim(p_data ->> 'title'),
      mission_description = nullif(btrim(p_data ->> 'missionDescription'), ''),
      objective = nullif(btrim(p_data ->> 'objective'), ''),
      deliverable = nullif(btrim(p_data ->> 'deliverable'), ''),
      priority = coalesce(nullif(p_data ->> 'priority', ''), 'normal')::public.mission_priority,
      due_offset_days = nullif(p_data ->> 'dueOffsetDays', '')::integer,
      assignments = v_assign
    where id = v_id;
    if not found then
      raise exception 'Modèle introuvable.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$$;

create function public.mission_template_from_mission(
  p_mission       uuid,
  p_name          text,
  p_department_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.missions%rowtype;
  v_assign jsonb;
  v_dept uuid := p_department_id;
begin
  perform private.require_mission_manage();
  select * into m from public.missions where id = p_mission;
  if not found then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  if nullif(btrim(p_name), '') is null then
    raise exception 'Donnez un nom au modèle.' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('agentId', ma.agent_id, 'role', ma.role)), '[]'::jsonb)
    into v_assign from public.mission_assignments ma where ma.mission_id = p_mission;
  -- Sans direction précisée : celle du responsable de la mission.
  if v_dept is null then
    select a.department_id into v_dept
    from public.mission_assignments ma join public.agents a on a.id = ma.agent_id
    where ma.mission_id = p_mission order by (ma.role = 'lead') desc limit 1;
  end if;
  return public.mission_template_save(null, jsonb_build_object(
    'name', btrim(p_name), 'departmentId', v_dept, 'title', m.title,
    'missionDescription', m.description, 'objective', m.objective, 'deliverable', m.deliverable,
    'priority', m.priority,
    'dueOffsetDays', case when m.due_at is not null and m.due_at > m.created_at
      then least(730, greatest(1, ceil(extract(epoch from (m.due_at - m.created_at)) / 86400)::integer)) end,
    'assignments', v_assign
  ));
end;
$$;

create function public.mission_template_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_mission_manage();
  delete from public.mission_templates where id = p_id;
  if not found then
    raise exception 'Modèle introuvable.' using errcode = 'P0002';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Récurrence
-- -----------------------------------------------------------------------------
-- Prochaine occurrence strictement après p_after (heure locale du fuseau demandé).
create function private.mission_schedule_next(
  p_frequency text,
  p_weekday   smallint,
  p_month_day smallint,
  p_run_time  time,
  p_timezone  text,
  p_after     timestamptz
)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
declare
  v_day date := (p_after at time zone p_timezone)::date;
  v_cand timestamptz;
  v_date date;
  v_last integer;
  i integer;
begin
  for i in 0 .. 400 loop
    v_date := v_day + i;
    v_cand := (v_date + p_run_time) at time zone p_timezone;
    continue when v_cand <= p_after;
    v_last := extract(day from (date_trunc('month', v_date) + interval '1 month - 1 day'))::integer;
    if p_frequency = 'daily'
       or (p_frequency = 'weekly' and extract(isodow from v_date)::integer = p_weekday)
       or (p_frequency = 'monthly' and extract(day from v_date)::integer = least(p_month_day, v_last)) then
      return v_cand;
    end if;
  end loop;
  raise exception 'Calendrier de récurrence invalide.' using errcode = '22023';
end;
$$;

-- p_data = {name, templateId, frequency, weekday, monthDay, runTime 'HH:MM', timezone}
create function public.mission_schedule_save(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
  v_id uuid := p_id;
  v_freq text := p_data ->> 'frequency';
  v_weekday smallint := nullif(p_data ->> 'weekday', '')::smallint;
  v_month smallint := nullif(p_data ->> 'monthDay', '')::smallint;
  v_time time := coalesce(nullif(p_data ->> 'runTime', '')::time, '08:00');
  v_tz text := coalesce(nullif(p_data ->> 'timezone', ''), 'Europe/Paris');
  v_template uuid := nullif(p_data ->> 'templateId', '')::uuid;
  v_dow text;
  v_cron text;
  v_next timestamptz;
begin
  if nullif(btrim(p_data ->> 'name'), '') is null then
    raise exception 'Donnez un nom à la récurrence.' using errcode = '22023';
  end if;
  if v_freq is null or v_freq not in ('daily', 'weekly', 'monthly') then
    raise exception 'Fréquence invalide.' using errcode = '22023';
  end if;
  if v_freq = 'weekly' and v_weekday is null then
    raise exception 'Choisissez le jour de la semaine.' using errcode = '22023';
  end if;
  if v_freq = 'monthly' and v_month is null then
    raise exception 'Choisissez le jour du mois.' using errcode = '22023';
  end if;
  if v_freq <> 'weekly' then v_weekday := null; end if;
  if v_freq <> 'monthly' then v_month := null; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_tz) then
    raise exception 'Fuseau horaire inconnu.' using errcode = '22023';
  end if;
  if v_template is null or not exists (select 1 from public.mission_templates where id = v_template) then
    raise exception 'Choisissez un modèle de mission.' using errcode = 'P0002';
  end if;

  v_dow := case v_freq when 'weekly' then (v_weekday % 7)::text else '*' end;
  v_cron := extract(minute from v_time)::integer || ' ' || extract(hour from v_time)::integer || ' ' ||
    case v_freq when 'monthly' then v_month::text else '*' end || ' * ' || v_dow;
  v_next := private.mission_schedule_next(v_freq, v_weekday, v_month, v_time, v_tz, now());

  if v_id is null then
    insert into public.mission_schedules (
      name, cron_expression, timezone, template_id, frequency, weekday, month_day, run_time,
      is_enabled, next_run_at, created_by_user_id
    ) values (
      btrim(p_data ->> 'name'), v_cron, v_tz, v_template, v_freq, v_weekday, v_month, v_time,
      true, v_next, v_user
    ) returning id into v_id;
  else
    update public.mission_schedules set
      name = btrim(p_data ->> 'name'), cron_expression = v_cron, timezone = v_tz,
      template_id = v_template, frequency = v_freq, weekday = v_weekday, month_day = v_month,
      run_time = v_time, next_run_at = case when is_enabled then v_next end
    where id = v_id and template_id is not null;
    if not found then
      raise exception 'Récurrence introuvable.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end;
$$;

create function public.mission_schedule_set_enabled(p_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.mission_schedules%rowtype;
begin
  perform private.require_mission_manage();
  select * into s from public.mission_schedules where id = p_id and template_id is not null for update;
  if not found then
    raise exception 'Récurrence introuvable.' using errcode = 'P0002';
  end if;
  update public.mission_schedules set
    is_enabled = p_enabled,
    next_run_at = case when p_enabled
      then private.mission_schedule_next(s.frequency, s.weekday, s.month_day, s.run_time, s.timezone, now())
      end
  where id = p_id;
end;
$$;

create function public.mission_schedule_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_mission_manage();
  delete from public.mission_schedules where id = p_id and template_id is not null;
  if not found then
    raise exception 'Récurrence introuvable.' using errcode = 'P0002';
  end if;
end;
$$;

-- Crée les occurrences échues. Appelée par pg_cron (toutes les 5 minutes) et, en rattrapage,
-- par l'API à l'ouverture de la page. Une occurrence par échéance ; les créneaux manqués au-delà
-- sont sautés (pas de rafale de missions après une longue pause).
create function public.mission_schedules_run_due()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.mission_schedules%rowtype;
  v_count integer := 0;
  v_slot timestamptz;
  v_label text;
  v_next timestamptz;
begin
  if auth.uid() is not null and not private.has_permission('missions.manage') then
    raise exception 'Droit insuffisant pour gérer les missions.' using errcode = '42501';
  end if;

  for s in
    select * from public.mission_schedules
    where is_enabled and template_id is not null and next_run_at <= now()
    order by next_run_at
    for update skip locked
  loop
    v_slot := s.next_run_at;
    v_label := to_char(v_slot at time zone s.timezone, 'DD/MM/YYYY');
    if s.created_by_user_id is not null then
      perform private.mission_from_template(
        s.template_id, s.created_by_user_id, null, v_label,
        jsonb_build_object('scheduleId', s.id, 'occurrence', v_slot)
      );
      v_count := v_count + 1;
    end if;
    v_next := private.mission_schedule_next(
      s.frequency, s.weekday, s.month_day, s.run_time, s.timezone, greatest(now(), v_slot)
    );
    update public.mission_schedules set
      last_run_at = now(), next_run_at = v_next, occurrences = occurrences + 1
    where id = s.id;
  end loop;
  return v_count;
end;
$$;

-- pg_cron (Supabase) : activé seulement si l'extension est disponible.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.schedule('primeo-mission-schedules', '*/5 * * * *',
        'select public.mission_schedules_run_due()');
    exception when others then
      raise notice 'pg_cron non activé : %', sqlerrm;
    end;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Fils de discussion
-- -----------------------------------------------------------------------------
create function public.mission_comment_add(
  p_mission  uuid,
  p_body     text,
  p_parent   uuid default null,
  p_agent_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
  v_id uuid;
  v_parent public.mission_comments%rowtype;
begin
  if nullif(btrim(p_body), '') is null then
    raise exception 'Le commentaire est vide.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.missions where id = p_mission) then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  if p_parent is not null then
    select * into v_parent from public.mission_comments where id = p_parent and mission_id = p_mission;
    if not found then
      raise exception 'Le commentaire auquel vous répondez est introuvable.' using errcode = 'P0002';
    end if;
    if v_parent.parent_id is not null then
      raise exception 'Répondez au commentaire d''origine : les réponses ne s''imbriquent pas.'
        using errcode = '22023';
    end if;
  end if;
  if p_agent_id is not null and not exists (
    select 1 from public.mission_assignments where mission_id = p_mission and agent_id = p_agent_id
  ) then
    raise exception 'Cet agent n''est pas assigné à la mission.' using errcode = '22023';
  end if;

  insert into public.mission_comments (
    mission_id, parent_id, author_type, author_user_id, author_agent_id, body
  ) values (
    p_mission, p_parent,
    case when p_agent_id is null then 'user' else 'agent' end,
    case when p_agent_id is null then v_user end, p_agent_id, btrim(p_body)
  ) returning id into v_id;
  return v_id;
end;
$$;

create function public.mission_comment_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_mission_manage();
  delete from public.mission_comments where id = p_id;
  if not found then
    raise exception 'Commentaire introuvable.' using errcode = 'P0002';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Analytique (SECURITY INVOKER : la RLS limite les lignes visibles)
-- p_bucket : 'day' | 'week' | 'month'. Périmètre : missions créées dans [p_from, p_to[.
-- -----------------------------------------------------------------------------
create function public.mission_analytics(
  p_from   timestamptz default now() - interval '90 days',
  p_to     timestamptz default now(),
  p_bucket text default 'week'
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if p_bucket not in ('day', 'week', 'month') then
    raise exception 'Granularité invalide.' using errcode = '22023';
  end if;
  if p_from >= p_to then
    raise exception 'La période est invalide.' using errcode = '22023';
  end if;

  with scope as (
    select m.* from public.missions m where m.created_at >= p_from and m.created_at < p_to
  ),
  done as (
    select * from scope where status = 'completed' and completed_at is not null
  ),
  due_done as (
    select * from done where due_at is not null
  ),
  buckets as (
    select generate_series(
      date_trunc(p_bucket, p_from), date_trunc(p_bucket, p_to), ('1 ' || p_bucket)::interval
    ) as b
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'bucket', p_bucket,
    'total', (select count(*) from scope),
    'byStatus', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from scope group by status) s), '{}'::jsonb),
    'byPriority', coalesce((select jsonb_object_agg(priority, n) from (select priority, count(*) n from scope group by priority) s), '{}'::jsonb),
    'completed', (select count(*) from done),
    'blocked', (select count(*) from scope where status = 'blocked'),
    'late', (select count(*) from scope where due_at < now() and status not in ('completed', 'failed', 'cancelled')),
    'dueTracked', (select count(*) from due_done),
    'onTime', (select count(*) from due_done where completed_at <= due_at),
    'onTimeRate', (select case when count(*) = 0 then null
        else round(100.0 * count(*) filter (where completed_at <= due_at) / count(*), 1) end from due_done),
    'avgProcessingHours', (select round((avg(extract(epoch from (completed_at - coalesce(started_at, created_at))) / 3600.0))::numeric, 1) from done),
    'byDirector', coalesce((
      select jsonb_agg(d order by (d ->> 'total')::int desc, d ->> 'name')
      from (
        select jsonb_build_object(
          'agentId', a.id, 'name', a.display_name, 'title', a.title,
          'total', count(*),
          'completed', count(*) filter (where s.status = 'completed'),
          'blocked', count(*) filter (where s.status = 'blocked'),
          'late', count(*) filter (where s.due_at < now() and s.status not in ('completed', 'failed', 'cancelled')),
          'avgProcessingHours', round((avg(extract(epoch from (s.completed_at - coalesce(s.started_at, s.created_at))) / 3600.0)
              filter (where s.status = 'completed' and s.completed_at is not null))::numeric, 1)
        ) as d
        from scope s
        join public.mission_assignments ma on ma.mission_id = s.id
        join public.agents a on a.id = ma.agent_id
        group by a.id, a.display_name, a.title
      ) x
    ), '[]'::jsonb),
    'byPeriod', coalesce((
      select jsonb_agg(jsonb_build_object(
        'start', b.b,
        'created', (select count(*) from scope s where date_trunc(p_bucket, s.created_at) = b.b),
        'completed', (select count(*) from done s where date_trunc(p_bucket, s.completed_at) = b.b)
      ) order by b.b)
      from buckets b
    ), '[]'::jsonb),
    'lateMissions', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'reference', reference, 'title', title,
        'status', status, 'dueAt', due_at) order by due_at)
      from (select id, reference, title, status, due_at from scope
            where due_at < now() and status not in ('completed', 'failed', 'cancelled')
            order by due_at limit 10) l
    ), '[]'::jsonb),
    'blockedMissions', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'reference', reference, 'title', title,
        'status', status, 'dueAt', due_at) order by updated_at desc)
      from (select id, reference, title, status, due_at, updated_at from scope
            where status = 'blocked' order by updated_at desc limit 10) l
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

-- -----------------------------------------------------------------------------
-- Droits d'exécution
-- -----------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.mission_deliverable_submit(uuid, text, text, text, text, uuid)',
    'public.mission_deliverable_review(uuid, text, text)',
    'public.mission_template_launch(uuid, timestamptz)',
    'public.mission_template_save(uuid, jsonb)',
    'public.mission_template_from_mission(uuid, text, uuid)',
    'public.mission_template_delete(uuid)',
    'public.mission_schedule_save(uuid, jsonb)',
    'public.mission_schedule_set_enabled(uuid, boolean)',
    'public.mission_schedule_delete(uuid)',
    'public.mission_schedules_run_due()',
    'public.mission_comment_add(uuid, text, uuid, uuid)',
    'public.mission_comment_delete(uuid)',
    'public.mission_analytics(timestamptz, timestamptz, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
