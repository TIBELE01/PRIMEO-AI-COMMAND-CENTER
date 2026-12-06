-- =============================================================================
-- 3200 — P56 à P60 : exécution sécurisée des outils, escalade, mémoire longue durée (RAG),
--        coordination multi-agents, coûts IA
-- =============================================================================
-- P56  tool_limits / tool_executions : limite de fréquence, journal infalsifiable de chaque appel d'outil
--      (réel ou simulé), interrupteur par outil.
-- P57  agent_raise_blocker / approval_decide : un agent signale un blocage, le PDG tranche, la mission reprend.
-- P58  knowledge_* : index vectoriel (pgvector) + plein texte français des conversations, missions,
--      décisions, documents et mémoires ; recherche hybride par agent.
-- P59  mission_exchanges : échanges structurés, bornés et journalisés entre le coordinateur (lead) et
--      les contributeurs d'une mission.
-- P60  ai_model_prices / coût estimé à chaque appel / budget mensuel / vue de suivi.
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('approvals.read',   'Gouvernance', 'Consulter les demandes de validation et les escalades des agents'),
  ('approvals.decide', 'Gouvernance', 'Trancher une demande de validation ou une escalade'),
  ('costs.read',       'Opérations',  'Consulter la consommation et le budget d''IA');
insert into public.role_permissions (role, permission) values
  ('administrator', 'approvals.read'), ('administrator', 'costs.read');

-- Outils et capacités ajoutés
insert into public.capabilities (slug, name, description, category, default_authorization_level) values
  ('escalation.raise', 'Signaler un blocage',
   'Signaler une situation ambiguë, incertaine ou hors périmètre et demander une intervention humaine.',
   'Gouvernance', 1),
  ('knowledge.search', 'Consulter la mémoire longue durée',
   'Rechercher dans les conversations, missions, décisions et documents passés.', 'Mémoire', 1),
  ('agents.coordinate', 'Coordonner une mission',
   'Échanger de façon structurée avec le coordinateur et les contributeurs d''une mission.', 'Collaboration', 1)
on conflict (slug) do nothing;

-- Tous les agents actifs reçoivent ces trois capacités (autonomie 1 : lecture / signalement sans risque).
insert into public.agent_permissions (agent_id, capability_id, authorization_level, granted_by_user_id)
select a.id, c.id, 1, u.id
from public.agents a
cross join public.capabilities c
cross join lateral (
  select id from public.users where role = 'executive' and is_active order by created_at limit 1
) u
where a.status = 'active'
  and c.slug in ('escalation.raise', 'knowledge.search', 'agents.coordinate')
  and not exists (
    select 1 from public.agent_permissions p
    where p.agent_id = a.id and p.capability_id = c.id and p.revoked_at is null
  );

-- =============================================================================
-- P56 — Exécution sécurisée des outils
-- =============================================================================
create table public.tool_limits (
  capability        text primary key,
  is_enabled        boolean not null default true,
  max_per_minute    integer not null check (max_per_minute between 1 and 600),
  max_per_hour      integer not null check (max_per_hour between 1 and 10000),
  updated_at        timestamptz not null default now(),
  constraint tool_limits_minute_le_hour check (max_per_minute <= max_per_hour)
);
create trigger tool_limits_set_updated_at
  before update on public.tool_limits
  for each row execute function private.set_updated_at();

insert into public.tool_limits (capability, max_per_minute, max_per_hour) values
  ('database.query', 60, 600), ('files.read', 30, 300), ('tasks.create', 5, 30),
  ('memory.save', 20, 200), ('decisions.propose', 5, 30), ('agents.consult', 10, 100),
  ('notifications.send', 5, 30), ('reports.generate', 3, 20), ('http.fetch', 10, 100),
  ('escalation.raise', 3, 12), ('knowledge.search', 20, 200), ('agents.coordinate', 20, 120);

create table public.tool_executions (
  id               bigint generated always as identity primary key,
  agent_id         uuid references public.agents (id) on delete set null,
  mission_id       uuid references public.missions (id) on delete set null,
  conversation_id  uuid,
  tool             text not null check (length(tool) between 1 and 64),
  capability       text not null,
  effect           text not null check (effect in ('read', 'write')),
  mode             text not null check (mode in ('dry_run', 'real')),
  status           text not null default 'started'
                     check (status in ('started', 'ok', 'error', 'denied', 'rate_limited',
                                       'pending_approval', 'simulated', 'simulation_failed')),
  input            jsonb not null default '{}'::jsonb,
  result_summary   text check (result_summary is null or length(result_summary) <= 1000),
  error            text check (error is null or length(error) <= 2000),
  approval_id      uuid,
  duration_ms      integer check (duration_ms >= 0),
  created_at       timestamptz not null default now(),
  finished_at      timestamptz
);
create index tool_executions_recent_idx on public.tool_executions (created_at desc);
create index tool_executions_window_idx on public.tool_executions (agent_id, capability, created_at desc)
  where mode = 'real';
create index tool_executions_mission_idx on public.tool_executions (mission_id);
create index tool_executions_agent_idx on public.tool_executions (agent_id);

-- Journal infalsifiable : une ligne « started » peut recevoir UN résultat final ; rien d'autre ne change,
-- rien ne se supprime.
create function private.tool_executions_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Le journal des outils est en ajout seul : suppression interdite.'
      using errcode = 'insufficient_privilege';
  end if;
  if old.status <> 'started' then
    raise exception 'Le journal des outils est en ajout seul : modification interdite.'
      using errcode = 'insufficient_privilege';
  end if;
  if (new.agent_id, new.mission_id, new.conversation_id, new.tool, new.capability, new.effect,
      new.mode, new.input, new.created_at)
     is distinct from
     (old.agent_id, old.mission_id, old.conversation_id, old.tool, old.capability, old.effect,
      old.mode, old.input, old.created_at) then
    raise exception 'Le journal des outils est en ajout seul : seul le résultat peut être renseigné.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger tool_executions_guard
  before update or delete on public.tool_executions
  for each row execute function private.tool_executions_guard();

alter table public.tool_limits enable row level security;
alter table public.tool_executions enable row level security;
create policy tool_limits_select on public.tool_limits
  for select to authenticated using ((select private.has_permission('agents.read')));
create policy tool_executions_select on public.tool_executions
  for select to authenticated using ((select private.has_permission('agents.read')));

-- Ouvre l'exécution d'un outil : interrupteur, limite de fréquence, ligne de journal. Atomique par
-- (agent, capacité) grâce à un verrou consultatif : deux appels simultanés ne dépassent pas la limite.
create function public.tool_begin(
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
begin
  perform private.require_agent_invoke();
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

create function public.tool_finish(
  p_id          bigint,
  p_status      text,
  p_summary     text,
  p_error       text,
  p_duration_ms integer,
  p_approval_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_agent_invoke();
  if p_status not in ('ok', 'error', 'denied', 'pending_approval', 'simulated', 'simulation_failed') then
    raise exception 'Statut de journal invalide.' using errcode = '22023';
  end if;
  update public.tool_executions set
    status = p_status, result_summary = left(p_summary, 1000), error = left(p_error, 2000),
    duration_ms = greatest(p_duration_ms, 0), approval_id = p_approval_id, finished_at = now()
  where id = p_id and status = 'started';
end;
$$;

-- Journalise un appel refusé avant toute exécution (outil inconnu, hors périmètre, arguments invalides).
create function public.tool_log_denied(
  p_agent_id uuid, p_mission_id uuid, p_conversation_id uuid, p_tool text, p_capability text,
  p_effect text, p_input jsonb, p_status text, p_message text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_agent_invoke();
  insert into public.tool_executions (agent_id, mission_id, conversation_id, tool, capability, effect, mode,
    status, input, error, finished_at)
  values (p_agent_id, p_mission_id, p_conversation_id, left(p_tool, 64), coalesce(p_capability, ''),
    case when p_effect in ('read', 'write') then p_effect else 'read' end, 'real',
    case when p_status in ('denied', 'error') then p_status else 'denied' end,
    coalesce(private.audit_shorten(p_input), '{}'::jsonb), left(p_message, 2000), now());
end;
$$;

create function public.tool_limit_save(
  p_capability text, p_max_per_minute integer, p_max_per_hour integer, p_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_jobs_actor('jobs.manage');
  if not exists (select 1 from public.capabilities where slug = p_capability) then
    raise exception 'Capacité inconnue.' using errcode = 'P0002';
  end if;
  if p_max_per_minute is null or p_max_per_hour is null or p_max_per_minute > p_max_per_hour then
    raise exception 'La limite par minute ne peut pas dépasser la limite par heure.' using errcode = '22023';
  end if;
  insert into public.tool_limits (capability, max_per_minute, max_per_hour, is_enabled)
  values (p_capability, p_max_per_minute, p_max_per_hour, coalesce(p_enabled, true))
  on conflict (capability) do update set
    max_per_minute = excluded.max_per_minute, max_per_hour = excluded.max_per_hour,
    is_enabled = excluded.is_enabled;
end;
$$;

-- =============================================================================
-- P57 — Escalade et blocage
-- =============================================================================
create function public.agent_raise_blocker(
  p_agent_id      uuid,
  p_mission_id    uuid,
  p_kind          text,
  p_title         text,
  p_description   text,
  p_question      text,
  p_options       jsonb default '[]'::jsonb,
  p_block_mission boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capability uuid;
  v_existing uuid;
  v_ref text;
  v_id uuid;
  v_status public.mission_status;
  v_blocked boolean := false;
  v_action jsonb;
begin
  perform private.require_agent_invoke();
  if p_kind not in ('ambiguous', 'uncertain', 'out_of_scope', 'missing_information', 'risk', 'conflict') then
    raise exception 'Type de blocage invalide.' using errcode = '22023';
  end if;
  if nullif(btrim(p_title), '') is null or nullif(btrim(p_description), '') is null
     or nullif(btrim(p_question), '') is null then
    raise exception 'Un blocage décrit la situation et pose une question précise.' using errcode = '22023';
  end if;
  if p_options is not null and jsonb_typeof(p_options) <> 'array' then
    raise exception 'Les options doivent être une liste.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.agents where id = p_agent_id and status = 'active') then
    raise exception 'Agent introuvable ou inactif.' using errcode = 'P0002';
  end if;
  if p_mission_id is not null then
    select status into v_status from public.missions where id = p_mission_id;
    if not found then
      raise exception 'Mission introuvable.' using errcode = 'P0002';
    end if;
    if not exists (select 1 from public.mission_assignments where mission_id = p_mission_id and agent_id = p_agent_id) then
      raise exception 'Tu ne peux signaler un blocage que sur une mission qui t''est confiée.' using errcode = '42501';
    end if;
  end if;

  -- Un blocage déjà ouvert pour le même agent, la même mission et le même type n'est pas dupliqué.
  select id, reference into v_existing, v_ref
  from public.approval_requests
  where status = 'pending' and requested_by_agent_id = p_agent_id
    and mission_id is not distinct from p_mission_id
    and proposed_action ->> 'type' = 'escalation' and proposed_action ->> 'kind' = p_kind
  limit 1;
  if found then
    return jsonb_build_object('approvalId', v_existing, 'reference', v_ref, 'duplicate', true,
      'missionBlocked', false);
  end if;

  select id into v_capability from public.capabilities where slug = 'escalation.raise';
  v_action := jsonb_build_object(
    'type', 'escalation', 'kind', p_kind, 'title', left(btrim(p_title), 300),
    'description', left(btrim(p_description), 4000), 'question', left(btrim(p_question), 1000),
    'options', coalesce(p_options, '[]'::jsonb), 'blocksMission', coalesce(p_block_mission, true));
  insert into public.approval_requests (
    requested_by_agent_id, mission_id, capability_id, authorization_level, title, summary, rationale,
    proposed_action, proposed_action_hash
  ) values (
    p_agent_id, p_mission_id, v_capability, 3, left('Blocage : ' || btrim(p_title), 300),
    left(btrim(p_description), 4000), left(btrim(p_question), 1000), v_action,
    encode(extensions.digest(v_action::text, 'sha256'), 'hex')
  ) returning id, reference into v_id, v_ref;

  if p_mission_id is not null and coalesce(p_block_mission, true) and v_status = 'in_progress' then
    update public.missions set status = 'blocked' where id = p_mission_id;
    insert into public.mission_events (mission_id, event_type, from_status, to_status, note, actor_type, actor_agent_id)
    values (p_mission_id, 'status_changed', 'in_progress', 'blocked',
      left('Blocage signalé (' || v_ref || ') : ' || btrim(p_title), 4000), 'agent', p_agent_id);
    v_blocked := true;
  elsif p_mission_id is not null then
    insert into public.mission_events (mission_id, event_type, note, actor_type, actor_agent_id)
    values (p_mission_id, 'escalation', left('Escalade (' || v_ref || ') : ' || btrim(p_title), 4000), 'agent', p_agent_id);
  end if;

  insert into public.activity_logs (actor_type, actor_agent_id, action, outcome, entity_type, entity_id,
    mission_id, capability_id, approval_request_id, details)
  values ('agent', p_agent_id, 'agent.escalation_raised', 'pending_approval', 'approval', v_id,
    p_mission_id, v_capability, v_id,
    jsonb_build_object('kind', p_kind, 'title', left(p_title, 200), 'missionBlocked', v_blocked));

  -- Alerte les dirigeants : la demande est dans leur file d'approbations.
  insert into public.notifications (user_id, type, severity, title, body, link_path, entity_type, entity_id)
  select u.id, 'approval_required', 'warning', left('Un agent est bloqué : ' || btrim(p_title), 200),
         left(btrim(p_question), 500), '/approvals', 'approval', v_id
  from public.users u where u.role = 'executive' and u.is_active;

  return jsonb_build_object('approvalId', v_id, 'reference', v_ref, 'duplicate', false,
    'missionBlocked', v_blocked);
end;
$$;

-- Décision humaine. Escalade : « approved » et « changes_requested » = le PDG a répondu, la mission
-- reprend (la réponse est transmise à l'agent) ; « rejected » = la mission reste bloquée, le PDG décidera.
create function public.approval_decide(p_id uuid, p_decision text, p_comment text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  a public.approval_requests%rowtype;
  v_comment text := nullif(btrim(p_comment), '');
  v_resumed boolean := false;
  v_status public.mission_status;
begin
  if v_user is null or not private.has_permission('approvals.decide') then
    raise exception 'Droit insuffisant pour trancher cette demande.' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected', 'changes_requested') then
    raise exception 'Décision invalide.' using errcode = '22023';
  end if;
  select * into a from public.approval_requests where id = p_id for update;
  if not found then
    raise exception 'Demande introuvable.' using errcode = 'P0002';
  end if;
  if a.status <> 'pending' then
    raise exception 'Cette demande a déjà été traitée.' using errcode = '55000';
  end if;
  if p_decision in ('rejected', 'changes_requested') and v_comment is null then
    raise exception 'Indiquez le motif ou ce qui doit changer.' using errcode = '22023';
  end if;
  if a.proposed_action ->> 'type' = 'escalation' and v_comment is null then
    raise exception 'Répondez à la question de l''agent : il en a besoin pour reprendre.' using errcode = '22023';
  end if;

  update public.approval_requests set
    status = p_decision::public.approval_status, decided_by_user_id = v_user, decided_at = now(),
    decision_comment = left(v_comment, 2000)
  where id = p_id;

  if a.proposed_action ->> 'type' = 'escalation' and a.mission_id is not null
     and p_decision in ('approved', 'changes_requested') then
    select status into v_status from public.missions where id = a.mission_id for update;
    if v_status = 'blocked' and not exists (
         select 1 from public.approval_requests o
         where o.mission_id = a.mission_id and o.id <> a.id and o.status = 'pending'
           and o.proposed_action ->> 'type' = 'escalation'
       ) then
      update public.missions set status = 'in_progress' where id = a.mission_id;
      insert into public.mission_events (mission_id, event_type, from_status, to_status, note, actor_type, actor_user_id)
      values (a.mission_id, 'unblocked', 'blocked', 'in_progress',
        left('Le PDG a répondu (' || a.reference || ') : ' || coalesce(v_comment, 'validé'), 4000), 'user', v_user);
      v_resumed := true;
    end if;
  end if;

  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id,
    mission_id, approval_request_id, details)
  values ('user', v_user, 'approval.decided', 'success', 'approval', p_id, a.mission_id, p_id,
    jsonb_build_object('decision', p_decision, 'reference', a.reference, 'missionResumed', v_resumed));
  return jsonb_build_object('status', p_decision, 'missionResumed', v_resumed);
end;
$$;

-- Réponses humaines récentes aux demandes d'un agent : réinjectées dans son contexte.
create function public.agent_decision_feedback(p_agent_id uuid, p_mission_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_agent_invoke();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'reference', r.reference, 'title', r.title, 'status', r.status,
      'escalation', r.proposed_action ->> 'type' = 'escalation',
      'question', r.rationale, 'comment', r.decision_comment, 'decidedAt', r.decided_at
    ) order by r.decided_at desc)
    from (
      select * from public.approval_requests
      where requested_by_agent_id = p_agent_id and status in ('approved', 'rejected', 'changes_requested')
        and decided_at > now() - interval '14 days'
        and (p_mission_id is null or mission_id is not distinct from p_mission_id or mission_id is null)
      order by decided_at desc limit 5
    ) r
  ), '[]'::jsonb);
end;
$$;

-- =============================================================================
-- P58 — Mémoire longue durée (RAG)
-- =============================================================================
create table public.knowledge_sources (
  source_type  text not null check (source_type in ('conversation', 'mission', 'decision', 'document', 'memory')),
  source_id    uuid not null,
  source_hash  text not null,
  title        text not null,
  agent_ids    uuid[] not null default '{}',
  chunk_count  integer not null default 0,
  indexed_at   timestamptz not null default now(),
  primary key (source_type, source_id)
);

create table public.knowledge_chunks (
  id           bigint generated always as identity primary key,
  source_type  text not null,
  source_id    uuid not null,
  chunk_index  integer not null check (chunk_index >= 0),
  title        text not null,
  content      text not null check (length(content) between 1 and 4000),
  -- Vide : connaissance partagée (documents, décisions validées). Sinon : agents qui y ont accès.
  agent_ids    uuid[] not null default '{}',
  embedding    extensions.vector(384) not null,
  tsv          tsvector generated always as (to_tsvector('french', content || ' ' || title)) stored,
  created_at   timestamptz not null default now(),
  foreign key (source_type, source_id) references public.knowledge_sources (source_type, source_id) on delete cascade,
  unique (source_type, source_id, chunk_index)
);
create index knowledge_chunks_embedding_idx on public.knowledge_chunks
  using hnsw (embedding extensions.vector_cosine_ops);
create index knowledge_chunks_tsv_idx on public.knowledge_chunks using gin (tsv);
create index knowledge_chunks_agents_idx on public.knowledge_chunks using gin (agent_ids);

alter table public.knowledge_sources enable row level security;
alter table public.knowledge_chunks enable row level security;
create policy knowledge_sources_select on public.knowledge_sources
  for select to authenticated using ((select private.has_permission('agents.read')));
create policy knowledge_chunks_select on public.knowledge_chunks
  for select to authenticated using ((select private.has_permission('agents.read')));

-- Sources à (ré)indexer : nouvelles ou modifiées depuis leur dernière indexation. Le texte est fourni
-- par la base (sauf documents, dont le contenu est lu dans le stockage par le moteur).
create function public.knowledge_pending(p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_jobs_actor('jobs.manage');
  return coalesce((
    select jsonb_agg(to_jsonb(s))
    from (
      select * from (
        -- Conversations (au moins 2 messages)
        select 'conversation'::text as source_type, c.id as source_id,
               coalesce(c.title, 'Conversation') as title,
               (select coalesce(array_agg(distinct x), '{}') from (
                  select agent_id as x from public.conversation_participants where conversation_id = c.id and agent_id is not null
                  union select sender_agent_id from public.messages where conversation_id = c.id and sender_agent_id is not null
                ) q) as agent_ids,
               md5(string_agg(m.id::text, ',' order by m.created_at)) as source_hash,
               left(string_agg(
                 (case m.sender_type when 'agent' then 'Agent' when 'user' then 'PDG' else 'Système' end)
                 || ' : ' || m.content, E'\n' order by m.created_at), 24000) as text,
               null::uuid as file_id, null::text as mime
        from public.conversations c join public.messages m on m.conversation_id = c.id
        group by c.id having count(*) >= 2
        union all
        -- Missions (contenu + livrables)
        select 'mission', m.id, m.reference || ' — ' || m.title,
               (select coalesce(array_agg(agent_id), '{}') from public.mission_assignments where mission_id = m.id),
               md5(coalesce(m.title, '') || coalesce(m.description, '') || coalesce(m.objective, '')
                   || coalesce(m.result_summary, '') || m.status::text
                   || coalesce((select string_agg(d.id::text || d.status, ',') from public.mission_deliverables d where d.mission_id = m.id), '')),
               left(concat_ws(E'\n',
                 'Mission ' || m.reference || ' : ' || m.title, 'Statut : ' || m.status::text,
                 nullif('Description : ' || coalesce(m.description, ''), 'Description : '),
                 nullif('Objectif : ' || coalesce(m.objective, ''), 'Objectif : '),
                 nullif('Résultat : ' || coalesce(m.result_summary, ''), 'Résultat : '),
                 (select string_agg('Livrable « ' || d.title || ' » (' || d.status || ') : ' || left(d.content, 1500), E'\n')
                    from public.mission_deliverables d where d.mission_id = m.id)), 24000),
               null::uuid, null::text
        from public.missions m
        union all
        -- Décisions du PDG (demandes tranchées) : connaissance partagée
        select 'decision', r.id, r.reference || ' — ' || r.title, '{}'::uuid[],
               md5(r.status::text || coalesce(r.decision_comment, '') || r.title || r.summary),
               left(concat_ws(E'\n', 'Demande ' || r.reference || ' : ' || r.title, 'Résumé : ' || r.summary,
                 nullif('Argumentaire : ' || coalesce(r.rationale, ''), 'Argumentaire : '),
                 'Décision : ' || r.status::text,
                 nullif('Commentaire du PDG : ' || coalesce(r.decision_comment, ''), 'Commentaire du PDG : ')), 8000),
               null::uuid, null::text
        from public.approval_requests r where r.status <> 'pending'
        union all
        -- Documents texte : contenu lu par le moteur dans le stockage
        select 'document', f.id, f.original_name, '{}'::uuid[], f.sha256, null, f.id, f.mime_type
        from public.files f where f.mime_type in ('text/plain', 'text/markdown', 'text/csv', 'application/json')
        union all
        -- Mémoires opérationnelles vivantes
        select 'memory', e.id, 'Mémoire de l''agent', array[e.agent_id], md5(e.content), left(e.content, 8000), null::uuid, null::text
        from public.agent_memories e where e.summarized_into is null
      ) src
      where not exists (
        select 1 from public.knowledge_sources k
        where k.source_type = src.source_type and k.source_id = src.source_id and k.source_hash = src.source_hash
      )
      limit greatest(1, least(coalesce(p_limit, 20), 100))
    ) s
  ), '[]'::jsonb);
end;
$$;

-- Remplace l'index d'une source (suppression des anciens fragments puis insertion, en une transaction).
-- p_chunks = [{"index": 0, "content": "…", "embedding": "[0.1,…]"}]
create function public.knowledge_replace(
  p_source_type text, p_source_id uuid, p_hash text, p_title text, p_agent_ids uuid[], p_chunks jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  c jsonb;
  v_count integer := 0;
begin
  perform private.require_jobs_actor('jobs.manage');
  if jsonb_typeof(p_chunks) <> 'array' then
    raise exception 'Fragments invalides.' using errcode = '22023';
  end if;
  insert into public.knowledge_sources (source_type, source_id, source_hash, title, agent_ids, chunk_count, indexed_at)
  values (p_source_type, p_source_id, p_hash, left(p_title, 300), coalesce(p_agent_ids, '{}'), 0, now())
  on conflict (source_type, source_id) do update set
    source_hash = excluded.source_hash, title = excluded.title, agent_ids = excluded.agent_ids, indexed_at = now();
  delete from public.knowledge_chunks where source_type = p_source_type and source_id = p_source_id;
  for c in select * from jsonb_array_elements(p_chunks) loop
    insert into public.knowledge_chunks (source_type, source_id, chunk_index, title, content, agent_ids, embedding)
    values (p_source_type, p_source_id, (c ->> 'index')::integer, left(p_title, 300), c ->> 'content',
            coalesce(p_agent_ids, '{}'), (c ->> 'embedding')::extensions.vector(384));
    v_count := v_count + 1;
  end loop;
  update public.knowledge_sources set chunk_count = v_count
  where source_type = p_source_type and source_id = p_source_id;
  return v_count;
end;
$$;

-- Retire de l'index les sources qui n'existent plus.
create function public.knowledge_prune()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform private.require_jobs_actor('jobs.manage');
  delete from public.knowledge_sources k
  where (k.source_type = 'conversation' and not exists (select 1 from public.conversations x where x.id = k.source_id))
     or (k.source_type = 'mission' and not exists (select 1 from public.missions x where x.id = k.source_id))
     or (k.source_type = 'decision' and not exists (select 1 from public.approval_requests x where x.id = k.source_id))
     or (k.source_type = 'document' and not exists (select 1 from public.files x where x.id = k.source_id))
     or (k.source_type = 'memory' and not exists (
          select 1 from public.agent_memories x where x.id = k.source_id and x.summarized_into is null));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Recherche hybride : similarité vectorielle (cosinus) + plein texte français, restreinte à ce que
-- l'agent a le droit de voir. p_agent_id nul : recherche du PDG sur toute la mémoire.
create function public.knowledge_search(
  p_agent_id uuid, p_query text, p_embedding text, p_limit integer default 6, p_types text[] default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_emb extensions.vector(384) := p_embedding::extensions.vector(384);
  v_q tsquery := websearch_to_tsquery('french', coalesce(p_query, ''));
begin
  if auth.uid() is not null and not private.has_permission('agents.invoke')
     and not private.has_permission('agents.read') then
    raise exception 'Droit insuffisant.' using errcode = '42501';
  end if;
  if auth.uid() is null and not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Droit insuffisant.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(r) order by r.score desc)
    from (
      select k.id, k.source_type as "sourceType", k.source_id as "sourceId", k.title, k.content,
             round((0.65 * (1 - (k.embedding operator(extensions.<=>) v_emb)) + 0.35 * least(ts_rank_cd(k.tsv, v_q), 1))::numeric, 4) as score,
             round((1 - (k.embedding operator(extensions.<=>) v_emb))::numeric, 4) as "vectorScore",
             round(least(ts_rank_cd(k.tsv, v_q), 1)::numeric, 4) as "textScore"
      from public.knowledge_chunks k
      where (p_agent_id is null or cardinality(k.agent_ids) = 0 or p_agent_id = any (k.agent_ids))
        and (p_types is null or k.source_type = any (p_types))
      order by 0.65 * (1 - (k.embedding operator(extensions.<=>) v_emb)) + 0.35 * least(ts_rank_cd(k.tsv, v_q), 1) desc
      limit greatest(1, least(coalesce(p_limit, 6), 30))
    ) r
    where r.score > 0.05
  ), '[]'::jsonb);
end;
$$;

create function public.knowledge_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_permission('agents.read') then
    raise exception 'Droit insuffisant.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'sources', (select count(*) from public.knowledge_sources),
    'chunks', (select count(*) from public.knowledge_chunks),
    'lastIndexedAt', (select max(indexed_at) from public.knowledge_sources),
    'byType', coalesce((select jsonb_object_agg(source_type, n) from (
      select source_type, count(*) n from public.knowledge_sources group by 1) t), '{}'::jsonb)
  );
end;
$$;

insert into public.job_policies (kind, title, description, max_attempts, backoff_seconds, timeout_seconds) values
  ('knowledge_index', 'Indexation de la mémoire longue durée',
   'Indexe (vecteurs + plein texte) les conversations, missions, décisions, documents et mémoires nouveaux ou modifiés.', 3, 120, 600),
  ('budget_check', 'Contrôle du budget IA',
   'Compare la consommation d''IA du mois au budget et alerte le PDG aux seuils.', 3, 120, 60);

insert into public.scheduled_tasks (name, kind, payload, frequency, interval_minutes, next_run_at)
values ('Indexation de la mémoire longue durée', 'knowledge_index', '{}'::jsonb, 'interval', 15, now() + interval '2 minutes'),
       ('Contrôle du budget IA', 'budget_check', '{}'::jsonb, 'interval', 60, now() + interval '5 minutes');

-- =============================================================================
-- P59 — Coordination multi-agents
-- =============================================================================
create table public.mission_exchanges (
  id             bigint generated always as identity primary key,
  mission_id     uuid not null references public.missions (id) on delete cascade,
  from_agent_id  uuid not null references public.agents (id) on delete restrict,
  -- Nul : diffusion à toute l'équipe (réservée au coordinateur).
  to_agent_id    uuid references public.agents (id) on delete restrict,
  kind           text not null check (kind in ('assignment', 'question', 'answer', 'report', 'handoff', 'decision')),
  subject        text not null check (length(btrim(subject)) between 1 and 200),
  content        text not null check (length(content) between 1 and 1500),
  reply_to_id    bigint references public.mission_exchanges (id) on delete restrict,
  depth          smallint not null default 0 check (depth between 0 and 4),
  created_at     timestamptz not null default now(),
  constraint mission_exchanges_not_self check (to_agent_id is distinct from from_agent_id)
);
create index mission_exchanges_mission_idx on public.mission_exchanges (mission_id, id);
create index mission_exchanges_from_idx on public.mission_exchanges (from_agent_id);
create index mission_exchanges_to_idx on public.mission_exchanges (to_agent_id);
create index mission_exchanges_reply_idx on public.mission_exchanges (reply_to_id);
create trigger mission_exchanges_append_only
  before update or delete on public.mission_exchanges
  for each row execute function private.prevent_mutation();

alter table public.mission_exchanges enable row level security;
create policy mission_exchanges_select on public.mission_exchanges
  for select to authenticated using ((select private.has_permission('missions.read')));

-- Limites du protocole (une seule source de vérité, lue aussi par l'interface).
create function public.mission_coordination_limits()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'perMission', 60, 'perAgentPerMission', 15, 'perAgentPerHour', 30, 'maxContent', 1500,
    'maxDepth', 4, 'maxOpenQuestionsPerRecipient', 2);
$$;

create function public.agent_mission_exchange(
  p_agent_id    uuid,
  p_mission_id  uuid,
  p_kind        text,
  p_to_agent_id uuid,
  p_subject     text,
  p_content     text,
  p_reply_to_id bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.mission_role;
  v_to_role public.mission_role;
  v_status public.mission_status;
  v_depth smallint := 0;
  v_parent public.mission_exchanges%rowtype;
  v_id bigint;
begin
  perform private.require_agent_invoke();
  select status into v_status from public.missions where id = p_mission_id;
  if not found then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  if v_status in ('draft', 'completed', 'failed', 'cancelled', 'validated') then
    raise exception 'La mission n''est pas active : la coordination est fermée.' using errcode = '55000';
  end if;
  select role into v_role from public.mission_assignments where mission_id = p_mission_id and agent_id = p_agent_id;
  if not found then
    raise exception 'Tu n''es pas affecté à cette mission.' using errcode = '42501';
  end if;
  if p_kind not in ('assignment', 'question', 'answer', 'report', 'handoff', 'decision') then
    raise exception 'Type d''échange invalide.' using errcode = '22023';
  end if;
  if nullif(btrim(p_subject), '') is null or nullif(btrim(p_content), '') is null then
    raise exception 'Un échange a un objet et un contenu.' using errcode = '22023';
  end if;
  if length(p_content) > 1500 then
    raise exception 'Message trop long (1500 caractères au plus).' using errcode = '22023';
  end if;

  -- Rôles : le coordinateur (lead) assigne et décide ; les autres rendent compte au coordinateur.
  if p_kind in ('assignment', 'decision') and v_role <> 'lead' then
    raise exception 'Seul le coordinateur de la mission peut assigner ou trancher.' using errcode = '42501';
  end if;
  if p_to_agent_id is null then
    if v_role <> 'lead' then
      raise exception 'Seul le coordinateur peut s''adresser à toute l''équipe.' using errcode = '42501';
    end if;
  else
    if p_to_agent_id = p_agent_id then
      raise exception 'Un agent ne s''écrit pas à lui-même.' using errcode = '22023';
    end if;
    select role into v_to_role from public.mission_assignments where mission_id = p_mission_id and agent_id = p_to_agent_id;
    if not found then
      raise exception 'Le destinataire n''est pas affecté à cette mission.' using errcode = '22023';
    end if;
  end if;
  if p_kind = 'report' and (v_role = 'lead' or v_to_role is distinct from 'lead') then
    raise exception 'Un compte rendu s''adresse au coordinateur, par un contributeur.' using errcode = '22023';
  end if;

  if p_reply_to_id is not null then
    select * into v_parent from public.mission_exchanges where id = p_reply_to_id and mission_id = p_mission_id;
    if not found then
      raise exception 'Message d''origine introuvable dans cette mission.' using errcode = 'P0002';
    end if;
    v_depth := v_parent.depth + 1;
    if v_depth > 4 then
      raise exception 'Profondeur d''échange maximale atteinte (4) : escalade au coordinateur ou au PDG.' using errcode = '55000';
    end if;
  end if;

  -- Quotas
  if (select count(*) from public.mission_exchanges where mission_id = p_mission_id) >= 60 then
    raise exception 'Quota d''échanges de la mission atteint (60) : le coordinateur conclut ou escalade.' using errcode = '55000';
  end if;
  if (select count(*) from public.mission_exchanges where mission_id = p_mission_id and from_agent_id = p_agent_id) >= 15 then
    raise exception 'Tu as atteint ton quota d''échanges sur cette mission (15).' using errcode = '55000';
  end if;
  if (select count(*) from public.mission_exchanges where from_agent_id = p_agent_id and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Trop d''échanges inter-agents cette heure (30).' using errcode = '55000';
  end if;
  if p_kind = 'question' and p_to_agent_id is not null and (
       select count(*) from public.mission_exchanges q
       where q.mission_id = p_mission_id and q.from_agent_id = p_agent_id and q.to_agent_id = p_to_agent_id
         and q.kind = 'question'
         and not exists (select 1 from public.mission_exchanges r where r.reply_to_id = q.id)
     ) >= 2 then
    raise exception 'Deux questions sont déjà sans réponse pour ce destinataire : attends ses réponses.' using errcode = '55000';
  end if;

  insert into public.mission_exchanges (mission_id, from_agent_id, to_agent_id, kind, subject, content, reply_to_id, depth)
  values (p_mission_id, p_agent_id, p_to_agent_id, p_kind, left(btrim(p_subject), 200), btrim(p_content),
          p_reply_to_id, v_depth)
  returning id into v_id;

  insert into public.mission_events (mission_id, event_type, note, actor_type, actor_agent_id)
  values (p_mission_id, 'exchange',
    left(p_kind || ' → ' || coalesce((select display_name from public.agents where id = p_to_agent_id), 'équipe')
         || ' : ' || btrim(p_subject), 4000), 'agent', p_agent_id);
  insert into public.activity_logs (actor_type, actor_agent_id, action, outcome, entity_type, mission_id, details)
  values ('agent', p_agent_id, 'agent.mission_exchange', 'success', 'mission', p_mission_id,
    jsonb_build_object('exchangeId', v_id, 'kind', p_kind, 'to', p_to_agent_id, 'depth', v_depth));

  return jsonb_build_object('id', v_id, 'depth', v_depth,
    'remainingForAgent', 15 - (select count(*) from public.mission_exchanges
                               where mission_id = p_mission_id and from_agent_id = p_agent_id));
end;
$$;

-- Équipe, échanges récents et quotas restants d'un agent (ou vue d'ensemble si p_agent_id est nul).
create function public.mission_coordination(p_mission_id uuid, p_agent_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    if not (private.has_permission('missions.read') or private.has_permission('agents.invoke')) then
      raise exception 'Droit insuffisant.' using errcode = '42501';
    end if;
  elsif not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Droit insuffisant.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'limits', public.mission_coordination_limits(),
    'team', coalesce((
      select jsonb_agg(jsonb_build_object('agentId', a.id, 'name', a.display_name, 'title', a.title,
               'role', ma.role, 'sent', (select count(*) from public.mission_exchanges e
                                          where e.mission_id = p_mission_id and e.from_agent_id = a.id))
             order by (ma.role = 'lead') desc, a.display_name)
      from public.mission_assignments ma join public.agents a on a.id = ma.agent_id
      where ma.mission_id = p_mission_id), '[]'::jsonb),
    'total', (select count(*) from public.mission_exchanges where mission_id = p_mission_id),
    'exchanges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'kind', e.kind, 'subject', e.subject, 'content', e.content, 'depth', e.depth,
        'replyToId', e.reply_to_id, 'createdAt', e.created_at,
        'from', jsonb_build_object('id', f.id, 'name', f.display_name),
        'to', case when e.to_agent_id is null then null
                   else jsonb_build_object('id', t.id, 'name', t.display_name) end
      ) order by e.id)
      from (
        select * from public.mission_exchanges x
        where x.mission_id = p_mission_id
          and (p_agent_id is null or x.from_agent_id = p_agent_id or x.to_agent_id = p_agent_id or x.to_agent_id is null)
        order by x.id desc limit 40
      ) e
      join public.agents f on f.id = e.from_agent_id
      left join public.agents t on t.id = e.to_agent_id), '[]'::jsonb)
  );
end;
$$;

-- =============================================================================
-- P60 — Coûts IA
-- =============================================================================
create table public.ai_model_prices (
  provider            text not null,
  model               text not null,
  input_per_million   numeric(12, 4) not null check (input_per_million >= 0),
  output_per_million  numeric(12, 4) not null check (output_per_million >= 0),
  note                text,
  source_url          text,
  verified_at         date,
  updated_at          timestamptz not null default now(),
  primary key (provider, model)
);
create trigger ai_model_prices_set_updated_at
  before update on public.ai_model_prices
  for each row execute function private.set_updated_at();
alter table public.ai_model_prices enable row level security;
create policy ai_model_prices_select on public.ai_model_prices
  for select to authenticated using ((select private.has_permission('costs.read')));

-- Tarifs publics relevés le 2026-12-06 (USD par million de jetons, hors cache).
insert into public.ai_model_prices (provider, model, input_per_million, output_per_million, note, source_url, verified_at) values
  ('anthropic', 'claude-sonnet-5-5', 2, 10, 'Tarif de base, hors cache de prompt.', 'https://platform.claude.com/docs/en/about-claude/pricing', '2026-12-06'),
  ('anthropic', 'claude-opus-5-5', 4, 20, 'Tarif de base, hors cache de prompt.', 'https://platform.claude.com/docs/en/about-claude/pricing', '2026-12-06'),
  ('anthropic', 'claude-haiku-5-5', 0.1, 0.5, 'Prompts jusqu''à 100 000 jetons (au-delà : 0,50 / 2,50).', 'https://platform.claude.com/docs/en/about-claude/pricing', '2026-12-06'),
  ('anthropic', 'claude-fable-5-2', 8, 40, 'Tarif de base, hors cache de prompt.', 'https://platform.claude.com/docs/en/about-claude/pricing', '2026-12-06'),
  ('deepseek', 'deepseek-flash', 0.3, 1.2, 'Heures de pointe, cache manqué (le tarif creux est moitié moindre) : estimation prudente.', 'https://api-docs.deepseek.com/quick_start/pricing', '2026-12-06'),
  ('deepseek', 'deepseek-v4-pro', 1.32, 3.96, 'Heures de pointe, cache manqué (le tarif creux est moitié moindre) : estimation prudente.', 'https://api-docs.deepseek.com/quick_start/pricing', '2026-12-06');

alter table public.ai_usage add column cost_source text not null default 'unknown'
  check (cost_source in ('price_table', 'provided', 'unknown'));
alter table public.ai_usage add column provider_name text;

-- Coût estimé : prix exact du modèle, sinon préfixe le plus long (ex. « claude-sonnet-5-5-20261001 »).
create function private.ai_estimate_cost(p_provider text, p_model text, p_in integer, p_out integer)
returns numeric
language sql
stable
set search_path = ''
as $$
  select round((greatest(p_in, 0) * input_per_million + greatest(p_out, 0) * output_per_million) / 1000000.0, 6)
  from public.ai_model_prices
  where provider = p_provider and (model = p_model or p_model like model || '%')
  order by length(model) desc
  limit 1;
$$;

create function public.ai_record_usage(
  p_agent_id      uuid,
  p_mission_id    uuid,
  p_provider      text,
  p_model         text,
  p_operation     text,
  p_input_tokens  integer,
  p_output_tokens integer,
  p_latency_ms    integer,
  p_succeeded     boolean,
  p_error_code    text default null,
  p_cost_usd      numeric default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_est numeric;
  v_cost numeric;
  v_source text;
  v_provider public.integration_provider;
begin
  perform private.require_agent_invoke();
  v_provider := case when p_provider in (select e.enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid
                                          where t.typname = 'integration_provider')
                     then p_provider::public.integration_provider else 'other'::public.integration_provider end;
  if coalesce(p_cost_usd, 0) > 0 then
    v_cost := p_cost_usd; v_source := 'provided';
  else
    v_est := private.ai_estimate_cost(p_provider, p_model, p_input_tokens, p_output_tokens);
    v_cost := coalesce(v_est, 0);
    v_source := case when v_est is null then 'unknown' else 'price_table' end;
  end if;
  insert into public.ai_usage (agent_id, mission_id, provider, provider_name, model, operation, input_tokens,
    output_tokens, cost_usd, cost_source, latency_ms, succeeded, error_code)
  values (p_agent_id, p_mission_id, v_provider, left(p_provider, 60), left(p_model, 120),
    left(coalesce(nullif(p_operation, ''), 'completion'), 60), greatest(coalesce(p_input_tokens, 0), 0),
    greatest(coalesce(p_output_tokens, 0), 0), v_cost, v_source, greatest(p_latency_ms, 0), p_succeeded,
    left(p_error_code, 80))
  returning id into v_id;
  return v_id;
end;
$$;

-- Ancienne signature : délègue (les appels d'invocation d'agents sont désormais chiffrés).
create or replace function public.agent_record_usage(
  p_agent_id      uuid,
  p_mission_id    uuid,
  p_provider      text,
  p_model         text,
  p_input_tokens  integer,
  p_output_tokens integer,
  p_latency_ms    integer,
  p_succeeded     boolean,
  p_error_code    text default null,
  p_cost_usd      numeric default 0
)
returns bigint
language sql
security definer
set search_path = ''
as $$
  select public.ai_record_usage(p_agent_id, p_mission_id, p_provider, p_model, 'agent_invocation',
    p_input_tokens, p_output_tokens, p_latency_ms, p_succeeded, p_error_code, p_cost_usd);
$$;

insert into public.app_settings (key, category, label, description, value_type, value, default_value, constraints) values
  ('ai.monthly_budget_usd', 'threshold', 'Budget IA mensuel (USD)',
   'Plafond de consommation d''IA par mois civil. 0 : aucun budget défini (pas d''alerte).',
   'number', '20', '20', '{"min": 0, "max": 100000}'),
  ('ai.budget_alert_percent', 'threshold', 'Seuil d''alerte du budget IA (%)',
   'Part du budget mensuel à partir de laquelle le PDG est alerté (une alerte critique est émise à 100 %).',
   'number', '80', '80', '{"min": 1, "max": 100, "integer": true}'),
  ('feature.ai_budget_hard_stop', 'feature_flag', 'Blocage des appels IA au-delà du budget',
   'Activé : une fois le budget mensuel dépassé, les appels aux modèles sont refusés jusqu''au mois suivant.',
   'boolean', 'false', 'false', '{}');

create function private.ai_budget_status()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_budget numeric := coalesce((select (value #>> '{}')::numeric from public.app_settings where key = 'ai.monthly_budget_usd'), 0);
  v_alert numeric := coalesce((select (value #>> '{}')::numeric from public.app_settings where key = 'ai.budget_alert_percent'), 80);
  v_stop boolean := coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'feature.ai_budget_hard_stop'), false);
  v_start timestamptz := date_trunc('month', now());
  v_spent numeric;
  v_pct numeric;
begin
  select coalesce(sum(cost_usd), 0) into v_spent from public.ai_usage where created_at >= v_start;
  v_pct := case when v_budget > 0 then round(100 * v_spent / v_budget, 1) else null end;
  return jsonb_build_object(
    'monthStart', v_start, 'budgetUsd', v_budget, 'spentUsd', round(v_spent, 4), 'percent', v_pct,
    'alertPercent', v_alert, 'hardStop', v_stop,
    'warning', v_pct is not null and v_pct >= v_alert,
    'exceeded', v_budget > 0 and v_spent >= v_budget);
end;
$$;

create function public.ai_budget_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    if not (private.has_permission('costs.read') or private.has_permission('agents.invoke')) then
      raise exception 'Droit insuffisant.' using errcode = '42501';
    end if;
  elsif not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Droit insuffisant.' using errcode = '42501';
  end if;
  return private.ai_budget_status();
end;
$$;

-- Vue de suivi : totaux, projection, ventilations. p_days : fenêtre des courbes (1 à 366 jours).
create function public.ai_costs_overview(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_days integer := greatest(1, least(coalesce(p_days, 30), 366));
  v_from timestamptz := date_trunc('day', now()) - make_interval(days => greatest(1, least(coalesce(p_days, 30), 366)) - 1);
  v_budget jsonb := private.ai_budget_status();
  v_month_start timestamptz := date_trunc('month', now());
  v_day_of_month numeric := extract(day from now());
  v_days_in_month numeric := extract(day from (date_trunc('month', now()) + interval '1 month - 1 day'));
  v_spent numeric := (v_budget ->> 'spentUsd')::numeric;
begin
  if auth.uid() is null or not private.has_permission('costs.read') then
    raise exception 'Droit insuffisant.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'budget', v_budget || jsonb_build_object(
      'projectedUsd', round(v_spent / greatest(v_day_of_month - 1 + extract(epoch from (now() - date_trunc('day', now()))) / 86400.0, 0.04) * v_days_in_month, 4)),
    'periodDays', v_days,
    'totals', (
      select jsonb_build_object('calls', count(*), 'failedCalls', count(*) filter (where not succeeded),
        'inputTokens', coalesce(sum(input_tokens), 0), 'outputTokens', coalesce(sum(output_tokens), 0),
        'costUsd', coalesce(round(sum(cost_usd), 4), 0),
        'unpricedCalls', count(*) filter (where cost_source = 'unknown' and succeeded),
        'avgLatencyMs', coalesce(round(avg(latency_ms)), 0))
      from public.ai_usage where created_at >= v_from),
    'monthToDateUsd', (select coalesce(round(sum(cost_usd), 4), 0) from public.ai_usage where created_at >= v_month_start),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'costUsd', coalesce(u.cost, 0), 'calls', coalesce(u.calls, 0),
               'tokens', coalesce(u.tokens, 0)) order by d.day)
      from generate_series(v_from::date, now()::date, interval '1 day') as d(day)
      left join (
        select created_at::date as day, round(sum(cost_usd), 4) as cost, count(*) as calls,
               sum(input_tokens + output_tokens) as tokens
        from public.ai_usage where created_at >= v_from group by 1) u on u.day = d.day::date), '[]'::jsonb),
    'byModel', coalesce((
      select jsonb_agg(row order by (row ->> 'costUsd')::numeric desc) from (
        select jsonb_build_object('provider', coalesce(provider_name, provider::text), 'model', model,
          'calls', count(*), 'inputTokens', sum(input_tokens), 'outputTokens', sum(output_tokens),
          'costUsd', round(sum(cost_usd), 4), 'priced', bool_and(cost_source <> 'unknown')) as row
        from public.ai_usage where created_at >= v_from
        group by coalesce(provider_name, provider::text), model) m), '[]'::jsonb),
    'byAgent', coalesce((
      select jsonb_agg(row order by (row ->> 'costUsd')::numeric desc) from (
        select jsonb_build_object('agentId', u.agent_id, 'name', coalesce(a.display_name, 'Système'),
          'calls', count(*), 'tokens', sum(u.input_tokens + u.output_tokens), 'costUsd', round(sum(u.cost_usd), 4)) as row
        from public.ai_usage u left join public.agents a on a.id = u.agent_id
        where u.created_at >= v_from group by u.agent_id, a.display_name) g), '[]'::jsonb),
    'byOperation', coalesce((
      select jsonb_agg(row order by (row ->> 'costUsd')::numeric desc) from (
        select jsonb_build_object('operation', operation, 'calls', count(*), 'costUsd', round(sum(cost_usd), 4)) as row
        from public.ai_usage where created_at >= v_from group by operation) o), '[]'::jsonb),
    'topMissions', coalesce((
      select jsonb_agg(row order by (row ->> 'costUsd')::numeric desc) from (
        select jsonb_build_object('missionId', m.id, 'reference', m.reference, 'title', m.title,
          'calls', count(*), 'costUsd', round(sum(u.cost_usd), 4)) as row
        from public.ai_usage u join public.missions m on m.id = u.mission_id
        where u.created_at >= v_from group by m.id, m.reference, m.title
        order by sum(u.cost_usd) desc limit 8) t), '[]'::jsonb),
    'prices', coalesce((select jsonb_agg(to_jsonb(p) order by p.provider, p.model) from public.ai_model_prices p), '[]'::jsonb)
  );
end;
$$;

create function public.ai_price_save(
  p_provider text, p_model text, p_input numeric, p_output numeric, p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_jobs_actor('jobs.manage');
  if nullif(btrim(p_provider), '') is null or nullif(btrim(p_model), '') is null then
    raise exception 'Fournisseur et modèle obligatoires.' using errcode = '22023';
  end if;
  if p_input is null or p_output is null or p_input < 0 or p_output < 0 then
    raise exception 'Les tarifs doivent être positifs.' using errcode = '22023';
  end if;
  insert into public.ai_model_prices (provider, model, input_per_million, output_per_million, note, verified_at)
  values (lower(btrim(p_provider)), btrim(p_model), p_input, p_output, left(p_note, 300), current_date)
  on conflict (provider, model) do update set
    input_per_million = excluded.input_per_million, output_per_million = excluded.output_per_million,
    note = excluded.note, verified_at = current_date;
end;
$$;

-- =============================================================================
-- Droits d'exécution
-- =============================================================================
do $$
declare
  fn text;
begin
  -- Appelables par le dirigeant (jeton) et le moteur ; chaque fonction garde ses propres droits.
  foreach fn in array array[
    'public.tool_begin(uuid, uuid, uuid, text, text, text, text, jsonb)',
    'public.tool_finish(bigint, text, text, text, integer, uuid)',
    'public.tool_log_denied(uuid, uuid, uuid, text, text, text, jsonb, text, text)',
    'public.tool_limit_save(text, integer, integer, boolean)',
    'public.agent_raise_blocker(uuid, uuid, text, text, text, text, jsonb, boolean)',
    'public.approval_decide(uuid, text, text)',
    'public.agent_decision_feedback(uuid, uuid)',
    'public.knowledge_pending(integer)',
    'public.knowledge_replace(text, uuid, text, text, uuid[], jsonb)',
    'public.knowledge_prune()',
    'public.knowledge_search(uuid, text, text, integer, text[])',
    'public.knowledge_stats()',
    'public.mission_coordination_limits()',
    'public.agent_mission_exchange(uuid, uuid, text, uuid, text, text, bigint)',
    'public.mission_coordination(uuid, uuid)',
    'public.ai_record_usage(uuid, uuid, text, text, text, integer, integer, integer, boolean, text, numeric)',
    'public.agent_record_usage(uuid, uuid, text, text, integer, integer, integer, boolean, text, numeric)',
    'public.ai_budget_status()',
    'public.ai_costs_overview(integer)',
    'public.ai_price_save(text, text, numeric, numeric, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end;
$$;
