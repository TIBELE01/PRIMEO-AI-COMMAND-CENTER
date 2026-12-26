-- =============================================================================
-- 4200 — Primeo Link : pont entre le Command Center et OpenCode (Termux)
--
-- Architecture validée :
--   Navigateur ─▶ PWA/API (Render Free) ─▶ Supabase
--                                              ▲  HTTPS sortant uniquement
--                        Termux « Primeo Link » ┘ ─▶ API locale OpenCode (loopback)
--
-- Aucune donnée OpenCode n'est exposée publiquement : le connecteur initie toutes les
-- connexions (battement, récupération des commandes, remontée des messages et états).
-- Ces tables ne sont accessibles qu'au rôle `service_role` (API) ; le fondateur y accède
-- uniquement via l'API, qui vérifie les permissions `opencode.read` / `opencode.manage`.
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('opencode.read',   'Équipe IA', 'Consulter l''équipe OpenCode, les conversations, missions et validations'),
  ('opencode.manage', 'Équipe IA', 'Dialoguer avec les agents, décider des validations et gérer Primeo Link')
on conflict (code) do nothing;

-- -----------------------------------------------------------------------------
-- Connecteurs Primeo Link (un par appareil/heure ; jeton stocké haché en SHA-256)
-- -----------------------------------------------------------------------------
create table public.opencode_connectors (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique check (length(btrim(name)) between 1 and 80),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  version      text,
  last_seen_at timestamptz,
  metadata     jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Agents OpenCode synchronisés (24 agents : DG IA, 7 directions, 16 opérationnels)
-- -----------------------------------------------------------------------------
create table public.opencode_agents (
  id             uuid primary key default gen_random_uuid(),
  opencode_id    text not null unique check (length(btrim(opencode_id)) between 1 and 120),
  name           text not null check (length(btrim(name)) between 1 and 120),
  display_name   text not null check (length(btrim(display_name)) between 1 and 160),
  description    text,
  role           text not null check (role in ('dg', 'direction', 'operationnel')),
  direction      text,
  mode           text,
  model_provider text,
  model_name     text,
  color          text,
  sort_order     integer not null default 0,
  is_primary     boolean not null default false,
  metadata       jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  synced_at      timestamptz not null default now(),
  created_at     timestamptz not null default now()
);

-- Un seul agent principal (DG IA, interlocuteur privilégié du fondateur).
create unique index opencode_agents_primary_idx on public.opencode_agents (is_primary) where is_primary;

-- -----------------------------------------------------------------------------
-- Conversations directes fondateur ↔ agent (une par agent)
-- -----------------------------------------------------------------------------
create table public.opencode_threads (
  id                  uuid primary key default gen_random_uuid(),
  agent_id            uuid not null references public.opencode_agents (id) on delete cascade,
  title               text not null default '' check (length(title) <= 200),
  opencode_session_id text,
  directory           text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  last_message_at     timestamptz
);
create unique index opencode_threads_agent_idx on public.opencode_threads (agent_id);
create unique index opencode_threads_session_idx on public.opencode_threads (opencode_session_id)
  where opencode_session_id is not null;

create table public.opencode_messages (
  id                  uuid primary key default gen_random_uuid(),
  thread_id           uuid not null references public.opencode_threads (id) on delete cascade,
  role                text not null check (role in ('user', 'assistant', 'system')),
  content             text not null default '' check (length(content) <= 200000),
  status              text not null default 'queued'
                        check (status in ('queued', 'sent', 'streaming', 'done', 'error')),
  opencode_message_id text,
  metadata            jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index opencode_messages_thread_idx on public.opencode_messages (thread_id, created_at);
create unique index opencode_messages_opencode_idx on public.opencode_messages (thread_id, opencode_message_id)
  where opencode_message_id is not null;

-- -----------------------------------------------------------------------------
-- File de commandes sortantes (le connecteur les récupère ; rien n'est poussé vers Termux)
-- -----------------------------------------------------------------------------
create table public.opencode_commands (
  id           uuid primary key default gen_random_uuid(),
  connector_id uuid references public.opencode_connectors (id) on delete set null,
  kind         text not null
                 check (kind in ('prompt', 'permission_reply', 'interrupt', 'sync', 'decision_write')),
  payload      jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  status       text not null default 'queued'
                 check (status in ('queued', 'claimed', 'done', 'error')),
  attempts     integer not null default 0 check (attempts >= 0),
  claimed_at   timestamptz,
  completed_at timestamptz,
  result       jsonb,
  error        text check (error is null or length(error) <= 4000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index opencode_commands_queue_idx on public.opencode_commands (status, created_at);
create index opencode_commands_connector_idx on public.opencode_commands (connector_id) where connector_id is not null;

-- Réclamation atomique d'un lot de commandes par le connecteur (une seule fois chacune).
create function public.opencode_claim_commands(p_connector_id uuid, p_limit integer default 3)
returns setof public.opencode_commands
language sql
security definer
set search_path = ''
as $$
  with picked as (
    select c.id
    from public.opencode_commands c
    where c.attempts < 5
      and (
        c.status = 'queued'
        or (c.status = 'claimed' and c.claimed_at < now() - interval '5 minutes')
      )
    order by c.created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 3), 10))
  )
  update public.opencode_commands c
     set status = 'claimed',
         connector_id = p_connector_id,
         claimed_at = now(),
         attempts = c.attempts + 1,
         updated_at = now()
    from picked
   where c.id = picked.id
  returning c.*;
$$;

revoke all on function public.opencode_claim_commands(uuid, integer) from public, anon, authenticated;
grant execute on function public.opencode_claim_commands(uuid, integer) to service_role;

-- -----------------------------------------------------------------------------
-- Demandes de permission OpenCode (réponse limitée à once / reject — jamais always)
-- -----------------------------------------------------------------------------
create table public.opencode_permission_requests (
  id               uuid primary key default gen_random_uuid(),
  request_id       text not null unique,
  session_id       text not null,
  thread_id        uuid references public.opencode_threads (id) on delete set null,
  agent_opencode_id text,
  action           text not null,
  resources        jsonb not null default '[]'::jsonb check (jsonb_typeof(resources) = 'array'),
  message          text,
  metadata         jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  status           text not null default 'pending'
                     check (status in ('pending', 'approved', 'rejected', 'expired')),
  decision_message text,
  decided_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index opencode_permission_requests_pending_idx on public.opencode_permission_requests (created_at)
  where status = 'pending';
create index opencode_permission_requests_session_idx on public.opencode_permission_requests (session_id);

-- -----------------------------------------------------------------------------
-- Validations issues de primeo-ai-team (demandes de validation + tâches fondateur N2)
-- -----------------------------------------------------------------------------
create table public.team_requests (
  id           text primary key check (length(id) between 1 and 200),
  title        text not null check (length(btrim(title)) between 1 and 500),
  description  text,
  category     text,
  priority     text,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'refused')),
  source_file  text,
  metadata     jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.team_decisions (
  id          uuid primary key default gen_random_uuid(),
  request_id  text not null references public.team_requests (id) on delete cascade,
  decision    text not null check (decision in ('approved', 'refused')),
  comment     text check (comment is null or length(comment) <= 4000),
  file_name   text not null check (file_name ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,160}\.md$'),
  file_path   text,
  status      text not null default 'queued' check (status in ('queued', 'written', 'error')),
  error       text check (error is null or length(error) <= 4000),
  decided_by  uuid references public.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  written_at  timestamptz
);
create index team_decisions_request_idx on public.team_decisions (request_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Instantané de l'espace de travail primeo-ai-team (missions, rapports, journal, etc.)
-- -----------------------------------------------------------------------------
create table public.opencode_snapshots (
  kind      text primary key check (kind ~ '^[a-z_]+$'),
  payload   jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  synced_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Horodatage automatique
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'opencode_connectors', 'opencode_threads', 'opencode_messages', 'opencode_commands',
    'opencode_permission_requests', 'team_requests'
  ] loop
    execute format(
      'create trigger %I before update on public.%I for each row execute function private.set_updated_at()',
      t || '_set_updated_at', t
    );
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- RLS et droits : accès réservé au service_role (l'API applique les permissions)
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'opencode_connectors', 'opencode_agents', 'opencode_threads', 'opencode_messages',
    'opencode_commands', 'opencode_permission_requests', 'team_requests', 'team_decisions',
    'opencode_snapshots'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end;
$$;
