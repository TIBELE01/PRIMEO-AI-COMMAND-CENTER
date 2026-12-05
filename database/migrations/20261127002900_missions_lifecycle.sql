-- =============================================================================
-- 2900 — Missions : modèle complet, cycle de vie, API de base de données
-- =============================================================================
-- - colonnes : objectif, livrable attendu, métadonnées, dates de soumission et de validation ;
-- - permissions `missions.read` / `missions.manage` (le PDG les reçoit automatiquement) ;
-- - machine d'états `private.mission_transition_allowed` et fonctions SECURITY DEFINER
--   (création, mise à jour, assignation, changement de statut, commentaire, suppression) ;
--   chaque changement écrit un événement dans `mission_events` (ajout seul) ;
-- - lecture sous RLS selon la permission.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Colonnes
-- -----------------------------------------------------------------------------
alter table public.missions
  add column objective            text,
  add column deliverable          text,
  add column metadata             jsonb not null default '{}'::jsonb,
  add column submitted_at         timestamptz,
  add column validated_at         timestamptz,
  add column validated_by_user_id uuid references public.users (id) on delete restrict,
  add constraint missions_metadata_is_object check (jsonb_typeof(metadata) = 'object'),
  add constraint missions_objective_length check (objective is null or length(objective) <= 2000),
  add constraint missions_deliverable_length check (deliverable is null or length(deliverable) <= 2000),
  add constraint missions_description_length check (description is null or length(description) <= 20000);

create index missions_validated_by_user_id_idx on public.missions (validated_by_user_id);

-- -----------------------------------------------------------------------------
-- Permissions
-- -----------------------------------------------------------------------------
insert into public.permissions (code, category, description) values
  ('missions.read',   'Missions', 'Consulter les missions, leur historique et leurs livrables'),
  ('missions.manage', 'Missions', 'Créer, modifier, assigner, faire avancer, valider et supprimer des missions');
insert into public.role_permissions (role, permission) values ('administrator', 'missions.read');

create policy missions_select_permission on public.missions
  for select to authenticated using ((select private.has_permission('missions.read')));
create policy mission_assignments_select_permission on public.mission_assignments
  for select to authenticated using ((select private.has_permission('missions.read')));
create policy mission_events_select_permission on public.mission_events
  for select to authenticated using ((select private.has_permission('missions.read')));

-- -----------------------------------------------------------------------------
-- Historique en ajout seul : seule la suppression d'une mission (brouillon ou annulée, via
-- `mission_delete`) peut emporter ses événements ; la modification reste toujours interdite.
-- -----------------------------------------------------------------------------
create function private.mission_events_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and current_setting('app.mission_delete', true) = old.mission_id::text then
    return old;
  end if;
  raise exception 'La table %.% est en ajout seul : % interdit.',
    tg_table_schema, tg_table_name, tg_op
    using errcode = 'insufficient_privilege';
end;
$$;
drop trigger mission_events_append_only on public.mission_events;
create trigger mission_events_append_only
  before update or delete on public.mission_events
  for each row execute function private.mission_events_guard();

-- -----------------------------------------------------------------------------
-- Machine d'états
-- -----------------------------------------------------------------------------
create function private.mission_transition_allowed(p_from public.mission_status, p_to public.mission_status)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_from
    when 'draft'             then p_to in ('pending', 'cancelled')
    when 'pending'           then p_to in ('in_progress', 'cancelled')
    when 'in_progress'       then p_to in ('awaiting_approval', 'blocked', 'failed', 'cancelled')
    when 'blocked'           then p_to in ('in_progress', 'failed', 'cancelled')
    when 'awaiting_approval' then p_to in ('validated', 'in_progress')
    when 'validated'         then p_to in ('completed', 'in_progress')
    else false
  end;
$$;

create function private.require_mission_manage()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not private.has_permission('missions.manage') then
    raise exception 'Droit insuffisant pour gérer les missions.' using errcode = '42501';
  end if;
  return v_user;
end;
$$;

create function private.mission_log(
  p_mission uuid,
  p_type    text,
  p_from    public.mission_status,
  p_to      public.mission_status,
  p_note    text,
  p_user    uuid,
  p_progress smallint default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.mission_events (mission_id, event_type, from_status, to_status, progress, note, actor_type, actor_user_id)
  values (p_mission, p_type, p_from, p_to, p_progress, nullif(left(btrim(p_note), 4000), ''), 'user', p_user);
$$;

-- -----------------------------------------------------------------------------
-- Assignation : remplace l'ensemble des agents affectés
-- p_assignments = [{"agentId": "...", "role": "lead|contributor|reviewer"}, …]
-- -----------------------------------------------------------------------------
create function private.mission_apply_assignments(p_mission uuid, p_assignments jsonb, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.mission_status;
  v_item jsonb;
  v_ids uuid[] := '{}';
  v_roles public.mission_role[] := '{}';
  v_agent uuid;
  v_role public.mission_role;
  v_name text;
  v_leads integer := 0;
  v_old public.mission_role;
  v_index integer;
  v_pass integer;
begin
  select status into v_status from public.missions where id = p_mission for update;
  if not found then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  if v_status in ('completed', 'failed', 'cancelled') then
    raise exception 'Cette mission est terminée : on ne peut plus la réassigner.' using errcode = '55000';
  end if;
  if p_assignments is null or jsonb_typeof(p_assignments) <> 'array' then
    raise exception 'La liste des directeurs assignés est invalide.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_assignments) > 12 then
    raise exception 'Une mission réunit 12 agents au plus.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_assignments) = 0 and v_status <> 'draft' then
    raise exception 'Une mission assignée garde au moins un agent.' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_assignments) loop
    v_agent := (v_item ->> 'agentId')::uuid;
    v_role := coalesce(nullif(v_item ->> 'role', ''), 'contributor')::public.mission_role;
    if v_agent = any (v_ids) then
      raise exception 'Un agent ne peut être assigné qu''une fois.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.agents a where a.id = v_agent and a.status = 'active') then
      raise exception 'Un des agents est introuvable ou inactif.' using errcode = 'P0002';
    end if;
    v_ids := v_ids || v_agent;
    v_roles := v_roles || v_role;
    if v_role = 'lead' then v_leads := v_leads + 1; end if;
  end loop;
  if v_leads > 1 then
    raise exception 'Une mission a un seul responsable.' using errcode = '22023';
  end if;
  -- Sans responsable désigné, le premier agent le devient.
  if v_leads = 0 and cardinality(v_ids) > 0 then
    v_roles[1] := 'lead';
  end if;

  -- Retraits
  for v_agent, v_name in
    select ma.agent_id, a.display_name
    from public.mission_assignments ma join public.agents a on a.id = ma.agent_id
    where ma.mission_id = p_mission and ma.agent_id <> all (v_ids)
  loop
    delete from public.mission_assignments where mission_id = p_mission and agent_id = v_agent;
    perform private.mission_log(p_mission, 'unassigned', null, null, v_name || ' n''est plus assigné.', p_user);
  end loop;

  -- Deux passes : les non-responsables d'abord, pour ne jamais avoir deux responsables en même temps.
  for v_pass in 1 .. 2 loop
    for v_index in 1 .. coalesce(cardinality(v_ids), 0) loop
      v_agent := v_ids[v_index];
      v_role := v_roles[v_index];
      continue when (v_pass = 1) <> (v_role <> 'lead');
      select role into v_old from public.mission_assignments where mission_id = p_mission and agent_id = v_agent;
      select display_name into v_name from public.agents where id = v_agent;
      if v_old is null then
        insert into public.mission_assignments (mission_id, agent_id, role) values (p_mission, v_agent, v_role);
        perform private.mission_log(p_mission, 'assigned', null, null,
          v_name || ' assigné (' || v_role || ').', p_user);
      elsif v_old <> v_role then
        update public.mission_assignments set role = v_role where mission_id = p_mission and agent_id = v_agent;
        perform private.mission_log(p_mission, 'role_changed', null, null,
          v_name || ' : ' || v_old || ' → ' || v_role || '.', p_user);
      end if;
    end loop;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Changement de statut (cœur du cycle de vie)
-- -----------------------------------------------------------------------------
create function public.mission_transition(
  p_id             uuid,
  p_to             public.mission_status,
  p_note           text default null,
  p_result_summary text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
  v_m public.missions%rowtype;
  v_note text := nullif(btrim(p_note), '');
  v_summary text := nullif(btrim(p_result_summary), '');
begin
  select * into v_m from public.missions where id = p_id for update;
  if not found then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  if not private.mission_transition_allowed(v_m.status, p_to) then
    raise exception 'Transition impossible : % → %.', v_m.status, p_to using errcode = '55000';
  end if;

  if p_to = 'pending' and not exists (select 1 from public.mission_assignments where mission_id = p_id) then
    raise exception 'Assignez au moins un directeur avant de lancer la mission.' using errcode = '55000';
  end if;
  if p_to = 'awaiting_approval' and coalesce(v_summary, v_m.result_summary) is null then
    raise exception 'Décrivez le livrable remis pour soumettre la mission.' using errcode = '55000';
  end if;
  if p_to in ('blocked', 'failed', 'cancelled') and v_note is null then
    raise exception 'Indiquez le motif.' using errcode = '55000';
  end if;
  if p_to = 'in_progress' and v_m.status in ('awaiting_approval', 'validated') and v_note is null then
    raise exception 'Indiquez ce qui doit être repris.' using errcode = '55000';
  end if;

  update public.missions set
    status = p_to,
    started_at = case when p_to = 'in_progress' then coalesce(started_at, now()) else started_at end,
    result_summary = case when p_to = 'awaiting_approval' then left(coalesce(v_summary, result_summary), 1000)
                          else result_summary end,
    submitted_at = case when p_to = 'awaiting_approval' then now()
                        when p_to = 'in_progress' and v_m.status in ('awaiting_approval', 'validated') then null
                        else submitted_at end,
    validated_at = case when p_to = 'validated' then now()
                        when p_to = 'in_progress' and v_m.status = 'validated' then null
                        else validated_at end,
    validated_by_user_id = case when p_to = 'validated' then v_user
                                when p_to = 'in_progress' and v_m.status = 'validated' then null
                                else validated_by_user_id end,
    progress = case when p_to = 'completed' then 100 else progress end,
    completed_at = case when p_to in ('completed', 'failed', 'cancelled') then now() else completed_at end
  where id = p_id;

  perform private.mission_log(
    p_id,
    case p_to
      when 'pending' then 'ready'
      when 'in_progress' then case when v_m.status in ('awaiting_approval', 'validated') then 'revision_requested'
                                   when v_m.status = 'blocked' then 'unblocked' else 'started' end
      when 'awaiting_approval' then 'submitted'
      when 'validated' then 'validated'
      when 'completed' then 'closed'
      else 'status_changed' end,
    v_m.status, p_to, v_note, v_user,
    case when p_to = 'completed' then 100::smallint else v_m.progress end
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Création
-- -----------------------------------------------------------------------------
create function public.mission_create(
  p_title       text,
  p_description text default null,
  p_objective   text default null,
  p_priority    public.mission_priority default 'normal',
  p_due_at      timestamptz default null,
  p_deliverable text default null,
  p_metadata    jsonb default '{}'::jsonb,
  p_assignments jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
  v_id uuid;
  v_title text := btrim(coalesce(p_title, ''));
begin
  if length(v_title) = 0 or length(v_title) > 300 then
    raise exception 'Le titre est obligatoire (300 caractères au plus).' using errcode = '22023';
  end if;
  if p_due_at is not null and p_due_at <= now() then
    raise exception 'L''échéance doit être dans le futur.' using errcode = '22023';
  end if;
  if p_metadata is null or jsonb_typeof(p_metadata) <> 'object' then
    raise exception 'Les métadonnées doivent être un objet.' using errcode = '22023';
  end if;

  insert into public.missions (
    title, description, objective, priority, status, due_at, deliverable, metadata, created_by_user_id
  ) values (
    v_title, nullif(btrim(p_description), ''), nullif(btrim(p_objective), ''), p_priority, 'draft',
    p_due_at, nullif(btrim(p_deliverable), ''), p_metadata, v_user
  )
  returning id into v_id;
  perform private.mission_log(v_id, 'created', null, 'draft', 'Mission créée.', v_user);

  if p_assignments is not null and jsonb_typeof(p_assignments) = 'array'
     and jsonb_array_length(p_assignments) > 0 then
    perform private.mission_apply_assignments(v_id, p_assignments, v_user);
    perform public.mission_transition(v_id, 'pending');
  end if;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Mise à jour des champs (patch partiel) : title, description, objective, priority,
-- due_at, deliverable, metadata, progress
-- -----------------------------------------------------------------------------
create function public.mission_update(p_id uuid, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
  v_m public.missions%rowtype;
  v_key text;
  v_changed text[] := '{}';
  v_progress smallint;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'Aucune modification demandée.' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if v_key <> all (array['title', 'description', 'objective', 'priority', 'due_at', 'deliverable', 'metadata', 'progress']) then
      raise exception 'Champ non modifiable : %.', v_key using errcode = '22023';
    end if;
  end loop;

  select * into v_m from public.missions where id = p_id for update;
  if not found then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  if v_m.status in ('completed', 'failed', 'cancelled') then
    raise exception 'Cette mission est terminée : elle n''est plus modifiable.' using errcode = '55000';
  end if;
  if p_patch ? 'title' and (length(btrim(p_patch ->> 'title')) = 0 or length(btrim(p_patch ->> 'title')) > 300) then
    raise exception 'Le titre est obligatoire (300 caractères au plus).' using errcode = '22023';
  end if;
  if p_patch ? 'metadata' and jsonb_typeof(p_patch -> 'metadata') <> 'object' then
    raise exception 'Les métadonnées doivent être un objet.' using errcode = '22023';
  end if;
  if p_patch ? 'progress' then
    v_progress := (p_patch ->> 'progress')::smallint;
    if v_progress is null or v_progress not between 0 and 99 then
      raise exception 'La progression est comprise entre 0 et 99 (100 à la clôture).' using errcode = '22023';
    end if;
  end if;
  if p_patch ? 'due_at' and p_patch ->> 'due_at' is not null and (p_patch ->> 'due_at')::timestamptz <= now()
     and (v_m.due_at is distinct from (p_patch ->> 'due_at')::timestamptz) then
    raise exception 'L''échéance doit être dans le futur.' using errcode = '22023';
  end if;

  update public.missions set
    title = case when p_patch ? 'title' then btrim(p_patch ->> 'title') else title end,
    description = case when p_patch ? 'description' then nullif(btrim(p_patch ->> 'description'), '') else description end,
    objective = case when p_patch ? 'objective' then nullif(btrim(p_patch ->> 'objective'), '') else objective end,
    priority = case when p_patch ? 'priority' then (p_patch ->> 'priority')::public.mission_priority else priority end,
    due_at = case when p_patch ? 'due_at' then (p_patch ->> 'due_at')::timestamptz else due_at end,
    deliverable = case when p_patch ? 'deliverable' then nullif(btrim(p_patch ->> 'deliverable'), '') else deliverable end,
    metadata = case when p_patch ? 'metadata' then p_patch -> 'metadata' else metadata end,
    progress = case when p_patch ? 'progress' then v_progress else progress end
  where id = p_id;

  select array_agg(k order by k) into v_changed from jsonb_object_keys(p_patch) k;
  perform private.mission_log(p_id, 'updated', v_m.status, v_m.status,
    'Modifié : ' || array_to_string(v_changed, ', ') || '.', v_user,
    case when p_patch ? 'progress' then v_progress else null end);
end;
$$;

create function public.mission_set_assignments(p_id uuid, p_assignments jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
begin
  perform private.mission_apply_assignments(p_id, p_assignments, v_user);
end;
$$;

create function public.mission_comment(p_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_mission_manage();
  v_status public.mission_status;
begin
  if nullif(btrim(p_note), '') is null then
    raise exception 'Le commentaire est vide.' using errcode = '22023';
  end if;
  select status into v_status from public.missions where id = p_id;
  if not found then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  perform private.mission_log(p_id, 'comment', v_status, v_status, p_note, v_user);
end;
$$;

-- Suppression : seulement un brouillon ou une mission annulée (le reste se conserve pour l'historique).
create function public.mission_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.mission_status;
begin
  perform private.require_mission_manage();
  select status into v_status from public.missions where id = p_id for update;
  if not found then
    raise exception 'Mission introuvable.' using errcode = 'P0002';
  end if;
  if v_status not in ('draft', 'cancelled') then
    raise exception 'Seule une mission en brouillon ou annulée peut être supprimée : annulez-la d''abord.'
      using errcode = '55000';
  end if;
  perform set_config('app.mission_delete', p_id::text, true);
  delete from public.file_links where entity_type = 'mission' and entity_id = p_id;
  delete from public.missions where id = p_id;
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
    'public.mission_transition(uuid, public.mission_status, text, text)',
    'public.mission_create(text, text, text, public.mission_priority, timestamptz, text, jsonb, jsonb)',
    'public.mission_update(uuid, jsonb)',
    'public.mission_set_assignments(uuid, jsonb)',
    'public.mission_comment(uuid, text)',
    'public.mission_delete(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
