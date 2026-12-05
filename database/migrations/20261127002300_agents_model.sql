-- =============================================================================
-- 2300 — Modèle de données des agents IA : autonomie, droits de gestion, indicateurs
--
-- La table `agents` (migration 0200) porte déjà l'identité, la fonction, la personnalité, les
-- instructions système, les responsabilités, le modèle d'IA, le statut et la direction. Cette
-- migration ajoute :
--   - le niveau d'autonomie (1 autonome · 2 validation du PDG · 3 décision humaine) ;
--   - des bornes de taille et des règles de hiérarchie vérifiées par la base ;
--   - les permissions `agents.read` / `agents.manage` et les droits d'écriture correspondants
--     (agents, objectifs, outils autorisés), sous RLS — chaque écriture est auditée (migration 1900) ;
--   - `public.agents_overview()` : indicateurs clés de chaque agent, pour la liste.
-- Les outils autorisés sont les `agent_permissions` ; les objectifs, la table `objectives`.
-- =============================================================================

alter table public.agents
  add column autonomy_level public.authorization_level not null default 2,
  add constraint agents_display_name_length check (length(btrim(display_name)) between 1 and 120),
  add constraint agents_title_length check (length(btrim(title)) between 1 and 160),
  add constraint agents_personality_length check (personality is null or length(personality) <= 4000),
  add constraint agents_instructions_length check (length(btrim(system_instructions)) between 1 and 20000),
  add constraint agents_responsibilities_count check (cardinality(responsibilities) <= 30);

comment on column public.agents.autonomy_level is
  'Autonomie par défaut : 1 = action autonome, 2 = validation préalable du PDG, 3 = décision humaine.';

-- Le comportement d'un agent inclut son niveau d'autonomie : changer l'un change la version.
create or replace function private.bump_agent_config_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.system_instructions, new.personality, new.responsibilities, new.model_provider,
      new.model_name, new.model_settings, new.max_delegation_depth, new.autonomy_level)
     is distinct from
     (old.system_instructions, old.personality, old.responsibilities, old.model_provider,
      old.model_name, old.model_settings, old.max_delegation_depth, old.autonomy_level) then
    new.config_version := old.config_version + 1;
  end if;
  return new;
end;
$$;

-- Hiérarchie et cycle de vie.
create function private.agents_check_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_sup record;
begin
  if new.kind = 'director' and new.supervisor_agent_id is not null then
    raise exception 'Un directeur ne dépend d''aucun autre agent.' using errcode = 'check_violation';
  end if;
  if new.supervisor_agent_id is not null then
    select a.department_id, a.kind into v_sup from public.agents a where a.id = new.supervisor_agent_id;
    if v_sup.department_id is distinct from new.department_id then
      raise exception 'Le superviseur doit appartenir à la même direction.' using errcode = 'check_violation';
    end if;
  end if;
  -- Un agent retiré garde son historique : il ne revient pas en arrière.
  if tg_op = 'UPDATE' and old.status = 'retired' and new.status <> 'retired' then
    raise exception 'Un agent retiré ne peut pas être réactivé : créez-en un nouveau.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger agents_check_rules
  before insert or update of kind, supervisor_agent_id, department_id, status on public.agents
  for each row execute function private.agents_check_rules();

-- -----------------------------------------------------------------------------
-- Permissions (le PDG reçoit automatiquement les nouvelles permissions)
-- -----------------------------------------------------------------------------
insert into public.permissions (code, category, description) values
  ('agents.read',   'Agents', 'Consulter les agents IA, leurs objectifs, outils et mémoire'),
  ('agents.manage', 'Agents', 'Créer, modifier, retirer et supprimer des agents IA');
insert into public.role_permissions (role, permission) values ('administrator', 'agents.read');

-- -----------------------------------------------------------------------------
-- Lecture selon la permission (en plus de la lecture du PDG)
-- -----------------------------------------------------------------------------
create policy agents_select_permission on public.agents
  for select to authenticated using ((select private.has_permission('agents.read')));
create policy capabilities_select_permission on public.capabilities
  for select to authenticated using ((select private.has_permission('agents.read')));
create policy agent_permissions_select_permission on public.agent_permissions
  for select to authenticated using ((select private.has_permission('agents.read')));
create policy objectives_select_permission on public.objectives
  for select to authenticated using ((select private.has_permission('agents.read')));
create policy agent_memories_select_permission on public.agent_memories
  for select to authenticated using ((select private.has_permission('agents.read')));
create policy departments_select_permission on public.departments
  for select to authenticated using ((select private.has_permission('agents.read')));

-- -----------------------------------------------------------------------------
-- Écriture : agents.manage, sous RLS et droits de colonne
-- -----------------------------------------------------------------------------
grant insert (
  slug, department_id, supervisor_agent_id, kind, status, display_name, title, personality,
  system_instructions, responsibilities, model_provider, model_name, model_settings,
  max_delegation_depth, monthly_budget_usd, avatar_url, autonomy_level
) on public.agents to authenticated;
grant update (
  supervisor_agent_id, status, display_name, title, personality, system_instructions,
  responsibilities, model_provider, model_name, model_settings, max_delegation_depth,
  monthly_budget_usd, avatar_url, autonomy_level
) on public.agents to authenticated;
grant delete on public.agents to authenticated;

create policy agents_insert on public.agents
  for insert to authenticated with check ((select private.has_permission('agents.manage')));
create policy agents_update on public.agents
  for update to authenticated
  using ((select private.has_permission('agents.manage')))
  with check ((select private.has_permission('agents.manage')));
-- Seul un agent jamais activé (brouillon) ou déjà retiré peut être supprimé ; les autres se retirent.
create policy agents_delete on public.agents
  for delete to authenticated
  using ((select private.has_permission('agents.manage')) and status in ('draft', 'retired'));

-- Objectifs d'agent (les objectifs de direction restent hors de ce périmètre).
grant insert (agent_id, title, description, status, period_start, period_end)
  on public.objectives to authenticated;
grant update (title, description, status, period_start, period_end) on public.objectives to authenticated;
grant delete on public.objectives to authenticated;
create policy objectives_insert on public.objectives
  for insert to authenticated
  with check (agent_id is not null and (select private.has_permission('agents.manage')));
create policy objectives_update on public.objectives
  for update to authenticated
  using (agent_id is not null and (select private.has_permission('agents.manage')))
  with check (agent_id is not null and (select private.has_permission('agents.manage')));
create policy objectives_delete on public.objectives
  for delete to authenticated
  using (agent_id is not null and (select private.has_permission('agents.manage')));

-- Outils autorisés : accorder (l'auteur est la personne connectée) et révoquer. Jamais de suppression.
grant insert (agent_id, capability_id, authorization_level, constraints, granted_by_user_id, expires_at)
  on public.agent_permissions to authenticated;
grant update (authorization_level, constraints, expires_at, revoked_at, revoked_by_user_id)
  on public.agent_permissions to authenticated;
create policy agent_permissions_insert on public.agent_permissions
  for insert to authenticated
  with check ((select private.has_permission('agents.manage')) and granted_by_user_id = (select auth.uid()));
create policy agent_permissions_update on public.agent_permissions
  for update to authenticated
  using ((select private.has_permission('agents.manage')))
  with check (
    (select private.has_permission('agents.manage'))
    and (revoked_by_user_id is null or revoked_by_user_id = (select auth.uid()))
  );

-- Une permission révoquée est figée : pas de « réactivation » silencieuse.
create function private.agent_permissions_freeze_revoked()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.revoked_at is not null then
    raise exception 'Cette permission est révoquée : accordez-la à nouveau.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger agent_permissions_freeze_revoked
  before update on public.agent_permissions
  for each row execute function private.agent_permissions_freeze_revoked();

-- -----------------------------------------------------------------------------
-- Indicateurs clés pour la liste (agrégats lisibles avec agents.read)
-- -----------------------------------------------------------------------------
create function public.agents_overview()
returns table (
  agent_id            uuid,
  active_missions     integer,
  completed_30d       integer,
  failed_30d          integer,
  cost_month_usd      numeric,
  memory_entries      integer,
  objectives_active   integer,
  last_activity_at    timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('agents.read');
  return query
  select
    a.id,
    (select count(*)::integer from public.mission_assignments ma
       join public.missions m on m.id = ma.mission_id
      where ma.agent_id = a.id and m.status in ('pending', 'in_progress', 'awaiting_approval', 'blocked')),
    (select count(*)::integer from public.mission_assignments ma
       join public.missions m on m.id = ma.mission_id
      where ma.agent_id = a.id and m.status = 'completed' and m.completed_at >= now() - interval '30 days'),
    (select count(*)::integer from public.mission_assignments ma
       join public.missions m on m.id = ma.mission_id
      where ma.agent_id = a.id and m.status = 'failed' and m.completed_at >= now() - interval '30 days'),
    coalesce((select sum(u.cost_usd) from public.ai_usage u
      where u.agent_id = a.id and u.created_at >= date_trunc('month', now())), 0),
    (select count(*)::integer from public.agent_memories mm where mm.agent_id = a.id),
    (select count(*)::integer from public.objectives o where o.agent_id = a.id and o.status = 'active'),
    (select max(l.occurred_at) from public.activity_logs l where l.actor_agent_id = a.id)
  from public.agents a;
end;
$$;
revoke all on function public.agents_overview() from public, anon;
grant execute on function public.agents_overview() to authenticated;

revoke execute on function private.agents_check_rules() from public;
revoke execute on function private.agent_permissions_freeze_revoked() from public;
