-- =============================================================================
-- P75 — Centre d'alertes
-- =============================================================================
-- Les agents (et la plateforme) remontent anomalies, événements importants, dérives et risques.
-- Le PDG voit les alertes actives, les QUALIFIE (confirmée, faux positif, à surveiller), les TRAITE
-- (en cours, résolue, classée) ou les ESCALADE (gravité critique, directeur désigné, mission
-- d'urgence). Tout est historisé (alert_events, ajout seul).
--
-- Sources :
--   - un agent, via l'outil `raise_alert` (fonction agent_alert_raise, limitée à 10 alertes/heure) ;
--   - la plateforme : traitement en échec, dépassement de quota, arrêt d'urgence rencontré,
--     sortie bloquée (déclencheurs), seuils d'indicateurs (alert_raise_system, appelée par le worker).
-- Une même cause n'ouvre qu'UNE alerte active (clé de déduplication) : les répétitions incrémentent
-- le compteur d'occurrences.
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('alerts.read',   'Alertes', 'Consulter le centre d''alertes et son historique'),
  ('alerts.manage', 'Alertes', 'Qualifier, traiter et escalader les alertes');
insert into public.role_permissions (role, permission) values ('administrator', 'alerts.read');

create sequence public.alert_reference_seq;

create table public.alerts (
  id                    uuid primary key default gen_random_uuid(),
  reference             text not null unique
                          default 'AL-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.alert_reference_seq')::text, 6, '0'),
  severity              public.severity not null,
  category              text not null check (category in ('anomaly', 'event', 'drift', 'risk')),
  title                 text not null check (length(btrim(title)) between 3 and 200),
  description           text check (description is null or length(description) <= 4000),
  source_type           text not null check (source_type in ('agent', 'system', 'indicator', 'safeguard', 'job', 'output')),
  agent_id              uuid references public.agents (id) on delete set null,
  mission_id            uuid references public.missions (id) on delete set null,
  dedupe_key            text not null check (length(dedupe_key) between 1 and 200),
  link_path             text check (link_path is null or link_path like '/%'),
  details               jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  occurrences           integer not null default 1 check (occurrences >= 1),
  first_seen_at         timestamptz not null default now(),
  last_seen_at          timestamptz not null default now(),
  status                text not null default 'open'
                          check (status in ('open', 'qualified', 'in_progress', 'escalated', 'resolved', 'dismissed')),
  qualification         text check (qualification in ('confirmed', 'false_positive', 'to_watch')),
  assigned_agent_id     uuid references public.agents (id) on delete set null,
  escalation_mission_id uuid references public.missions (id) on delete set null,
  escalated_at          timestamptz,
  resolved_at           timestamptz,
  resolved_by           uuid references public.users (id) on delete set null,
  resolution_note       text check (resolution_note is null or length(resolution_note) <= 2000),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint alerts_closed_consistent check ((status in ('resolved', 'dismissed')) = (resolved_at is not null))
);
-- Une seule alerte ACTIVE par cause.
create unique index alerts_active_dedupe_idx on public.alerts (dedupe_key)
  where status not in ('resolved', 'dismissed');
create index alerts_active_idx on public.alerts (severity, last_seen_at desc)
  where status not in ('resolved', 'dismissed');
create index alerts_last_seen_idx on public.alerts (last_seen_at desc);
create index alerts_agent_idx on public.alerts (agent_id) where agent_id is not null;
create index alerts_mission_idx on public.alerts (mission_id) where mission_id is not null;
create index alerts_assigned_agent_idx on public.alerts (assigned_agent_id) where assigned_agent_id is not null;
create index alerts_escalation_mission_idx on public.alerts (escalation_mission_id) where escalation_mission_id is not null;
create index alerts_resolved_by_idx on public.alerts (resolved_by) where resolved_by is not null;
create trigger alerts_set_updated_at before update on public.alerts
  for each row execute function private.set_updated_at();

create table public.alert_events (
  id           bigint generated always as identity primary key,
  alert_id     uuid not null references public.alerts (id) on delete restrict,
  occurred_at  timestamptz not null default now(),
  event_type   text not null check (event_type in
                 ('raised', 'occurrence', 'qualified', 'status_changed', 'assigned', 'commented', 'escalated', 'reopened')),
  actor_type   public.actor_type not null,
  actor_user_id  uuid references public.users (id) on delete set null,
  actor_agent_id uuid references public.agents (id) on delete set null,
  from_status  text,
  to_status    text,
  note         text check (note is null or length(note) <= 2000),
  details      jsonb not null default '{}'::jsonb
);
create index alert_events_alert_idx on public.alert_events (alert_id, occurred_at);
create index alert_events_user_idx on public.alert_events (actor_user_id) where actor_user_id is not null;
create index alert_events_agent_idx on public.alert_events (actor_agent_id) where actor_agent_id is not null;
create trigger alert_events_append_only before update or delete on public.alert_events
  for each row execute function private.prevent_mutation();

alter table public.alerts enable row level security;
alter table public.alert_events enable row level security;
revoke all on public.alerts, public.alert_events from anon;
revoke insert, update, delete, truncate on public.alerts, public.alert_events from authenticated;
grant select on public.alerts, public.alert_events to authenticated;
create policy alerts_select on public.alerts
  for select to authenticated using ((select private.has_permission('alerts.read')));
create policy alert_events_select on public.alert_events
  for select to authenticated using ((select private.has_permission('alerts.read')));

-- -----------------------------------------------------------------------------
-- Notification d'un type donné, à tous les dirigeants actifs qui ont la permission
-- -----------------------------------------------------------------------------
create function private.notify_permission_typed(
  p_permission text, p_type text, p_severity text, p_title text, p_body text, p_link text,
  p_entity_type text default null, p_entity_id uuid default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, type, severity, title, body, link_path, entity_type, entity_id)
  select u.id, p_type::public.notification_type, p_severity::public.severity, left(p_title, 200),
         left(p_body, 500), p_link, p_entity_type, p_entity_id
  from public.users u
  join public.role_permissions rp on rp.role = u.role and rp.permission = p_permission
  where u.is_active;
$$;
revoke all on function private.notify_permission_typed(text, text, text, text, text, text, text, uuid)
  from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Cœur : ouvrir une alerte, ou ajouter une occurrence à l'alerte active de même cause
-- -----------------------------------------------------------------------------
create function private.alert_event(
  p_alert uuid, p_type text, p_actor_type text, p_user uuid, p_agent uuid, p_from text, p_to text,
  p_note text, p_details jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.alert_events (alert_id, event_type, actor_type, actor_user_id, actor_agent_id,
    from_status, to_status, note, details)
  values (p_alert, p_type, p_actor_type::public.actor_type, p_user, p_agent, p_from, p_to,
    left(p_note, 2000), coalesce(p_details, '{}'::jsonb));
$$;
revoke all on function private.alert_event(uuid, text, text, uuid, uuid, text, text, text, jsonb)
  from public, anon, authenticated;

create function private.alert_raise(
  p_severity text, p_category text, p_title text, p_description text, p_source text,
  p_agent uuid, p_mission uuid, p_dedupe text, p_link text, p_details jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.alerts%rowtype;
  v_actor text := case when p_source = 'agent' then 'agent' else 'system' end;
  v_new_severity public.severity;
begin
  perform pg_advisory_xact_lock(hashtextextended('alert:' || p_dedupe, 0));
  select * into a from public.alerts
  where dedupe_key = p_dedupe and status not in ('resolved', 'dismissed');
  if found then
    v_new_severity := greatest(a.severity, p_severity::public.severity);
    update public.alerts set occurrences = occurrences + 1, last_seen_at = now(), severity = v_new_severity,
      description = coalesce(p_description, description)
    where id = a.id;
    -- Une occurrence tracée au plus toutes les 5 minutes (évite de noyer l'historique).
    if not exists (select 1 from public.alert_events e
                   where e.alert_id = a.id and e.occurred_at > now() - interval '5 minutes') then
      perform private.alert_event(a.id, 'occurrence', v_actor, null, p_agent, a.status, a.status,
        'Nouvelle occurrence.', coalesce(p_details, '{}'::jsonb));
    end if;
    if v_new_severity > a.severity and v_new_severity >= 'warning' then
      perform private.notify_permission('alerts.read', v_new_severity::text,
        'Alerte aggravée : ' || a.title, coalesce(p_description, a.description, ''),
        '/alerts?id=' || a.id, 'alert', a.id);
    end if;
    return jsonb_build_object('id', a.id, 'reference', a.reference, 'created', false);
  end if;

  insert into public.alerts (severity, category, title, description, source_type, agent_id, mission_id,
    dedupe_key, link_path, details)
  values (p_severity::public.severity, p_category, btrim(p_title), nullif(btrim(p_description), ''),
    p_source, p_agent, p_mission, p_dedupe, p_link, coalesce(p_details, '{}'::jsonb))
  returning * into a;
  perform private.alert_event(a.id, 'raised', v_actor, null, p_agent, null, 'open', p_description,
    coalesce(p_details, '{}'::jsonb));
  insert into public.activity_logs (actor_type, actor_agent_id, action, outcome, entity_type, entity_id,
    mission_id, details)
  values (case when p_agent is null then 'system' else 'agent' end::public.actor_type, p_agent,
    'alert.raised', 'success', 'alert', a.id, p_mission,
    jsonb_build_object('reference', a.reference, 'severity', p_severity, 'category', p_category,
      'source', p_source, 'title', left(a.title, 200)));
  if p_severity in ('warning', 'critical') then
    perform private.notify_permission('alerts.read', p_severity,
      'Alerte ' || a.reference || ' : ' || a.title, coalesce(p_description, ''),
      '/alerts?id=' || a.id, 'alert', a.id);
  end if;
  return jsonb_build_object('id', a.id, 'reference', a.reference, 'created', true);
end;
$$;
revoke all on function private.alert_raise(text, text, text, text, text, uuid, uuid, text, text, jsonb)
  from public, anon, authenticated;

-- Remontée par un agent (outil `raise_alert`) : au plus 10 nouvelles alertes par agent et par heure.
create function public.agent_alert_raise(
  p_agent_id uuid, p_severity text, p_category text, p_title text, p_description text,
  p_mission_id uuid default null, p_dedupe_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_result jsonb;
begin
  perform private.require_agent_invoke();
  if p_severity not in ('info', 'warning', 'critical') then
    raise exception 'Gravité invalide.' using errcode = '22023';
  end if;
  if p_category not in ('anomaly', 'event', 'drift', 'risk') then
    raise exception 'Catégorie invalide.' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_title, ''))) < 3 or length(p_title) > 200 then
    raise exception 'Le titre de l''alerte doit faire de 3 à 200 caractères.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.agents where id = p_agent_id) then
    raise exception 'Agent introuvable.' using errcode = 'P0002';
  end if;
  v_key := coalesce(nullif(btrim(p_dedupe_key), ''),
    md5(lower(btrim(p_title)) || ':' || p_category));
  v_key := 'agent:' || p_agent_id || ':' || left(v_key, 120);
  if not exists (select 1 from public.alerts where dedupe_key = v_key and status not in ('resolved', 'dismissed'))
     and (select count(*) from public.alert_events e join public.alerts al on al.id = e.alert_id
          where e.event_type = 'raised' and e.actor_agent_id = p_agent_id
            and e.occurred_at > now() - interval '1 hour') >= 10 then
    raise exception 'Trop d''alertes remontées par cet agent sur la dernière heure (10 au plus).'
      using errcode = 'P0429';
  end if;
  v_result := private.alert_raise(p_severity, p_category, p_title, p_description, 'agent', p_agent_id,
    p_mission_id, v_key,
    case when p_mission_id is not null then '/missions/' || p_mission_id end, '{}'::jsonb);
  return v_result;
end;
$$;

-- Remontée par la plateforme (worker, tâches planifiées) : service ou session base de données.
create function public.alert_raise_system(
  p_source text, p_severity text, p_category text, p_title text, p_description text,
  p_dedupe_key text, p_link text default null, p_agent_id uuid default null, p_mission_id uuid default null,
  p_details jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Réservé à la plateforme.' using errcode = '42501';
  end if;
  if p_source not in ('system', 'indicator', 'safeguard', 'job', 'output') then
    raise exception 'Source invalide.' using errcode = '22023';
  end if;
  if p_severity not in ('info', 'warning', 'critical') or p_category not in ('anomaly', 'event', 'drift', 'risk') then
    raise exception 'Gravité ou catégorie invalide.' using errcode = '22023';
  end if;
  return private.alert_raise(p_severity, p_category, p_title, p_description, p_source, p_agent_id,
    p_mission_id, left(p_dedupe_key, 200), p_link, p_details);
end;
$$;

-- -----------------------------------------------------------------------------
-- Alertes déclenchées par la plateforme elle-même (déclencheurs, jamais bloquants)
-- -----------------------------------------------------------------------------
create function private.alert_from_safeguard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform private.alert_raise(
      case when new.kind = 'kill_switch' then 'warning' else 'warning' end,
      case when new.kind = 'kill_switch' then 'event' else 'drift' end,
      case when new.kind = 'kill_switch' then 'Action d''un agent bloquée par l''arrêt d''urgence'
           else 'Quota d''un agent atteint' end,
      new.message, 'safeguard', new.agent_id, new.mission_id,
      'safeguard:' || new.kind || ':' || new.code || ':' || coalesce(new.agent_id::text, '-'),
      '/safeguards', jsonb_build_object('code', new.code, 'limit', new.limit_value, 'current', new.current_value));
  exception when others then
    raise warning 'alert_from_safeguard : %', sqlerrm;
  end;
  return null;
end;
$$;
create trigger safeguard_events_alert after insert on public.safeguard_events
  for each row execute function private.alert_from_safeguard();

create function private.alert_from_output_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.verdict = 'block' then
    begin
      perform private.alert_raise('warning', 'risk', 'Sortie d''agent bloquée par le contrôle',
        coalesce(new.findings -> 0 ->> 'message', 'Une sortie suspecte a été bloquée.'), 'output',
        new.agent_id, new.mission_id,
        'output:' || coalesce(new.agent_id::text, '-') || ':' || coalesce(new.findings -> 0 ->> 'rule', 'rule'),
        '/safeguards', jsonb_build_object('surface', new.surface, 'subject', new.subject));
    exception when others then
      raise warning 'alert_from_output_block : %', sqlerrm;
    end;
  end if;
  return null;
end;
$$;
create trigger output_validations_alert after insert on public.output_validations
  for each row execute function private.alert_from_output_block();

create function private.alert_from_job_failure()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'failed' and old.status is distinct from 'failed' then
    begin
      perform private.alert_raise('warning', 'anomaly', 'Traitement en échec : ' || left(new.title, 150),
        left(coalesce(new.error, 'Échec sans message.'), 1000), 'job', new.agent_id, new.mission_id,
        'job:' || new.kind || ':' || coalesce(new.agent_id::text, '-'),
        '/operations/' || new.id, jsonb_build_object('kind', new.kind, 'attempts', new.attempts));
    exception when others then
      raise warning 'alert_from_job_failure : %', sqlerrm;
    end;
  end if;
  return null;
end;
$$;
create trigger jobs_failure_alert after update of status on public.jobs
  for each row execute function private.alert_from_job_failure();

-- -----------------------------------------------------------------------------
-- Lecture
-- -----------------------------------------------------------------------------
create function private.require_alerts(p_permission text)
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
    raise exception 'Droit insuffisant pour cette opération sur les alertes.' using errcode = '42501';
  end if;
  return v_user;
end;
$$;
revoke all on function private.require_alerts(text) from public, anon, authenticated;

create function private.alert_json(a public.alerts)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', a.id, 'reference', a.reference, 'severity', a.severity, 'category', a.category,
    'title', a.title, 'description', a.description, 'sourceType', a.source_type,
    'agentId', a.agent_id, 'agentName', (select display_name from public.agents where id = a.agent_id),
    'missionId', a.mission_id,
    'missionReference', (select reference from public.missions where id = a.mission_id),
    'status', a.status, 'qualification', a.qualification,
    'assignedAgentId', a.assigned_agent_id,
    'assignedAgentName', (select display_name from public.agents where id = a.assigned_agent_id),
    'escalationMissionId', a.escalation_mission_id,
    'escalationMissionReference', (select reference from public.missions where id = a.escalation_mission_id),
    'escalatedAt', a.escalated_at, 'linkPath', a.link_path, 'occurrences', a.occurrences,
    'firstSeenAt', a.first_seen_at, 'lastSeenAt', a.last_seen_at,
    'resolvedAt', a.resolved_at, 'resolutionNote', a.resolution_note, 'details', a.details);
$$;
revoke all on function private.alert_json(public.alerts) from public, anon, authenticated;

-- p_filter : {scope: active|closed|all, severity, category, status, agentId, sourceType, q, limit, offset}
create function public.alerts_list(p_filter jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope text := coalesce(nullif(p_filter ->> 'scope', ''), 'active');
  v_limit integer := coalesce(nullif(p_filter ->> 'limit', '')::integer, 50);
  v_offset integer := coalesce(nullif(p_filter ->> 'offset', '')::integer, 0);
  v_q text := nullif(btrim(p_filter ->> 'q'), '');
begin
  perform private.require_alerts('alerts.read');
  if v_scope not in ('active', 'closed', 'all') then
    raise exception 'Périmètre invalide.' using errcode = '22023';
  end if;
  if v_limit not between 1 and 200 or v_offset < 0 then
    raise exception 'Pagination invalide.' using errcode = '22023';
  end if;
  return (
    with f as (
      select a.* from public.alerts a
      where (v_scope = 'all'
             or (v_scope = 'active' and a.status not in ('resolved', 'dismissed'))
             or (v_scope = 'closed' and a.status in ('resolved', 'dismissed')))
        and (nullif(p_filter ->> 'severity', '') is null or a.severity::text = p_filter ->> 'severity')
        and (nullif(p_filter ->> 'category', '') is null or a.category = p_filter ->> 'category')
        and (nullif(p_filter ->> 'status', '') is null or a.status = p_filter ->> 'status')
        and (nullif(p_filter ->> 'sourceType', '') is null or a.source_type = p_filter ->> 'sourceType')
        and (nullif(p_filter ->> 'agentId', '') is null or a.agent_id = (p_filter ->> 'agentId')::uuid)
        and (v_q is null or a.title ilike '%' || v_q || '%' or a.description ilike '%' || v_q || '%'
             or a.reference ilike '%' || v_q || '%')
    )
    select jsonb_build_object(
      'total', (select count(*) from f),
      'counts', jsonb_build_object(
        'active', (select count(*) from public.alerts where status not in ('resolved', 'dismissed')),
        'critical', (select count(*) from public.alerts where status not in ('resolved', 'dismissed') and severity = 'critical'),
        'warning', (select count(*) from public.alerts where status not in ('resolved', 'dismissed') and severity = 'warning'),
        'info', (select count(*) from public.alerts where status not in ('resolved', 'dismissed') and severity = 'info'),
        'escalated', (select count(*) from public.alerts where status = 'escalated'),
        'unqualified', (select count(*) from public.alerts where status = 'open'),
        'closed24h', (select count(*) from public.alerts where resolved_at > now() - interval '24 hours')),
      'items', (select coalesce(jsonb_agg(private.alert_json(x) order by
                  case x.status when 'escalated' then 0 else 1 end, x.severity desc, x.last_seen_at desc), '[]'::jsonb)
                from (select * from f order by
                        case status when 'escalated' then 0 else 1 end, severity desc, last_seen_at desc
                      limit v_limit offset v_offset) x))
  );
end;
$$;

create function public.alert_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  a public.alerts%rowtype;
begin
  perform private.require_alerts('alerts.read');
  select * into a from public.alerts where id = p_id;
  if not found then
    raise exception 'Alerte introuvable.' using errcode = 'P0002';
  end if;
  return private.alert_json(a) || jsonb_build_object('events', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'occurredAt', e.occurred_at, 'type', e.event_type, 'actorType', e.actor_type,
      'actorName', coalesce(ag.display_name, u.full_name, case e.actor_type when 'system' then 'Plateforme' end),
      'fromStatus', e.from_status, 'toStatus', e.to_status, 'note', e.note) order by e.occurred_at, e.id), '[]'::jsonb)
    from public.alert_events e
    left join public.agents ag on ag.id = e.actor_agent_id
    left join public.users u on u.id = e.actor_user_id
    where e.alert_id = a.id));
end;
$$;

-- -----------------------------------------------------------------------------
-- Traitement par le PDG
-- -----------------------------------------------------------------------------
create function public.alert_qualify(p_id uuid, p_qualification text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_alerts('alerts.manage');
  a public.alerts%rowtype;
  v_note text := nullif(btrim(p_note), '');
  v_to text;
begin
  if p_qualification not in ('confirmed', 'false_positive', 'to_watch') then
    raise exception 'Qualification invalide.' using errcode = '22023';
  end if;
  select * into a from public.alerts where id = p_id for update;
  if not found then raise exception 'Alerte introuvable.' using errcode = 'P0002'; end if;
  if a.status in ('resolved', 'dismissed') then
    raise exception 'Cette alerte est close : rouvrez-la d''abord.' using errcode = '55000';
  end if;
  if p_qualification = 'false_positive' and (v_note is null or length(v_note) < 3) then
    raise exception 'Expliquez pourquoi c''est un faux positif.' using errcode = '22023';
  end if;
  v_to := case when p_qualification = 'false_positive' then 'dismissed'
               when a.status = 'open' then 'qualified' else a.status end;
  update public.alerts set qualification = p_qualification, status = v_to,
    resolved_at = case when v_to = 'dismissed' then now() end,
    resolved_by = case when v_to = 'dismissed' then v_user end,
    resolution_note = case when v_to = 'dismissed' then left(v_note, 2000) else resolution_note end
  where id = p_id;
  perform private.alert_event(p_id, 'qualified', 'user', v_user, null, a.status, v_to, v_note,
    jsonb_build_object('qualification', p_qualification));
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'alert.qualified', 'success', 'alert', p_id,
    jsonb_build_object('reference', a.reference, 'qualification', p_qualification, 'note', left(v_note, 300)));
end;
$$;

-- Changement d'état : en cours (avec ou sans directeur chargé), résolue, classée, ou réouverture.
create function public.alert_set_status(
  p_id uuid, p_status text, p_note text default null, p_assignee uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_alerts('alerts.manage');
  a public.alerts%rowtype;
  v_note text := nullif(btrim(p_note), '');
  v_closing boolean := p_status in ('resolved', 'dismissed');
begin
  if p_status not in ('open', 'in_progress', 'resolved', 'dismissed') then
    raise exception 'État invalide.' using errcode = '22023';
  end if;
  select * into a from public.alerts where id = p_id for update;
  if not found then raise exception 'Alerte introuvable.' using errcode = 'P0002'; end if;
  if v_closing and (v_note is null or length(v_note) < 3) then
    raise exception 'Indiquez comment l''alerte a été traitée.' using errcode = '22023';
  end if;
  if p_status = 'open' and a.status not in ('resolved', 'dismissed') then
    raise exception 'Seule une alerte close peut être rouverte.' using errcode = '55000';
  end if;
  if p_status <> 'open' and a.status in ('resolved', 'dismissed') then
    raise exception 'Cette alerte est close : rouvrez-la d''abord.' using errcode = '55000';
  end if;
  if p_assignee is not null and not exists (select 1 from public.agents where id = p_assignee and status = 'active') then
    raise exception 'Directeur introuvable ou inactif.' using errcode = 'P0002';
  end if;
  begin
    update public.alerts set status = p_status,
      assigned_agent_id = coalesce(p_assignee, assigned_agent_id),
      resolved_at = case when v_closing then now() end,
      resolved_by = case when v_closing then v_user end,
      resolution_note = case when v_closing then left(v_note, 2000) when p_status = 'open' then null else resolution_note end,
      -- Rouverte : l'alerte redevient active, une nouvelle cause identique ne doit pas être en doublon.
      last_seen_at = case when p_status = 'open' then now() else last_seen_at end
    where id = p_id;
  exception when unique_violation then
    raise exception 'Une alerte active existe déjà pour cette cause : traitez-la plutôt.' using errcode = '55000';
  end;
  perform private.alert_event(p_id, case when p_status = 'open' then 'reopened' else 'status_changed' end,
    'user', v_user, null, a.status, p_status, v_note);
  if p_assignee is not null then
    perform private.alert_event(p_id, 'assigned', 'user', v_user, p_assignee, a.status, p_status,
      'Confiée à ' || (select display_name from public.agents where id = p_assignee));
  end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'alert.' || case when p_status = 'open' then 'reopened' else 'status_changed' end,
    'success', 'alert', p_id,
    jsonb_build_object('reference', a.reference, 'from', a.status, 'to', p_status, 'note', left(v_note, 300)));
end;
$$;

create function public.alert_comment(p_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_alerts('alerts.manage');
  v_note text := nullif(btrim(p_note), '');
  a public.alerts%rowtype;
begin
  if v_note is null then raise exception 'Le commentaire est vide.' using errcode = '22023'; end if;
  select * into a from public.alerts where id = p_id;
  if not found then raise exception 'Alerte introuvable.' using errcode = 'P0002'; end if;
  perform private.alert_event(p_id, 'commented', 'user', v_user, null, a.status, a.status, v_note);
end;
$$;

-- Escalade : gravité critique, alerte « escaladée », directeur désigné et, au choix, mission d'urgence.
-- p_data : {note, targetAgentId?, createMission?}
create function public.alert_escalate(p_id uuid, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_alerts('alerts.manage');
  a public.alerts%rowtype;
  v_note text := nullif(btrim(p_data ->> 'note'), '');
  v_target uuid := nullif(p_data ->> 'targetAgentId', '')::uuid;
  v_create boolean := coalesce((p_data ->> 'createMission')::boolean, false);
  v_mission uuid;
begin
  select * into a from public.alerts where id = p_id for update;
  if not found then raise exception 'Alerte introuvable.' using errcode = 'P0002'; end if;
  if a.status in ('resolved', 'dismissed') then
    raise exception 'Cette alerte est close : rouvrez-la d''abord.' using errcode = '55000';
  end if;
  if v_note is null or length(v_note) < 3 then
    raise exception 'Indiquez le motif de l''escalade.' using errcode = '22023';
  end if;
  if v_create and v_target is null then
    raise exception 'Choisissez le directeur qui prend la mission d''urgence.' using errcode = '22023';
  end if;
  if v_target is not null and not exists (select 1 from public.agents where id = v_target and status = 'active') then
    raise exception 'Directeur introuvable ou inactif.' using errcode = 'P0002';
  end if;
  if v_create then
    v_mission := public.mission_create(
      left('Traiter l''alerte ' || a.reference || ' : ' || a.title, 300),
      coalesce(a.description, a.title) || E'\n\nEscalade du PDG : ' || v_note,
      'Lever l''alerte ' || a.reference || ' et rendre compte au PDG.',
      'critical', null, 'Note de traitement de l''alerte',
      jsonb_build_object('alertId', a.id, 'alertReference', a.reference),
      jsonb_build_array(jsonb_build_object('agentId', v_target, 'role', 'lead')));
  end if;
  update public.alerts set status = 'escalated', severity = 'critical', escalated_at = now(),
    assigned_agent_id = coalesce(v_target, assigned_agent_id),
    escalation_mission_id = coalesce(v_mission, escalation_mission_id)
  where id = p_id;
  perform private.alert_event(p_id, 'escalated', 'user', v_user, v_target, a.status, 'escalated', v_note,
    jsonb_build_object('missionId', v_mission));
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, mission_id,
    authorization_level, details)
  values ('user', v_user, 'alert.escalated', 'success', 'alert', p_id, v_mission, 2,
    jsonb_build_object('reference', a.reference, 'targetAgentId', v_target, 'missionId', v_mission,
      'note', left(v_note, 300)));
  perform private.notify_permission('alerts.read', 'critical',
    'Alerte escaladée : ' || a.title, v_note, '/alerts?id=' || a.id, 'alert', a.id);
  return jsonb_build_object('missionId', v_mission);
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.agent_alert_raise(uuid, text, text, text, text, uuid, text)',
    'public.alert_raise_system(text, text, text, text, text, text, text, uuid, uuid, jsonb)',
    'public.alerts_list(jsonb)',
    'public.alert_get(uuid)',
    'public.alert_qualify(uuid, text, text)',
    'public.alert_set_status(uuid, text, text, uuid)',
    'public.alert_comment(uuid, text)',
    'public.alert_escalate(uuid, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
  execute 'revoke all on function public.alert_raise_system(text, text, text, text, text, text, text, uuid, uuid, jsonb) from authenticated';
end;
$$;

-- Capacité d'agent : remonter une alerte.
insert into public.capabilities (slug, name, description, category, default_authorization_level) values
  ('alerts.raise', 'Remonter une alerte',
   'Signaler au PDG une anomalie, un événement important, une dérive ou un risque (centre d''alertes).',
   'Communication', 1)
on conflict (slug) do nothing;
insert into public.tool_limits (capability, max_per_minute, max_per_hour) values ('alerts.raise', 3, 10)
on conflict (capability) do nothing;

-- Les directeurs en place peuvent remonter des alertes dès maintenant (niveau 1, sans validation) ;
-- le PDG peut retirer ou ajuster ce droit agent par agent. Sans dirigeant actif, rien n'est accordé.
insert into public.agent_permissions (agent_id, capability_id, authorization_level, granted_by_user_id)
select a.id, c.id, 1, boss.id
from public.agents a
cross join public.capabilities c
cross join lateral (
  select u.id from public.users u where u.role = 'executive' and u.is_active order by u.created_at limit 1
) boss
where c.slug = 'alerts.raise' and a.status in ('active', 'paused')
on conflict do nothing;
