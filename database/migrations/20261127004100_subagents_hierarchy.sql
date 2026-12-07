-- =============================================================================
-- Sous-agents et cascade hiérarchique des missions
-- =============================================================================
-- Un sous-agent est un agent `kind = 'specialist'` rattaché à UN directeur (`supervisor_agent_id`).
-- Pyramide de missions (colonne `missions.level`) :
--   niveau 1  stratégique   : créée par le PDG, assignée au Directeur Général (DG) ;
--   niveau 2  direction     : créée par le DG, assignée à un directeur de département ;
--   niveau 3  opérationnelle: créée par un directeur, assignée à l'un de SES sous-agents.
-- Remontée : le sous-agent remet son résultat → son directeur valide → quand toutes les tâches sont
-- faites, le directeur consolide et remet au DG → le DG valide, consolide et remet au PDG (circuit
-- de validation existant du PDG).
-- `level` NULL = mission « libre » (héritée, multi-directeurs, modèles…) : aucune contrainte ajoutée.
-- =============================================================================

alter table public.missions add column level smallint check (level between 1 and 3);
create index missions_level_idx on public.missions (level) where level is not null;

-- Directeur Général : directeur actif de la direction « direction-generale ».
create function private.general_director()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.id
  from public.agents a join public.departments d on d.id = a.department_id
  where d.slug = 'direction-generale' and a.kind = 'director' and a.status in ('active', 'paused')
  order by a.created_at limit 1;
$$;
revoke all on function private.general_director() from public, anon, authenticated;

-- Un sous-agent est toujours rattaché à un DIRECTEUR (jamais à un autre sous-agent).
create or replace function private.agents_check_rules()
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
    if v_sup.kind is distinct from 'director' then
      raise exception 'Un sous-agent est rattaché à un directeur.' using errcode = 'check_violation';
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

-- -----------------------------------------------------------------------------
-- Garde-fous de la hiérarchie : création d'une mission et assignations
-- -----------------------------------------------------------------------------
create function private.missions_hierarchy_check()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_parent public.missions%rowtype;
  v_lead uuid;
begin
  if new.level is null then
    return new;
  end if;
  if new.level = 1 then
    if new.created_by_user_id is null or new.parent_mission_id is not null then
      raise exception 'Une mission stratégique est créée par le PDG, sans mission parente.' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  select * into v_parent from public.missions where id = new.parent_mission_id;
  if not found or v_parent.level is distinct from new.level - 1 then
    raise exception 'Une mission de niveau % découle d''une mission de niveau %.', new.level, new.level - 1
      using errcode = 'check_violation';
  end if;
  select agent_id into v_lead from public.mission_assignments where mission_id = v_parent.id and role = 'lead';
  if new.created_by_agent_id is null or new.created_by_agent_id is distinct from v_lead then
    raise exception 'Seul le responsable de la mission parente peut la découper.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger missions_hierarchy_check before insert on public.missions
  for each row execute function private.missions_hierarchy_check();

create function private.mission_assignments_hierarchy_check()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_m public.missions%rowtype;
  v_agent public.agents%rowtype;
  v_dg uuid;
begin
  select * into v_m from public.missions where id = new.mission_id;
  if v_m.level is null then
    return new;
  end if;
  select * into v_agent from public.agents where id = new.agent_id;
  v_dg := private.general_director();
  if v_m.level = 1 then
    -- Le PDG confie ses missions stratégiques exclusivement au Directeur Général (s'il existe).
    if v_dg is not null and new.agent_id <> v_dg then
      raise exception 'Une mission stratégique est assignée au Directeur Général uniquement.' using errcode = 'check_violation';
    end if;
  elsif v_m.level = 2 then
    if v_agent.kind <> 'director' or new.agent_id = v_dg then
      raise exception 'Une mission de direction est assignée à un directeur de département.' using errcode = 'check_violation';
    end if;
  else
    -- Un directeur n'assigne qu'à ses propres subordonnés.
    if v_agent.kind <> 'specialist' or v_agent.supervisor_agent_id is distinct from v_m.created_by_agent_id then
      raise exception 'Une tâche opérationnelle est assignée à un sous-agent du directeur qui la crée.' using errcode = 'check_violation';
    end if;
  end if;
  if v_m.level >= 2 and new.role <> 'lead' then
    raise exception 'Une mission hiérarchique a un seul responsable.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger mission_assignments_hierarchy_check before insert or update of agent_id, role on public.mission_assignments
  for each row execute function private.mission_assignments_hierarchy_check();

-- Les missions créées par le PDG sont stratégiques (niveau 1).
create or replace function public.mission_create(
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
    title, description, objective, priority, status, due_at, deliverable, metadata, created_by_user_id, level
  ) values (
    v_title, nullif(btrim(p_description), ''), nullif(btrim(p_objective), ''), p_priority, 'draft',
    p_due_at, nullif(btrim(p_deliverable), ''), p_metadata, v_user, 1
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
-- Aides
-- -----------------------------------------------------------------------------
create function private.mission_log_agent(
  p_mission uuid, p_type text, p_from public.mission_status, p_to public.mission_status,
  p_note text, p_agent uuid, p_progress smallint default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.mission_events (mission_id, event_type, from_status, to_status, progress, note, actor_type, actor_agent_id)
  values (p_mission, p_type, p_from, p_to, p_progress, nullif(left(btrim(p_note), 4000), ''), 'agent', p_agent);
$$;
revoke all on function private.mission_log_agent(uuid, text, public.mission_status, public.mission_status, text, uuid, smallint)
  from public, anon, authenticated;

create function private.mission_lead(p_mission uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select agent_id from public.mission_assignments where mission_id = p_mission and role = 'lead';
$$;
revoke all on function private.mission_lead(uuid) from public, anon, authenticated;

-- Disponibilité d'un agent : dérivée de ses tâches ouvertes (jamais stockée, donc jamais périmée).
create function private.agent_availability(p_agent uuid, p_status public.agent_status)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_status <> 'active' then 'unavailable'
    when exists (
      select 1 from public.mission_assignments ma join public.missions m on m.id = ma.mission_id
      where ma.agent_id = p_agent and m.status in ('pending', 'in_progress', 'blocked')
    ) then 'busy'
    else 'available'
  end;
$$;
revoke all on function private.agent_availability(uuid, public.agent_status) from public, anon, authenticated;

-- Met en file le traitement d'une mission par son responsable (orchestration existante).
create function private.hierarchy_enqueue(p_mission uuid, p_agent uuid, p_instruction text, p_key text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.job_insert('orchestrate', 'Mission hiérarchique',
    jsonb_build_object('request', jsonb_build_object('type', 'mission', 'missionId', p_mission,
      'instruction', left(p_instruction, 3900))),
    4::smallint, now(), p_agent, p_mission, null, p_key, null);
end;
$$;
revoke all on function private.hierarchy_enqueue(uuid, uuid, text, text) from public, anon, authenticated;

-- Avancement d'une mission parente = part des sous-missions terminées ; déclenche la consolidation.
create function private.mission_rollup(p_parent uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer;
  v_done integer;
  v_lead uuid;
  v_level smallint;
  v_status public.mission_status;
  v_title text;
begin
  select count(*) filter (where true), count(*) filter (where status = 'completed')
    into v_total, v_done
  from public.missions where parent_mission_id = p_parent and status <> 'cancelled';
  if v_total = 0 then return; end if;
  select level, status, title into v_level, v_status, v_title from public.missions where id = p_parent;
  if v_status in ('in_progress', 'pending') then
    update public.missions set progress = least(95, (100 * v_done / v_total))::smallint where id = p_parent;
  end if;
  if v_done = v_total and v_status in ('in_progress', 'pending') then
    v_lead := private.mission_lead(p_parent);
    if v_lead is not null then
      perform private.hierarchy_enqueue(p_parent, v_lead,
        case when v_level = 1 then
          'Tous les directeurs ont remis leurs résultats. Relis-les (list_subordinates, get_mission_report), consolide-les en un rapport final clair pour le PDG et remets-le avec submit_mission_result.'
        else
          'Tous les sous-agents ont terminé et tu as validé leurs résultats. Consolide-les en un résultat de direction et remets-le au Directeur Général avec submit_mission_result.'
        end,
        'hier:consolidate:' || p_parent || ':' || v_done);
    end if;
  end if;
end;
$$;
revoke all on function private.mission_rollup(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Délégation : le responsable découpe sa mission en sous-missions pour SES subordonnés
-- -----------------------------------------------------------------------------
create function public.mission_delegate(
  p_agent_id uuid, p_parent uuid, p_assignee uuid, p_title text, p_description text default null,
  p_priority public.mission_priority default 'normal', p_due_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent public.missions%rowtype;
  v_agent public.agents%rowtype;
  v_child uuid;
  v_ref text;
  v_assignee_name text;
  v_title text := btrim(coalesce(p_title, ''));
begin
  perform private.require_agent_invoke();
  select * into v_agent from public.agents where id = p_agent_id and status = 'active';
  if not found then raise exception 'Agent introuvable ou inactif.' using errcode = 'P0002'; end if;
  select * into v_parent from public.missions where id = p_parent for update;
  if not found then raise exception 'Mission introuvable.' using errcode = 'P0002'; end if;
  if v_parent.level is null or v_parent.level >= 3 then
    raise exception 'Cette mission ne peut pas être découpée (niveau %).', coalesce(v_parent.level::text, 'libre')
      using errcode = '55000';
  end if;
  if private.mission_lead(p_parent) is distinct from p_agent_id then
    raise exception 'Seul le responsable de la mission peut la découper.' using errcode = '42501';
  end if;
  if v_parent.status not in ('pending', 'in_progress') then
    raise exception 'La mission n''est pas en cours (statut %).', v_parent.status using errcode = '55000';
  end if;
  if length(v_title) = 0 or length(v_title) > 300 then
    raise exception 'Le titre est obligatoire (300 caractères au plus).' using errcode = '22023';
  end if;
  if (select count(*) from public.missions where parent_mission_id = p_parent) >= 12 then
    raise exception 'Une mission se découpe en 12 sous-missions au plus.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.agents where id = p_assignee and status = 'active') then
    raise exception 'Le destinataire est introuvable ou inactif.' using errcode = 'P0002';
  end if;
  -- Les règles de hiérarchie (destinataire autorisé) sont portées par les déclencheurs.
  begin
    insert into public.missions (title, description, priority, status, parent_mission_id, created_by_agent_id,
      due_at, level)
    values (v_title, nullif(btrim(p_description), ''), p_priority, 'pending', p_parent, p_agent_id, p_due_at,
      v_parent.level + 1)
    returning id, reference into v_child, v_ref;
    insert into public.mission_assignments (mission_id, agent_id, role) values (v_child, p_assignee, 'lead');
  exception when check_violation then
    raise exception 'Délégation refusée : %', sqlerrm using errcode = '42501';
  end;
  select display_name into v_assignee_name from public.agents where id = p_assignee;
  perform private.mission_log_agent(v_child, 'created', null, 'pending',
    'Créée par ' || v_agent.display_name || ' et confiée à ' || v_assignee_name || '.', p_agent_id);
  if v_parent.status = 'pending' then
    update public.missions set status = 'in_progress', started_at = coalesce(started_at, now()) where id = p_parent;
    perform private.mission_log_agent(p_parent, 'started', 'pending', 'in_progress', 'Démarrée par son responsable.', p_agent_id);
  end if;
  perform private.mission_log_agent(p_parent, 'delegated', null, null,
    'Sous-mission ' || v_ref || ' confiée à ' || v_assignee_name || '.', p_agent_id);
  perform private.hierarchy_enqueue(v_child, p_assignee,
    case when v_parent.level = 1 then
      'Le Directeur Général t''a confié cette mission. Découpe-la en tâches pour tes sous-agents (list_subordinates puis delegate_mission), ou traite-la toi-même si elle est simple, puis remets le résultat consolidé avec submit_mission_result.'
    else
      'Ton directeur t''a confié cette tâche. Exécute-la, puis remets un résultat clair avec submit_mission_result.'
    end,
    'hier:run:' || v_child);
  return jsonb_build_object('missionId', v_child, 'reference', v_ref, 'level', v_parent.level + 1,
    'assignee', v_assignee_name);
end;
$$;

-- -----------------------------------------------------------------------------
-- Remontée : le responsable remet le résultat de sa mission à son supérieur
-- -----------------------------------------------------------------------------
create function public.mission_submit_result(
  p_agent_id uuid, p_mission uuid, p_summary text, p_result jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.missions%rowtype;
  v_agent public.agents%rowtype;
  v_summary text := btrim(coalesce(p_summary, ''));
  v_open integer;
begin
  perform private.require_agent_invoke();
  select * into v_agent from public.agents where id = p_agent_id and status = 'active';
  if not found then raise exception 'Agent introuvable ou inactif.' using errcode = 'P0002'; end if;
  select * into v_m from public.missions where id = p_mission for update;
  if not found then raise exception 'Mission introuvable.' using errcode = 'P0002'; end if;
  if v_m.level is null then
    raise exception 'Cette mission ne suit pas la hiérarchie.' using errcode = '55000';
  end if;
  if private.mission_lead(p_mission) is distinct from p_agent_id then
    raise exception 'Seul le responsable de la mission remet son résultat.' using errcode = '42501';
  end if;
  if v_m.status not in ('pending', 'in_progress') then
    raise exception 'La mission n''est pas en cours (statut %).', v_m.status using errcode = '55000';
  end if;
  if length(v_summary) < 10 then
    raise exception 'Décrivez le résultat remis (10 caractères au moins).' using errcode = '22023';
  end if;
  select count(*) into v_open from public.missions
  where parent_mission_id = p_mission and status not in ('completed', 'cancelled');
  if v_open > 0 then
    raise exception '% sous-mission(s) ne sont pas terminées : consolidez après leur remontée.', v_open
      using errcode = '55000';
  end if;
  update public.missions set status = 'awaiting_approval', result_summary = left(v_summary, 1000),
    result = p_result, submitted_at = now(), started_at = coalesce(started_at, now())
  where id = p_mission;
  perform private.mission_log_agent(p_mission, 'submitted', v_m.status, 'awaiting_approval',
    left(v_summary, 500), p_agent_id);
  if v_m.level = 1 then
    perform private.notify_permission('missions.manage', 'info', 'Rapport final du Directeur Général',
      left(v_m.reference || ' — ' || v_summary, 300), '/missions/' || p_mission, 'mission', p_mission);
  else
    perform private.hierarchy_enqueue(p_mission, v_m.created_by_agent_id,
      'Un résultat vient de t''être remis. Relis-le avec get_mission_report puis valide-le ou demande une reprise avec review_mission_result.',
      'hier:review:' || p_mission || ':' || extract(epoch from now())::bigint);
  end if;
  return jsonb_build_object('missionId', p_mission, 'status', 'awaiting_approval', 'level', v_m.level);
end;
$$;

-- Le superviseur (créateur de la mission) valide ou renvoie le résultat remis.
create function public.mission_review_result(
  p_agent_id uuid, p_mission uuid, p_decision text, p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.missions%rowtype;
  v_note text := nullif(btrim(p_note), '');
  v_assignee uuid;
begin
  perform private.require_agent_invoke();
  if p_decision not in ('approve', 'revise') then
    raise exception 'La décision est « approve » ou « revise ».' using errcode = '22023';
  end if;
  if not exists (select 1 from public.agents where id = p_agent_id and status = 'active') then
    raise exception 'Agent introuvable ou inactif.' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where id = p_mission for update;
  if not found then raise exception 'Mission introuvable.' using errcode = 'P0002'; end if;
  if v_m.level is null or v_m.level < 2 then
    raise exception 'Les missions stratégiques sont validées par le PDG.' using errcode = '55000';
  end if;
  if v_m.created_by_agent_id is distinct from p_agent_id then
    raise exception 'Seul le superviseur qui a créé la mission peut valider son résultat.' using errcode = '42501';
  end if;
  if v_m.status <> 'awaiting_approval' then
    raise exception 'Aucun résultat en attente de validation.' using errcode = '55000';
  end if;
  v_assignee := private.mission_lead(p_mission);
  if p_decision = 'revise' then
    if v_note is null then raise exception 'Indiquez ce qui doit être repris.' using errcode = '55000'; end if;
    update public.missions set status = 'in_progress', submitted_at = null where id = p_mission;
    perform private.mission_log_agent(p_mission, 'revision_requested', 'awaiting_approval', 'in_progress', v_note, p_agent_id);
    perform private.hierarchy_enqueue(p_mission, v_assignee,
      'Ton superviseur demande une reprise : ' || v_note || ' Corrige puis remets le résultat avec submit_mission_result.',
      'hier:revise:' || p_mission || ':' || extract(epoch from now())::bigint);
    return jsonb_build_object('missionId', p_mission, 'status', 'in_progress');
  end if;
  update public.missions set status = 'completed', progress = 100, completed_at = now(), validated_at = now()
  where id = p_mission;
  perform private.mission_log_agent(p_mission, 'validated', 'awaiting_approval', 'completed',
    coalesce(v_note, 'Résultat validé par le superviseur.'), p_agent_id, 100::smallint);
  perform private.mission_rollup(v_m.parent_mission_id);
  return jsonb_build_object('missionId', p_mission, 'status', 'completed');
end;
$$;

-- -----------------------------------------------------------------------------
-- Lectures pour les outils des agents
-- -----------------------------------------------------------------------------
-- Subordonnés directs : sous-agents d'un directeur, ou directeurs de département pour le DG.
create function public.agent_subordinates(p_agent_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_agent public.agents%rowtype;
  v_dg uuid := private.general_director();
begin
  perform private.require_agent_invoke();
  select * into v_agent from public.agents where id = p_agent_id;
  if not found then raise exception 'Agent introuvable.' using errcode = 'P0002'; end if;
  return jsonb_build_object('items', (
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name, 'title', s.title,
      'kind', s.kind, 'availability', private.agent_availability(s.id, s.status),
      'openTasks', (select count(*) from public.mission_assignments ma join public.missions m on m.id = ma.mission_id
                    where ma.agent_id = s.id and m.status in ('pending', 'in_progress', 'blocked')))
      order by s.display_name), '[]'::jsonb)
    from public.agents s
    where s.status = 'active' and (
      (p_agent_id = v_dg and s.kind = 'director' and s.id <> v_dg)
      or (v_agent.kind = 'director' and s.supervisor_agent_id = p_agent_id))));
end;
$$;

-- Rapport d'une mission et de ses sous-missions (pour valider ou consolider).
create function public.mission_report(p_agent_id uuid, p_mission uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_m public.missions%rowtype;
begin
  perform private.require_agent_invoke();
  select * into v_m from public.missions where id = p_mission;
  if not found then raise exception 'Mission introuvable.' using errcode = 'P0002'; end if;
  -- Visible par son responsable, son créateur, ou le responsable/créateur de la mission parente.
  if p_agent_id is distinct from private.mission_lead(p_mission)
     and p_agent_id is distinct from v_m.created_by_agent_id
     and p_agent_id is distinct from private.mission_lead(v_m.parent_mission_id) then
    raise exception 'Cette mission ne relève pas de vous.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'id', v_m.id, 'reference', v_m.reference, 'title', v_m.title, 'description', v_m.description,
    'level', v_m.level, 'status', v_m.status, 'resultSummary', v_m.result_summary, 'result', v_m.result,
    'children', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'reference', c.reference,
        'title', c.title, 'status', c.status, 'resultSummary', c.result_summary,
        'assignee', (select a.display_name from public.agents a where a.id = private.mission_lead(c.id)))
        order by c.created_at), '[]'::jsonb)
      from public.missions c where c.parent_mission_id = v_m.id));
end;
$$;

-- -----------------------------------------------------------------------------
-- Lectures pour l'interface (PDG)
-- -----------------------------------------------------------------------------
-- Organigramme à plat : le client assemble l'arbre (DG → directeurs → sous-agents).
create function public.org_chart()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_dg uuid := private.general_director();
begin
  perform private.require_human('agents.read');
  return jsonb_build_object('generalDirectorId', v_dg, 'items', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'name', a.display_name, 'title', a.title, 'kind', a.kind, 'status', a.status,
      'departmentName', d.name, 'supervisorId', a.supervisor_agent_id,
      'availability', private.agent_availability(a.id, a.status),
      'openTasks', (select count(*) from public.mission_assignments ma join public.missions m on m.id = ma.mission_id
                    where ma.agent_id = a.id and m.status in ('pending', 'in_progress', 'blocked', 'awaiting_approval')),
      'completedTasks', (select count(*) from public.mission_assignments ma join public.missions m on m.id = ma.mission_id
                         where ma.agent_id = a.id and m.status = 'completed'))
      order by (a.id = v_dg) desc, a.kind, d.name, a.display_name), '[]'::jsonb)
    from public.agents a join public.departments d on d.id = a.department_id
    where a.status <> 'retired'));
end;
$$;

-- Tâches d'un agent (en cours, historique, résultats).
create function public.agent_tasks(p_agent_id uuid, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_human('agents.read');
  if p_limit not between 1 and 200 then raise exception 'Limite invalide.' using errcode = '22023'; end if;
  return jsonb_build_object('items', (
    select coalesce(jsonb_agg(t.x order by t.created desc), '[]'::jsonb) from (
      select m.created_at as created, jsonb_build_object(
        'id', m.id, 'reference', m.reference, 'title', m.title, 'level', m.level, 'status', m.status,
        'progress', m.progress, 'role', ma.role, 'resultSummary', m.result_summary, 'result', m.result,
        'parentReference', (select p.reference from public.missions p where p.id = m.parent_mission_id),
        'assignedBy', coalesce((select a.display_name from public.agents a where a.id = m.created_by_agent_id), 'PDG'),
        'createdAt', m.created_at, 'completedAt', m.completed_at) as x
      from public.mission_assignments ma join public.missions m on m.id = ma.mission_id
      where ma.agent_id = p_agent_id order by m.created_at desc limit p_limit) t));
end;
$$;

-- Arbre d'une mission (elle et tous ses descendants).
create function public.mission_tree(p_root uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_human('missions.read');
  return jsonb_build_object('items', (
    with recursive t as (
      select m.* from public.missions m where m.id = p_root
      union all
      select c.* from public.missions c join t on c.parent_mission_id = t.id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', t.id, 'reference', t.reference, 'title', t.title, 'level', t.level, 'status', t.status,
      'progress', t.progress, 'parentId', t.parent_mission_id, 'resultSummary', t.result_summary,
      'assignee', (select a.display_name from public.agents a where a.id = private.mission_lead(t.id)),
      'assigneeId', private.mission_lead(t.id)) order by t.created_at), '[]'::jsonb)
    from t));
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.mission_delegate(uuid, uuid, uuid, text, text, public.mission_priority, timestamptz)',
    'public.mission_submit_result(uuid, uuid, text, jsonb)',
    'public.mission_review_result(uuid, uuid, text, text)',
    'public.agent_subordinates(uuid)', 'public.mission_report(uuid, uuid)',
    'public.org_chart()', 'public.agent_tasks(uuid, integer)', 'public.mission_tree(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Capacités d'agent : internes à la plateforme (niveau 1), bornées par les déclencheurs ci-dessus.
-- Les directeurs reçoivent les cinq ; les sous-agents la remontée de résultat et la lecture de leur mission.
-- -----------------------------------------------------------------------------
insert into public.capabilities (slug, name, description, category, default_authorization_level) values
  ('hierarchy.subordinates', 'Voir ses subordonnés',
   'Lister ses subordonnés directs (sous-agents, ou directeurs de département pour le DG) et leur disponibilité.', 'Hiérarchie', 1),
  ('hierarchy.delegate', 'Découper une mission',
   'Créer des sous-missions et les confier uniquement à ses propres subordonnés.', 'Hiérarchie', 1),
  ('hierarchy.report', 'Remettre un résultat',
   'Remettre le résultat de sa mission à son supérieur, et relire le rapport d''une mission.', 'Hiérarchie', 1),
  ('hierarchy.review', 'Valider un résultat',
   'Valider ou renvoyer le résultat remis par un subordonné.', 'Hiérarchie', 1),
  ('hierarchy.inspect', 'Lire le rapport d''une mission',
   'Relire une mission relevant de lui et les résultats de ses sous-missions.', 'Hiérarchie', 1)
on conflict (slug) do nothing;
insert into public.tool_limits (capability, max_per_minute, max_per_hour) values
  ('hierarchy.subordinates', 30, 300), ('hierarchy.delegate', 10, 100),
  ('hierarchy.report', 10, 100), ('hierarchy.review', 10, 100), ('hierarchy.inspect', 30, 300)
on conflict (capability) do nothing;

create function private.grant_hierarchy_capabilities(p_agent uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.agent_permissions (agent_id, capability_id, authorization_level, granted_by_user_id)
  select a.id, c.id, 1, boss.id
  from public.agents a
  cross join public.capabilities c
  cross join lateral (
    select u.id from public.users u where u.role = 'executive' and u.is_active order by u.created_at limit 1
  ) boss
  where a.id = p_agent and a.status <> 'retired'
    and ((a.kind = 'director' and c.slug in ('hierarchy.subordinates', 'hierarchy.delegate', 'hierarchy.report',
                                             'hierarchy.review', 'hierarchy.inspect'))
      or (a.kind = 'specialist' and c.slug in ('hierarchy.report', 'hierarchy.inspect')))
  on conflict do nothing;
$$;
revoke all on function private.grant_hierarchy_capabilities(uuid) from public, anon, authenticated;

-- Agents en place + nouveaux agents : les droits de hiérarchie suivent leur rôle automatiquement.
select private.grant_hierarchy_capabilities(id) from public.agents;

create function private.agents_grant_hierarchy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.grant_hierarchy_capabilities(new.id);
  return new;
end;
$$;
create trigger agents_grant_hierarchy after insert on public.agents
  for each row execute function private.agents_grant_hierarchy();

-- Les droits de hiérarchie sont accordés d'office : ils ne comptent pas comme « outils » d'un agent.
create or replace function public.consistency_check()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_findings jsonb := '[]'::jsonb;
  r record;
begin
  perform private.require_jobs_actor('jobs.read');
  for r in
    select m.id, m.reference, m.title from public.missions m
    where m.status in ('pending', 'in_progress', 'awaiting_approval', 'blocked')
      and not exists (select 1 from public.mission_assignments a where a.mission_id = m.id)
  loop
    v_findings := v_findings || jsonb_build_object('code', 'mission_without_assignee', 'severity', 'warning',
      'entity', 'mission', 'entityId', r.id, 'message', format('%s « %s » est ouverte sans directeur assigné.', r.reference, r.title));
  end loop;
  for r in
    select m.id, m.reference, m.title from public.missions m
    where m.status = 'awaiting_approval'
      and not exists (select 1 from public.mission_deliverables d where d.mission_id = m.id and d.status = 'submitted')
  loop
    v_findings := v_findings || jsonb_build_object('code', 'awaiting_without_deliverable', 'severity', 'warning',
      'entity', 'mission', 'entityId', r.id, 'message', format('%s « %s » attend une validation sans livrable à examiner.', r.reference, r.title));
  end loop;
  for r in
    select d.id, m.reference, d.title from public.mission_deliverables d
    join public.missions m on m.id = d.mission_id
    where d.status = 'submitted' and m.status <> 'awaiting_approval'
  loop
    v_findings := v_findings || jsonb_build_object('code', 'orphan_deliverable', 'severity', 'warning',
      'entity', 'deliverable', 'entityId', r.id, 'message', format('Le livrable « %s » (%s) est en attente alors que la mission n''attend plus de validation.', r.title, r.reference));
  end loop;
  for r in
    select m.id, m.reference, m.title from public.missions m
    where m.status in ('pending', 'in_progress') and m.due_at < now() - interval '7 days'
  loop
    v_findings := v_findings || jsonb_build_object('code', 'mission_overdue_week', 'severity', 'critical',
      'entity', 'mission', 'entityId', r.id, 'message', format('%s « %s » dépasse son échéance depuis plus de 7 jours.', r.reference, r.title));
  end loop;
  for r in
    select j.id, j.title from public.jobs j
    where j.status = 'running' and j.heartbeat_at < now() - interval '5 minutes'
  loop
    v_findings := v_findings || jsonb_build_object('code', 'job_stalled', 'severity', 'critical',
      'entity', 'job', 'entityId', r.id, 'message', format('Le traitement « %s » ne donne plus signe de vie.', r.title));
  end loop;
  for r in
    select a.id, a.display_name from public.agents a
    where a.status = 'active'
      and not exists (select 1 from public.agent_permissions p join public.capabilities c on c.id = p.capability_id
                      where p.agent_id = a.id and p.revoked_at is null and c.slug not like 'hierarchy.%')
  loop
    v_findings := v_findings || jsonb_build_object('code', 'agent_without_tools', 'severity', 'info',
      'entity', 'agent', 'entityId', r.id, 'message', format('%s est actif mais n''a aucun outil autorisé.', r.display_name));
  end loop;
  return jsonb_build_object('checkedAt', now(), 'count', jsonb_array_length(v_findings), 'findings', v_findings);
end;
$$;
