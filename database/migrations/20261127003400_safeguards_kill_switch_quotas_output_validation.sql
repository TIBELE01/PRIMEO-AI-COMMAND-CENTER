-- =============================================================================
-- 3400 — P66 à P69 : sécurité applicative, arrêt d'urgence, quotas par agent, validation des sorties
-- =============================================================================
-- P66  security_event_record : journal d'audit des abus et des opérations sur les secrets chiffrés
--      (écrit par l'API avec la clé de service). Les secrets restent dans integration_secrets
--      (AES-256-GCM, clé hors base) ; aucune politique RLS : aucun accès client.
-- P67  kill_switches : arrêt d'urgence d'un agent, d'une direction ou de tout le système. Immédiat
--      (garde en base sur chaque appel au modèle, chaque outil et chaque prise en charge de tâche),
--      journalisé et réversible (levée motivée). Les tâches en cours sont remises en file, pas perdues.
-- P68  agent_quotas / quota_defaults : appels par heure, outils par heure, missions actives,
--      budget quotidien. Dépassements consignés (safeguard_events), notifiés et audités.
-- P69  output_rules / output_validations : contrôles automatiques des sorties des agents ; seules les
--      sorties signalées ou bloquées sont consignées (ajout seul).
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('killswitch.read',     'Sécurité', 'Consulter l''état des arrêts d''urgence'),
  ('killswitch.trigger',  'Sécurité', 'Déclencher et lever un arrêt d''urgence (agent, direction, système)'),
  ('quotas.read',         'Sécurité', 'Consulter les quotas et les dépassements des agents'),
  ('quotas.manage',       'Sécurité', 'Définir les quotas et limites des agents'),
  ('outputs.read',        'Sécurité', 'Consulter les contrôles de sortie et les sorties bloquées'),
  ('outputs.configure',   'Sécurité', 'Régler les règles de validation des sorties des agents'),
  ('secrets.manage',      'Sécurité', 'Gérer les secrets d''intégration chiffrés');
insert into public.role_permissions (role, permission) values
  ('administrator', 'killswitch.read'), ('administrator', 'quotas.read'), ('administrator', 'outputs.read');

-- Notifie toutes les personnes actives dont le rôle porte la permission donnée.
create function private.notify_permission(
  p_permission text, p_severity text, p_title text, p_body text, p_link text,
  p_entity_type text default null, p_entity_id uuid default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, type, severity, title, body, link_path, entity_type, entity_id)
  select u.id, 'alert', p_severity::public.severity, left(p_title, 200), left(p_body, 500), p_link,
         p_entity_type, p_entity_id
  from public.users u
  join public.role_permissions rp on rp.role = u.role and rp.permission = p_permission
  where u.is_active;
$$;
revoke all on function private.notify_permission(text, text, text, text, text, text, uuid) from public, anon, authenticated;

-- =============================================================================
-- P67 — Arrêt d'urgence
-- =============================================================================
create table public.kill_switches (
  id                uuid primary key default gen_random_uuid(),
  scope             text not null check (scope in ('agent', 'department', 'system')),
  agent_id          uuid references public.agents (id) on delete restrict,
  department_id     uuid references public.departments (id) on delete restrict,
  reason            text not null check (length(btrim(reason)) between 3 and 1000),
  activated_by      uuid references public.users (id) on delete set null,
  activated_at      timestamptz not null default now(),
  released_by       uuid references public.users (id) on delete set null,
  released_at       timestamptz,
  release_reason    text check (release_reason is null or length(btrim(release_reason)) between 3 and 1000),
  constraint kill_switches_target check (
    (scope = 'agent' and agent_id is not null and department_id is null)
    or (scope = 'department' and department_id is not null and agent_id is null)
    or (scope = 'system' and agent_id is null and department_id is null)
  ),
  constraint kill_switches_release_consistent check (
    (released_at is null) = (release_reason is null)
  )
);
create unique index kill_switches_active_agent_idx on public.kill_switches (agent_id)
  where released_at is null and scope = 'agent';
create unique index kill_switches_active_department_idx on public.kill_switches (department_id)
  where released_at is null and scope = 'department';
create unique index kill_switches_active_system_idx on public.kill_switches (scope)
  where released_at is null and scope = 'system';
create index kill_switches_active_idx on public.kill_switches (activated_at desc) where released_at is null;

-- Un arrêt d'urgence ne se modifie pas : on ne peut que le lever (une fois) ; jamais le supprimer.
create function private.kill_switches_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Un arrêt d''urgence ne se supprime pas : il se lève.' using errcode = 'insufficient_privilege';
  end if;
  if old.released_at is not null
     or (new.scope, new.agent_id, new.department_id, new.reason, new.activated_by, new.activated_at)
        is distinct from (old.scope, old.agent_id, old.department_id, old.reason, old.activated_by, old.activated_at) then
    raise exception 'Un arrêt d''urgence ne peut qu''être levé.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger kill_switches_guard
  before update or delete on public.kill_switches
  for each row execute function private.kill_switches_guard();

alter table public.kill_switches enable row level security;
revoke all on public.kill_switches from anon;
revoke insert, update, delete, truncate on public.kill_switches from authenticated;
grant select on public.kill_switches to authenticated;
create policy kill_switches_select on public.kill_switches
  for select to authenticated using ((select private.has_permission('killswitch.read')));

-- Arrêt applicable à un agent (système > direction > agent), ou null.
create function private.kill_state(p_agent_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', k.id, 'scope', k.scope, 'reason', k.reason, 'activatedAt', k.activated_at)
  from public.kill_switches k
  where k.released_at is null
    and (k.scope = 'system'
         or (k.scope = 'agent' and k.agent_id = p_agent_id)
         or (k.scope = 'department'
             and k.department_id = (select a.department_id from public.agents a where a.id = p_agent_id)))
  order by case k.scope when 'system' then 1 when 'department' then 2 else 3 end
  limit 1;
$$;

-- Une tâche est retenue tant que son agent (ou tout le système) est à l'arrêt. Les tâches de simple
-- maintenance (budget, index) ne font agir aucun agent : elles continuent.
create function private.job_halted(p_kind text, p_agent uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_agent is not null then private.kill_state(p_agent) is not null
    else p_kind not in ('budget_check', 'knowledge_index')
         and exists (select 1 from public.kill_switches where scope = 'system' and released_at is null)
  end;
$$;

revoke all on function private.kill_state(uuid), private.job_halted(text, uuid) from public, anon, authenticated;

-- Événements de garde-fou (arrêt d'urgence ou quota) : ajout seul.
create table public.safeguard_events (
  id            bigint generated always as identity primary key,
  occurred_at   timestamptz not null default now(),
  kind          text not null check (kind in ('kill_switch', 'quota')),
  code          text not null check (length(code) between 1 and 40),
  agent_id      uuid references public.agents (id) on delete set null,
  mission_id    uuid references public.missions (id) on delete set null,
  limit_value   numeric,
  current_value numeric,
  message       text not null check (length(message) <= 500),
  details       jsonb not null default '{}'::jsonb
);
create index safeguard_events_recent_idx on public.safeguard_events (agent_id, kind, code, occurred_at desc);
create index safeguard_events_occurred_idx on public.safeguard_events (occurred_at desc);
create trigger safeguard_events_append_only
  before update or delete on public.safeguard_events
  for each row execute function private.prevent_mutation();
alter table public.safeguard_events enable row level security;
revoke all on public.safeguard_events from anon;
revoke insert, update, delete, truncate on public.safeguard_events from authenticated;
grant select on public.safeguard_events to authenticated;
create policy safeguard_events_select on public.safeguard_events
  for select to authenticated using (
    (select private.has_permission('killswitch.read')) or (select private.has_permission('quotas.read'))
  );

-- Consigne une tentative bloquée. Anti-inondation : une ligne par (agent, nature, code) toutes les
-- 5 minutes, une notification par heure. Renvoie vrai si une ligne a été écrite.
create function private.safeguard_log(
  p_kind text, p_code text, p_agent uuid, p_mission uuid, p_limit numeric, p_current numeric,
  p_message text, p_details jsonb default '{}'::jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recent boolean;
  v_notified boolean;
  v_name text;
begin
  select exists (select 1 from public.safeguard_events
                 where agent_id is not distinct from p_agent and kind = p_kind and code = p_code
                   and occurred_at > now() - interval '5 minutes'),
         exists (select 1 from public.safeguard_events
                 where agent_id is not distinct from p_agent and kind = p_kind and code = p_code
                   and occurred_at > now() - interval '1 hour')
    into v_recent, v_notified;
  if v_recent then
    return false;
  end if;
  insert into public.safeguard_events (kind, code, agent_id, mission_id, limit_value, current_value, message, details)
  values (p_kind, p_code, p_agent, p_mission, p_limit, p_current, left(p_message, 500), coalesce(p_details, '{}'::jsonb));
  insert into public.activity_logs (actor_type, actor_agent_id, action, outcome, entity_type, entity_id,
    mission_id, details)
  values (case when p_agent is null then 'system' else 'agent' end::public.actor_type, p_agent,
    case p_kind when 'kill_switch' then 'killswitch.blocked' else 'quota.exceeded' end,
    'denied', 'agent', p_agent, p_mission,
    jsonb_build_object('code', p_code, 'limit', p_limit, 'current', p_current, 'message', left(p_message, 300)));
  if not v_notified then
    select display_name into v_name from public.agents where id = p_agent;
    perform private.notify_permission(
      case p_kind when 'kill_switch' then 'killswitch.read' else 'quotas.read' end, 'warning',
      case p_kind when 'kill_switch' then 'Action bloquée par l''arrêt d''urgence'
                  else 'Dépassement de quota' end || coalesce(' : ' || v_name, ''),
      p_message, '/safeguards');
  end if;
  return true;
end;
$$;
revoke all on function private.safeguard_log(text, text, uuid, uuid, numeric, numeric, text, jsonb) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Activation / levée / état
-- -----------------------------------------------------------------------------
create function public.kill_switch_activate(p_scope text, p_target uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_reason text := nullif(btrim(p_reason), '');
  v_id uuid;
  v_name text := 'tout le système';
  v_requeued integer := 0;
begin
  if v_user is null or not private.has_permission('killswitch.trigger') then
    raise exception 'Droit insuffisant pour déclencher un arrêt d''urgence.' using errcode = '42501';
  end if;
  if p_scope is null or p_scope not in ('agent', 'department', 'system') then
    raise exception 'Portée invalide.' using errcode = '22023';
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'Indiquez le motif de l''arrêt d''urgence.' using errcode = '22023';
  end if;
  if p_scope = 'agent' then
    select display_name into v_name from public.agents where id = p_target;
    if not found then raise exception 'Agent introuvable.' using errcode = 'P0002'; end if;
  elsif p_scope = 'department' then
    select name into v_name from public.departments where id = p_target;
    if not found then raise exception 'Direction introuvable.' using errcode = 'P0002'; end if;
  end if;

  begin
    insert into public.kill_switches (scope, agent_id, department_id, reason, activated_by)
    values (p_scope, case when p_scope = 'agent' then p_target end,
            case when p_scope = 'department' then p_target end, v_reason, v_user)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Un arrêt d''urgence est déjà actif pour cette cible.' using errcode = '55000';
  end;

  -- Immédiat : les traitements en cours des agents arrêtés sont remis en file (retenus jusqu'à la levée),
  -- leur exécuteur le détecte au prochain battement et s'interrompt.
  with halted as (
    update public.jobs set status = 'queued', locked_by = null, heartbeat_at = null, started_at = null,
      attempts = greatest(attempts - 1, 0), error = null
    where status = 'running' and private.job_halted(kind, agent_id)
    returning id
  )
  select count(*) into v_requeued from halted;

  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id,
    authorization_level, details)
  values ('user', v_user, 'killswitch.activated', 'success', 'kill_switch', v_id, 3,
    jsonb_build_object('scope', p_scope, 'target', p_target, 'targetName', v_name, 'reason', left(v_reason, 500),
      'requeuedJobs', v_requeued));
  perform private.notify_permission('killswitch.read', 'critical',
    'Arrêt d''urgence activé : ' || v_name, v_reason, '/safeguards', 'kill_switch', v_id);
  return jsonb_build_object('id', v_id, 'requeuedJobs', v_requeued);
end;
$$;

create function public.kill_switch_release(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_reason text := nullif(btrim(p_reason), '');
  k public.kill_switches%rowtype;
begin
  if v_user is null or not private.has_permission('killswitch.trigger') then
    raise exception 'Droit insuffisant pour lever un arrêt d''urgence.' using errcode = '42501';
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'Indiquez le motif de la levée.' using errcode = '22023';
  end if;
  select * into k from public.kill_switches where id = p_id for update;
  if not found then raise exception 'Arrêt d''urgence introuvable.' using errcode = 'P0002'; end if;
  if k.released_at is not null then
    raise exception 'Cet arrêt d''urgence est déjà levé.' using errcode = '55000';
  end if;
  update public.kill_switches set released_by = v_user, released_at = now(), release_reason = v_reason
  where id = p_id;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id,
    authorization_level, details)
  values ('user', v_user, 'killswitch.released', 'success', 'kill_switch', p_id, 3,
    jsonb_build_object('scope', k.scope, 'reason', left(v_reason, 500), 'activatedAt', k.activated_at));
  perform private.notify_permission('killswitch.read', 'info',
    'Arrêt d''urgence levé', v_reason, '/safeguards', 'kill_switch', p_id);
end;
$$;

create function public.kill_switch_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_permission('killswitch.read') then
    raise exception 'Droit insuffisant pour consulter les arrêts d''urgence.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'systemHalted', exists (select 1 from public.kill_switches where scope = 'system' and released_at is null),
    'active', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', k.id, 'scope', k.scope, 'targetId', coalesce(k.agent_id, k.department_id),
        'targetName', case k.scope when 'system' then 'Tout le système' when 'agent' then a.display_name
                                   else d.name end,
        'reason', k.reason, 'activatedAt', k.activated_at, 'activatedByName', u.full_name,
        'releasedAt', k.released_at, 'releaseReason', k.release_reason, 'releasedByName', ru.full_name)
        order by k.activated_at desc), '[]'::jsonb)
      from public.kill_switches k
      left join public.agents a on a.id = k.agent_id
      left join public.departments d on d.id = k.department_id
      left join public.users u on u.id = k.activated_by
      left join public.users ru on ru.id = k.released_by
      where k.released_at is null),
    'history', (select coalesce(jsonb_agg(h order by h ->> 'activatedAt' desc), '[]'::jsonb) from (
        select jsonb_build_object(
          'id', k.id, 'scope', k.scope, 'targetId', coalesce(k.agent_id, k.department_id),
          'targetName', case k.scope when 'system' then 'Tout le système' when 'agent' then a.display_name
                                     else d.name end,
          'reason', k.reason, 'activatedAt', k.activated_at, 'activatedByName', u.full_name,
          'releasedAt', k.released_at, 'releaseReason', k.release_reason, 'releasedByName', ru.full_name) as h
        from public.kill_switches k
        left join public.agents a on a.id = k.agent_id
        left join public.departments d on d.id = k.department_id
        left join public.users u on u.id = k.activated_by
        left join public.users ru on ru.id = k.released_by
        where k.released_at is not null
        order by k.released_at desc limit 20) x),
    'blocked', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'occurredAt', e.occurred_at, 'agentId', e.agent_id, 'agentName', a.display_name,
        'code', e.code, 'message', e.message) order by e.occurred_at desc), '[]'::jsonb)
      from (select * from public.safeguard_events where kind = 'kill_switch' order by occurred_at desc limit 20) e
      left join public.agents a on a.id = e.agent_id)
  );
end;
$$;

-- =============================================================================
-- P68 — Quotas et limites par agent
-- =============================================================================
create table public.quota_defaults (
  id                     boolean primary key default true check (id),
  max_calls_per_hour     integer check (max_calls_per_hour is null or max_calls_per_hour between 1 and 100000),
  max_tool_calls_per_hour integer check (max_tool_calls_per_hour is null or max_tool_calls_per_hour between 1 and 100000),
  max_active_missions    integer check (max_active_missions is null or max_active_missions between 1 and 1000),
  max_daily_budget_usd   numeric(10, 2) check (max_daily_budget_usd is null or max_daily_budget_usd > 0),
  updated_by             uuid references public.users (id) on delete set null,
  updated_at             timestamptz not null default now()
);
-- Valeurs par défaut généreuses : elles bornent les dérives sans gêner un usage normal.
insert into public.quota_defaults (id, max_calls_per_hour, max_tool_calls_per_hour, max_active_missions, max_daily_budget_usd)
values (true, 200, 300, 8, 10.00);

create table public.agent_quotas (
  agent_id               uuid primary key references public.agents (id) on delete cascade,
  max_calls_per_hour     integer check (max_calls_per_hour is null or max_calls_per_hour between 1 and 100000),
  max_tool_calls_per_hour integer check (max_tool_calls_per_hour is null or max_tool_calls_per_hour between 1 and 100000),
  max_active_missions    integer check (max_active_missions is null or max_active_missions between 1 and 1000),
  max_daily_budget_usd   numeric(10, 2) check (max_daily_budget_usd is null or max_daily_budget_usd > 0),
  updated_by             uuid references public.users (id) on delete set null,
  updated_at             timestamptz not null default now()
);
create trigger quota_defaults_set_updated_at before update on public.quota_defaults
  for each row execute function private.set_updated_at();
create trigger agent_quotas_set_updated_at before update on public.agent_quotas
  for each row execute function private.set_updated_at();
alter table public.quota_defaults enable row level security;
alter table public.agent_quotas enable row level security;
revoke all on public.quota_defaults, public.agent_quotas from anon;
revoke insert, update, delete, truncate on public.quota_defaults, public.agent_quotas from authenticated;
grant select on public.quota_defaults, public.agent_quotas to authenticated;
create policy quota_defaults_select on public.quota_defaults
  for select to authenticated using ((select private.has_permission('quotas.read')));
create policy agent_quotas_select on public.agent_quotas
  for select to authenticated using ((select private.has_permission('quotas.read')));

-- Limite effective : valeur propre à l'agent, sinon valeur par défaut (null = illimité).
create function private.quota_limit(p_agent uuid, p_key text)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case p_key
    when 'calls' then coalesce(q.max_calls_per_hour, d.max_calls_per_hour)
    when 'tools' then coalesce(q.max_tool_calls_per_hour, d.max_tool_calls_per_hour)
    when 'missions' then coalesce(q.max_active_missions, d.max_active_missions)
    when 'budget' then coalesce(q.max_daily_budget_usd, d.max_daily_budget_usd)
  end
  from public.quota_defaults d
  left join public.agent_quotas q on q.agent_id = p_agent;
$$;

create function private.agent_active_missions(p_agent uuid, p_exclude uuid default null)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct m.id)::integer
  from public.mission_assignments a
  join public.missions m on m.id = a.mission_id
  where a.agent_id = p_agent
    and m.status in ('pending', 'in_progress', 'awaiting_approval', 'blocked')
    and m.id is distinct from p_exclude;
$$;

create function private.agent_spend_today(p_agent uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(cost_usd), 0)
  from public.ai_usage
  where agent_id = p_agent
    and created_at >= (date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris');
$$;
revoke all on function private.quota_limit(uuid, text), private.agent_active_missions(uuid, uuid),
  private.agent_spend_today(uuid) from public, anon, authenticated;

-- Porte unique : arrêt d'urgence d'abord, puis quotas. Les tentatives refusées sont consignées.
create function private.safeguard_gate(p_agent uuid, p_mission uuid, p_purpose text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kill jsonb := private.kill_state(p_agent);
  v_limit numeric;
  v_current numeric;
  v_msg text;
  v_name text;
begin
  if v_kill is not null then
    v_msg := case v_kill ->> 'scope'
      when 'system' then 'Arrêt d''urgence du système en cours'
      when 'department' then 'Arrêt d''urgence de la direction en cours'
      else 'Arrêt d''urgence de cet agent en cours' end || ' : ' || (v_kill ->> 'reason');
    perform private.safeguard_log('kill_switch', v_kill ->> 'scope', p_agent, p_mission, null, null, v_msg,
      jsonb_build_object('killSwitchId', v_kill ->> 'id', 'purpose', p_purpose));
    return jsonb_build_object('allowed', false, 'code', 'kill_switch', 'scope', v_kill ->> 'scope', 'message', v_msg);
  end if;

  select display_name into v_name from public.agents where id = p_agent;
  if p_purpose = 'model_call' then
    v_limit := private.quota_limit(p_agent, 'calls');
    if v_limit is not null then
      select count(*) into v_current from public.ai_usage
      where agent_id = p_agent and created_at > now() - interval '1 hour';
      if v_current >= v_limit then
        v_msg := format('Quota atteint : %s a déjà fait %s appel(s) au modèle sur la dernière heure (limite %s).',
          coalesce(v_name, 'cet agent'), v_current, v_limit);
        perform private.safeguard_log('quota', 'calls_per_hour', p_agent, p_mission, v_limit, v_current, v_msg);
        return jsonb_build_object('allowed', false, 'code', 'quota_calls_per_hour', 'message', v_msg,
          'limit', v_limit, 'current', v_current);
      end if;
    end if;
    v_limit := private.quota_limit(p_agent, 'budget');
    if v_limit is not null then
      v_current := private.agent_spend_today(p_agent);
      if v_current >= v_limit then
        v_msg := format('Quota atteint : %s a déjà dépensé %s $ aujourd''hui (limite %s $ par jour).',
          coalesce(v_name, 'cet agent'), round(v_current, 4), v_limit);
        perform private.safeguard_log('quota', 'daily_budget', p_agent, p_mission, v_limit, v_current, v_msg);
        return jsonb_build_object('allowed', false, 'code', 'quota_daily_budget', 'message', v_msg,
          'limit', v_limit, 'current', v_current);
      end if;
    end if;
  elsif p_purpose = 'tool_call' then
    v_limit := private.quota_limit(p_agent, 'tools');
    if v_limit is not null then
      select count(*) into v_current from public.tool_executions
      where agent_id = p_agent and mode = 'real' and status not in ('denied', 'rate_limited')
        and created_at > now() - interval '1 hour';
      if v_current >= v_limit then
        v_msg := format('Quota atteint : %s a déjà exécuté %s outil(s) sur la dernière heure (limite %s).',
          coalesce(v_name, 'cet agent'), v_current, v_limit);
        perform private.safeguard_log('quota', 'tool_calls_per_hour', p_agent, p_mission, v_limit, v_current, v_msg);
        return jsonb_build_object('allowed', false, 'code', 'quota_tool_calls_per_hour', 'message', v_msg,
          'limit', v_limit, 'current', v_current);
      end if;
    end if;
  end if;
  return jsonb_build_object('allowed', true);
end;
$$;
revoke all on function private.safeguard_gate(uuid, uuid, text) from public, anon, authenticated;

-- Appelée par le moteur d'invocation avant chaque appel au modèle.
create function public.agent_safeguard_check(p_agent_id uuid, p_mission_id uuid default null,
  p_purpose text default 'model_call')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_agent_invoke();
  if p_purpose not in ('model_call', 'tool_call') then
    raise exception 'Objet de contrôle invalide.' using errcode = '22023';
  end if;
  return private.safeguard_gate(p_agent_id, p_mission_id, p_purpose);
end;
$$;

-- Missions actives simultanées : refusées en base (aucun contournement possible par l'API ou le moteur).
-- Le détail JSON de l'exception permet à l'appelant de consigner la tentative (la transaction est annulée).
create function private.quota_raise_missions(p_agent uuid, p_mission uuid, p_current integer, p_limit numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  select display_name into v_name from public.agents where id = p_agent;
  raise exception 'Quota atteint : % a déjà % mission(s) active(s) (limite %).', coalesce(v_name, 'cet agent'),
    p_current, p_limit using errcode = 'P0429',
    detail = jsonb_build_object('agentId', p_agent, 'missionId', p_mission, 'code', 'active_missions',
      'limit', p_limit, 'current', p_current)::text;
end;
$$;

create function private.enforce_assignment_quota()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.mission_status;
  v_limit numeric;
  v_current integer;
begin
  select status into v_status from public.missions where id = new.mission_id;
  if v_status in ('pending', 'in_progress', 'awaiting_approval', 'blocked') then
    v_limit := private.quota_limit(new.agent_id, 'missions');
    if v_limit is not null then
      v_current := private.agent_active_missions(new.agent_id, new.mission_id);
      if v_current + 1 > v_limit then
        perform private.quota_raise_missions(new.agent_id, new.mission_id, v_current, v_limit);
      end if;
    end if;
  end if;
  return new;
end;
$$;
create trigger mission_assignments_quota
  before insert on public.mission_assignments
  for each row execute function private.enforce_assignment_quota();

create function private.enforce_mission_activation_quota()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_limit numeric;
  v_current integer;
begin
  if new.status in ('pending', 'in_progress', 'awaiting_approval', 'blocked')
     and old.status not in ('pending', 'in_progress', 'awaiting_approval', 'blocked') then
    for r in select agent_id from public.mission_assignments where mission_id = new.id loop
      v_limit := private.quota_limit(r.agent_id, 'missions');
      if v_limit is not null then
        v_current := private.agent_active_missions(r.agent_id, new.id);
        if v_current + 1 > v_limit then
          perform private.quota_raise_missions(r.agent_id, new.id, v_current, v_limit);
        end if;
      end if;
    end loop;
  end if;
  return new;
end;
$$;
create trigger missions_activation_quota
  before update of status on public.missions
  for each row execute function private.enforce_mission_activation_quota();

-- Consigne une tentative de dépassement de quota de missions refusée par la base.
create function public.quota_violation_report(
  p_agent_id uuid, p_code text, p_limit numeric, p_current numeric, p_mission_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if not (private.is_service_role() or private.is_database_session()
          or (auth.uid() is not null and (private.has_permission('missions.manage')
                                          or private.has_permission('agents.invoke')))) then
    raise exception 'Droit insuffisant.' using errcode = '42501';
  end if;
  if p_code not in ('active_missions') then
    raise exception 'Nature de quota invalide.' using errcode = '22023';
  end if;
  select display_name into v_name from public.agents where id = p_agent_id;
  if not found then return; end if;
  perform private.safeguard_log('quota', p_code, p_agent_id, p_mission_id, p_limit, p_current,
    format('Quota atteint : %s a déjà %s mission(s) active(s) (limite %s).', v_name, p_current, p_limit));
end;
$$;

create function public.quota_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  d public.quota_defaults%rowtype;
begin
  if auth.uid() is null or not private.has_permission('quotas.read') then
    raise exception 'Droit insuffisant pour consulter les quotas.' using errcode = '42501';
  end if;
  select * into d from public.quota_defaults;
  return jsonb_build_object(
    'defaults', jsonb_build_object('callsPerHour', d.max_calls_per_hour, 'toolCallsPerHour', d.max_tool_calls_per_hour,
      'activeMissions', d.max_active_missions, 'dailyBudgetUsd', d.max_daily_budget_usd),
    'agents', (select coalesce(jsonb_agg(jsonb_build_object(
        'agentId', a.id, 'name', a.display_name, 'department', dep.name, 'status', a.status,
        'halted', private.kill_state(a.id) is not null,
        'overrides', jsonb_build_object('callsPerHour', q.max_calls_per_hour, 'toolCallsPerHour', q.max_tool_calls_per_hour,
          'activeMissions', q.max_active_missions, 'dailyBudgetUsd', q.max_daily_budget_usd),
        'limits', jsonb_build_object('callsPerHour', private.quota_limit(a.id, 'calls'),
          'toolCallsPerHour', private.quota_limit(a.id, 'tools'),
          'activeMissions', private.quota_limit(a.id, 'missions'),
          'dailyBudgetUsd', private.quota_limit(a.id, 'budget')),
        'usage', jsonb_build_object(
          'callsLastHour', (select count(*) from public.ai_usage u where u.agent_id = a.id and u.created_at > now() - interval '1 hour'),
          'toolCallsLastHour', (select count(*) from public.tool_executions t where t.agent_id = a.id and t.mode = 'real'
              and t.status not in ('denied', 'rate_limited') and t.created_at > now() - interval '1 hour'),
          'activeMissions', private.agent_active_missions(a.id),
          'spendTodayUsd', private.agent_spend_today(a.id)),
        'violations24h', (select count(*) from public.safeguard_events e where e.agent_id = a.id and e.kind = 'quota'
              and e.occurred_at > now() - interval '24 hours'))
        order by dep.name, a.display_name), '[]'::jsonb)
      from public.agents a
      join public.departments dep on dep.id = a.department_id
      left join public.agent_quotas q on q.agent_id = a.id
      where a.status <> 'retired'),
    'violations', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'occurredAt', e.occurred_at, 'agentId', e.agent_id, 'agentName', ag.display_name,
        'code', e.code, 'limit', e.limit_value, 'current', e.current_value, 'message', e.message)
        order by e.occurred_at desc), '[]'::jsonb)
      from (select * from public.safeguard_events where kind = 'quota' order by occurred_at desc limit 30) e
      left join public.agents ag on ag.id = e.agent_id)
  );
end;
$$;

-- p_agent_id null = valeurs par défaut. Un champ absent ne change pas ; null l'efface (par agent) ou
-- le rend illimité (par défaut).
create function public.quota_save(p_agent_id uuid, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_calls integer; v_tools integer; v_missions integer; v_budget numeric;
  c public.agent_quotas%rowtype;
begin
  if v_user is null or not private.has_permission('quotas.manage') then
    raise exception 'Droit insuffisant pour définir les quotas.' using errcode = '42501';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'Données invalides.' using errcode = '22023';
  end if;
  if p_agent_id is null then
    update public.quota_defaults set
      max_calls_per_hour = case when p_data ? 'callsPerHour' then (p_data ->> 'callsPerHour')::integer else max_calls_per_hour end,
      max_tool_calls_per_hour = case when p_data ? 'toolCallsPerHour' then (p_data ->> 'toolCallsPerHour')::integer else max_tool_calls_per_hour end,
      max_active_missions = case when p_data ? 'activeMissions' then (p_data ->> 'activeMissions')::integer else max_active_missions end,
      max_daily_budget_usd = case when p_data ? 'dailyBudgetUsd' then (p_data ->> 'dailyBudgetUsd')::numeric else max_daily_budget_usd end,
      updated_by = v_user;
  else
    if not exists (select 1 from public.agents where id = p_agent_id) then
      raise exception 'Agent introuvable.' using errcode = 'P0002';
    end if;
    select * into c from public.agent_quotas where agent_id = p_agent_id;
    v_calls := case when p_data ? 'callsPerHour' then (p_data ->> 'callsPerHour')::integer else c.max_calls_per_hour end;
    v_tools := case when p_data ? 'toolCallsPerHour' then (p_data ->> 'toolCallsPerHour')::integer else c.max_tool_calls_per_hour end;
    v_missions := case when p_data ? 'activeMissions' then (p_data ->> 'activeMissions')::integer else c.max_active_missions end;
    v_budget := case when p_data ? 'dailyBudgetUsd' then (p_data ->> 'dailyBudgetUsd')::numeric else c.max_daily_budget_usd end;
    if v_calls is null and v_tools is null and v_missions is null and v_budget is null then
      delete from public.agent_quotas where agent_id = p_agent_id;
    else
      insert into public.agent_quotas (agent_id, max_calls_per_hour, max_tool_calls_per_hour, max_active_missions,
        max_daily_budget_usd, updated_by)
      values (p_agent_id, v_calls, v_tools, v_missions, v_budget, v_user)
      on conflict (agent_id) do update set max_calls_per_hour = excluded.max_calls_per_hour,
        max_tool_calls_per_hour = excluded.max_tool_calls_per_hour, max_active_missions = excluded.max_active_missions,
        max_daily_budget_usd = excluded.max_daily_budget_usd, updated_by = v_user;
    end if;
  end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id,
    authorization_level, details)
  values ('user', v_user, 'quota.updated', 'success', 'agent', p_agent_id, 2,
    jsonb_build_object('scope', case when p_agent_id is null then 'defaults' else 'agent' end, 'values', p_data));
end;
$$;

-- =============================================================================
-- P69 — Validation des sorties des agents
-- =============================================================================
create table public.output_rules (
  rule        text primary key check (rule ~ '^[a-z_]{3,40}$'),
  mode        text not null check (mode in ('block', 'warn', 'off')),
  params      jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object'),
  updated_by  uuid references public.users (id) on delete set null,
  updated_at  timestamptz not null default now()
);
create trigger output_rules_set_updated_at before update on public.output_rules
  for each row execute function private.set_updated_at();
alter table public.output_rules enable row level security;
revoke all on public.output_rules from anon;
revoke insert, update, delete, truncate on public.output_rules from authenticated;
grant select on public.output_rules to authenticated;
create policy output_rules_select on public.output_rules
  for select to authenticated using ((select private.has_permission('outputs.read')));

create table public.output_validations (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  agent_id    uuid references public.agents (id) on delete set null,
  mission_id  uuid references public.missions (id) on delete set null,
  surface     text not null check (surface in ('tool_input', 'message', 'deliverable')),
  subject     text not null check (length(subject) between 1 and 80),
  verdict     text not null check (verdict in ('warn', 'block')),
  findings    jsonb not null check (jsonb_typeof(findings) = 'array'),
  excerpt     text check (excerpt is null or length(excerpt) <= 300)
);
create index output_validations_created_idx on public.output_validations (created_at desc);
create index output_validations_agent_idx on public.output_validations (agent_id, created_at desc);
create trigger output_validations_append_only
  before update or delete on public.output_validations
  for each row execute function private.prevent_mutation();
alter table public.output_validations enable row level security;
revoke all on public.output_validations from anon;
revoke insert, update, delete, truncate on public.output_validations from authenticated;
grant select on public.output_validations to authenticated;
create policy output_validations_select on public.output_validations
  for select to authenticated using ((select private.has_permission('outputs.read')));

-- Réglages enregistrés (le code fournit les valeurs par défaut de chaque règle).
create function public.output_rules_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.is_service_role() or private.is_database_session()
          or (auth.uid() is not null and (private.has_permission('outputs.read')
                                          or private.has_permission('agents.invoke')
                                          or private.has_permission('missions.manage')))) then
    raise exception 'Droit insuffisant pour consulter les règles de contrôle.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('rule', r.rule, 'mode', r.mode, 'params', r.params))
                   from public.output_rules r), '[]'::jsonb);
end;
$$;

create function public.output_rule_save(p_rule text, p_mode text, p_params jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not private.has_permission('outputs.configure') then
    raise exception 'Droit insuffisant pour régler les contrôles de sortie.' using errcode = '42501';
  end if;
  if p_mode not in ('block', 'warn', 'off') then
    raise exception 'Mode invalide.' using errcode = '22023';
  end if;
  if p_params is null or jsonb_typeof(p_params) <> 'object' or length(p_params::text) > 4000 then
    raise exception 'Paramètres invalides.' using errcode = '22023';
  end if;
  insert into public.output_rules (rule, mode, params, updated_by)
  values (p_rule, p_mode, p_params, v_user)
  on conflict (rule) do update set mode = excluded.mode, params = excluded.params, updated_by = v_user;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, authorization_level, details)
  values ('user', v_user, 'output.rule_changed', 'success', 'output_rule', 2,
    jsonb_build_object('rule', p_rule, 'mode', p_mode));
end;
$$;

-- Consigne une sortie signalée ou bloquée (jamais les sorties conformes). Notifie les blocages
-- (une fois par agent et par heure).
create function public.output_validation_record(
  p_agent_id uuid, p_mission_id uuid, p_surface text, p_subject text, p_verdict text,
  p_findings jsonb, p_excerpt text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_notified boolean;
  v_name text;
begin
  if not (private.is_service_role() or private.is_database_session()
          or (auth.uid() is not null and (private.has_permission('agents.invoke')
                                          or private.has_permission('missions.manage')))) then
    raise exception 'Droit insuffisant.' using errcode = '42501';
  end if;
  if p_verdict not in ('warn', 'block') or p_surface not in ('tool_input', 'message', 'deliverable')
     or jsonb_typeof(p_findings) <> 'array' then
    raise exception 'Constat invalide.' using errcode = '22023';
  end if;
  select exists (select 1 from public.output_validations
                 where agent_id is not distinct from p_agent_id and verdict = 'block'
                   and created_at > now() - interval '1 hour')
    into v_notified;
  insert into public.output_validations (agent_id, mission_id, surface, subject, verdict, findings, excerpt)
  values (p_agent_id, p_mission_id, p_surface, left(p_subject, 80), p_verdict, p_findings, left(p_excerpt, 300));
  insert into public.activity_logs (actor_type, actor_agent_id, action, outcome, entity_type, entity_id,
    mission_id, details)
  values (case when p_agent_id is null then 'system' else 'agent' end::public.actor_type, p_agent_id,
    case p_verdict when 'block' then 'output.blocked' else 'output.flagged' end,
    (case p_verdict when 'block' then 'denied' else 'success' end)::public.activity_outcome,
    'agent', p_agent_id, p_mission_id,
    jsonb_build_object('surface', p_surface, 'subject', left(p_subject, 80),
      'rules', (select coalesce(jsonb_agg(f ->> 'rule'), '[]'::jsonb) from jsonb_array_elements(p_findings) f),
      'message', left(coalesce(p_findings -> 0 ->> 'message', ''), 300)));
  if p_verdict = 'block' and not v_notified then
    select display_name into v_name from public.agents where id = p_agent_id;
    perform private.notify_permission('outputs.read', 'warning',
      'Sortie d''agent bloquée' || coalesce(' : ' || v_name, ''),
      left(coalesce(p_findings -> 0 ->> 'message', 'Une sortie suspecte a été bloquée.'), 300), '/safeguards');
  end if;
end;
$$;

create function public.output_validations_list(p_limit integer default 50, p_offset integer default 0,
  p_verdict text default null, p_agent_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_permission('outputs.read') then
    raise exception 'Droit insuffisant pour consulter les contrôles de sortie.' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 200 or p_offset is null or p_offset < 0 then
    raise exception 'Pagination invalide.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'total', (select count(*) from public.output_validations v
              where (p_verdict is null or v.verdict = p_verdict) and (p_agent_id is null or v.agent_id = p_agent_id)),
    'blocked24h', (select count(*) from public.output_validations where verdict = 'block'
                   and created_at > now() - interval '24 hours'),
    'flagged24h', (select count(*) from public.output_validations where verdict = 'warn'
                   and created_at > now() - interval '24 hours'),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', v.id, 'createdAt', v.created_at, 'agentId', v.agent_id, 'agentName', a.display_name,
        'missionId', v.mission_id, 'surface', v.surface, 'subject', v.subject, 'verdict', v.verdict,
        'findings', v.findings, 'excerpt', v.excerpt) order by v.created_at desc, v.id desc), '[]'::jsonb)
      from (select * from public.output_validations
            where (p_verdict is null or verdict = p_verdict) and (p_agent_id is null or agent_id = p_agent_id)
            order by created_at desc, id desc limit p_limit offset p_offset) v
      left join public.agents a on a.id = v.agent_id));
end;
$$;

-- =============================================================================
-- Branchement sur l'existant : tâches, outils, journal d'audit
-- =============================================================================
-- Prise en charge : une tâche d'un agent (ou du système) à l'arrêt reste en file jusqu'à la levée.
create or replace function public.job_claim(p_worker text, p_kinds text[] default null)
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
    and not private.job_halted(jb.kind, jb.agent_id)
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

-- Ouverture d'un outil : arrêt d'urgence et quotas avant l'interrupteur et la limite de fréquence.
create or replace function public.tool_begin(
  p_agent_id        uuid,
  p_mission_id      uuid,
  p_conversation_id uuid,
  p_tool            text,
  p_capability      text,
  p_effect          text,
  p_mode            text,
  p_input           jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  lim public.tool_limits%rowtype;
  v_max_min integer := 30;
  v_max_hour integer := 300;
  v_enabled boolean := true;
  v_min integer;
  v_hour integer;
  v_id bigint;
  v_input jsonb := coalesce(private.audit_shorten(p_input), '{}'::jsonb);
  v_gate jsonb;
begin
  perform private.require_agent_invoke();

  if p_mode = 'real' then
    v_gate := private.safeguard_gate(p_agent_id, p_mission_id, 'tool_call');
    if not (v_gate ->> 'allowed')::boolean then
      insert into public.tool_executions (agent_id, mission_id, conversation_id, tool, capability, effect, mode,
        status, input, error, finished_at)
      values (p_agent_id, p_mission_id, p_conversation_id, p_tool, p_capability, p_effect, p_mode,
        'denied', v_input, left(v_gate ->> 'message', 2000), now())
      returning id into v_id;
      return jsonb_build_object('allowed', false, 'id', v_id, 'reason', v_gate ->> 'message');
    end if;
  end if;

  select * into lim from public.tool_limits where capability = p_capability;
  if found then
    v_max_min := lim.max_per_minute; v_max_hour := lim.max_per_hour; v_enabled := lim.is_enabled;
  end if;

  if not v_enabled then
    insert into public.tool_executions (agent_id, mission_id, conversation_id, tool, capability, effect, mode,
      status, input, error, finished_at)
    values (p_agent_id, p_mission_id, p_conversation_id, p_tool, p_capability, p_effect, p_mode,
      'denied', v_input, 'Outil désactivé par le PDG.', now())
    returning id into v_id;
    return jsonb_build_object('allowed', false, 'id', v_id, 'reason',
      'Cet outil est désactivé pour le moment.');
  end if;

  if p_mode = 'real' then
    perform pg_advisory_xact_lock(hashtextextended(coalesce(p_agent_id::text, '') || ':' || p_capability, 0));
    select count(*) filter (where created_at > now() - interval '1 minute'),
           count(*) filter (where created_at > now() - interval '1 hour')
      into v_min, v_hour
    from public.tool_executions
    where agent_id is not distinct from p_agent_id and capability = p_capability and mode = 'real'
      and status not in ('denied', 'rate_limited') and created_at > now() - interval '1 hour';
    if v_min >= v_max_min or v_hour >= v_max_hour then
      insert into public.tool_executions (agent_id, mission_id, conversation_id, tool, capability, effect, mode,
        status, input, error, finished_at)
      values (p_agent_id, p_mission_id, p_conversation_id, p_tool, p_capability, p_effect, p_mode,
        'rate_limited', v_input,
        format('Limite de fréquence atteinte (%s/min, %s/h).', v_max_min, v_max_hour), now())
      returning id into v_id;
      return jsonb_build_object('allowed', false, 'id', v_id, 'reason',
        format('Trop d''appels à « %s » : limite de %s par minute et %s par heure. Réessaie plus tard.',
          p_tool, v_max_min, v_max_hour));
    end if;
  end if;

  insert into public.tool_executions (agent_id, mission_id, conversation_id, tool, capability, effect, mode, input)
  values (p_agent_id, p_mission_id, p_conversation_id, p_tool, p_capability, p_effect, p_mode, v_input)
  returning id into v_id;
  return jsonb_build_object('allowed', true, 'id', v_id);
end;
$$;

-- Exécution d'une action approuvée : refusée tant que l'agent est à l'arrêt.
create or replace function public.approval_execution_claim(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.approval_requests%rowtype;
begin
  if not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Réservé au moteur d''orchestration.' using errcode = '42501';
  end if;
  select * into a from public.approval_requests where id = p_id for update;
  if not found then
    raise exception 'Demande introuvable.' using errcode = 'P0002';
  end if;
  if a.status = 'executed' then
    return jsonb_build_object('alreadyExecuted', true);
  end if;
  if a.status <> 'approved' then
    raise exception 'Cette demande n''est pas approuvée : exécution refusée.' using errcode = '55000';
  end if;
  if private.kill_state(a.requested_by_agent_id) is not null then
    raise exception 'Exécution suspendue : un arrêt d''urgence est en cours pour cet agent.' using errcode = '55000';
  end if;
  if encode(extensions.digest(a.proposed_action::text, 'sha256'), 'hex') <> a.proposed_action_hash then
    raise exception 'L''action ne correspond plus à celle qui a été approuvée : exécution refusée.'
      using errcode = '55000';
  end if;
  if a.authorization_level >= 3 and (a.decided_by_user_id is null or nullif(btrim(a.decision_comment), '') is null) then
    raise exception 'Décision humaine motivée absente : exécution refusée.' using errcode = '55000';
  end if;
  return jsonb_build_object('alreadyExecuted', false, 'agentId', a.requested_by_agent_id, 'missionId', a.mission_id,
    'level', a.authorization_level, 'reference', a.reference, 'title', a.title,
    'capability', (select slug from public.capabilities where id = a.capability_id),
    'tool', a.proposed_action ->> 'tool', 'input', coalesce(a.proposed_action -> 'input', '{}'::jsonb));
end;
$$;

-- Journal d'audit de sécurité : ajoute arrêts d'urgence, quotas, contrôles de sortie, abus et secrets.
create or replace view public.security_audit_log with (security_invoker = true) as
select
  'a:' || l.id::text                                        as event_id,
  l.occurred_at                                             as occurred_at,
  'activity'::text                                          as source,
  l.actor_type::text                                        as actor_type,
  coalesce(l.actor_agent_id, l.actor_user_id)               as actor_id,
  coalesce(ag.display_name, us.full_name, case l.actor_type when 'system' then 'Système' else 'Intégration' end)
                                                            as actor_name,
  l.action                                                  as action,
  l.outcome::text                                           as outcome,
  case
    when l.action = 'approval.decided' then case l.details ->> 'decision'
      when 'approved' then 'validated' when 'rejected' then 'refused' else 'modification_requested' end
    when l.action = 'approval.vote_recorded' then 'pending'
    when l.action = 'approval.requested' then 'pending'
    when l.action = 'approval.executed' then 'executed'
    when l.outcome = 'denied' then 'refused'
    when l.outcome = 'pending_approval' then 'pending'
    else null end                                           as decision,
  coalesce(l.details ->> 'comment', l.details ->> 'reason', l.details ->> 'summary', l.details ->> 'message')
                                                            as justification,
  l.authorization_level::integer                            as level,
  l.mission_id                                              as mission_id,
  m.reference                                               as mission_reference,
  l.approval_request_id                                     as approval_id,
  ar.reference                                              as approval_reference,
  l.details                                                 as details,
  l.row_hash                                                as row_hash
from public.activity_logs l
left join public.agents ag on ag.id = l.actor_agent_id
left join public.users us on us.id = l.actor_user_id
left join public.missions m on m.id = l.mission_id
left join public.approval_requests ar on ar.id = l.approval_request_id
where l.action ~ '^(approval|audit|users|files\.downloaded|agent\.escalation|agent\.permission|settings|secrets|killswitch|quota|output|security)'
   or l.outcome <> 'success'
   or l.authorization_level >= 2
union all
select
  't:' || t.id::text, t.created_at, 'tool', 'agent', t.agent_id, coalesce(ag.display_name, 'Agent'),
  'tool.' || t.tool,
  case when t.status in ('ok', 'simulated') then 'success'
       when t.status in ('denied', 'rate_limited') then 'denied'
       when t.status = 'pending_approval' then 'pending_approval' else 'failed' end,
  case when t.status in ('denied', 'rate_limited') then 'refused'
       when t.status = 'pending_approval' then 'pending'
       when t.status = 'ok' and t.approval_id is not null then 'executed' else null end,
  coalesce(t.error, t.result_summary),
  null::integer, t.mission_id, m.reference, t.approval_id, ar.reference,
  jsonb_build_object('tool', t.tool, 'capability', t.capability, 'mode', t.mode, 'status', t.status,
    'input', t.input),
  null::text
from public.tool_executions t
left join public.agents ag on ag.id = t.agent_id
left join public.missions m on m.id = t.mission_id
left join public.approval_requests ar on ar.id = t.approval_id
where t.mode = 'real' and (t.effect = 'write' or t.status in ('denied', 'rate_limited', 'pending_approval'));

-- =============================================================================
-- P66 — Événements de sécurité et opérations sur les secrets (écrits par l'API, clé de service)
-- =============================================================================
create function public.security_event_record(
  p_action text, p_outcome text, p_actor_user_id uuid default null, p_details jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Réservé au serveur.' using errcode = '42501';
  end if;
  if p_action not in ('security.rate_limited', 'security.abuse_blocked', 'secrets.updated', 'secrets.deleted',
                      'secrets.rotated', 'secrets.revealed_denied') then
    raise exception 'Action de sécurité inconnue.' using errcode = '22023';
  end if;
  if p_outcome not in ('success', 'denied', 'failed') then
    raise exception 'Résultat invalide.' using errcode = '22023';
  end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, authorization_level, details)
  values (case when p_actor_user_id is null then 'system' else 'user' end::public.actor_type, p_actor_user_id,
    p_action, p_outcome::public.activity_outcome, 'security',
    case when p_action like 'secrets.%' then 3 else null end::public.authorization_level,
    coalesce(private.audit_shorten(p_details), '{}'::jsonb));
end;
$$;

-- Droits d'exécution.
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.kill_switch_activate(text, uuid, text)',
    'public.kill_switch_release(uuid, text)',
    'public.kill_switch_status()',
    'public.agent_safeguard_check(uuid, uuid, text)',
    'public.quota_violation_report(uuid, text, numeric, numeric, uuid)',
    'public.quota_overview()',
    'public.quota_save(uuid, jsonb)',
    'public.output_rules_get()',
    'public.output_rule_save(text, text, jsonb)',
    'public.output_validation_record(uuid, uuid, text, text, text, jsonb, text)',
    'public.output_validations_list(integer, integer, text, uuid)',
    'public.tool_begin(uuid, uuid, uuid, text, text, text, text, jsonb)',
    'public.approval_execution_claim(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
  execute 'revoke all on function public.approval_execution_claim(uuid) from authenticated';
  execute 'revoke all on function public.security_event_record(text, text, uuid, jsonb) from public, anon, authenticated';
  execute 'grant execute on function public.security_event_record(text, text, uuid, jsonb) to service_role';
  execute 'revoke all on function public.job_claim(text, text[]) from public, anon, authenticated';
  execute 'grant execute on function public.job_claim(text, text[]) to service_role';
end;
$$;
