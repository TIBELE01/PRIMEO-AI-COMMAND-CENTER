-- =============================================================================
-- P76 — Automatisation n8n  ·  P77 — Zoho et MCP
-- =============================================================================
-- Les agents n'appellent jamais un service externe directement : ils passent par des CAPACITÉS que le PDG
-- leur accorde (niveau 1 autonome, 2 validation, 3 décision humaine), bornées et journalisées.
--
--  * Workflows n8n : un CATALOGUE de workflows déclarés par le PDG (slug, chemin du webhook n8n, champs
--    attendus). Un agent demande l'exécution d'un workflow du catalogue ; l'exécution est un traitement de la
--    file (arrêt d'urgence, quotas, reprises). n8n répond directement ou rappelle l'API (rappel signé) ;
--    le résultat est conservé dans `workflow_runs`.
--  * Serveurs MCP : un REGISTRE de serveurs (URL HTTPS, secret dans le coffre, liste blanche d'outils,
--    outils de lecture distingués des outils d'action).
--  * Zoho : configuré par variables d'environnement ; aucune table.
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('integrations.read',   'Intégrations', 'Consulter les connecteurs, les workflows et leurs exécutions'),
  ('integrations.manage', 'Intégrations', 'Déclarer les workflows et serveurs MCP, lancer et tester les connecteurs');
insert into public.role_permissions (role, permission) values ('administrator', 'integrations.read');

-- Connecteurs (lignes de la table existante `integrations`) : la configuration non secrète y est visible.
insert into public.integrations (slug, provider, name, status) values
  ('n8n', 'n8n', 'n8n — automatisation de workflows', 'not_configured'),
  ('zoho', 'zoho', 'Zoho — CRM, Books, People', 'not_configured'),
  ('mcp', 'mcp', 'MCP — outils externes (Model Context Protocol)', 'active')
on conflict (slug) do nothing;

-- -----------------------------------------------------------------------------
-- Workflows n8n
-- -----------------------------------------------------------------------------
create table public.workflow_definitions (
  id               uuid primary key default gen_random_uuid(),
  slug             text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 60),
  name             text not null check (length(btrim(name)) between 3 and 120),
  description      text not null check (length(btrim(description)) between 10 and 1000),
  -- Segment de chemin du webhook n8n : {N8N_BASE_URL}/webhook/{webhook_path}
  webhook_path     text not null check (webhook_path ~ '^[A-Za-z0-9][A-Za-z0-9_/-]{0,119}$' and webhook_path !~ '\.\.'),
  -- Champs attendus : [{name, type: string|number|boolean, required, description}]
  input_fields     jsonb not null default '[]'::jsonb check (jsonb_typeof(input_fields) = 'array'),
  timeout_seconds  integer not null default 120 check (timeout_seconds between 5 and 900),
  is_enabled       boolean not null default true,
  created_by       uuid references public.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index workflow_definitions_created_by_idx on public.workflow_definitions (created_by) where created_by is not null;
create trigger workflow_definitions_set_updated_at before update on public.workflow_definitions
  for each row execute function private.set_updated_at();

create table public.workflow_runs (
  id                uuid primary key default gen_random_uuid(),
  workflow_id       uuid not null references public.workflow_definitions (id) on delete restrict,
  agent_id          uuid references public.agents (id) on delete set null,
  mission_id        uuid references public.missions (id) on delete set null,
  requested_by      uuid references public.users (id) on delete set null,
  status            text not null default 'queued'
                      check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  input             jsonb not null default '{}'::jsonb check (jsonb_typeof(input) = 'object'),
  output            jsonb,
  error             text check (error is null or length(error) <= 2000),
  job_id            uuid references public.jobs (id) on delete set null,
  attempts          integer not null default 0,
  -- Attente d'un rappel de n8n (workflow asynchrone) : la fin est alors posée par le rappel signé.
  awaiting_callback boolean not null default false,
  started_at        timestamptz,
  finished_at       timestamptz,
  created_at        timestamptz not null default now()
);
create index workflow_runs_workflow_idx on public.workflow_runs (workflow_id, created_at desc);
create index workflow_runs_agent_idx on public.workflow_runs (agent_id, created_at desc) where agent_id is not null;
create index workflow_runs_mission_idx on public.workflow_runs (mission_id) where mission_id is not null;
create index workflow_runs_requested_by_idx on public.workflow_runs (requested_by) where requested_by is not null;
create index workflow_runs_job_idx on public.workflow_runs (job_id) where job_id is not null;
create index workflow_runs_status_idx on public.workflow_runs (status, created_at desc);

-- -----------------------------------------------------------------------------
-- Serveurs MCP
-- -----------------------------------------------------------------------------
create table public.mcp_servers (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 60),
  name           text not null check (length(btrim(name)) between 3 and 120),
  url            text not null check (url ~ '^https://[^\s/]+(/[^\s]*)?$' and length(url) <= 500),
  -- Nom du secret dans le coffre (intégration « mcp ») : jeton « Bearer » envoyé au serveur. Facultatif.
  secret_name    text check (secret_name is null or secret_name ~ '^[a-z0-9]+(_[a-z0-9]+)*$'),
  -- Liste blanche : seuls ces outils sont appelables. `read_tools` ⊂ allowed_tools : appelables en autonomie
  -- (lecture) ; les autres exigent une capacité d'action (validation du PDG).
  allowed_tools  text[] not null default '{}',
  read_tools     text[] not null default '{}',
  is_enabled     boolean not null default true,
  tools_cache    jsonb not null default '[]'::jsonb check (jsonb_typeof(tools_cache) = 'array'),
  last_check_at  timestamptz,
  last_status    text check (last_status in ('ok', 'error')),
  last_error     text check (last_error is null or length(last_error) <= 1000),
  created_by     uuid references public.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint mcp_servers_read_within_allowed check (read_tools <@ allowed_tools)
);
create index mcp_servers_created_by_idx on public.mcp_servers (created_by) where created_by is not null;
create trigger mcp_servers_set_updated_at before update on public.mcp_servers
  for each row execute function private.set_updated_at();

alter table public.workflow_definitions enable row level security;
alter table public.workflow_runs enable row level security;
alter table public.mcp_servers enable row level security;
revoke all on public.workflow_definitions, public.workflow_runs, public.mcp_servers from anon;
revoke insert, update, delete, truncate on public.workflow_definitions, public.workflow_runs, public.mcp_servers from authenticated;
grant select on public.workflow_definitions, public.workflow_runs, public.mcp_servers to authenticated;
create policy workflow_definitions_select on public.workflow_definitions
  for select to authenticated using ((select private.has_permission('integrations.read')));
create policy workflow_runs_select on public.workflow_runs
  for select to authenticated using ((select private.has_permission('integrations.read')));
create policy mcp_servers_select on public.mcp_servers
  for select to authenticated using ((select private.has_permission('integrations.read')));

insert into public.job_policies (kind, title, description, max_attempts, backoff_seconds, timeout_seconds) values
  ('workflow_run', 'Exécution d''un workflow n8n',
   'Appelle le webhook n8n du workflow demandé (signature HMAC) et enregistre le résultat.', 3, 60, 600);

-- -----------------------------------------------------------------------------
-- Aides JSON
-- -----------------------------------------------------------------------------
create function private.workflow_json(w public.workflow_definitions)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', w.id, 'slug', w.slug, 'name', w.name, 'description', w.description,
    'webhookPath', w.webhook_path, 'inputFields', w.input_fields, 'timeoutSeconds', w.timeout_seconds,
    'isEnabled', w.is_enabled, 'createdAt', w.created_at);
$$;
revoke all on function private.workflow_json(public.workflow_definitions) from public, anon, authenticated;

create function private.workflow_run_json(r public.workflow_runs, p_detail boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id, 'status', r.status, 'workflowId', r.workflow_id,
    'workflow', (select jsonb_build_object('slug', w.slug, 'name', w.name) from public.workflow_definitions w where w.id = r.workflow_id),
    'agent', (select jsonb_build_object('id', a.id, 'name', a.display_name) from public.agents a where a.id = r.agent_id),
    'missionId', r.mission_id, 'jobId', r.job_id, 'attempts', r.attempts,
    'awaitingCallback', r.awaiting_callback, 'error', r.error,
    'startedAt', r.started_at, 'finishedAt', r.finished_at, 'createdAt', r.created_at)
  || case when p_detail then jsonb_build_object('input', r.input, 'output', r.output) else '{}'::jsonb end;
$$;
revoke all on function private.workflow_run_json(public.workflow_runs, boolean) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Catalogue (PDG)
-- -----------------------------------------------------------------------------
-- p_data : {slug, name, description, webhookPath, inputFields?, timeoutSeconds?, isEnabled?}
create function public.workflow_definition_save(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('integrations.manage');
  v_id uuid := p_id;
  v_fields jsonb := coalesce(p_data -> 'inputFields', '[]'::jsonb);
  f jsonb;
begin
  if jsonb_typeof(v_fields) <> 'array' or jsonb_array_length(v_fields) > 20 then
    raise exception 'Champs attendus invalides (20 au plus).' using errcode = '22023';
  end if;
  for f in select * from jsonb_array_elements(v_fields) loop
    if jsonb_typeof(f) <> 'object' or coalesce(f ->> 'name', '') !~ '^[A-Za-z][A-Za-z0-9_]{0,39}$'
       or coalesce(f ->> 'type', '') not in ('string', 'number', 'boolean') then
      raise exception 'Chaque champ attendu a un nom (lettres, chiffres, _) et un type string, number ou boolean.'
        using errcode = '22023';
    end if;
  end loop;
  begin
    if v_id is null then
      insert into public.workflow_definitions (slug, name, description, webhook_path, input_fields, timeout_seconds,
        is_enabled, created_by)
      values (p_data ->> 'slug', btrim(coalesce(p_data ->> 'name', '')), btrim(coalesce(p_data ->> 'description', '')),
        p_data ->> 'webhookPath', v_fields, coalesce(nullif(p_data ->> 'timeoutSeconds', '')::integer, 120),
        coalesce((p_data ->> 'isEnabled')::boolean, true), v_user)
      returning id into v_id;
    else
      update public.workflow_definitions set slug = coalesce(p_data ->> 'slug', slug),
        name = btrim(coalesce(p_data ->> 'name', name)), description = btrim(coalesce(p_data ->> 'description', description)),
        webhook_path = coalesce(p_data ->> 'webhookPath', webhook_path), input_fields = v_fields,
        timeout_seconds = coalesce(nullif(p_data ->> 'timeoutSeconds', '')::integer, timeout_seconds),
        is_enabled = coalesce((p_data ->> 'isEnabled')::boolean, is_enabled)
      where id = v_id;
      if not found then raise exception 'Workflow introuvable.' using errcode = 'P0002'; end if;
    end if;
  exception
    when unique_violation then
      raise exception 'Un workflow porte déjà cet identifiant.' using errcode = '55000';
    when check_violation then
      raise exception 'Workflow invalide : vérifiez l''identifiant, le nom, la description et le chemin du webhook.'
        using errcode = '22023';
  end;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'workflow.saved', 'success', 'workflow', v_id,
    jsonb_build_object('slug', p_data ->> 'slug'));
  return v_id;
end;
$$;

create function public.workflow_definition_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('integrations.manage');
begin
  if exists (select 1 from public.workflow_runs where workflow_id = p_id) then
    -- L'historique est conservé : on désactive au lieu de supprimer.
    update public.workflow_definitions set is_enabled = false where id = p_id;
  else
    delete from public.workflow_definitions where id = p_id;
  end if;
  if not found then raise exception 'Workflow introuvable.' using errcode = 'P0002'; end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'workflow.removed', 'success', 'workflow', p_id, '{}'::jsonb);
end;
$$;

-- Catalogue visible : PDG (lecture) ou agent (outil de découverte).
create function public.workflow_catalog(p_enabled_only boolean default true)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.can_read_as('integrations.read') then
    perform private.require_agent_invoke();
  end if;
  return jsonb_build_object('items', (
    select coalesce(jsonb_agg(private.workflow_json(w) order by w.name), '[]'::jsonb)
    from public.workflow_definitions w where (not p_enabled_only or w.is_enabled)));
end;
$$;

-- -----------------------------------------------------------------------------
-- Exécutions
-- -----------------------------------------------------------------------------
-- Demande d'exécution (agent, ou PDG pour un essai) : valide les champs attendus puis met en file.
create function public.workflow_run_start(
  p_slug text, p_input jsonb, p_agent_id uuid default null, p_mission_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  w public.workflow_definitions%rowtype;
  f jsonb;
  v_val jsonb;
  v_input jsonb := coalesce(p_input, '{}'::jsonb);
  v_run uuid;
  v_job uuid;
begin
  if p_agent_id is not null then
    v_user := private.require_agent_invoke();
  else
    v_user := private.require_human('integrations.manage');
  end if;
  select * into w from public.workflow_definitions where slug = p_slug;
  if not found or not w.is_enabled then
    raise exception 'Workflow introuvable ou désactivé.' using errcode = 'P0002';
  end if;
  if jsonb_typeof(v_input) <> 'object' or length(v_input::text) > 20000 then
    raise exception 'Les données du workflow doivent former un objet de 20 000 caractères au plus.' using errcode = '22023';
  end if;
  if p_agent_id is not null and not exists (select 1 from public.agents where id = p_agent_id and status = 'active') then
    raise exception 'Agent introuvable ou inactif.' using errcode = 'P0002';
  end if;
  for f in select * from jsonb_array_elements(w.input_fields) loop
    v_val := v_input -> (f ->> 'name');
    if (v_val is null or v_val = 'null'::jsonb) then
      if coalesce((f ->> 'required')::boolean, false) then
        raise exception 'Champ obligatoire manquant : %.', f ->> 'name' using errcode = '22023';
      end if;
    elsif jsonb_typeof(v_val) <> (f ->> 'type') then
      raise exception 'Le champ % doit être de type %.', f ->> 'name', f ->> 'type' using errcode = '22023';
    end if;
  end loop;
  -- Limite par agent : 30 demandes par heure (protège n8n et les services branchés derrière).
  if p_agent_id is not null and (select count(*) from public.workflow_runs
       where agent_id = p_agent_id and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Trop de workflows demandés par cet agent sur la dernière heure (30 au plus).' using errcode = 'P0429';
  end if;
  insert into public.workflow_runs (workflow_id, agent_id, mission_id, requested_by, input)
  values (w.id, p_agent_id, p_mission_id, v_user, v_input)
  returning id into v_run;
  v_job := private.job_insert('workflow_run', 'Workflow ' || w.name,
    jsonb_build_object('runId', v_run), 5::smallint, now(), p_agent_id, p_mission_id, null, null, v_user);
  update public.workflow_runs set job_id = v_job where id = v_run;
  insert into public.activity_logs (actor_type, actor_user_id, actor_agent_id, action, outcome, entity_type, entity_id,
    mission_id, details)
  values (case when p_agent_id is null then 'user' else 'agent' end::public.actor_type,
    case when p_agent_id is null then v_user end, p_agent_id, 'workflow.requested', 'success', 'workflow_run', v_run,
    p_mission_id, jsonb_build_object('workflow', w.slug));
  return jsonb_build_object('runId', v_run, 'status', 'queued');
end;
$$;

create function public.workflow_run_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r public.workflow_runs%rowtype;
begin
  if not private.can_read_as('integrations.read') then
    perform private.require_agent_invoke();
  end if;
  select * into r from public.workflow_runs where id = p_id;
  if not found then raise exception 'Exécution introuvable.' using errcode = 'P0002'; end if;
  return private.workflow_run_json(r, true);
end;
$$;

-- p_filter : {workflowId?, status?, agentId?, limit?, offset?}
create function public.workflow_runs_list(p_filter jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer := coalesce(nullif(p_filter ->> 'limit', '')::integer, 30);
  v_offset integer := coalesce(nullif(p_filter ->> 'offset', '')::integer, 0);
begin
  perform private.require_human('integrations.read');
  if v_limit not between 1 and 100 or v_offset < 0 then
    raise exception 'Pagination invalide.' using errcode = '22023';
  end if;
  return (
    with f as (
      select r.* from public.workflow_runs r
      where (nullif(p_filter ->> 'workflowId', '') is null or r.workflow_id = (p_filter ->> 'workflowId')::uuid)
        and (nullif(p_filter ->> 'status', '') is null or r.status = p_filter ->> 'status')
        and (nullif(p_filter ->> 'agentId', '') is null or r.agent_id = (p_filter ->> 'agentId')::uuid)
    )
    select jsonb_build_object(
      'total', (select count(*) from f),
      'items', (select coalesce(jsonb_agg(private.workflow_run_json(x, true) order by x.created_at desc, x.id), '[]'::jsonb)
                from (select * from f order by created_at desc, id limit v_limit offset v_offset) x)));
end;
$$;

create function public.workflow_run_cancel(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('integrations.manage');
  r public.workflow_runs%rowtype;
begin
  select * into r from public.workflow_runs where id = p_id for update;
  if not found then raise exception 'Exécution introuvable.' using errcode = 'P0002'; end if;
  if r.status not in ('queued', 'running') then
    raise exception 'Cette exécution est déjà terminée.' using errcode = '55000';
  end if;
  update public.workflow_runs set status = 'cancelled', finished_at = now(), awaiting_callback = false,
    error = 'Annulée par le PDG.' where id = p_id;
  update public.jobs set status = 'cancelled', finished_at = now()
  where id = r.job_id and status in ('queued', 'running');
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'workflow.cancelled', 'success', 'workflow_run', p_id, '{}'::jsonb);
end;
$$;

-- Moteur de traitement (service) : début de l'appel. Renvoie ce qu'il faut pour appeler n8n.
create function public.workflow_run_begin(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.workflow_runs%rowtype;
  w public.workflow_definitions%rowtype;
begin
  if not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Réservé au moteur de traitement.' using errcode = '42501';
  end if;
  select * into r from public.workflow_runs where id = p_id for update;
  if not found then raise exception 'Exécution introuvable.' using errcode = 'P0002'; end if;
  if r.status in ('succeeded', 'failed', 'cancelled') then
    return jsonb_build_object('skip', true, 'status', r.status);
  end if;
  select * into w from public.workflow_definitions where id = r.workflow_id;
  if not w.is_enabled then
    update public.workflow_runs set status = 'failed', finished_at = now(), error = 'Workflow désactivé.' where id = p_id;
    return jsonb_build_object('skip', true, 'status', 'failed');
  end if;
  update public.workflow_runs set status = 'running', attempts = attempts + 1,
    started_at = coalesce(started_at, now()) where id = p_id;
  return jsonb_build_object('skip', false, 'slug', w.slug, 'webhookPath', w.webhook_path, 'input', r.input,
    'timeoutSeconds', w.timeout_seconds, 'agentId', r.agent_id, 'missionId', r.mission_id, 'attempts', r.attempts + 1);
end;
$$;

-- Fin d'une exécution (worker après réponse synchrone, ou API après rappel signé de n8n).
-- p_status : succeeded | failed | waiting (n8n a accepté ; le rappel posera la fin).
create function public.workflow_run_finish(p_id uuid, p_status text, p_output jsonb, p_error text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.workflow_runs%rowtype;
  v_agent_name text;
begin
  if not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Réservé au moteur de traitement.' using errcode = '42501';
  end if;
  if p_status not in ('succeeded', 'failed', 'waiting') then
    raise exception 'État invalide.' using errcode = '22023';
  end if;
  select * into r from public.workflow_runs where id = p_id for update;
  if not found then raise exception 'Exécution introuvable.' using errcode = 'P0002'; end if;
  if r.status in ('succeeded', 'failed', 'cancelled') then
    return jsonb_build_object('applied', false, 'status', r.status);
  end if;
  if p_status = 'waiting' then
    update public.workflow_runs set awaiting_callback = true where id = p_id;
    return jsonb_build_object('applied', true, 'status', 'running');
  end if;
  if p_output is not null and length(p_output::text) > 100000 then
    p_output := jsonb_build_object('truncated', true, 'note', 'Résultat trop volumineux (100 000 caractères au plus).');
  end if;
  update public.workflow_runs set status = p_status, output = p_output, awaiting_callback = false,
    error = left(nullif(btrim(p_error), ''), 2000), finished_at = now()
  where id = p_id;
  insert into public.activity_logs (actor_type, actor_agent_id, action, outcome, entity_type, entity_id, mission_id, details)
  values (case when r.agent_id is null then 'system' else 'agent' end::public.actor_type, r.agent_id,
    'workflow.' || p_status, case when p_status = 'succeeded' then 'success' else 'failed' end::public.activity_outcome,
    'workflow_run', p_id, r.mission_id,
    jsonb_build_object('error', left(coalesce(p_error, ''), 300)));
  if p_status = 'failed' then
    select display_name into v_agent_name from public.agents where id = r.agent_id;
    perform private.notify_permission('integrations.read', 'warning', 'Workflow en échec',
      coalesce(v_agent_name || ' — ', '') || left(coalesce(p_error, 'Erreur inconnue.'), 200),
      '/integrations', 'workflow_run', p_id);
  end if;
  return jsonb_build_object('applied', true, 'status', p_status);
end;
$$;

-- -----------------------------------------------------------------------------
-- Serveurs MCP
-- -----------------------------------------------------------------------------
create function private.mcp_server_json(s public.mcp_servers)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', s.id, 'slug', s.slug, 'name', s.name, 'url', s.url,
    'hasSecret', s.secret_name is not null, 'secretName', s.secret_name,
    'allowedTools', to_jsonb(s.allowed_tools), 'readTools', to_jsonb(s.read_tools),
    'isEnabled', s.is_enabled, 'tools', s.tools_cache, 'lastCheckAt', s.last_check_at,
    'lastStatus', s.last_status, 'lastError', s.last_error, 'createdAt', s.created_at);
$$;
revoke all on function private.mcp_server_json(public.mcp_servers) from public, anon, authenticated;

create function public.mcp_servers_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_human('integrations.read');
  return jsonb_build_object('items', (
    select coalesce(jsonb_agg(private.mcp_server_json(s) order by s.name), '[]'::jsonb) from public.mcp_servers s));
end;
$$;

-- p_data : {slug, name, url, secretName?, allowedTools[], readTools[], isEnabled?}
create function public.mcp_server_save(p_id uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('integrations.manage');
  v_id uuid := p_id;
  v_allowed text[] := coalesce((select array_agg(distinct x) from jsonb_array_elements_text(coalesce(p_data -> 'allowedTools', '[]'::jsonb)) x), '{}');
  v_read text[] := coalesce((select array_agg(distinct x) from jsonb_array_elements_text(coalesce(p_data -> 'readTools', '[]'::jsonb)) x), '{}');
begin
  if cardinality(v_allowed) > 100 then
    raise exception 'Cent outils autorisés au plus.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_allowed || v_read) t where t !~ '^[A-Za-z0-9_.:-]{1,100}$') then
    raise exception 'Nom d''outil invalide.' using errcode = '22023';
  end if;
  -- Un outil de lecture est forcément autorisé.
  v_allowed := (select array_agg(distinct x) from unnest(v_allowed || v_read) x);
  v_allowed := coalesce(v_allowed, '{}');
  begin
    if v_id is null then
      insert into public.mcp_servers (slug, name, url, secret_name, allowed_tools, read_tools, is_enabled, created_by)
      values (p_data ->> 'slug', btrim(coalesce(p_data ->> 'name', '')), p_data ->> 'url',
        nullif(p_data ->> 'secretName', ''), v_allowed, v_read, coalesce((p_data ->> 'isEnabled')::boolean, true), v_user)
      returning id into v_id;
    else
      update public.mcp_servers set slug = coalesce(p_data ->> 'slug', slug),
        name = btrim(coalesce(p_data ->> 'name', name)), url = coalesce(p_data ->> 'url', url),
        secret_name = nullif(p_data ->> 'secretName', ''), allowed_tools = v_allowed, read_tools = v_read,
        is_enabled = coalesce((p_data ->> 'isEnabled')::boolean, is_enabled)
      where id = v_id;
      if not found then raise exception 'Serveur MCP introuvable.' using errcode = 'P0002'; end if;
    end if;
  exception
    when unique_violation then
      raise exception 'Un serveur MCP porte déjà cet identifiant.' using errcode = '55000';
    when check_violation then
      raise exception 'Serveur MCP invalide : identifiant, nom, URL HTTPS et secret doivent être valides.'
        using errcode = '22023';
  end;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'mcp.server_saved', 'success', 'mcp_server', v_id,
    jsonb_build_object('slug', p_data ->> 'slug', 'tools', cardinality(v_allowed)));
  return v_id;
end;
$$;

create function public.mcp_server_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_human('integrations.manage');
begin
  delete from public.mcp_servers where id = p_id;
  if not found then raise exception 'Serveur MCP introuvable.' using errcode = 'P0002'; end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id, details)
  values ('user', v_user, 'mcp.server_removed', 'success', 'mcp_server', p_id, '{}'::jsonb);
end;
$$;

-- Résolution d'un serveur par son identifiant (service : appel d'un outil, ou agent : découverte).
create function public.mcp_server_resolve(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.mcp_servers%rowtype;
begin
  if not (private.is_service_role() or private.is_database_session()) then
    if not private.can_read_as('integrations.read') then
      perform private.require_agent_invoke();
    end if;
  end if;
  select * into s from public.mcp_servers where slug = p_slug and is_enabled;
  if not found then raise exception 'Serveur MCP introuvable ou désactivé.' using errcode = 'P0002'; end if;
  return private.mcp_server_json(s) || jsonb_build_object('url', s.url);
end;
$$;

-- Résultat d'une découverte (tools/list) ou d'un contrôle de santé.
create function public.mcp_server_record_check(p_id uuid, p_ok boolean, p_error text, p_tools jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Réservé au moteur de traitement.' using errcode = '42501';
  end if;
  update public.mcp_servers set last_check_at = now(), last_status = case when p_ok then 'ok' else 'error' end,
    last_error = left(case when p_ok then null else p_error end, 1000),
    tools_cache = case when p_ok and jsonb_typeof(p_tools) = 'array' then p_tools else tools_cache end
  where id = p_id;
end;
$$;

-- Aperçu des connecteurs pour la page « Intégrations » (non secret).
create function public.integrations_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_human('integrations.read');
  return jsonb_build_object(
    'workflows', (select coalesce(jsonb_agg(private.workflow_json(w) order by w.name), '[]'::jsonb)
                  from public.workflow_definitions w),
    'runs', jsonb_build_object(
      'running', (select count(*) from public.workflow_runs where status in ('queued', 'running')),
      'failed24h', (select count(*) from public.workflow_runs where status = 'failed' and created_at > now() - interval '24 hours'),
      'succeeded24h', (select count(*) from public.workflow_runs where status = 'succeeded' and created_at > now() - interval '24 hours')),
    'mcpServers', (select coalesce(jsonb_agg(private.mcp_server_json(s) order by s.name), '[]'::jsonb) from public.mcp_servers s));
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.workflow_definition_save(uuid, jsonb)', 'public.workflow_definition_delete(uuid)',
    'public.workflow_catalog(boolean)', 'public.workflow_run_start(text, jsonb, uuid, uuid)',
    'public.workflow_run_get(uuid)', 'public.workflow_runs_list(jsonb)', 'public.workflow_run_cancel(uuid)',
    'public.workflow_run_begin(uuid)', 'public.workflow_run_finish(uuid, text, jsonb, text)',
    'public.mcp_servers_list()', 'public.mcp_server_save(uuid, jsonb)', 'public.mcp_server_delete(uuid)',
    'public.mcp_server_resolve(text)', 'public.mcp_server_record_check(uuid, boolean, text, jsonb)',
    'public.integrations_overview()'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
  -- Réservés au moteur (clé de service) : jamais appelables avec un jeton d'utilisateur.
  execute 'revoke all on function public.workflow_run_begin(uuid) from authenticated';
  execute 'revoke all on function public.workflow_run_finish(uuid, text, jsonb, text) from authenticated';
  execute 'revoke all on function public.mcp_server_record_check(uuid, boolean, text, jsonb) from authenticated';
end;
$$;

-- -----------------------------------------------------------------------------
-- Capacités d'agent : le PDG les accorde agent par agent (aucun octroi automatique : ces outils sortent
-- de la plateforme). Lecture : niveau 1 ; action : validation du PDG par défaut.
-- -----------------------------------------------------------------------------
insert into public.capabilities (slug, name, description, category, default_authorization_level) values
  ('workflows.read', 'Lister les workflows',
   'Lister les workflows n8n disponibles (identifiant, description, champs attendus).', 'Automatisation', 1),
  ('workflows.result', 'Lire le résultat d''un workflow',
   'Relire l''état et le résultat d''une exécution de workflow demandée par l''agent.', 'Automatisation', 1),
  ('workflows.run', 'Déclencher un workflow n8n',
   'Demander l''exécution d''un workflow du catalogue (notifications, services externes, Zoho…).', 'Automatisation', 2),
  ('zoho.read', 'Rechercher dans Zoho CRM',
   'Rechercher des prospects, contacts, comptes, affaires et tâches dans Zoho CRM (lecture seule).', 'Zoho', 1),
  ('zoho.invoices', 'Lire les factures Zoho Books',
   'Lister les factures Zoho Books (lecture seule).', 'Zoho', 1),
  ('zoho.write', 'Écrire dans Zoho CRM',
   'Créer un enregistrement (prospect, contact, note) dans Zoho CRM.', 'Zoho', 2),
  ('mcp.discover', 'Découvrir les outils MCP',
   'Lister les outils autorisés d''un serveur MCP externe.', 'MCP', 1),
  ('mcp.read', 'Lire via un serveur MCP',
   'Appeler les outils de lecture déclarés d''un serveur MCP externe.', 'MCP', 1),
  ('mcp.act', 'Agir via un serveur MCP',
   'Appeler les autres outils autorisés d''un serveur MCP externe (effets possibles hors de la plateforme).', 'MCP', 2)
on conflict (slug) do nothing;
insert into public.tool_limits (capability, max_per_minute, max_per_hour) values
  ('workflows.read', 20, 200), ('workflows.result', 30, 300), ('workflows.run', 5, 30),
  ('zoho.read', 20, 200), ('zoho.invoices', 20, 200), ('zoho.write', 3, 20),
  ('mcp.discover', 20, 200), ('mcp.read', 20, 200), ('mcp.act', 5, 30)
on conflict (capability) do nothing;
