-- =============================================================================
-- P70 — Executive Dashboard
-- =============================================================================
-- Une seule requête agrège la situation de Primeo : directions, missions, validations, alertes, rapports,
-- indicateurs clés, sécurité, budget et réunions. CHAQUE SECTION est filtrée par les droits de l'utilisateur
-- (une section dont il n'a pas le droit de lecture est absente, jamais vide-trompeuse). La mise en page
-- (widgets visibles, ordre, taille) est propre à chaque utilisateur : users.preferences -> 'dashboard'.
-- =============================================================================

-- Tout utilisateur connecté et actif voit le tableau de bord (c'est la vue d'accueil) ; chaque section reste
-- soumise à sa permission de lecture.
create function private.require_member()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not exists (select 1 from public.users u where u.id = v_user and u.is_active) then
    raise exception 'Connexion requise.' using errcode = '42501';
  end if;
  return v_user;
end;
$$;
revoke all on function private.require_member() from public, anon, authenticated;

create function public.executive_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_member();
  v_result jsonb := jsonb_build_object('generatedAt', now());
  v_can_agents boolean := private.has_permission('agents.read');
  v_can_missions boolean := private.has_permission('missions.read');
begin
  -- Directions : activité de chaque département (agents, missions en cours, résultats récents).
  if v_can_agents then
    v_result := v_result || jsonb_build_object('directions', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'slug', d.slug,
        'agents', (select count(*) from public.agents a where a.department_id = d.id and a.status <> 'retired'),
        'activeAgents', (select count(*) from public.agents a where a.department_id = d.id and a.status = 'active'),
        'activeMissions', (select count(distinct m.id) from public.mission_assignments ma
            join public.missions m on m.id = ma.mission_id
            join public.agents a on a.id = ma.agent_id
            where a.department_id = d.id and m.status in ('pending', 'in_progress', 'awaiting_approval', 'blocked')),
        'completed30d', (select count(distinct m.id) from public.mission_assignments ma
            join public.missions m on m.id = ma.mission_id
            join public.agents a on a.id = ma.agent_id
            where a.department_id = d.id and m.status = 'completed' and m.completed_at >= now() - interval '30 days'),
        'blockedMissions', (select count(distinct m.id) from public.mission_assignments ma
            join public.missions m on m.id = ma.mission_id
            join public.agents a on a.id = ma.agent_id
            where a.department_id = d.id and m.status = 'blocked'),
        'lastActivityAt', (select max(l.occurred_at) from public.activity_logs l
            join public.agents a on a.id = l.actor_agent_id where a.department_id = d.id),
        'openAlerts', case when private.has_permission('alerts.read') then
            (select count(*) from public.alerts al join public.agents a on a.id = al.agent_id
              where a.department_id = d.id and al.status not in ('resolved', 'dismissed')) end,
        'kpisOffTrack', case when private.has_permission('performance.read') then
            (select count(*) from public.kpis k
              left join public.agents a on a.id = k.agent_id
              where k.archived_at is null and coalesce(k.department_id, a.department_id) = d.id
                and private.kpi_state(k.direction, k.target_value,
                      (select value from public.kpi_measurements where kpi_id = k.id order by measured_at desc, id desc limit 1))
                    ->> 'status' = 'off_track') end)
        order by d.display_order, d.name), '[]'::jsonb)
      from public.departments d
      where d.is_active and exists (select 1 from public.agents a where a.department_id = d.id and a.status <> 'retired')));
  end if;

  -- Missions : répartition, en cours, en retard.
  if v_can_missions then
    v_result := v_result || jsonb_build_object('missions', jsonb_build_object(
      'counts', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
                 from (select status::text, count(*) n from public.missions group by status) t),
      'overdue', (select count(*) from public.missions
                  where due_at < now() and status in ('pending', 'in_progress', 'awaiting_approval', 'blocked')),
      'completed7d', (select count(*) from public.missions where status = 'completed' and completed_at >= now() - interval '7 days'),
      'inProgress', (select coalesce(jsonb_agg(jsonb_build_object(
            'id', x.id, 'reference', x.reference, 'title', x.title, 'status', x.status, 'priority', x.priority,
            'progress', x.progress, 'dueAt', x.due_at,
            'overdue', x.due_at is not null and x.due_at < now(),
            'lead', (select a.display_name from public.mission_assignments ma join public.agents a on a.id = ma.agent_id
                     where ma.mission_id = x.id order by ma.assigned_at limit 1))
            order by x.sort_rank, x.due_at nulls last, x.created_at desc), '[]'::jsonb)
          from (select m.*, case when m.status = 'blocked' then 0 when m.due_at < now() then 1 else 2 end as sort_rank
                from public.missions m
                where m.status in ('in_progress', 'awaiting_approval', 'blocked', 'pending')
                order by case when m.status = 'blocked' then 0 when m.due_at < now() then 1 else 2 end,
                         m.due_at nulls last, m.created_at desc limit 8) x)));
  end if;

  -- Demandes de validation en attente.
  if private.has_permission('approvals.read') then
    v_result := v_result || jsonb_build_object('approvals', jsonb_build_object(
      'pending', (select count(*) from public.approval_requests where status = 'pending'),
      'urgent', (select count(*) from public.approval_requests where status = 'pending' and urgency in ('high', 'critical')),
      'items', (select coalesce(jsonb_agg(jsonb_build_object(
            'id', r.id, 'reference', r.reference, 'title', r.title, 'urgency', r.urgency, 'createdAt', r.created_at,
            'agent', (select display_name from public.agents where id = r.requested_by_agent_id),
            'expiresAt', r.expires_at)
            order by case r.urgency when 'critical' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, r.created_at), '[]'::jsonb)
          from (select * from public.approval_requests where status = 'pending'
                order by case urgency when 'critical' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, created_at
                limit 6) r)));
  end if;

  -- Alertes actives.
  if private.has_permission('alerts.read') then
    v_result := v_result || jsonb_build_object('alerts', jsonb_build_object(
      'active', (select count(*) from public.alerts where status not in ('resolved', 'dismissed')),
      'critical', (select count(*) from public.alerts where status not in ('resolved', 'dismissed') and severity = 'critical'),
      'warning', (select count(*) from public.alerts where status not in ('resolved', 'dismissed') and severity = 'warning'),
      'unqualified', (select count(*) from public.alerts where status = 'open'),
      'escalated', (select count(*) from public.alerts where status = 'escalated'),
      'items', (select coalesce(jsonb_agg(private.alert_json(x) order by
            case x.status when 'escalated' then 0 else 1 end, x.severity desc, x.last_seen_at desc), '[]'::jsonb)
          from (select * from public.alerts where status not in ('resolved', 'dismissed')
                order by case status when 'escalated' then 0 else 1 end, severity desc, last_seen_at desc limit 6) x)));
  end if;

  -- Rapports récents.
  if private.has_permission('reports.read') then
    v_result := v_result || jsonb_build_object('reports', jsonb_build_object(
      'unread', (select count(*) from public.reports where status = 'published' and read_at is null),
      'items', (select coalesce(jsonb_agg(private.report_json(x, false) order by x.published_at desc, x.id), '[]'::jsonb)
          from (select * from public.reports where status = 'published'
                order by published_at desc nulls last, id limit 6) x)));
  end if;

  -- Indicateurs clés : les plus préoccupants d'abord, tous périmètres confondus.
  if private.has_permission('performance.read') then
    v_result := v_result || jsonb_build_object('kpis', (
      with latest as (
        select k.*, (select value from public.kpi_measurements where kpi_id = k.id order by measured_at desc, id desc limit 1) as v
        from public.kpis k where k.archived_at is null and k.is_active
      ),
      st as (select l.*, private.kpi_state(l.direction, l.target_value, l.v) as state from latest l)
      select jsonb_build_object(
        'counts', jsonb_build_object(
          'onTrack', count(*) filter (where state ->> 'status' = 'on_track'),
          'atRisk', count(*) filter (where state ->> 'status' = 'at_risk'),
          'offTrack', count(*) filter (where state ->> 'status' = 'off_track'),
          'noData', count(*) filter (where state ->> 'status' = 'no_data')),
        'items', coalesce((select jsonb_agg(private.kpi_json(k2) || jsonb_build_object(
              'owner', coalesce((select display_name from public.agents where id = k2.agent_id),
                                (select name from public.departments where id = k2.department_id), 'Primeo'))
              order by case s.state ->> 'status' when 'off_track' then 0 when 'at_risk' then 1 when 'on_track' then 2 else 3 end,
                       k2.name)
            from (select * from st order by case state ->> 'status' when 'off_track' then 0 when 'at_risk' then 1
                                                          when 'on_track' then 2 else 3 end, name limit 8) s
            join public.kpis k2 on k2.id = s.id), '[]'::jsonb))
      from st));
  end if;

  -- Sécurité, coûts : arrêts d'urgence actifs, budget du mois.
  if private.has_permission('killswitch.read') then
    v_result := v_result || jsonb_build_object('safeguards', jsonb_build_object(
      'systemHalted', exists (select 1 from public.kill_switches where scope = 'system' and released_at is null),
      'activeKillSwitches', (select count(*) from public.kill_switches where released_at is null),
      'securityEvents24h', (select count(*) from public.safeguard_events where occurred_at > now() - interval '24 hours')));
  end if;
  if private.has_permission('costs.read') then
    v_result := v_result || jsonb_build_object('budget', private.ai_budget_status());
  end if;

  -- Réunions de direction : en cours et à venir.
  if private.has_permission('meetings.read') then
    v_result := v_result || jsonb_build_object('meetings', jsonb_build_object(
      'inProgress', (select count(*) from public.meetings where status in ('in_progress', 'closing')),
      'openActions', (select count(*) from public.meeting_actions where status = 'open'),
      'items', (select coalesce(jsonb_agg(jsonb_build_object(
            'id', x.id, 'reference', x.reference, 'title', x.title, 'status', x.status, 'scheduledAt', x.scheduled_at,
            'participants', (select count(*) from public.conversation_participants cp
                             where cp.conversation_id = x.conversation_id and cp.agent_id is not null and cp.left_at is null))
            order by case x.status when 'in_progress' then 0 when 'closing' then 0 else 1 end, x.scheduled_at nulls last), '[]'::jsonb)
          from (select * from public.meetings where status in ('planned', 'in_progress', 'closing')
                order by case status when 'in_progress' then 0 when 'closing' then 0 else 1 end, scheduled_at nulls last
                limit 4) x)));
  end if;

  perform v_user;
  return v_result;
end;
$$;

-- -----------------------------------------------------------------------------
-- Mise en page personnalisable (par utilisateur)
-- -----------------------------------------------------------------------------
-- Format : {"widgets":[{"id":"alerts","visible":true,"size":"half"}, ...]} ; les widgets inconnus sont refusés,
-- les identifiants ne se répètent pas, 20 widgets au plus.
create function public.dashboard_layout_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_member();
begin
  return coalesce((select preferences -> 'dashboard' from public.users where id = v_user), 'null'::jsonb);
end;
$$;

create function public.dashboard_layout_save(p_layout jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_member();
  v_known text[] := array['directions', 'missions', 'approvals', 'alerts', 'reports', 'kpis', 'safeguards', 'budget', 'meetings'];
  v_ids text[];
  w jsonb;
begin
  if p_layout is null then
    update public.users set preferences = preferences - 'dashboard' where id = v_user;
    return;
  end if;
  if jsonb_typeof(p_layout) <> 'object' or jsonb_typeof(p_layout -> 'widgets') <> 'array'
     or jsonb_array_length(p_layout -> 'widgets') > 20 then
    raise exception 'Mise en page invalide.' using errcode = '22023';
  end if;
  for w in select * from jsonb_array_elements(p_layout -> 'widgets') loop
    if jsonb_typeof(w) <> 'object' or not ((w ->> 'id') = any (v_known))
       or jsonb_typeof(w -> 'visible') <> 'boolean' or coalesce(w ->> 'size', 'half') not in ('half', 'full') then
      raise exception 'Widget invalide.' using errcode = '22023';
    end if;
    if (w ->> 'id') = any (coalesce(v_ids, '{}')) then
      raise exception 'Widget en double.' using errcode = '22023';
    end if;
    v_ids := array_append(coalesce(v_ids, '{}'), w ->> 'id');
  end loop;
  update public.users set preferences = jsonb_set(preferences, '{dashboard}',
    jsonb_build_object('widgets', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', x ->> 'id', 'visible', (x ->> 'visible')::boolean, 'size', coalesce(x ->> 'size', 'half'))), '[]'::jsonb)
      from jsonb_array_elements(p_layout -> 'widgets') x)), true)
  where id = v_user;
end;
$$;

revoke all on function public.executive_overview() from public, anon;
revoke all on function public.dashboard_layout_get() from public, anon;
revoke all on function public.dashboard_layout_save(jsonb) from public, anon;
grant execute on function public.executive_overview() to authenticated;
grant execute on function public.dashboard_layout_get() to authenticated;
grant execute on function public.dashboard_layout_save(jsonb) to authenticated;
