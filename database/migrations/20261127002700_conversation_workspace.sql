-- =============================================================================
-- 2700 — Espace de conversation : réécriture, recherche avancée, modèles, dossiers
--
--   - `messages.superseded_at` : régénération / édition NON destructives. Les messages remplacés
--     restent en base (traçabilité) mais disparaissent de l'historique, de l'IA et de la recherche ;
--   - `conversation_rewind` : marque comme remplacés un message et tous ceux qui le suivent ;
--   - `search_messages` : recherche par mot-clé, directeur, période, type (mission, rapport, décision),
--     triable, avec total (pagination et export) ;
--   - `message_templates` : modèles de messages personnels du PDG (variables `{{nom}}`, raccourci `/x`) ;
--   - `conversation_folders` + `conversations.pinned_at` / `folder_id` : épinglage et dossiers.
-- Écritures sur `conversations` : fonction SECURITY DEFINER gardée par `agents.invoke`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Réécriture non destructive
-- -----------------------------------------------------------------------------
alter table public.messages add column superseded_at timestamptz;

create index messages_active_idx
  on public.messages (conversation_id, created_at)
  where superseded_at is null;

-- Marque comme remplacés le message ciblé et tous les suivants. Retourne leur nombre.
-- p_expect_sender : 'user' (édition) ou 'agent' (régénération) ; null = pas de contrôle.
create function public.conversation_rewind(
  p_conversation_id uuid,
  p_from_message_id uuid,
  p_expect_sender   text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz;
  v_sender text;
  v_count integer;
begin
  perform private.require_agent_invoke();
  if p_expect_sender is not null and p_expect_sender not in ('user', 'agent') then
    raise exception 'Expéditeur attendu invalide.' using errcode = 'check_violation';
  end if;
  select m.created_at, m.sender_type::text into v_at, v_sender
    from public.messages m
   where m.id = p_from_message_id and m.conversation_id = p_conversation_id and m.superseded_at is null;
  if v_at is null then
    raise exception 'Message introuvable dans cette conversation.' using errcode = 'P0002';
  end if;
  if p_expect_sender is not null and v_sender <> p_expect_sender then
    raise exception 'Ce message ne peut pas être réécrit (expéditeur « % »).', v_sender
      using errcode = 'check_violation';
  end if;
  update public.messages m
     set superseded_at = now()
   where m.conversation_id = p_conversation_id and m.superseded_at is null and m.created_at >= v_at;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- La recherche de conversations ignore les messages remplacés.
create or replace function public.search_conversations(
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
    where m.search_tsv @@ q.tsq and m.superseded_at is null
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
-- Recherche avancée dans les messages. SECURITY INVOKER : la RLS s'applique.
--   p_type : mission (conversation de mission ou création de tâche), report (synthèse, livrable),
--            decision (décision proposée à l'arbitrage) ; null = tous.
--   p_sort : relevance | recent | oldest. Sans mot-clé, « relevance » équivaut à « recent ».
--   total_count : nombre total de résultats (pour la pagination et l'export).
-- Les passages trouvés sont encadrés par « << » et « >> » (jamais de HTML).
-- -----------------------------------------------------------------------------
create function public.search_messages(
  p_query    text default null,
  p_agent_id uuid default null,
  p_from     timestamptz default null,
  p_to       timestamptz default null,
  p_type     text default null,
  p_sort     text default 'relevance',
  p_status   text default null,
  p_limit    integer default 20,
  p_offset   integer default 0
)
returns table (
  message_id          uuid,
  conversation_id     uuid,
  conversation_title  text,
  conversation_kind   text,
  conversation_status text,
  sender_type         text,
  sender_agent_id     uuid,
  sender_name         text,
  message_kind        text,
  message_type        text,
  content             text,
  snippet             text,
  created_at          timestamptz,
  rank                real,
  total_count         bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_query text := nullif(btrim(coalesce(p_query, '')), '');
  v_tsq tsquery;
begin
  if v_query is not null and length(v_query) not between 2 and 200 then
    raise exception 'Le mot-clé doit faire de 2 à 200 caractères.' using errcode = 'check_violation';
  end if;
  if p_type is not null and p_type not in ('mission', 'report', 'decision') then
    raise exception 'Type de message invalide.' using errcode = 'check_violation';
  end if;
  if p_sort not in ('relevance', 'recent', 'oldest') then
    raise exception 'Tri invalide.' using errcode = 'check_violation';
  end if;
  if v_query is not null then
    v_tsq := websearch_to_tsquery('french', v_query);
  end if;

  return query
  with typed as (
    select
      m.id, m.conversation_id, m.sender_type, m.sender_agent_id, m.content, m.created_at, m.search_tsv,
      c.title, c.kind, c.status, c.mission_id,
      m.metadata ->> 'kind' as mkind,
      case
        when jsonb_path_exists(m.metadata, '$.toolCalls[*] ? (@.tool == "propose_decision")') then 'decision'
        when m.metadata ->> 'kind' in ('synthesis', 'deliverable') then 'report'
        when c.mission_id is not null or c.kind = 'mission'
             or jsonb_path_exists(m.metadata, '$.toolCalls[*] ? (@.tool == "create_task")') then 'mission'
        else 'message'
      end as mtype,
      (jsonb_path_exists(m.metadata, '$.toolCalls[*] ? (@.tool == "propose_decision")')) as is_decision,
      (m.metadata ->> 'kind' in ('synthesis', 'deliverable')) as is_report,
      (c.mission_id is not null or c.kind = 'mission'
        or jsonb_path_exists(m.metadata, '$.toolCalls[*] ? (@.tool == "create_task")')) as is_mission
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    where m.superseded_at is null
      and m.sender_type in ('user', 'agent')
      and (v_tsq is null or m.search_tsv @@ v_tsq)
      and (p_from is null or m.created_at >= p_from)
      and (p_to is null or m.created_at < p_to)
      and (p_status is null or c.status::text = p_status)
      and (p_agent_id is null or m.sender_agent_id = p_agent_id or (
        m.sender_type = 'user' and exists (
          select 1 from public.conversation_participants cp
          where cp.conversation_id = m.conversation_id and cp.agent_id = p_agent_id)))
  ),
  filtered as (
    select t.*, count(*) over () as total
    from typed t
    where p_type is null
       or (p_type = 'decision' and t.is_decision)
       or (p_type = 'report' and t.is_report)
       or (p_type = 'mission' and t.is_mission)
  )
  select f.id, f.conversation_id, f.title, f.kind::text, f.status::text, f.sender_type::text,
         f.sender_agent_id, a.display_name, f.mkind, f.mtype, f.content,
         case when v_tsq is null then left(f.content, 240)
              else ts_headline('french', f.content, v_tsq, 'MaxWords=28, MinWords=10, StartSel=<<, StopSel=>>') end,
         f.created_at,
         case when v_tsq is null then 0.0 else ts_rank(f.search_tsv, v_tsq) end::real,
         f.total
  from filtered f
  left join public.agents a on a.id = f.sender_agent_id
  order by
    case when p_sort = 'relevance' and v_tsq is not null then ts_rank(f.search_tsv, v_tsq) end desc nulls last,
    case when p_sort = 'oldest' then f.created_at end asc,
    f.created_at desc
  limit least(greatest(p_limit, 1), 200)
  offset greatest(p_offset, 0);
end;
$$;

-- -----------------------------------------------------------------------------
-- Modèles de messages (personnels)
-- -----------------------------------------------------------------------------
create table public.message_templates (
  id                uuid primary key default gen_random_uuid(),
  owner_user_id     uuid not null default auth.uid() references public.users (id) on delete cascade,
  title             text not null check (length(btrim(title)) between 1 and 120),
  body              text not null check (length(btrim(body)) between 1 and 4000),
  category          text not null default 'general' check (category in ('rapport', 'mission', 'analyse', 'decision', 'general')),
  shortcut          text check (shortcut is null or shortcut ~ '^[a-z0-9][a-z0-9-]{1,29}$'),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create unique index message_templates_shortcut_uniq
  on public.message_templates (owner_user_id, shortcut) where shortcut is not null;
create index message_templates_owner_idx on public.message_templates (owner_user_id, title);

create trigger message_templates_touch before update on public.message_templates
  for each row execute function private.set_updated_at();

alter table public.message_templates enable row level security;

grant select on public.message_templates to authenticated;
grant insert (title, body, category, shortcut) on public.message_templates to authenticated;
grant update (title, body, category, shortcut) on public.message_templates to authenticated;
grant delete on public.message_templates to authenticated;

create policy message_templates_select on public.message_templates
  for select to authenticated using (owner_user_id = (select auth.uid()));
create policy message_templates_insert on public.message_templates
  for insert to authenticated with check (owner_user_id = (select auth.uid()));
create policy message_templates_update on public.message_templates
  for update to authenticated
  using (owner_user_id = (select auth.uid())) with check (owner_user_id = (select auth.uid()));
create policy message_templates_delete on public.message_templates
  for delete to authenticated using (owner_user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- Dossiers thématiques et épinglage
-- -----------------------------------------------------------------------------
create table public.conversation_folders (
  id              uuid primary key default gen_random_uuid(),
  owner_user_id   uuid not null default auth.uid() references public.users (id) on delete cascade,
  name            text not null check (length(btrim(name)) between 1 and 80),
  color           text not null default 'blue' check (color in ('blue', 'green', 'amber', 'red', 'violet', 'slate')),
  position        integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index conversation_folders_name_uniq
  on public.conversation_folders (owner_user_id, lower(btrim(name)));

create trigger conversation_folders_touch before update on public.conversation_folders
  for each row execute function private.set_updated_at();

alter table public.conversation_folders enable row level security;

grant select on public.conversation_folders to authenticated;
grant insert (name, color, position) on public.conversation_folders to authenticated;
grant update (name, color, position) on public.conversation_folders to authenticated;
grant delete on public.conversation_folders to authenticated;

create policy conversation_folders_select on public.conversation_folders
  for select to authenticated using (owner_user_id = (select auth.uid()));
create policy conversation_folders_insert on public.conversation_folders
  for insert to authenticated with check (owner_user_id = (select auth.uid()));
create policy conversation_folders_update on public.conversation_folders
  for update to authenticated
  using (owner_user_id = (select auth.uid())) with check (owner_user_id = (select auth.uid()));
create policy conversation_folders_delete on public.conversation_folders
  for delete to authenticated using (owner_user_id = (select auth.uid()));

alter table public.conversations
  add column pinned_at timestamptz,
  add column folder_id uuid references public.conversation_folders (id) on delete set null;

create index conversations_pinned_idx on public.conversations (pinned_at desc) where pinned_at is not null;
create index conversations_folder_idx on public.conversations (folder_id) where folder_id is not null;

-- Épingle / désépingle et/ou range une conversation (p_clear_folder = true : retire du dossier).
create function public.conversation_organize(
  p_id           uuid,
  p_pinned       boolean default null,
  p_folder_id    uuid default null,
  p_clear_folder boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_agent_invoke();
  if p_folder_id is not null and not exists (
    select 1 from public.conversation_folders f
     where f.id = p_folder_id and f.owner_user_id = (select auth.uid())
  ) then
    raise exception 'Dossier introuvable.' using errcode = 'P0002';
  end if;
  update public.conversations c
     set pinned_at = case when p_pinned is true then coalesce(c.pinned_at, now())
                          when p_pinned is false then null
                          else c.pinned_at end,
         folder_id = case when p_clear_folder then null
                          when p_folder_id is not null then p_folder_id
                          else c.folder_id end
   where c.id = p_id;
  if not found then
    raise exception 'Conversation introuvable.' using errcode = 'P0002';
  end if;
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
    'public.conversation_rewind(uuid, uuid, text)',
    'public.search_conversations(text, uuid, text, text, integer)',
    'public.search_messages(text, uuid, timestamptz, timestamptz, text, text, text, integer, integer)',
    'public.conversation_organize(uuid, boolean, uuid, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
