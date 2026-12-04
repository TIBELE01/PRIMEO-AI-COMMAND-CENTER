-- =============================================================================
-- 1900 — Journal d'audit transversal
--
-- Le journal d'activité (`activity_logs`, migration 1000) est en ajout seul et chaîné par
-- empreintes. Cette migration le rend TRANSVERSAL : toute création, modification ou suppression
-- sur une table sensible y est enregistrée AUTOMATIQUEMENT, par la base elle-même, quel que soit
-- le chemin d'écriture (API, worker, requête directe d'une personne autorisée par la RLS).
-- Aucune action sensible ne dépend donc de la bonne volonté du code applicatif.
--
-- Pour chaque événement : qui (auth.uid(), sinon `app.actor_user_id`, sinon « système »),
-- quand, quelle entité (table + identifiant) et le détail (valeurs avant/après des colonnes
-- modifiées ; colonnes secrètes masquées, textes longs tronqués).
-- Les actions qui ne sont pas des écritures (validation métier, téléchargement…) s'enregistrent
-- avec `public.record_activity`, réservée au backend.
-- =============================================================================

-- Tronque les textes longs d'un objet JSON (le journal n'a pas vocation à copier des documents).
create function private.audit_shorten(value jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_object_agg(
      e.key,
      case
        when jsonb_typeof(e.value) = 'string' and length(e.value #>> '{}') > 300
          then to_jsonb(left(e.value #>> '{}', 300) || '…')
        else e.value
      end
    ),
    '{}'::jsonb
  )
  from jsonb_each(value) e;
$$;

-- Déclencheur générique. Arguments (facultatifs) :
--   'ignore:<colonne>' : le changement de cette colonne seule n'est pas journalisé (bruit) ;
--   'redact:<colonne>' : la valeur n'est jamais copiée, seul le fait qu'elle a changé l'est.
create function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_args      text[] := coalesce(tg_argv, '{}'::text[]);
  v_ignored   text[] := array['updated_at'];
  v_redacted  text[] := '{}';
  v_arg       text;
  v_old       jsonb;
  v_new       jsonb;
  v_row       jsonb;
  v_changes   jsonb := '{}'::jsonb;
  v_key       text;
  v_details   jsonb;
  v_action    text;
  v_entity    uuid;
  v_ref       text;
  v_actor     uuid;
  v_setting   text;
begin
  foreach v_arg in array v_args loop
    if v_arg like 'ignore:%' then v_ignored := v_ignored || substr(v_arg, 8);
    elsif v_arg like 'redact:%' then v_redacted := v_redacted || substr(v_arg, 8);
    end if;
  end loop;

  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  v_row := coalesce(v_new, v_old);
  v_entity := nullif(v_row ->> 'id', '')::uuid;
  -- Identifiant lisible pour les tables sans clé `id` (réglages, permissions…).
  v_ref := coalesce(
    v_row ->> 'key', v_row ->> 'code', v_row ->> 'slug',
    case when v_row ? 'role' and v_row ? 'permission' then (v_row ->> 'role') || '/' || (v_row ->> 'permission') end
  );

  -- Qui ? La personne connectée ; à défaut, l'acteur déclaré par le backend ; à défaut, le système.
  v_actor := auth.uid();
  if v_actor is null then
    v_setting := nullif(current_setting('app.actor_user_id', true), '');
    if v_setting is not null then v_actor := v_setting::uuid; end if;
  end if;
  if v_actor is not null and not exists (select 1 from public.users u where u.id = v_actor) then
    v_actor := null; -- compte pas (encore) connu : l'écriture est attribuée au système
  end if;

  if tg_op = 'UPDATE' then
    for v_key in select jsonb_object_keys(v_new) loop
      continue when v_key = any (v_ignored);
      if v_new -> v_key is distinct from v_old -> v_key then
        v_changes := v_changes || jsonb_build_object(
          v_key,
          case
            when v_key = any (v_redacted) then jsonb_build_object('changed', true)
            else jsonb_build_object(
              'old', private.audit_shorten(jsonb_build_object('v', v_old -> v_key)) -> 'v',
              'new', private.audit_shorten(jsonb_build_object('v', v_new -> v_key)) -> 'v'
            )
          end
        );
      end if;
    end loop;
    if v_changes = '{}'::jsonb then
      return new; -- mise à jour sans effet utile (horodatage, bruit) : rien à journaliser
    end if;
    v_details := jsonb_build_object('table', tg_table_name, 'operation', 'update', 'changes', v_changes);
    if v_ref is not null then v_details := v_details || jsonb_build_object('ref', v_ref); end if;
  else
    v_row := private.audit_shorten(
      v_row - v_ignored - v_redacted
    );
    v_details := jsonb_build_object(
      'table', tg_table_name,
      'operation', lower(tg_op),
      case when tg_op = 'INSERT' then 'after' else 'before' end, v_row
    );
    if v_ref is not null then v_details := v_details || jsonb_build_object('ref', v_ref); end if;
    if cardinality(v_redacted) > 0 then
      v_details := v_details || jsonb_build_object('redacted_columns', to_jsonb(v_redacted));
    end if;
  end if;

  v_action := tg_table_name || '.' || case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;

  -- Événements métier remarquables, plus faciles à retrouver qu'une mise à jour générique.
  if tg_op = 'UPDATE' then
    if tg_table_name = 'users' and v_new ->> 'role' is distinct from v_old ->> 'role' then
      v_action := 'users.role_changed';
    elsif tg_table_name = 'users' and v_new ->> 'is_active' is distinct from v_old ->> 'is_active' then
      v_action := 'users.activation_changed';
    elsif v_new ? 'status' and v_new ->> 'status' is distinct from v_old ->> 'status'
          and tg_table_name = 'approval_requests' then
      v_action := 'approval_requests.' || (v_new ->> 'status');
    end if;
  end if;

  insert into public.activity_logs (
    actor_type, actor_user_id, action, outcome, entity_type, entity_id, details, request_id
  ) values (
    case when v_actor is null then 'system'::public.actor_type else 'user'::public.actor_type end,
    v_actor,
    v_action,
    'success',
    tg_table_name,
    v_entity,
    v_details,
    nullif(current_setting('app.request_id', true), '')
  );

  return coalesce(new, old);
end;
$$;

-- Tables sensibles couvertes. Les tables à fort volume ou déjà en ajout seul (messages,
-- notifications, jobs, mission_events, ai_usage, error_events…) ne le sont volontairement pas.
create trigger users_audit
  after insert or update or delete on public.users
  for each row execute function private.audit_row_change('ignore:last_seen_at', 'ignore:preferences');
create trigger user_invitations_audit
  after insert or update or delete on public.user_invitations
  for each row execute function private.audit_row_change();
create trigger departments_audit
  after insert or update or delete on public.departments
  for each row execute function private.audit_row_change();
create trigger agents_audit
  after insert or update or delete on public.agents
  for each row execute function private.audit_row_change();
create trigger capabilities_audit
  after insert or update or delete on public.capabilities
  for each row execute function private.audit_row_change();
create trigger agent_permissions_audit
  after insert or update or delete on public.agent_permissions
  for each row execute function private.audit_row_change();
create trigger integrations_audit
  after insert or update or delete on public.integrations
  for each row execute function private.audit_row_change('ignore:last_health_check_at', 'redact:config');
create trigger integration_secrets_audit
  after insert or update or delete on public.integration_secrets
  for each row execute function private.audit_row_change(
    'redact:ciphertext', 'redact:iv', 'redact:auth_tag', 'redact:fingerprint'
  );
create trigger missions_audit
  after insert or update or delete on public.missions
  for each row execute function private.audit_row_change('ignore:progress', 'redact:result');
create trigger approval_requests_audit
  after insert or update or delete on public.approval_requests
  for each row execute function private.audit_row_change();
create trigger reports_audit
  after insert or update or delete on public.reports
  for each row execute function private.audit_row_change();
create trigger objectives_audit
  after insert or update or delete on public.objectives
  for each row execute function private.audit_row_change();
create trigger kpis_audit
  after insert or update or delete on public.kpis
  for each row execute function private.audit_row_change();

-- Enregistrement explicite d'une action qui n'est pas une écriture (backend uniquement).
create function public.record_activity(
  p_action       text,
  p_outcome      public.activity_outcome default 'success',
  p_actor_user   uuid default null,
  p_entity_type  text default null,
  p_entity_id    uuid default null,
  p_details      jsonb default '{}'::jsonb,
  p_request_id   text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.activity_logs (
    actor_type, actor_user_id, action, outcome, entity_type, entity_id, details, request_id
  ) values (
    case when p_actor_user is null then 'system'::public.actor_type else 'user'::public.actor_type end,
    p_actor_user, p_action, p_outcome, p_entity_type, p_entity_id,
    coalesce(private.audit_shorten(p_details), '{}'::jsonb), p_request_id
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Les fonctions du schéma public sont exécutables par défaut par anon/authenticated :
-- celle-ci est réservée au service backend.
revoke all on function public.record_activity(text, public.activity_outcome, uuid, text, uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.record_activity(text, public.activity_outcome, uuid, text, uuid, jsonb, text)
  to service_role;

comment on function public.record_activity is
  'Journalise une action métier (validation, téléchargement, changement de permission…). Réservée au backend.';

revoke execute on function private.audit_shorten(jsonb) from public;
revoke execute on function private.audit_row_change() from public;
