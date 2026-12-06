-- =============================================================================
-- 3300 — P61 à P65 : permissions à trois niveaux, Approval Center, workflow d'approbation,
--        approbations à plusieurs niveaux, tableau de bord de sécurité (audit)
-- =============================================================================
-- P61  permission_levels : référentiel des trois niveaux (1 autonome · 2 validation PDG · 3 décision humaine).
-- P62  urgency / recommandation sur les demandes (tri par urgence, par agent, par type d'action).
-- P63  notification à la création, exécution de l'action approuvée par le moteur (job approval_execute),
--      retour à l'agent, journalisation à chaque étape.
-- P64  approval_policies + approval_decisions : double validation, approbateur désigné.
-- P65  security_audit_log + export tracé : actions sensibles (journal d'activité chaîné + outils).
-- =============================================================================

insert into public.permissions (code, category, description) values
  ('approvals.configure', 'Gouvernance', 'Définir les règles de validation (double validation, approbateur désigné)'),
  ('audit.export',        'Audit',       'Exporter le journal d''audit de sécurité');
insert into public.role_permissions (role, permission) values ('administrator', 'audit.export');

-- =============================================================================
-- P61 — Référentiel des niveaux de permission
-- =============================================================================
create table public.permission_levels (
  level                  smallint primary key check (level between 1 and 3),
  slug                   text not null unique,
  label                  text not null,
  description            text not null,
  requires_approval      boolean not null,
  requires_justification boolean not null,
  requires_human         boolean not null
);
insert into public.permission_levels values
  (1, 'autonomous', 'Autonome',
   'L''agent exécute l''action seul. Elle est journalisée, bornée (périmètre, limite de fréquence) et le PDG peut la couper à tout moment.',
   false, false, false),
  (2, 'pdg_validation', 'Validation du PDG requise',
   'L''action est simulée puis soumise au PDG. Elle ne s''exécute qu''après son approbation, par le moteur d''orchestration.',
   true, false, false),
  (3, 'human_decision', 'Décision humaine obligatoire',
   'Comme le niveau 2, mais la décision d''un humain identifié est obligatoire et doit être motivée. Aucun automatisme ne peut la remplacer.',
   true, true, true);
alter table public.permission_levels enable row level security;
revoke all on public.permission_levels from anon;
revoke insert, update, delete, truncate on public.permission_levels from authenticated;
grant select on public.permission_levels to authenticated;
create policy permission_levels_select on public.permission_levels
  for select to authenticated using ((select private.has_permission('approvals.read')));
create trigger permission_levels_append_only
  before update or delete on public.permission_levels
  for each row execute function private.prevent_mutation();

-- =============================================================================
-- P64 — Règles de validation par capacité + votes
-- =============================================================================
create table public.approval_policies (
  capability          text primary key references public.capabilities (slug) on delete cascade,
  required_approvals  smallint not null default 1 check (required_approvals between 1 and 3),
  designated_user_id  uuid references public.users (id) on delete restrict,
  note                text check (note is null or length(note) <= 500),
  updated_by          uuid references public.users (id) on delete set null,
  updated_at          timestamptz not null default now()
);
create trigger approval_policies_set_updated_at
  before update on public.approval_policies
  for each row execute function private.set_updated_at();
alter table public.approval_policies enable row level security;
revoke all on public.approval_policies from anon;
revoke insert, update, delete, truncate on public.approval_policies from authenticated;
grant select on public.approval_policies to authenticated;
create policy approval_policies_select on public.approval_policies
  for select to authenticated using ((select private.has_permission('approvals.read')));

alter table public.approval_requests
  add column urgency                text,
  add column recommendation         text check (recommendation is null or length(recommendation) <= 4000),
  add column recommended_decision   text check (recommended_decision in ('approve', 'reject', 'changes')),
  add column recommendation_source  text not null default 'none'
                                      check (recommendation_source in ('agent', 'simulation', 'none')),
  add column required_approvals     smallint not null default 1 check (required_approvals between 1 and 3),
  add column designated_user_id     uuid references public.users (id) on delete restrict,
  add column execution_result       jsonb,
  add column execution_error        text check (execution_error is null or length(execution_error) <= 2000);

-- Les demandes existantes : urgence calculée sans toucher au contenu.
update public.approval_requests r set urgency = case
  when r.status <> 'pending' then 'normal'
  when r.authorization_level >= 3 then 'high'
  else 'normal' end;
alter table public.approval_requests
  alter column urgency set not null,
  add constraint approval_requests_urgency_check check (urgency in ('critical', 'high', 'normal', 'low'));

create index approval_requests_urgency_idx on public.approval_requests (urgency, created_at)
  where status = 'pending';

create table public.approval_decisions (
  id           bigint generated always as identity primary key,
  approval_id  uuid not null references public.approval_requests (id) on delete restrict,
  user_id      uuid not null references public.users (id) on delete restrict,
  decision     text not null check (decision in ('approved', 'rejected', 'changes_requested')),
  comment      text check (comment is null or length(comment) <= 2000),
  decided_at   timestamptz not null default now(),
  unique (approval_id, user_id)
);
create index approval_decisions_approval_idx on public.approval_decisions (approval_id);
create trigger approval_decisions_append_only
  before update or delete on public.approval_decisions
  for each row execute function private.prevent_mutation();
alter table public.approval_decisions enable row level security;
revoke all on public.approval_decisions from anon;
revoke insert, update, delete, truncate on public.approval_decisions from authenticated;
grant select on public.approval_decisions to authenticated;
create policy approval_decisions_select on public.approval_decisions
  for select to authenticated using ((select private.has_permission('approvals.read')));

-- L'intégrité d'une demande : le contenu, le niveau et les règles de validation sont figés à la création.
create or replace function private.approval_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.requested_by_agent_id, new.mission_id, new.capability_id, new.authorization_level,
      new.proposed_action, new.proposed_action_hash, new.previous_request_id, new.created_at,
      new.required_approvals, new.designated_user_id, new.urgency)
     is distinct from
     (old.requested_by_agent_id, old.mission_id, old.capability_id, old.authorization_level,
      old.proposed_action, old.proposed_action_hash, old.previous_request_id, old.created_at,
      old.required_approvals, old.designated_user_id, old.urgency) then
    raise exception 'Le contenu d''une demande de validation ne peut pas être modifié après sa création.'
      using errcode = 'insufficient_privilege';
  end if;

  if new.status is distinct from old.status and not (
       (old.status = 'pending'
         and new.status in ('approved', 'rejected', 'changes_requested', 'expired', 'cancelled'))
       or (old.status = 'approved' and new.status in ('executed', 'cancelled'))
     ) then
    raise exception 'Transition de statut interdite : % → %.', old.status, new.status
      using errcode = 'check_violation';
  end if;

  -- Niveau 3 : jamais approuvée sans décision humaine motivée.
  if new.status = 'approved' and old.status = 'pending' and new.authorization_level >= 3
     and (new.decided_by_user_id is null or nullif(btrim(new.decision_comment), '') is null) then
    raise exception 'Une décision humaine motivée est obligatoire au niveau 3.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- À la création : règles figées (P64), urgence (P62), journal et notification (P63).
create function private.approval_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text;
  v_pol public.approval_policies%rowtype;
  v_priority public.mission_priority;
begin
  if new.capability_id is not null then
    select slug into v_slug from public.capabilities where id = new.capability_id;
    select * into v_pol from public.approval_policies where capability = v_slug;
    if found then
      new.required_approvals := v_pol.required_approvals;
      new.designated_user_id := v_pol.designated_user_id;
    end if;
  end if;
  if new.urgency is null then
    new.urgency := 'normal';
    if new.mission_id is not null then
      select priority into v_priority from public.missions where id = new.mission_id;
      new.urgency := case v_priority when 'critical' then 'critical' when 'high' then 'high'
                                     when 'low' then 'low' else 'normal' end;
    end if;
    if new.urgency in ('low', 'normal')
       and (new.authorization_level >= 3 or new.proposed_action ->> 'blocksMission' = 'true') then
      new.urgency := 'high';
    end if;
  end if;
  return new;
end;
$$;
create trigger approval_requests_before_insert
  before insert on public.approval_requests
  for each row execute function private.approval_before_insert();

create function private.approval_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_escalation boolean := new.proposed_action ->> 'type' = 'escalation';
begin
  -- Les escalades journalisent et notifient déjà (agent_raise_blocker).
  if v_escalation then return new; end if;

  insert into public.activity_logs (actor_type, actor_agent_id, action, outcome, entity_type, entity_id,
    mission_id, capability_id, approval_request_id, authorization_level, details)
  values ('agent', new.requested_by_agent_id, 'approval.requested', 'pending_approval', 'approval', new.id,
    new.mission_id, new.capability_id, new.id, new.authorization_level,
    jsonb_build_object('reference', new.reference, 'title', left(new.title, 200), 'urgency', new.urgency,
      'requiredApprovals', new.required_approvals, 'designatedUserId', new.designated_user_id,
      'tool', new.proposed_action ->> 'tool'));

  -- Notification : l'approbateur désigné (actif) seul, sinon tous les approbateurs.
  insert into public.notifications (user_id, type, severity, title, body, link_path, entity_type, entity_id)
  select u.id, 'approval_required',
         (case when new.urgency in ('critical', 'high') then 'warning' else 'info' end)::public.severity,
         left('Validation requise (' || new.reference || ') : ' || new.title, 200),
         left(new.summary, 500), '/approvals', 'approval', new.id
  from public.users u
  join public.role_permissions rp on rp.role = u.role and rp.permission = 'approvals.decide'
  where u.is_active
    and (new.designated_user_id is null
         or u.id = new.designated_user_id
         or not exists (select 1 from public.users d where d.id = new.designated_user_id and d.is_active));
  return new;
end;
$$;
create trigger approval_requests_after_insert
  after insert on public.approval_requests
  for each row execute function private.approval_after_insert();

-- =============================================================================
-- Demande de validation (remplace la version P26 : recommandation et urgence)
-- =============================================================================
drop function public.agent_request_approval(uuid, text, text, text, jsonb, smallint, uuid, text);
create function public.agent_request_approval(
  p_agent_id              uuid,
  p_title                 text,
  p_summary               text,
  p_rationale             text,
  p_proposed_action       jsonb,
  p_level                 smallint default 2,
  p_mission_id            uuid default null,
  p_capability            text default null,
  p_recommendation        text default null,
  p_recommended_decision  text default null,
  p_recommendation_source text default null,
  p_urgency               text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_capability uuid;
  v_action jsonb := coalesce(p_proposed_action, '{}'::jsonb);
begin
  perform private.require_agent_invoke();
  if p_capability is not null then
    select c.id into v_capability from public.capabilities c where c.slug = p_capability;
  end if;
  if p_recommended_decision is not null and p_recommended_decision not in ('approve', 'reject', 'changes') then
    raise exception 'Recommandation invalide.' using errcode = '22023';
  end if;
  if p_urgency is not null and p_urgency not in ('critical', 'high', 'normal', 'low') then
    raise exception 'Urgence invalide.' using errcode = '22023';
  end if;
  insert into public.approval_requests (
    requested_by_agent_id, mission_id, capability_id, authorization_level, title, summary,
    rationale, proposed_action, proposed_action_hash, recommendation, recommended_decision,
    recommendation_source, urgency
  ) values (
    p_agent_id, p_mission_id, v_capability, least(greatest(p_level, 2), 3)::public.authorization_level,
    left(p_title, 300), p_summary, p_rationale, v_action,
    encode(extensions.digest(v_action::text, 'sha256'), 'hex'),
    left(nullif(btrim(p_recommendation), ''), 4000), p_recommended_decision,
    case when nullif(btrim(p_recommendation), '') is null then 'none'
         else coalesce(nullif(p_recommendation_source, ''), 'agent') end,
    p_urgency
  )
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.agent_request_approval(uuid, text, text, text, jsonb, smallint, uuid, text, text, text, text, text) from public, anon;
grant execute on function public.agent_request_approval(uuid, text, text, text, jsonb, smallint, uuid, text, text, text, text, text) to authenticated, service_role;

-- =============================================================================
-- Règles de validation (P64)
-- =============================================================================
create function public.approval_policy_save(
  p_capability text, p_required smallint, p_designated uuid default null, p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_eligible integer;
begin
  if v_user is null or not private.has_permission('approvals.configure') then
    raise exception 'Droit insuffisant pour définir les règles de validation.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.capabilities where slug = p_capability) then
    raise exception 'Capacité introuvable.' using errcode = 'P0002';
  end if;
  if p_required is null or p_required not between 1 and 3 then
    raise exception 'Le nombre de validations doit être compris entre 1 et 3.' using errcode = '22023';
  end if;
  select count(*) into v_eligible
  from public.users u join public.role_permissions rp on rp.role = u.role and rp.permission = 'approvals.decide'
  where u.is_active;
  if p_required > v_eligible then
    raise exception 'Il n''y a que % approbateur(s) actif(s) : impossible d''exiger % validations.', v_eligible, p_required
      using errcode = '22023';
  end if;
  if p_designated is not null and not exists (
       select 1 from public.users u join public.role_permissions rp on rp.role = u.role and rp.permission = 'approvals.decide'
       where u.id = p_designated and u.is_active) then
    raise exception 'La personne désignée doit être un utilisateur actif autorisé à trancher les validations.'
      using errcode = '22023';
  end if;
  insert into public.approval_policies (capability, required_approvals, designated_user_id, note, updated_by)
  values (p_capability, p_required, p_designated, left(nullif(btrim(p_note), ''), 500), v_user)
  on conflict (capability) do update set required_approvals = excluded.required_approvals,
    designated_user_id = excluded.designated_user_id, note = excluded.note, updated_by = v_user;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, details)
  values ('user', v_user, 'approval.policy_changed', 'success', 'approval_policy',
    jsonb_build_object('capability', p_capability, 'requiredApprovals', p_required, 'designatedUserId', p_designated));
end;
$$;

create function public.approval_policy_delete(p_capability text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not private.has_permission('approvals.configure') then
    raise exception 'Droit insuffisant pour définir les règles de validation.' using errcode = '42501';
  end if;
  delete from public.approval_policies where capability = p_capability;
  if not found then
    raise exception 'Aucune règle pour cette capacité.' using errcode = 'P0002';
  end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, details)
  values ('user', v_user, 'approval.policy_changed', 'success', 'approval_policy',
    jsonb_build_object('capability', p_capability, 'removed', true));
end;
$$;


-- Règles de validation, niveaux et approbateurs (une seule lecture, sous `approvals.read`).
create function public.approval_rules()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_permission('approvals.read') then
    raise exception 'Droit insuffisant pour consulter les règles de validation.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'levels', (select coalesce(jsonb_agg(jsonb_build_object(
        'level', l.level, 'slug', l.slug, 'label', l.label, 'description', l.description,
        'requiresApproval', l.requires_approval, 'requiresJustification', l.requires_justification,
        'requiresHuman', l.requires_human) order by l.level), '[]'::jsonb) from public.permission_levels l),
    'policies', (select coalesce(jsonb_agg(jsonb_build_object(
        'capability', c.slug, 'capabilityName', c.name,
        'defaultLevel', c.default_authorization_level,
        'requiredApprovals', coalesce(p.required_approvals, 1),
        'designatedUserId', p.designated_user_id, 'designatedUserName', d.full_name,
        'note', p.note, 'updatedAt', p.updated_at) order by c.default_authorization_level desc, c.name), '[]'::jsonb)
      from public.capabilities c
      left join public.approval_policies p on p.capability = c.slug
      left join public.users d on d.id = p.designated_user_id),
    'approvers', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name, 'role', u.role)
        order by u.full_name), '[]'::jsonb)
      from public.users u
      join public.role_permissions rp on rp.role = u.role and rp.permission = 'approvals.decide'
      where u.is_active));
end;
$$;

-- =============================================================================
-- Décision humaine (P57 → P63/P64 : votes, double validation, approbateur désigné, exécution)
-- =============================================================================
create or replace function public.approval_decide(p_id uuid, p_decision text, p_comment text default null)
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
  v_designated uuid;
  v_approvals integer;
  v_designated_ok boolean := true;
  v_final boolean := true;
  v_job uuid;
  v_remaining integer;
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
  if a.authorization_level >= 3 and v_comment is null then
    raise exception 'Niveau 3 : une décision humaine motivée est obligatoire (justification requise).'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.approval_decisions where approval_id = p_id and user_id = v_user) then
    raise exception 'Vous avez déjà donné votre avis sur cette demande.' using errcode = '55000';
  end if;

  -- Approbateur désigné : seul lui peut approuver (sauf s'il n'est plus actif). Avec plusieurs validations
  -- exigées, les autres approbateurs peuvent voter, mais la sienne reste indispensable.
  v_designated := case when exists (select 1 from public.users where id = a.designated_user_id and is_active)
                       then a.designated_user_id end;
  if v_designated is not null and v_user <> v_designated and a.required_approvals < 2 then
    raise exception 'Cette décision est réservée à la personne désignée : %.',
      (select full_name from public.users where id = v_designated) using errcode = '42501';
  end if;

  insert into public.approval_decisions (approval_id, user_id, decision, comment)
  values (p_id, v_user, p_decision, left(v_comment, 2000));

  if p_decision = 'approved' then
    select count(*) into v_approvals from public.approval_decisions
    where approval_id = p_id and decision = 'approved';
    if v_designated is not null then
      v_designated_ok := exists (select 1 from public.approval_decisions
        where approval_id = p_id and user_id = v_designated and decision = 'approved');
    end if;
    v_final := v_approvals >= a.required_approvals and v_designated_ok;
  end if;

  if not v_final then
    -- Validation intermédiaire : la demande reste en attente d'une autre personne.
    insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id,
      mission_id, capability_id, approval_request_id, authorization_level, details)
    values ('user', v_user, 'approval.vote_recorded', 'pending_approval', 'approval', p_id, a.mission_id,
      a.capability_id, p_id, a.authorization_level,
      jsonb_build_object('decision', p_decision, 'reference', a.reference, 'comment', left(v_comment, 1000),
        'approvals', v_approvals, 'required', a.required_approvals, 'designatedApproved', v_designated_ok));
    insert into public.notifications (user_id, type, severity, title, body, link_path, entity_type, entity_id)
    select u.id, 'approval_required', 'warning',
           left('Seconde validation requise (' || a.reference || ') : ' || a.title, 200),
           left('Validation ' || v_approvals || '/' || a.required_approvals || ' enregistrée. ' || a.summary, 500),
           '/approvals', 'approval', p_id
    from public.users u
    join public.role_permissions rp on rp.role = u.role and rp.permission = 'approvals.decide'
    where u.is_active and u.id <> v_user
      and not exists (select 1 from public.approval_decisions d where d.approval_id = p_id and d.user_id = u.id)
      and (v_designated is null or v_designated_ok or u.id = v_designated);
    v_remaining := greatest(a.required_approvals - v_approvals, 0);
    return jsonb_build_object('status', 'pending', 'missionResumed', false, 'approvals', v_approvals,
      'required', a.required_approvals, 'remaining', v_remaining);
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
  elsif a.mission_id is not null then
    insert into public.mission_events (mission_id, event_type, note, actor_type, actor_user_id)
    values (a.mission_id, 'approval_decided',
      left('Décision sur ' || a.reference || ' (' || p_decision || ') : ' || coalesce(v_comment, 'sans commentaire'), 4000),
      'user', v_user);
  end if;

  -- Action approuvée : le moteur d'orchestration l'exécute (une seule fois, vérifiée par empreinte).
  if p_decision = 'approved' and a.proposed_action ? 'tool' then
    v_job := private.job_insert('approval_execute', left('Exécution de ' || a.reference || ' : ' || a.title, 300),
      jsonb_build_object('approvalId', p_id), 3::smallint, now(), a.requested_by_agent_id, a.mission_id,
      null, 'approval-exec:' || p_id::text, v_user);
  end if;

  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id,
    mission_id, capability_id, approval_request_id, authorization_level, details)
  values ('user', v_user, 'approval.decided', (case when p_decision = 'rejected' then 'denied' else 'success' end)::public.activity_outcome,
    'approval', p_id, a.mission_id, a.capability_id, p_id, a.authorization_level,
    jsonb_build_object('decision', p_decision, 'reference', a.reference, 'comment', left(v_comment, 1000),
      'missionResumed', v_resumed, 'agentId', a.requested_by_agent_id, 'urgency', a.urgency,
      'approvals', coalesce(v_approvals, 0), 'required', a.required_approvals, 'executionQueued', v_job is not null));
  return jsonb_build_object('status', p_decision, 'missionResumed', v_resumed,
    'executionQueued', v_job is not null, 'approvals', coalesce(v_approvals, 0), 'required', a.required_approvals,
    'remaining', 0);
end;
$$;

-- Annulation par l'agent (ou le PDG) d'une demande encore en attente.
create function public.approval_cancel(p_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  a public.approval_requests%rowtype;
begin
  if v_user is null or not private.has_permission('approvals.decide') then
    raise exception 'Droit insuffisant pour annuler cette demande.' using errcode = '42501';
  end if;
  select * into a from public.approval_requests where id = p_id for update;
  if not found then
    raise exception 'Demande introuvable.' using errcode = 'P0002';
  end if;
  if a.status <> 'pending' then
    raise exception 'Cette demande a déjà été traitée.' using errcode = '55000';
  end if;
  update public.approval_requests set status = 'cancelled', decision_comment = left(nullif(btrim(p_reason), ''), 2000)
  where id = p_id;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, entity_id,
    mission_id, approval_request_id, authorization_level, details)
  values ('user', v_user, 'approval.cancelled', 'success', 'approval', p_id, a.mission_id, p_id,
    a.authorization_level, jsonb_build_object('reference', a.reference, 'reason', left(p_reason, 500)));
end;
$$;

-- =============================================================================
-- P63 — Exécution de l'action approuvée (moteur d'orchestration)
-- =============================================================================
insert into public.job_policies (kind, title, description, max_attempts, backoff_seconds, timeout_seconds) values
  ('approval_execute', 'Exécution d''une action approuvée',
   'Exécute l''action validée par le PDG, telle qu''il l''a approuvée, puis informe l''agent et le PDG.', 3, 30, 120);

-- Renvoie l'action à exécuter, après vérification : approuvée, jamais exécutée, empreinte intacte,
-- décision humaine motivée au niveau 3.
create function public.approval_execution_claim(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.approval_requests%rowtype;
begin
  if not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Réservé au moteur d''orchestration.' using errcode = '42501';
  end if;
  select * into a from public.approval_requests where id = p_id for update;
  if not found then
    raise exception 'Demande introuvable.' using errcode = 'P0002';
  end if;
  if a.status = 'executed' then
    return jsonb_build_object('alreadyExecuted', true);
  end if;
  if a.status <> 'approved' then
    raise exception 'Cette demande n''est pas approuvée : exécution refusée.' using errcode = '55000';
  end if;
  if encode(extensions.digest(a.proposed_action::text, 'sha256'), 'hex') <> a.proposed_action_hash then
    raise exception 'L''action ne correspond plus à celle qui a été approuvée : exécution refusée.'
      using errcode = '55000';
  end if;
  if a.authorization_level >= 3 and (a.decided_by_user_id is null or nullif(btrim(a.decision_comment), '') is null) then
    raise exception 'Décision humaine motivée absente : exécution refusée.' using errcode = '55000';
  end if;
  return jsonb_build_object('alreadyExecuted', false, 'agentId', a.requested_by_agent_id, 'missionId', a.mission_id,
    'level', a.authorization_level, 'reference', a.reference, 'title', a.title,
    'capability', (select slug from public.capabilities where id = a.capability_id),
    'tool', a.proposed_action ->> 'tool', 'input', coalesce(a.proposed_action -> 'input', '{}'::jsonb));
end;
$$;

create function public.approval_execution_finish(
  p_id uuid, p_ok boolean, p_summary text, p_result jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.approval_requests%rowtype;
begin
  if not (private.is_service_role() or private.is_database_session()) then
    raise exception 'Réservé au moteur d''orchestration.' using errcode = '42501';
  end if;
  select * into a from public.approval_requests where id = p_id for update;
  if not found then
    raise exception 'Demande introuvable.' using errcode = 'P0002';
  end if;
  if a.status = 'executed' then return; end if;
  if a.status <> 'approved' then
    raise exception 'Cette demande n''est pas approuvée.' using errcode = '55000';
  end if;

  if p_ok then
    update public.approval_requests set status = 'executed', executed_at = now(),
      execution_result = jsonb_build_object('summary', left(p_summary, 1000), 'output', p_result),
      execution_error = null
    where id = p_id;
  else
    update public.approval_requests set execution_error = left(p_summary, 2000) where id = p_id;
  end if;

  insert into public.activity_logs (actor_type, actor_agent_id, action, outcome, entity_type, entity_id,
    mission_id, capability_id, approval_request_id, authorization_level, details)
  values ('agent', a.requested_by_agent_id,
    case when p_ok then 'approval.executed' else 'approval.execution_failed' end,
    case when p_ok then 'success' else 'failed' end::public.activity_outcome,
    'approval', p_id, a.mission_id, a.capability_id, p_id, a.authorization_level,
    jsonb_build_object('reference', a.reference, 'summary', left(p_summary, 500),
      'tool', a.proposed_action ->> 'tool', 'approvedBy', a.decided_by_user_id));

  if a.mission_id is not null then
    insert into public.mission_events (mission_id, event_type, note, actor_type, actor_agent_id)
    values (a.mission_id, case when p_ok then 'approval_executed' else 'approval_execution_failed' end,
      left((case when p_ok then 'Action approuvée exécutée (' else 'Échec de l''exécution (' end)
           || a.reference || ') : ' || p_summary, 4000), 'agent', a.requested_by_agent_id);
  end if;

  -- Retour au PDG : ce qui a été fait suite à sa décision.
  insert into public.notifications (user_id, type, severity, title, body, link_path, entity_type, entity_id)
  select u.id, 'mission_update', (case when p_ok then 'info' else 'warning' end)::public.severity,
         left((case when p_ok then 'Action exécutée : ' else 'Échec de l''action approuvée : ' end) || a.title, 200),
         left(p_summary, 500), '/approvals', 'approval', p_id
  from public.users u where u.id = a.decided_by_user_id and u.is_active;
end;
$$;

-- Réponses humaines et suites données (réinjectées dans le contexte de l'agent).
create or replace function public.agent_decision_feedback(p_agent_id uuid, p_mission_id uuid default null)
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
      'question', r.rationale, 'comment', r.decision_comment, 'decidedAt', r.decided_at,
      'executionSummary', r.execution_result ->> 'summary', 'executionError', r.execution_error
    ) order by r.decided_at desc)
    from (
      select * from public.approval_requests
      where requested_by_agent_id = p_agent_id and status in ('approved', 'rejected', 'changes_requested', 'executed')
        and decided_at > now() - interval '14 days'
        and (p_mission_id is null or mission_id is not distinct from p_mission_id or mission_id is null)
      order by decided_at desc limit 5
    ) r
  ), '[]'::jsonb);
end;
$$;

-- =============================================================================
-- P65 — Tableau de bord de sécurité (audit)
-- =============================================================================
-- Vue unifiée et en lecture seule des actions sensibles :
--   · journal d'activité (ajout seul, chaîné par empreintes) — décisions, validations, refus, échecs,
--     actions d'autonomie ≥ 2, changements de droits, téléchargements ;
--   · journal des outils (ajout seul) — écritures réelles, refus, limites, soumissions à validation.
create view public.security_audit_log with (security_invoker = true) as
select
  'a:' || l.id::text                                        as event_id,
  l.occurred_at                                             as occurred_at,
  'activity'::text                                          as source,
  l.actor_type::text                                        as actor_type,
  coalesce(l.actor_agent_id, l.actor_user_id)               as actor_id,
  coalesce(ag.display_name, us.full_name, case l.actor_type when 'system' then 'Système' else 'Intégration' end)
                                                            as actor_name,
  l.action                                                  as action,
  l.outcome::text                                           as outcome,
  case
    when l.action = 'approval.decided' then case l.details ->> 'decision'
      when 'approved' then 'validated' when 'rejected' then 'refused' else 'modification_requested' end
    when l.action = 'approval.vote_recorded' then 'pending'
    when l.action = 'approval.requested' then 'pending'
    when l.action = 'approval.executed' then 'executed'
    when l.outcome = 'denied' then 'refused'
    when l.outcome = 'pending_approval' then 'pending'
    else null end                                           as decision,
  coalesce(l.details ->> 'comment', l.details ->> 'reason', l.details ->> 'summary', l.details ->> 'message')
                                                            as justification,
  l.authorization_level::integer                            as level,
  l.mission_id                                              as mission_id,
  m.reference                                               as mission_reference,
  l.approval_request_id                                     as approval_id,
  ar.reference                                              as approval_reference,
  l.details                                                 as details,
  l.row_hash                                                as row_hash
from public.activity_logs l
left join public.agents ag on ag.id = l.actor_agent_id
left join public.users us on us.id = l.actor_user_id
left join public.missions m on m.id = l.mission_id
left join public.approval_requests ar on ar.id = l.approval_request_id
where l.action ~ '^(approval|audit|users|files\.downloaded|agent\.escalation|agent\.permission|settings|secrets)'
   or l.outcome <> 'success'
   or l.authorization_level >= 2
union all
select
  't:' || t.id::text, t.created_at, 'tool', 'agent', t.agent_id, coalesce(ag.display_name, 'Agent'),
  'tool.' || t.tool,
  case when t.status in ('ok', 'simulated') then 'success'
       when t.status in ('denied', 'rate_limited') then 'denied'
       when t.status = 'pending_approval' then 'pending_approval' else 'failed' end,
  case when t.status in ('denied', 'rate_limited') then 'refused'
       when t.status = 'pending_approval' then 'pending'
       when t.status = 'ok' and t.approval_id is not null then 'executed' else null end,
  coalesce(t.error, t.result_summary),
  null::integer, t.mission_id, m.reference, t.approval_id, ar.reference,
  jsonb_build_object('tool', t.tool, 'capability', t.capability, 'mode', t.mode, 'status', t.status,
    'input', t.input),
  null::text
from public.tool_executions t
left join public.agents ag on ag.id = t.agent_id
left join public.missions m on m.id = t.mission_id
left join public.approval_requests ar on ar.id = t.approval_id
where t.mode = 'real' and (t.effect = 'write' or t.status in ('denied', 'rate_limited', 'pending_approval'));
revoke all on public.security_audit_log from anon, authenticated;

-- Consultation filtrée (lecture) : toujours via cette fonction, sous `audit.read`.
create function public.audit_events(
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_agent_id uuid default null,
  p_actor_type text default null,
  p_action text default null,
  p_outcome text default null,
  p_decision text default null,
  p_level integer default null,
  p_mission_id uuid default null,
  p_approval_id uuid default null,
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_total bigint;
  v_items jsonb;
  v_search text := nullif(btrim(p_search), '');
  v_like text := replace(replace(replace(coalesce(nullif(btrim(p_search), ''), ''), '\', ''), '%', ''), '_', '');
begin
  if auth.uid() is null or not private.has_permission('audit.read') then
    raise exception 'Droit insuffisant pour consulter le journal d''audit.' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 500 or p_offset is null or p_offset < 0 then
    raise exception 'Pagination invalide.' using errcode = '22023';
  end if;
  if v_search is not null and length(v_search) > 100 then
    raise exception 'Recherche trop longue.' using errcode = '22023';
  end if;

  with f as (
    select * from public.security_audit_log s
    where (p_from is null or s.occurred_at >= p_from)
      and (p_to is null or s.occurred_at <= p_to)
      and (p_agent_id is null or (s.actor_type = 'agent' and s.actor_id = p_agent_id))
      and (p_actor_type is null or s.actor_type = p_actor_type)
      and (p_action is null or s.action = p_action or s.action like p_action || '.%')
      and (p_outcome is null or s.outcome = p_outcome)
      and (p_decision is null or s.decision = p_decision)
      and (p_level is null or s.level = p_level)
      and (p_mission_id is null or s.mission_id = p_mission_id)
      and (p_approval_id is null or s.approval_id = p_approval_id)
      and (v_search is null
           or s.action ilike '%' || v_like || '%'
           or s.justification ilike '%' || v_like || '%'
           or s.actor_name ilike '%' || v_like || '%'
           or s.approval_reference ilike '%' || v_like || '%'
           or s.mission_reference ilike '%' || v_like || '%')
  ), page as (
    select * from f order by occurred_at desc, event_id desc limit p_limit offset p_offset
  )
  select (select count(*) from f),
         coalesce((select jsonb_agg(to_jsonb(page) order by page.occurred_at desc, page.event_id desc) from page), '[]'::jsonb)
    into v_total, v_items;
  return jsonb_build_object('total', v_total, 'items', v_items);
end;
$$;

-- Vérification de la chaîne d'empreintes du journal d'activité.
create function public.audit_verify_chain()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_broken bigint[];
  v_count bigint;
  v_head text;
begin
  if auth.uid() is null or not private.has_permission('audit.read') then
    raise exception 'Droit insuffisant pour consulter le journal d''audit.' using errcode = '42501';
  end if;
  select coalesce(array_agg(broken_id), '{}') into v_broken from private.verify_activity_logs_chain();
  select count(*), (select row_hash from public.activity_logs order by id desc limit 1)
    into v_count, v_head from public.activity_logs;
  return jsonb_build_object('intact', cardinality(v_broken) = 0, 'checked', v_count,
    'brokenIds', to_jsonb(v_broken[1:50]), 'headHash', v_head);
end;
$$;

-- Trace de chaque export (qui, quand, quels filtres, combien de lignes, empreinte du fichier remis).
create function public.audit_record_export(
  p_format text, p_filters jsonb, p_rows integer, p_sha256 text, p_truncated boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not private.has_permission('audit.export') then
    raise exception 'Droit insuffisant pour exporter le journal d''audit.' using errcode = '42501';
  end if;
  if p_format not in ('csv', 'json') or p_sha256 !~ '^[0-9a-f]{64}$' or p_rows < 0 then
    raise exception 'Export invalide.' using errcode = '22023';
  end if;
  insert into public.activity_logs (actor_type, actor_user_id, action, outcome, entity_type, details)
  values ('user', v_user, 'audit.exported', 'success', 'audit',
    jsonb_build_object('format', p_format, 'filters', coalesce(p_filters, '{}'::jsonb), 'rows', p_rows,
      'sha256', p_sha256, 'truncated', p_truncated));
end;
$$;

-- Droits d'exécution : réservés aux personnes connectées (la garde interne vérifie la permission),
-- sauf les fonctions du moteur (clé de service).
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.approval_policy_save(text, smallint, uuid, text)',
    'public.approval_policy_delete(text)',
    'public.approval_rules()',
    'public.approval_decide(uuid, text, text)',
    'public.approval_cancel(uuid, text)',
    'public.agent_decision_feedback(uuid, uuid)',
    'public.audit_events(timestamptz, timestamptz, uuid, text, text, text, text, integer, uuid, uuid, text, integer, integer)',
    'public.audit_verify_chain()',
    'public.audit_record_export(text, jsonb, integer, text, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
  foreach fn in array array[
    'public.approval_execution_claim(uuid)',
    'public.approval_execution_finish(uuid, boolean, text, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
