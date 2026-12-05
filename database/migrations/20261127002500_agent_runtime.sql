-- =============================================================================
-- 2500 — Exécution des agents : invocation, outils, comportement, modèles, historique
--
--   - permission `agents.invoke` (le PDG la reçoit automatiquement) ;
--   - `agents.behavior` : réglages fins du comportement (ton, concision, initiative…) ;
--   - `agent_templates` : bibliothèque de personnalités / instructions propres au PDG ;
--   - catalogue des outils de base (`capabilities`) ;
--   - fonctions d'exécution (SECURITY DEFINER, sous `agents.invoke`) : conversation, messages,
--     consommation d'IA, journal d'activité de l'agent, mission, demande de validation.
--     Sans clé de service, c'est ainsi que l'invocation, faite pour le compte du PDG connecté,
--     écrit dans des tables qui ne sont pas ouvertes en écriture directe.
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('agents.invoke', 'Agents', 'Faire travailler un agent IA (conversation, missions, outils)');

-- -----------------------------------------------------------------------------
-- Comportement fin d'un agent
-- -----------------------------------------------------------------------------
alter table public.agents
  add column behavior jsonb not null default '{}'::jsonb,
  add constraint agents_behavior_is_object check (jsonb_typeof(behavior) = 'object'),
  add constraint agents_behavior_size check (pg_column_size(behavior) <= 8000);

comment on column public.agents.behavior is
  'Réglages fins : tone, formality, verbosity, initiative, riskTolerance, language, customRules[].';

create or replace function private.bump_agent_config_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.system_instructions, new.personality, new.responsibilities, new.model_provider,
      new.model_name, new.model_settings, new.max_delegation_depth, new.autonomy_level, new.behavior)
     is distinct from
     (old.system_instructions, old.personality, old.responsibilities, old.model_provider,
      old.model_name, old.model_settings, old.max_delegation_depth, old.autonomy_level, old.behavior) then
    new.config_version := old.config_version + 1;
  end if;
  return new;
end;
$$;

grant insert (behavior) on public.agents to authenticated;
grant update (behavior) on public.agents to authenticated;

-- -----------------------------------------------------------------------------
-- Modèles de personnalité et d'instructions du PDG (la bibliothèque intégrée est dans le code)
-- -----------------------------------------------------------------------------
create type public.agent_template_kind as enum ('personality', 'instructions');

create table public.agent_templates (
  id                  uuid primary key default gen_random_uuid(),
  kind                public.agent_template_kind not null,
  name                text not null check (length(btrim(name)) between 1 and 120),
  description         text check (description is null or length(description) <= 500),
  content             text not null check (length(btrim(content)) between 1 and 20000),
  created_by_user_id  uuid not null references public.users (id) on delete restrict,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index agent_templates_kind_idx on public.agent_templates (kind, name);
create trigger agent_templates_set_updated_at
  before update on public.agent_templates
  for each row execute function private.set_updated_at();
create trigger agent_templates_audit
  after insert or update or delete on public.agent_templates
  for each row execute function private.audit_row_change();

alter table public.agent_templates enable row level security;
revoke all on public.agent_templates from anon;
revoke all on public.agent_templates from authenticated;
grant select on public.agent_templates to authenticated;
grant insert (kind, name, description, content, created_by_user_id) on public.agent_templates to authenticated;
grant update (name, description, content) on public.agent_templates to authenticated;
grant delete on public.agent_templates to authenticated;
create policy agent_templates_select on public.agent_templates
  for select to authenticated using ((select private.has_permission('agents.read')));
create policy agent_templates_insert on public.agent_templates
  for insert to authenticated
  with check ((select private.has_permission('agents.manage')) and created_by_user_id = (select auth.uid()));
create policy agent_templates_update on public.agent_templates
  for update to authenticated
  using ((select private.has_permission('agents.manage')))
  with check ((select private.has_permission('agents.manage')));
create policy agent_templates_delete on public.agent_templates
  for delete to authenticated using ((select private.has_permission('agents.manage')));

-- -----------------------------------------------------------------------------
-- Outils de base (le détail du contrat est dans le registre d'outils, côté code)
-- -----------------------------------------------------------------------------
insert into public.capabilities (slug, name, description, category, default_authorization_level) values
  ('database.query', 'Consulter les données',
   'Lire les missions, objectifs, indicateurs, rapports, validations et agents de Primeo (lecture seule).',
   'Données', 1),
  ('files.read', 'Lire un fichier',
   'Lire le contenu texte d''un fichier déposé dans l''espace de stockage de Primeo.',
   'Fichiers', 1),
  ('tasks.create', 'Créer une tâche',
   'Créer une mission (tâche) assignée à l''agent. Soumise à validation si l''autonomie l''exige.',
   'Missions', 2),
  ('memory.save', 'Mémoriser',
   'Enregistrer un fait, une décision ou un apprentissage dans la mémoire opérationnelle de l''agent.',
   'Mémoire', 1),
  ('decisions.propose', 'Proposer une décision',
   'Soumettre une décision ou une action au PDG pour validation, avec son argumentaire.',
   'Gouvernance', 1)
on conflict (slug) do nothing;

-- -----------------------------------------------------------------------------
-- Garde commune des fonctions d'exécution
-- -----------------------------------------------------------------------------
create function private.require_agent_invoke()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not private.has_permission('agents.invoke') then
    raise exception 'Droit insuffisant pour faire travailler un agent.' using errcode = '42501';
  end if;
  return v_user;
end;
$$;

-- Conversation avec un agent (le PDG et l'agent y participent).
create function public.agent_start_conversation(
  p_agent_id   uuid,
  p_title      text default null,
  p_mission_id uuid default null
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
  if not exists (select 1 from public.agents a where a.id = p_agent_id and a.status = 'active') then
    raise exception 'Agent introuvable ou inactif.' using errcode = 'P0002';
  end if;
  insert into public.conversations (kind, title, mission_id, created_by_user_id)
  values (case when p_mission_id is null then 'direct'::public.conversation_kind
               else 'mission'::public.conversation_kind end,
          left(p_title, 200), p_mission_id, v_user)
  returning id into v_id;
  insert into public.conversation_participants (conversation_id, user_id) values (v_id, v_user);
  insert into public.conversation_participants (conversation_id, agent_id) values (v_id, p_agent_id);
  return v_id;
end;
$$;

-- Message du PDG ou de l'agent dans une conversation.
create function public.agent_record_message(
  p_conversation_id uuid,
  p_sender          text,
  p_agent_id        uuid,
  p_content         text,
  p_metadata        jsonb default '{}'::jsonb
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
  if not exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id and cp.agent_id = p_agent_id
  ) then
    raise exception 'Cet agent ne participe pas à la conversation.' using errcode = 'check_violation';
  end if;
  insert into public.messages (conversation_id, sender_type, sender_user_id, sender_agent_id, content, metadata)
  values (
    p_conversation_id,
    p_sender::public.actor_type,
    case when p_sender = 'user' then v_user end,
    case when p_sender = 'agent' then p_agent_id end,
    p_content,
    coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Consommation d'IA (coûts et suivi).
create function public.agent_record_usage(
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
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform private.require_agent_invoke();
  insert into public.ai_usage (
    agent_id, mission_id, provider, model, operation, input_tokens, output_tokens,
    cost_usd, latency_ms, succeeded, error_code
  ) values (
    p_agent_id, p_mission_id,
    case when p_provider in ('openai', 'anthropic') then p_provider::public.integration_provider
         else 'other'::public.integration_provider end,
    left(p_model, 120), 'agent_invocation',
    greatest(p_input_tokens, 0), greatest(p_output_tokens, 0),
    greatest(coalesce(p_cost_usd, 0), 0), greatest(p_latency_ms, 0), p_succeeded, left(p_error_code, 80)
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Action d'un agent dans le journal d'activité (infalsifiable, chaîné).
create function public.agent_record_event(
  p_agent_id     uuid,
  p_action       text,
  p_outcome      public.activity_outcome,
  p_entity_type  text default null,
  p_entity_id    uuid default null,
  p_mission_id   uuid default null,
  p_capability   text default null,
  p_details      jsonb default '{}'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_capability uuid;
begin
  perform private.require_agent_invoke();
  if p_action !~ '^agent\.[a-z_]+$' then
    raise exception 'Action d''agent invalide : %', p_action using errcode = 'check_violation';
  end if;
  if p_capability is not null then
    select c.id into v_capability from public.capabilities c where c.slug = p_capability;
  end if;
  insert into public.activity_logs (
    actor_type, actor_agent_id, action, outcome, entity_type, entity_id, mission_id, capability_id, details
  ) values (
    'agent', p_agent_id, p_action, p_outcome, p_entity_type, p_entity_id, p_mission_id, v_capability,
    coalesce(private.audit_shorten(p_details), '{}'::jsonb)
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Création d'une mission (tâche) par un agent, dont il est le responsable.
create function public.agent_create_mission(
  p_agent_id    uuid,
  p_title       text,
  p_description text default null,
  p_priority    public.mission_priority default 'normal',
  p_due_at      timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform private.require_agent_invoke();
  insert into public.missions (title, description, priority, status, created_by_agent_id, due_at)
  values (p_title, p_description, p_priority, 'pending', p_agent_id, p_due_at)
  returning id into v_id;
  insert into public.mission_assignments (mission_id, agent_id, role) values (v_id, p_agent_id, 'lead');
  insert into public.mission_events (mission_id, event_type, to_status, note, actor_type, actor_agent_id)
  values (v_id, 'created', 'pending', 'Créée par l''agent.', 'agent', p_agent_id);
  return v_id;
end;
$$;

-- Demande de validation adressée au PDG (décision proposée, ou action soumise à validation).
create function public.agent_request_approval(
  p_agent_id        uuid,
  p_title           text,
  p_summary         text,
  p_rationale       text,
  p_proposed_action jsonb,
  p_level           smallint default 2,
  p_mission_id      uuid default null,
  p_capability      text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_capability uuid;
begin
  perform private.require_agent_invoke();
  if p_capability is not null then
    select c.id into v_capability from public.capabilities c where c.slug = p_capability;
  end if;
  insert into public.approval_requests (
    requested_by_agent_id, mission_id, capability_id, authorization_level, title, summary,
    rationale, proposed_action, proposed_action_hash
  ) values (
    p_agent_id, p_mission_id, v_capability, greatest(p_level, 2)::public.authorization_level,
    left(p_title, 300), p_summary, p_rationale, coalesce(p_proposed_action, '{}'::jsonb),
    encode(extensions.digest(coalesce(p_proposed_action, '{}'::jsonb)::text, 'sha256'), 'hex')
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Les fonctions publiques sont exécutables par défaut : on les réserve aux personnes connectées
-- (la garde interne vérifie ensuite `agents.invoke`).
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.agent_start_conversation(uuid, text, uuid)',
    'public.agent_record_message(uuid, text, uuid, text, jsonb)',
    'public.agent_record_usage(uuid, uuid, text, text, integer, integer, integer, boolean, text, numeric)',
    'public.agent_record_event(uuid, text, public.activity_outcome, text, uuid, uuid, text, jsonb)',
    'public.agent_create_mission(uuid, text, text, public.mission_priority, timestamptz)',
    'public.agent_request_approval(uuid, text, text, text, jsonb, smallint, uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
revoke execute on function private.require_agent_invoke() from public;
grant execute on function private.require_agent_invoke() to authenticated;
