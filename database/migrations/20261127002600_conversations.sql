-- =============================================================================
-- 2600 — Conversations : persistance, titres, archivage, recherche, salles partagées
--
--   - `conversations.title_source` (fallback | generated | manual) : un titre choisi par le PDG
--     n'est jamais écrasé par le titre automatique ;
--   - `conversations.archived_at` : archivage réversible, cohérent avec `status` ;
--   - recherche plein texte (français) dans les messages et les titres ;
--   - `agent_record_message` : pièces jointes, message auquel on répond, expéditeur humain sans agent ;
--   - salles partagées (groupe, réunion, mission multi-directeurs) : démarrage, participants ;
--   - mission d'équipe lancée par le PDG et publication d'un livrable commun ;
--   - capacité `agents.consult` : un directeur peut interroger un autre directeur de la même salle.
-- Toutes les écritures passent par des fonctions SECURITY DEFINER gardées par `agents.invoke`.
-- =============================================================================

alter table public.conversations
  add column title_source text not null default 'fallback'
    check (title_source in ('fallback', 'generated', 'manual')),
  add column archived_at timestamptz;

update public.conversations set archived_at = updated_at where status = 'archived';

alter table public.conversations
  add constraint conversations_archived_consistent check ((status = 'archived') = (archived_at is not null));

create index conversations_status_last_message_idx
  on public.conversations (status, last_message_at desc nulls last);

alter table public.messages
  add column search_tsv tsvector generated always as (to_tsvector('french', content)) stored;

create index messages_search_idx on public.messages using gin (search_tsv);

-- -----------------------------------------------------------------------------
-- Capacité : consulter un autre directeur (dans une salle partagée)
-- -----------------------------------------------------------------------------
insert into public.capabilities (slug, name, description, category, default_authorization_level) values
  ('agents.consult', 'Consulter un directeur',
   'Poser une question à un autre directeur de la même mission ou réunion et utiliser sa réponse.',
   'Collaboration', 1)
on conflict (slug) do nothing;

-- -----------------------------------------------------------------------------
-- Message : pièces jointes, réponse à, expéditeur humain sans agent
-- -----------------------------------------------------------------------------
drop function public.agent_record_message(uuid, text, uuid, text, jsonb);

create function public.agent_record_message(
  p_conversation_id uuid,
  p_sender          text,
  p_agent_id        uuid default null,
  p_content         text default null,
  p_metadata        jsonb default '{}'::jsonb,
  p_attachments     jsonb default '[]'::jsonb,
  p_reply_to        uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_agent_invoke();
  v_id uuid;
begin
  if p_sender not in ('user', 'agent') then
    raise exception 'Expéditeur invalide.' using errcode = 'check_violation';
  end if;
  if p_content is null or length(btrim(p_content)) = 0 then
    raise exception 'Message vide.' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.conversations c where c.id = p_conversation_id) then
    raise exception 'Conversation introuvable.' using errcode = 'P0002';
  end if;
  if p_sender = 'agent' or p_agent_id is not null then
    if p_agent_id is null or not exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = p_conversation_id and cp.agent_id = p_agent_id and cp.left_at is null
    ) then
      raise exception 'Cet agent ne participe pas à la conversation.' using errcode = 'check_violation';
    end if;
  end if;
  if jsonb_typeof(coalesce(p_attachments, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)) > 10 then
    raise exception 'Pièces jointes invalides (10 au plus).' using errcode = 'check_violation';
  end if;
  if p_reply_to is not null and not exists (
    select 1 from public.messages m where m.id = p_reply_to and m.conversation_id = p_conversation_id
  ) then
    raise exception 'Le message cité n''appartient pas à cette conversation.' using errcode = 'check_violation';
  end if;
  insert into public.messages (
    conversation_id, sender_type, sender_user_id, sender_agent_id, reply_to_message_id,
    content, attachments, metadata
  ) values (
    p_conversation_id,
    p_sender::public.actor_type,
    case when p_sender = 'user' then v_user end,
    case when p_sender = 'agent' then p_agent_id end,
    p_reply_to,
    p_content,
    coalesce(p_attachments, '[]'::jsonb),
    coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Titre, archivage
-- -----------------------------------------------------------------------------
-- Titre choisi par le PDG (définitif) et/ou état (open | archived).
create function public.conversation_update(
  p_id     uuid,
  p_title  text default null,
  p_status text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_agent_invoke();
  if p_status is not null and p_status not in ('open', 'archived') then
    raise exception 'État de conversation invalide.' using errcode = 'check_violation';
  end if;
  if p_title is not null and length(btrim(p_title)) not between 1 and 200 then
    raise exception 'Le titre doit faire de 1 à 200 caractères.' using errcode = 'check_violation';
  end if;
  update public.conversations c
     set title = coalesce(left(btrim(p_title), 200), c.title),
         title_source = case when p_title is not null then 'manual' else c.title_source end,
         status = coalesce(p_status::public.conversation_status, c.status),
         archived_at = case
           when p_status = 'archived' then coalesce(c.archived_at, now())
           when p_status = 'open' then null
           else c.archived_at end
   where c.id = p_id;
  if not found then
    raise exception 'Conversation introuvable.' using errcode = 'P0002';
  end if;
end;
$$;

-- Titre généré automatiquement : n'écrase jamais un titre choisi par le PDG.
create function public.conversation_set_generated_title(p_id uuid, p_title text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_agent_invoke();
  update public.conversations c
     set title = left(btrim(p_title), 200), title_source = 'generated'
   where c.id = p_id and c.title_source <> 'manual' and length(btrim(p_title)) between 1 and 200;
  return found;
end;
$$;

-- -----------------------------------------------------------------------------
-- Salles partagées (groupe, réunion, mission multi-directeurs)
-- -----------------------------------------------------------------------------
create function public.agent_start_room(
  p_kind        text,
  p_title       text,
  p_agent_ids   uuid[],
  p_mission_id  uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_agent_invoke();
  v_id uuid;
  v_agents uuid[] := (select coalesce(array_agg(distinct x), '{}') from unnest(p_agent_ids) as x);
begin
  if p_kind not in ('group', 'meeting', 'mission') then
    raise exception 'Type de salle invalide.' using errcode = 'check_violation';
  end if;
  if cardinality(v_agents) not between 2 and 12 then
    raise exception 'Une salle réunit de 2 à 12 directeurs.' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.agents a where a.id = any (v_agents) and a.status = 'active')
     <> cardinality(v_agents) then
    raise exception 'Tous les agents doivent exister et être actifs.' using errcode = 'P0002';
  end if;
  insert into public.conversations (kind, title, title_source, mission_id, created_by_user_id)
  values (p_kind::public.conversation_kind, left(nullif(btrim(p_title), ''), 200),
          case when nullif(btrim(p_title), '') is null then 'fallback' else 'manual' end,
          p_mission_id, v_user)
  returning id into v_id;
  insert into public.conversation_participants (conversation_id, user_id) values (v_id, v_user);
  insert into public.conversation_participants (conversation_id, agent_id)
  select v_id, x from unnest(v_agents) as x;
  return v_id;
end;
$$;

-- Composition d'une salle : retire (left_at) ou réintègre des directeurs.
create function public.conversation_set_participants(p_id uuid, p_agent_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agents uuid[] := (select coalesce(array_agg(distinct x), '{}') from unnest(p_agent_ids) as x);
begin
  perform private.require_agent_invoke();
  if not exists (
    select 1 from public.conversations c where c.id = p_id and c.kind in ('group', 'meeting', 'mission')
  ) then
    raise exception 'Seule une salle partagée peut changer de participants.' using errcode = 'check_violation';
  end if;
  if cardinality(v_agents) not between 2 and 12 then
    raise exception 'Une salle réunit de 2 à 12 directeurs.' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.agents a where a.id = any (v_agents) and a.status = 'active')
     <> cardinality(v_agents) then
    raise exception 'Tous les agents doivent exister et être actifs.' using errcode = 'P0002';
  end if;
  update public.conversation_participants cp
     set left_at = now()
   where cp.conversation_id = p_id and cp.agent_id is not null and cp.left_at is null
     and cp.agent_id <> all (v_agents);
  update public.conversation_participants cp
     set left_at = null, joined_at = now()
   where cp.conversation_id = p_id and cp.agent_id = any (v_agents) and cp.left_at is not null;
  insert into public.conversation_participants (conversation_id, agent_id)
  select p_id, x from unnest(v_agents) as x
  where not exists (
    select 1 from public.conversation_participants cp where cp.conversation_id = p_id and cp.agent_id = x
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Mission d'équipe lancée par le PDG, et livrable commun
-- -----------------------------------------------------------------------------
create function public.agent_create_team_mission(
  p_lead_agent_id uuid,
  p_agent_ids     uuid[],
  p_title         text,
  p_description   text default null,
  p_priority      public.mission_priority default 'normal'
)
returns table (mission_id uuid, reference text, conversation_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_agent_invoke();
  v_agents uuid[] := (select coalesce(array_agg(distinct x), '{}') from unnest(p_agent_ids || p_lead_agent_id) as x);
  v_mission uuid;
  v_ref text;
  v_room uuid;
begin
  if cardinality(v_agents) < 2 then
    raise exception 'Une mission multi-directeurs réunit au moins 2 directeurs.' using errcode = 'check_violation';
  end if;
  insert into public.missions (title, description, priority, status, created_by_user_id, started_at)
  values (left(btrim(p_title), 300), p_description, p_priority, 'in_progress', v_user, now())
  returning id, public.missions.reference into v_mission, v_ref;
  insert into public.mission_assignments (mission_id, agent_id, role)
  select v_mission, x, case when x = p_lead_agent_id then 'lead'::public.mission_role
                            else 'contributor'::public.mission_role end
  from unnest(v_agents) as x;
  insert into public.mission_events (mission_id, event_type, to_status, note, actor_type, actor_user_id)
  values (v_mission, 'created', 'in_progress', 'Mission multi-directeurs lancée par le PDG.', 'user', v_user);
  v_room := public.agent_start_room('mission', p_title, v_agents, v_mission);
  return query select v_mission, v_ref, v_room;
end;
$$;

-- Livrable commun : rapport publié, rattaché à la mission, et résumé de résultat de la mission.
create function public.agent_publish_deliverable(
  p_agent_id   uuid,
  p_mission_id uuid,
  p_title      text,
  p_summary    text,
  p_content    text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_department uuid;
begin
  perform private.require_agent_invoke();
  if not exists (
    select 1 from public.mission_assignments ma where ma.mission_id = p_mission_id and ma.agent_id = p_agent_id
  ) then
    raise exception 'Cet agent n''est pas affecté à la mission.' using errcode = 'check_violation';
  end if;
  select a.department_id into v_department from public.agents a where a.id = p_agent_id;
  insert into public.reports (
    report_type, status, title, summary, content, department_id, author_agent_id, mission_id, published_at
  ) values (
    'ad_hoc', 'published', left(btrim(p_title), 300), left(p_summary, 1000), p_content,
    v_department, p_agent_id, p_mission_id, now()
  )
  returning id into v_id;
  update public.missions set result_summary = left(p_summary, 1000) where id = p_mission_id;
  insert into public.mission_events (mission_id, event_type, note, actor_type, actor_agent_id)
  values (p_mission_id, 'deliverable_published', left(p_title, 300), 'agent', p_agent_id);
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Recherche dans l'historique (titres et messages). SECURITY INVOKER : la RLS s'applique.
-- Les passages trouvés sont encadrés par « << » et « >> » (jamais de HTML).
-- -----------------------------------------------------------------------------
create function public.search_conversations(
  p_query    text,
  p_agent_id uuid default null,
  p_status   text default 'open',
  p_kind     text default null,
  p_limit    integer default 20
)
returns table (
  conversation_id uuid,
  title           text,
  kind            text,
  status          text,
  last_message_at timestamptz,
  message_id      uuid,
  snippet         text,
  rank            real
)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select websearch_to_tsquery('french', p_query) as tsq,
           '%' || replace(replace(replace(p_query, '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern
  ),
  hits as (
    select distinct on (m.conversation_id)
      m.conversation_id, m.id as message_id,
      ts_headline('french', m.content, q.tsq, 'MaxWords=24, MinWords=8, StartSel=<<, StopSel=>>') as snippet,
      ts_rank(m.search_tsv, q.tsq) as rank
    from public.messages m, q
    where m.search_tsv @@ q.tsq
    order by m.conversation_id, ts_rank(m.search_tsv, q.tsq) desc
  )
  select c.id, c.title, c.kind::text, c.status::text, c.last_message_at,
         h.message_id, coalesce(h.snippet, c.title), coalesce(h.rank, 0.0)::real
  from public.conversations c
  cross join q
  left join hits h on h.conversation_id = c.id
  where length(btrim(p_query)) between 2 and 200
    and (h.conversation_id is not null or c.title ilike q.pattern)
    and (p_status is null or c.status::text = p_status)
    and (p_kind is null or c.kind::text = p_kind)
    and (p_agent_id is null or exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = c.id and cp.agent_id = p_agent_id
    ))
  order by coalesce(h.rank, 0.0) desc, c.last_message_at desc nulls last
  limit least(greatest(p_limit, 1), 50);
$$;

-- -----------------------------------------------------------------------------
-- Droits d'exécution
-- -----------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.agent_record_message(uuid, text, uuid, text, jsonb, jsonb, uuid)',
    'public.conversation_update(uuid, text, text)',
    'public.conversation_set_generated_title(uuid, text)',
    'public.agent_start_room(text, text, uuid[], uuid)',
    'public.conversation_set_participants(uuid, uuid[])',
    'public.agent_create_team_mission(uuid, uuid[], text, text, public.mission_priority)',
    'public.agent_publish_deliverable(uuid, uuid, text, text, text)',
    'public.search_conversations(text, uuid, text, text, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
