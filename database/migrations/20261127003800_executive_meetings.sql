-- =============================================================================
-- P74 — Réunions de direction
-- =============================================================================
-- Le PDG convoque plusieurs directeurs IA autour d'un ORDRE DU JOUR. La réunion s'appuie sur une salle
-- de conversation (kind `meeting`, P35) : les contributions sont des messages. Le déroulé :
--   1. planifiée → le PDG peut modifier l'ordre du jour et les participants ;
--   2. lancée (in_progress) → un TOUR DE PAROLE par point : chaque directeur contribue à son tour, en
--      voyant ce que les précédents ont dit (il peut passer son tour). Le PDG facilite : consigne,
--      question à des directeurs précis, nouveau tour, point suivant ;
--   3. clôturée (closing → completed) → un compte-rendu (synthèse, décisions) et des ACTIONS concrètes
--      (responsable, échéance, priorité) sont produits à partir de la discussion, puis publiés dans le
--      Reports Center. Une action peut être transformée en mission.
-- Les tours et le compte-rendu passent par la file de traitement (traitements `meeting_round` et
-- `meeting_minutes`) : arrêt d'urgence et quotas s'appliquent, rien ne bloque la requête du PDG.
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('meetings.read',   'Réunions', 'Consulter les réunions de direction, leurs comptes-rendus et leurs actions'),
  ('meetings.manage', 'Réunions', 'Convoquer, animer, clôturer et annuler les réunions ; gérer leurs actions');
insert into public.role_permissions (role, permission) values ('administrator', 'meetings.read');

create sequence public.meeting_reference_seq;

create table public.meetings (
  id               uuid primary key default gen_random_uuid(),
  reference        text not null unique
                     default 'RD-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.meeting_reference_seq')::text, 6, '0'),
  title            text not null check (length(btrim(title)) between 3 and 200),
  objective        text check (objective is null or length(objective) <= 2000),
  status           text not null default 'planned'
                     check (status in ('planned', 'in_progress', 'closing', 'completed', 'cancelled')),
  conversation_id  uuid not null unique references public.conversations (id) on delete restrict,
  scheduled_at     timestamptz,
  started_at       timestamptz,
  ended_at         timestamptz,
  created_by       uuid references public.users (id) on delete set null,
  busy_job_id      uuid references public.jobs (id) on delete set null,
  last_error       text check (last_error is null or length(last_error) <= 1000),
  summary          text check (summary is null or length(summary) <= 4000),
  minutes          text check (minutes is null or length(minutes) <= 50000),
  decisions        jsonb not null default '[]'::jsonb check (jsonb_typeof(decisions) = 'array'),
  report_id        uuid references public.reports (id) on delete set null,
  rounds_count     integer not null default 0,
  cancel_reason    text check (cancel_reason is null or length(cancel_reason) <= 1000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index meetings_status_idx on public.meetings (status, scheduled_at);
create index meetings_created_by_idx on public.meetings (created_by) where created_by is not null;
create index meetings_busy_job_idx on public.meetings (busy_job_id) where busy_job_id is not null;
create index meetings_report_idx on public.meetings (report_id) where report_id is not null;
create trigger meetings_set_updated_at before update on public.meetings
  for each row execute function private.set_updated_at();

create table public.meeting_agenda_items (
  id           uuid primary key default gen_random_uuid(),
  meeting_id   uuid not null references public.meetings (id) on delete cascade,
  position     integer not null check (position >= 1),
  title        text not null check (length(btrim(title)) between 2 and 200),
  description  text check (description is null or length(description) <= 2000),
  status       text not null default 'pending' check (status in ('pending', 'discussing', 'discussed', 'skipped')),
  outcome      text check (outcome is null or length(outcome) <= 2000),
  unique (meeting_id, position) deferrable initially deferred
);

create table public.meeting_actions (
  id              uuid primary key default gen_random_uuid(),
  meeting_id      uuid not null references public.meetings (id) on delete cascade,
  title           text not null check (length(btrim(title)) between 3 and 300),
  description     text check (description is null or length(description) <= 2000),
  owner_agent_id  uuid references public.agents (id) on delete set null,
  due_on          date,
  priority        public.mission_priority not null default 'normal',
  status          text not null default 'open' check (status in ('open', 'done', 'cancelled', 'converted')),
  mission_id      uuid references public.missions (id) on delete set null,
  source          text not null default 'minutes' check (source in ('minutes', 'manual')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index meeting_actions_meeting_idx on public.meeting_actions (meeting_id);
create index meeting_actions_owner_idx on public.meeting_actions (owner_agent_id) where owner_agent_id is not null;
create index meeting_actions_mission_idx on public.meeting_actions (mission_id) where mission_id is not null;
create index meeting_actions_open_idx on public.meeting_actions (due_on) where status = 'open';
create trigger meeting_actions_set_updated_at before update on public.meeting_actions
  for each row execute function private.set_updated_at();

alter table public.meetings enable row level security;
alter table public.meeting_agenda_items enable row level security;
alter table public.meeting_actions enable row level security;
revoke all on public.meetings, public.meeting_agenda_items, public.meeting_actions from anon;
revoke insert, update, delete, truncate on public.meetings, public.meeting_agenda_items, public.meeting_actions from authenticated;
grant select on public.meetings, public.meeting_agenda_items, public.meeting_actions to authenticated;
create policy meetings_select on public.meetings
  for select to authenticated using ((select private.has_permission('meetings.read')));
create policy meeting_agenda_items_select on public.meeting_agenda_items
  for select to authenticated using ((select private.has_permission('meetings.read')));
create policy meeting_actions_select on public.meeting_actions
  for select to authenticated using ((select private.has_permission('meetings.read')));

insert into public.job_policies (kind, title, description, max_attempts, backoff_seconds, timeout_seconds) values
  ('meeting_round', 'Tour de parole d''une réunion',
   'Chaque directeur convoqué contribue à son tour au point en cours de la réunion.', 1, 60, 900),
  ('meeting_minutes', 'Compte-rendu de réunion',
   'Rédige le compte-rendu et les actions à partir de la discussion, puis le publie dans les rapports.', 2, 120, 300);

-- -----------------------------------------------------------------------------
-- Aides
-- -----------------------------------------------------------------------------
-- Lecteur : utilisateur avec la permission, ou traitement de fond.
create function private.can_read_as(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when auth.uid() is not null then private.has_permission(p_permission)
              else private.is_service_role() or private.is_database_session() end;
$$;
revoke all on function private.can_read_as(text) from public, anon, authenticated;

create function private.meeting_json(m public.meetings)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id, 'reference', m.reference, 'title', m.title, 'objective', m.objective, 'status', m.status,
    'conversationId', m.conversation_id, 'scheduledAt', m.scheduled_at, 'startedAt', m.started_at,
    'endedAt', m.ended_at, 'busy', m.busy_job_id is not null, 'busyJobId', m.busy_job_id,
    'lastError', m.last_error, 'summary', m.summary, 'minutes', m.minutes, 'decisions', m.decisions,
    'reportId', m.report_id, 'roundsCount', m.rounds_count, 'cancelReason', m.cancel_reason,
    'createdAt', m.created_at,
    'participants', (select coalesce(jsonb_agg(jsonb_build_object('agentId', a.id, 'slug', a.slug, 'name', a.display_name,
                       'title', a.title, 'department', d.name) order by a.display_name), '[]'::jsonb)
                     from public.conversation_participants cp
                     join public.agents a on a.id = cp.agent_id
                     join public.departments d on d.id = a.department_id
                     where cp.conversation_id = m.conversation_id and cp.agent_id is not null and cp.left_at is null),
    'agenda', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'position', i.position, 'title', i.title,
                 'description', i.description, 'status', i.status, 'outcome', i.outcome) order by i.position), '[]'::jsonb)
               from public.meeting_agenda_items i where i.meeting_id = m.id),
    'actions', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'description', x.description,
                  'ownerAgentId', x.owner_agent_id, 'ownerName', (select display_name from public.agents where id = x.owner_agent_id),
                  'dueOn', x.due_on, 'priority', x.priority, 'status', x.status, 'missionId', x.mission_id,
                  'missionReference', (select reference from public.missions where id = x.mission_id),
                  'source', x.source) order by x.created_at, x.id), '[]'::jsonb)
                from public.meeting_actions x where x.meeting_id = m.id));
$$;
revoke all on function private.meeting_json(public.meetings) from public, anon, authenticated;

-- Écarte une file de traitement bloquée : le tour/compte-rendu terminé (ou en échec) libère la réunion.
create function private.meeting_release_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind in ('meeting_round', 'meeting_minutes') and new.status in ('succeeded', 'failed', 'cancelled')
     and old.status is distinct from new.status then
    update public.meetings set busy_job_id = null,
      last_error = case when new.status = 'succeeded' then null else left(coalesce(new.error, 'Traitement interrompu.'), 1000) end,
      -- Un compte-rendu en échec laisse la réunion en cours : le PDG peut relancer la clôture.
      status = case when status = 'closing' and new.status <> 'succeeded' then 'in_progress' else status end,
      rounds_count = rounds_count + case when new.kind = 'meeting_round' and new.status = 'succeeded' then 1 else 0 end
    where busy_job_id = new.id;
  end if;
  return null;
end;
$$;
create trigger jobs_meeting_release after update of status on public.jobs
  for each row execute function private.meeting_release_job();

-- -----------------------------------------------------------------------------
-- Convocation
-- -----------------------------------------------------------------------------
-- p_data : {title, objective?, scheduledAt?, agentIds[2..12], agenda:[{title, description?}] (1..20)}
create function private.meeting_set_agenda(p_meeting uuid, p_agenda jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_pos integer := 0;
begin
  if p_agenda is null or jsonb_typeof(p_agenda) <> 'array' or jsonb_array_length(p_agenda) not between 1 and 20 then
    raise exception 'L''ordre du jour compte de 1 à 20 points.' using errcode = '22023';
  end if;
  delete from public.meeting_agenda_items where meeting_id = p_meeting;
  for v_item in select * from jsonb_array_elements(p_agenda) loop
    v_pos := v_pos + 1;
    if length(btrim(coalesce(v_item ->> 'title', ''))) < 2 then
      raise exception 'Chaque point de l''ordre du jour a un titre.' using errcode = '22023';
    end if;
    insert into public.meeting_agenda_items (meeting_id, position, title, description)
    values (p_meeting, v_pos, btrim(v_item ->> 'title'), nullif(btrim(v_item ->> 'description'), ''));
  end loop;
end;
$$;
revoke all on function private.meeting_set_agenda(uuid, jsonb) from public, anon, authenticated;

create function public.meeting_create(p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('meetings.manage');
  v_title text := btrim(coalesce(p_data ->> 'title', ''));
  v_agents uuid[];
  v_conv uuid;
  v_id uuid;
begin
  if length(v_title) < 3 or length(v_title) > 200 then
    raise exception 'Le titre de la réunion doit faire de 3 à 200 caractères.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_data -> 'agentIds') <> 'array' then
    raise exception 'Choisissez les directeurs convoqués.' using errcode = '22023';
  end if;
  v_agents := (select array_agg(distinct x::uuid) from jsonb_array_elements_text(p_data -> 'agentIds') x);
  v_conv := public.agent_start_room('meeting', v_title, v_agents, null);
  insert into public.meetings (title, objective, scheduled_at, conversation_id, created_by)
  values (v_title, nullif(btrim(p_data ->> 'objective'), ''), nullif(p_data ->> 'scheduledAt', '')::timestamptz,
    v_conv, v_user)
  returning id into v_id;
  perform private.meeting_set_agenda(v_id, p_data -> 'agenda');
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'meeting.created', 'success', 'meeting', v_id,
    jsonb_build_object('title', left(v_title, 200), 'participants', cardinality(v_agents)));
  return v_id;
end;
$$;

-- Modification : uniquement tant que la réunion est planifiée.
create function public.meeting_update(p_id uuid, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('meetings.manage');
  m public.meetings%rowtype;
  v_agents uuid[];
begin
  select * into m from public.meetings where id = p_id for update;
  if not found then raise exception 'Réunion introuvable.' using errcode = 'P0002'; end if;
  if m.status <> 'planned' then
    raise exception 'Une réunion lancée ne se modifie plus.' using errcode = '55000';
  end if;
  if p_data ? 'title' and length(btrim(p_data ->> 'title')) not between 3 and 200 then
    raise exception 'Le titre de la réunion doit faire de 3 à 200 caractères.' using errcode = '22023';
  end if;
  update public.meetings set
    title = coalesce(nullif(btrim(p_data ->> 'title'), ''), title),
    objective = case when p_data ? 'objective' then nullif(btrim(p_data ->> 'objective'), '') else objective end,
    scheduled_at = case when p_data ? 'scheduledAt' then nullif(p_data ->> 'scheduledAt', '')::timestamptz else scheduled_at end
  where id = p_id;
  if p_data ? 'agenda' then
    perform private.meeting_set_agenda(p_id, p_data -> 'agenda');
  end if;
  if p_data ? 'agentIds' then
    v_agents := (select array_agg(distinct x::uuid) from jsonb_array_elements_text(p_data -> 'agentIds') x);
    perform public.conversation_set_participants(m.conversation_id, v_agents);
  end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'meeting.updated', 'success', 'meeting', p_id, '{}'::jsonb);
end;
$$;

create function public.meeting_cancel(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('meetings.manage');
  m public.meetings%rowtype;
begin
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Indiquez le motif de l''annulation.' using errcode = '22023';
  end if;
  select * into m from public.meetings where id = p_id for update;
  if not found then raise exception 'Réunion introuvable.' using errcode = 'P0002'; end if;
  if m.status in ('completed', 'cancelled') then
    raise exception 'Cette réunion est terminée.' using errcode = '55000';
  end if;
  if m.busy_job_id is not null then
    update public.jobs set status = 'cancelled', finished_at = now() where id = m.busy_job_id and status in ('queued', 'running');
  end if;
  update public.meetings set status = 'cancelled', cancel_reason = left(btrim(p_reason), 1000), busy_job_id = null,
    ended_at = now() where id = p_id;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'meeting.cancelled', 'success', 'meeting', p_id,
    jsonb_build_object('reason', left(btrim(p_reason), 300)));
end;
$$;

-- -----------------------------------------------------------------------------
-- Animation : lancement, tours de parole, points de l'ordre du jour
-- -----------------------------------------------------------------------------
create function private.meeting_enqueue_round(
  p_meeting public.meetings, p_item uuid, p_reply_to uuid, p_mentions text[], p_instruction text, p_user uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job uuid;
begin
  v_job := private.job_insert('meeting_round', 'Réunion ' || p_meeting.reference || ' — tour de parole',
    jsonb_build_object('meetingId', p_meeting.id, 'agendaItemId', p_item, 'replyTo', p_reply_to,
      'mentions', to_jsonb(coalesce(p_mentions, '{}'::text[])), 'instruction', nullif(p_instruction, '')),
    5::smallint, now(), null, null, null, null, p_user);
  update public.meetings set busy_job_id = v_job, last_error = null where id = p_meeting.id;
  return v_job;
end;
$$;
revoke all on function private.meeting_enqueue_round(public.meetings, uuid, uuid, text[], text, uuid)
  from public, anon, authenticated;

create function public.meeting_start(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('meetings.manage');
  m public.meetings%rowtype;
  v_first public.meeting_agenda_items%rowtype;
  v_msg uuid;
  v_agenda text;
begin
  select * into m from public.meetings where id = p_id for update;
  if not found then raise exception 'Réunion introuvable.' using errcode = 'P0002'; end if;
  if m.status <> 'planned' then
    raise exception 'Cette réunion est déjà lancée ou terminée.' using errcode = '55000';
  end if;
  select * into v_first from public.meeting_agenda_items where meeting_id = p_id order by position limit 1;
  select string_agg(i.position || '. ' || i.title || coalesce(' — ' || i.description, ''), E'\n' order by i.position)
    into v_agenda from public.meeting_agenda_items i where i.meeting_id = p_id;
  update public.meetings set status = 'in_progress', started_at = now() where id = p_id returning * into m;
  update public.meeting_agenda_items set status = 'discussing' where id = v_first.id;
  v_msg := public.agent_record_message(m.conversation_id, 'user', null,
    'Ouverture de la réunion « ' || m.title || ' ».' || coalesce(E'\nObjectif : ' || m.objective, '')
    || E'\n\nOrdre du jour :\n' || v_agenda
    || E'\n\nNous commençons par le point 1 : ' || v_first.title
    || '. Donnez chacun votre position, de façon concise et argumentée, selon votre périmètre.',
    jsonb_build_object('meetingId', p_id, 'kind', 'meeting_opening'));
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'meeting.started', 'success', 'meeting', p_id, '{}'::jsonb);
  return private.meeting_enqueue_round(m, v_first.id, v_msg, null, null, v_user);
end;
$$;

-- Nouveau tour : p_data {agendaItemId?, instruction?, mentions?[]} — le PDG facilite.
create function public.meeting_round(p_id uuid, p_data jsonb default '{}'::jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('meetings.manage');
  m public.meetings%rowtype;
  v_item public.meeting_agenda_items%rowtype;
  v_item_id uuid := nullif(p_data ->> 'agendaItemId', '')::uuid;
  v_instruction text := nullif(btrim(p_data ->> 'instruction'), '');
  v_mentions text[] := case when jsonb_typeof(p_data -> 'mentions') = 'array'
    then (select array_agg(x) from jsonb_array_elements_text(p_data -> 'mentions') x) end;
  v_msg uuid;
  v_text text;
begin
  select * into m from public.meetings where id = p_id for update;
  if not found then raise exception 'Réunion introuvable.' using errcode = 'P0002'; end if;
  if m.status <> 'in_progress' then
    raise exception 'Cette réunion n''est pas en cours.' using errcode = '55000';
  end if;
  if m.busy_job_id is not null then
    raise exception 'Un tour de parole est déjà en cours : attendez qu''il se termine.' using errcode = '55000';
  end if;
  if v_item_id is not null then
    select * into v_item from public.meeting_agenda_items where id = v_item_id and meeting_id = p_id;
    if not found then raise exception 'Point de l''ordre du jour introuvable.' using errcode = 'P0002'; end if;
    -- Un seul point en discussion à la fois.
    update public.meeting_agenda_items set status = 'discussed' where meeting_id = p_id and status = 'discussing' and id <> v_item_id;
    update public.meeting_agenda_items set status = 'discussing' where id = v_item_id and status <> 'discussing';
  else
    select * into v_item from public.meeting_agenda_items where meeting_id = p_id and status = 'discussing' limit 1;
  end if;
  if v_instruction is null and v_item_id is null then
    raise exception 'Donnez une consigne ou choisissez un point de l''ordre du jour.' using errcode = '22023';
  end if;
  v_text := coalesce(v_instruction,
    'Point ' || v_item.position || ' : ' || v_item.title || coalesce(' — ' || v_item.description, '')
    || '. Quelle est votre position ?');
  v_msg := public.agent_record_message(m.conversation_id, 'user', null, v_text,
    jsonb_build_object('meetingId', p_id, 'kind', 'meeting_facilitation'));
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'meeting.round_requested', 'success', 'meeting', p_id,
    jsonb_build_object('agendaItemId', v_item.id, 'mentions', to_jsonb(v_mentions)));
  return private.meeting_enqueue_round(m, v_item.id, v_msg, v_mentions, v_instruction, v_user);
end;
$$;

create function public.meeting_item_set_status(p_item uuid, p_status text, p_outcome text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('meetings.manage');
  i public.meeting_agenda_items%rowtype;
  m public.meetings%rowtype;
begin
  if p_status not in ('pending', 'discussed', 'skipped') then
    raise exception 'État invalide.' using errcode = '22023';
  end if;
  select * into i from public.meeting_agenda_items where id = p_item;
  if not found then raise exception 'Point introuvable.' using errcode = 'P0002'; end if;
  select * into m from public.meetings where id = i.meeting_id;
  if m.status not in ('planned', 'in_progress') then
    raise exception 'La réunion n''est plus modifiable.' using errcode = '55000';
  end if;
  update public.meeting_agenda_items set status = p_status, outcome = left(nullif(btrim(p_outcome), ''), 2000)
  where id = p_item;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'meeting.item_updated', 'success', 'meeting', m.id,
    jsonb_build_object('item', i.title, 'status', p_status));
end;
$$;

-- Clôture : le compte-rendu est produit par la file de traitement.
create function public.meeting_close(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('meetings.manage');
  m public.meetings%rowtype;
  v_job uuid;
begin
  select * into m from public.meetings where id = p_id for update;
  if not found then raise exception 'Réunion introuvable.' using errcode = 'P0002'; end if;
  if m.status <> 'in_progress' then
    raise exception 'Cette réunion n''est pas en cours.' using errcode = '55000';
  end if;
  if m.busy_job_id is not null then
    raise exception 'Un tour de parole est en cours : attendez qu''il se termine.' using errcode = '55000';
  end if;
  if m.rounds_count = 0 then
    raise exception 'Aucun directeur n''a encore contribué : lancez au moins un tour avant de clôturer.'
      using errcode = '55000';
  end if;
  v_job := private.job_insert('meeting_minutes', 'Réunion ' || m.reference || ' — compte-rendu',
    jsonb_build_object('meetingId', p_id), 5::smallint, now(), null, null, null, null, v_user);
  update public.meetings set status = 'closing', busy_job_id = v_job, last_error = null where id = p_id;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'meeting.closing', 'success', 'meeting', p_id, '{}'::jsonb);
  return v_job;
end;
$$;

-- -----------------------------------------------------------------------------
-- Compte-rendu (worker) : synthèse, décisions, actions ; publié dans le Reports Center
-- p_data : {summary, minutes, decisions:[text], actions:[{title, description?, ownerAgentId?, dueOn?, priority?}],
--           itemOutcomes:[{itemId, outcome}]}
-- -----------------------------------------------------------------------------
create function public.meeting_minutes_save(p_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.meetings%rowtype;
  v_action jsonb;
  v_outcome jsonb;
  v_owner uuid;
  v_actions integer := 0;
  v_report jsonb;
  v_minutes text := btrim(coalesce(p_data ->> 'minutes', ''));
  v_summary text := btrim(coalesce(p_data ->> 'summary', ''));
begin
  if not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Réservé au moteur de traitement.' using errcode = '42501';
  end if;
  select * into m from public.meetings where id = p_id for update;
  if not found then raise exception 'Réunion introuvable.' using errcode = 'P0002'; end if;
  if m.status <> 'closing' then
    raise exception 'Cette réunion n''est pas en cours de clôture.' using errcode = '55000';
  end if;
  if length(v_minutes) < 20 or length(v_summary) < 10 then
    raise exception 'Compte-rendu incomplet.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_data -> 'decisions', '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_data -> 'actions', '[]'::jsonb)) <> 'array' then
    raise exception 'Décisions ou actions invalides.' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_data -> 'actions', '[]'::jsonb)) > 30 then
    raise exception 'Trente actions au plus.' using errcode = '22023';
  end if;

  for v_action in select * from jsonb_array_elements(coalesce(p_data -> 'actions', '[]'::jsonb)) loop
    -- Responsable : seulement un participant actif (sinon l'action reste sans responsable).
    v_owner := null;
    if nullif(v_action ->> 'ownerAgentId', '') is not null then
      select cp.agent_id into v_owner from public.conversation_participants cp
      where cp.conversation_id = m.conversation_id and cp.agent_id = (v_action ->> 'ownerAgentId')::uuid
        and cp.left_at is null;
    end if;
    if length(btrim(coalesce(v_action ->> 'title', ''))) >= 3 then
      insert into public.meeting_actions (meeting_id, title, description, owner_agent_id, due_on, priority, source)
      values (p_id, left(btrim(v_action ->> 'title'), 300), left(nullif(btrim(v_action ->> 'description'), ''), 2000),
        v_owner,
        case when (v_action ->> 'dueOn') ~ '^\d{4}-\d{2}-\d{2}$' then (v_action ->> 'dueOn')::date end,
        case when v_action ->> 'priority' in ('low', 'normal', 'high', 'critical')
             then (v_action ->> 'priority')::public.mission_priority else 'normal' end,
        'minutes');
      v_actions := v_actions + 1;
    end if;
  end loop;

  for v_outcome in select * from jsonb_array_elements(coalesce(p_data -> 'itemOutcomes', '[]'::jsonb)) loop
    update public.meeting_agenda_items set outcome = left(nullif(btrim(v_outcome ->> 'outcome'), ''), 2000),
      status = case when status = 'pending' then 'skipped' else 'discussed' end
    where id = nullif(v_outcome ->> 'itemId', '')::uuid and meeting_id = p_id;
  end loop;
  update public.meeting_agenda_items set status = 'discussed' where meeting_id = p_id and status = 'discussing';

  v_report := public.report_publish(null, 'Compte-rendu — ' || m.title, left(v_summary, 1000),
    v_minutes, 'ad_hoc', null, 'meeting', null, null, null, null);
  update public.meetings set status = 'completed', ended_at = now(), summary = left(v_summary, 4000),
    minutes = left(v_minutes, 50000),
    decisions = coalesce(
      (select jsonb_agg(left(btrim(d), 500)) from jsonb_array_elements_text(coalesce(p_data -> 'decisions', '[]'::jsonb)) d
       where length(btrim(d)) > 0), '[]'::jsonb),
    report_id = (v_report ->> 'id')::uuid
  where id = p_id;
  insert into public.activity_logs (actor_type, action, outcome, entity_type, entity_id, details)
  values ('system', 'meeting.completed', 'success', 'meeting', p_id,
    jsonb_build_object('actions', v_actions, 'reportId', v_report ->> 'id'));
  perform private.notify_permission('meetings.read', 'info', 'Réunion terminée : ' || m.title,
    v_actions || ' action(s) à suivre.', '/meetings?id=' || p_id, 'meeting', p_id);
  return jsonb_build_object('actions', v_actions, 'reportId', v_report ->> 'id');
end;
$$;

-- -----------------------------------------------------------------------------
-- Actions décidées en réunion
-- -----------------------------------------------------------------------------
-- p_data : {title, description?, ownerAgentId?, dueOn?, priority?}
create function public.meeting_action_save(p_meeting uuid, p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('meetings.manage');
  v_id uuid := p_id;
  v_title text := btrim(coalesce(p_data ->> 'title', ''));
  v_owner uuid := nullif(p_data ->> 'ownerAgentId', '')::uuid;
  v_priority text := coalesce(nullif(p_data ->> 'priority', ''), 'normal');
begin
  if not exists (select 1 from public.meetings where id = p_meeting) then
    raise exception 'Réunion introuvable.' using errcode = 'P0002';
  end if;
  if length(v_title) < 3 or length(v_title) > 300 then
    raise exception 'Le titre de l''action doit faire de 3 à 300 caractères.' using errcode = '22023';
  end if;
  if v_priority not in ('low', 'normal', 'high', 'critical') then
    raise exception 'Priorité invalide.' using errcode = '22023';
  end if;
  if v_owner is not null and not exists (select 1 from public.agents where id = v_owner and status = 'active') then
    raise exception 'Responsable introuvable ou inactif.' using errcode = 'P0002';
  end if;
  if v_id is null then
    insert into public.meeting_actions (meeting_id, title, description, owner_agent_id, due_on, priority, source)
    values (p_meeting, v_title, nullif(btrim(p_data ->> 'description'), ''), v_owner,
      nullif(p_data ->> 'dueOn', '')::date, v_priority::public.mission_priority, 'manual')
    returning id into v_id;
  else
    update public.meeting_actions set title = v_title, description = nullif(btrim(p_data ->> 'description'), ''),
      owner_agent_id = v_owner, due_on = nullif(p_data ->> 'dueOn', '')::date,
      priority = v_priority::public.mission_priority
    where id = v_id and meeting_id = p_meeting and status in ('open');
    if not found then
      raise exception 'Action introuvable ou déjà traitée.' using errcode = 'P0002';
    end if;
  end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'meeting.action_saved', 'success', 'meeting', p_meeting,
    jsonb_build_object('action', left(v_title, 200)));
  return v_id;
end;
$$;

create function public.meeting_action_set_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('meetings.manage');
begin
  if p_status not in ('open', 'done', 'cancelled') then
    raise exception 'État invalide.' using errcode = '22023';
  end if;
  update public.meeting_actions set status = p_status where id = p_id and status <> 'converted';
  if not found then raise exception 'Action introuvable ou transformée en mission.' using errcode = 'P0002'; end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'meeting.action_' || p_status, 'success', 'meeting_action', p_id, '{}'::jsonb);
end;
$$;

-- Transforme une action en mission (le responsable en devient le directeur pilote).
create function public.meeting_action_to_mission(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('meetings.manage');
  x public.meeting_actions%rowtype;
  m public.meetings%rowtype;
  v_mission uuid;
  v_due timestamptz;
begin
  select * into x from public.meeting_actions where id = p_id for update;
  if not found then raise exception 'Action introuvable.' using errcode = 'P0002'; end if;
  if x.status <> 'open' then
    raise exception 'Seule une action ouverte devient une mission.' using errcode = '55000';
  end if;
  if x.owner_agent_id is null then
    raise exception 'Désignez un responsable avant de créer la mission.' using errcode = '22023';
  end if;
  select * into m from public.meetings where id = x.meeting_id;
  -- La fin de journée de l'échéance ; une échéance passée est ignorée (mission sans date).
  v_due := case when x.due_on is not null then (x.due_on + 1)::timestamptz - interval '1 second' end;
  if v_due is not null and v_due <= now() then v_due := null; end if;
  v_mission := public.mission_create(left(x.title, 300),
    coalesce(x.description, x.title) || E'\n\nIssue de la réunion ' || m.reference || ' — ' || m.title || '.',
    null, x.priority, v_due, null,
    jsonb_build_object('meetingId', m.id, 'meetingReference', m.reference, 'meetingActionId', x.id),
    jsonb_build_array(jsonb_build_object('agentId', x.owner_agent_id, 'role', 'lead')));
  update public.meeting_actions set status = 'converted', mission_id = v_mission where id = p_id;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, mission_id, details)
  values ('user', v_user, 'meeting.action_converted', 'success', 'meeting_action', p_id, v_mission,
    jsonb_build_object('meeting', m.reference));
  return v_mission;
end;
$$;

-- -----------------------------------------------------------------------------
-- Lecture
-- -----------------------------------------------------------------------------
create function public.meetings_list(p_filter jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text := nullif(p_filter ->> 'status', '');
  v_limit integer := coalesce(nullif(p_filter ->> 'limit', '')::integer, 30);
  v_offset integer := coalesce(nullif(p_filter ->> 'offset', '')::integer, 0);
  v_q text := nullif(btrim(p_filter ->> 'q'), '');
begin
  perform private.require_human('meetings.read');
  if v_limit not between 1 and 100 or v_offset < 0 then
    raise exception 'Pagination invalide.' using errcode = '22023';
  end if;
  return (
    with f as (
      select m.* from public.meetings m
      where (v_status is null or m.status = v_status)
        and (v_q is null or m.title ilike '%' || v_q || '%' or m.reference ilike '%' || v_q || '%')
    )
    select jsonb_build_object(
      'total', (select count(*) from f),
      'counts', jsonb_build_object(
        'planned', (select count(*) from public.meetings where status = 'planned'),
        'inProgress', (select count(*) from public.meetings where status in ('in_progress', 'closing')),
        'completed', (select count(*) from public.meetings where status = 'completed'),
        'openActions', (select count(*) from public.meeting_actions where status = 'open')),
      'items', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', x.id, 'reference', x.reference, 'title', x.title, 'status', x.status,
          'scheduledAt', x.scheduled_at, 'startedAt', x.started_at, 'endedAt', x.ended_at,
          'participants', (select count(*) from public.conversation_participants cp
                           where cp.conversation_id = x.conversation_id and cp.agent_id is not null and cp.left_at is null),
          'agendaItems', (select count(*) from public.meeting_agenda_items where meeting_id = x.id),
          'openActions', (select count(*) from public.meeting_actions where meeting_id = x.id and status = 'open'),
          'busy', x.busy_job_id is not null, 'summary', x.summary)
          order by case x.status when 'in_progress' then 0 when 'closing' then 0 when 'planned' then 1 else 2 end,
                   coalesce(x.scheduled_at, x.created_at) desc), '[]'::jsonb)
        from (select * from f order by case status when 'in_progress' then 0 when 'closing' then 0 when 'planned' then 1 else 2 end,
                coalesce(scheduled_at, created_at) desc limit v_limit offset v_offset) x))
  );
end;
$$;

create function public.meeting_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  m public.meetings%rowtype;
begin
  if not private.can_read_as('meetings.read') then
    raise exception 'Droit insuffisant pour consulter les réunions.' using errcode = '42501';
  end if;
  select * into m from public.meetings where id = p_id;
  if not found then raise exception 'Réunion introuvable.' using errcode = 'P0002'; end if;
  return private.meeting_json(m);
end;
$$;

-- Fil de la discussion (pour le compte-rendu) : service ou lecteur.
create function public.meeting_transcript(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  m public.meetings%rowtype;
begin
  if not private.can_read_as('meetings.read') then
    raise exception 'Droit insuffisant pour consulter les réunions.' using errcode = '42501';
  end if;
  select * into m from public.meetings where id = p_id;
  if not found then raise exception 'Réunion introuvable.' using errcode = 'P0002'; end if;
  return jsonb_build_object('messages', (
    select coalesce(jsonb_agg(jsonb_build_object('at', x.created_at, 'sender', x.sender,
      'agentId', x.agent_id, 'content', x.content) order by x.created_at, x.id), '[]'::jsonb)
    from (select ms.id, ms.created_at, ms.sender_agent_id as agent_id, ms.content,
                 coalesce(a.display_name, 'PDG') as sender
          from public.messages ms left join public.agents a on a.id = ms.sender_agent_id
          where ms.conversation_id = m.conversation_id and ms.content is not null
          order by ms.created_at, ms.id limit 400) x));
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.meeting_create(jsonb)', 'public.meeting_update(uuid, jsonb)', 'public.meeting_cancel(uuid, text)',
    'public.meeting_start(uuid)', 'public.meeting_round(uuid, jsonb)',
    'public.meeting_item_set_status(uuid, text, text)', 'public.meeting_close(uuid)',
    'public.meeting_minutes_save(uuid, jsonb)', 'public.meeting_action_save(uuid, uuid, jsonb)',
    'public.meeting_action_set_status(uuid, text)', 'public.meeting_action_to_mission(uuid)',
    'public.meetings_list(jsonb)', 'public.meeting_get(uuid)', 'public.meeting_transcript(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
  execute 'revoke all on function public.meeting_minutes_save(uuid, jsonb) from authenticated';
end;
$$;
