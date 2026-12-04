-- =============================================================================
-- 2100 — Configuration dynamique de l'application
--
-- Paramètres applicatifs modifiables sans redéploiement : feature flags, préférences globales,
-- seuils d'alerte, plages horaires d'exécution des agents. Chaque réglage est DÉCLARÉ en base
-- (type, bornes, valeur par défaut, description) : la base valide toute valeur, quel que soit
-- le chemin d'écriture. Ajouter un réglage = une insertion dans une migration.
-- Modification : fonctions `set_app_setting` / `reset_app_setting` (permission settings.manage),
-- journalisées par le journal d'audit.
-- =============================================================================

create table public.app_settings (
  key            text primary key check (key ~ '^[a-z_]+(\.[a-z_]+)+$'),
  category       text not null check (category in ('feature_flag', 'preference', 'threshold', 'schedule')),
  label          text not null,
  description    text not null,
  value_type     text not null check (value_type in ('boolean', 'number', 'text', 'time_window')),
  value          jsonb not null,
  default_value  jsonb not null,
  -- Bornes : { "min", "max", "integer" } (number) ; { "options": [...] , "max_length" } (text).
  constraints    jsonb not null default '{}'::jsonb check (jsonb_typeof(constraints) = 'object'),
  updated_at     timestamptz not null default now(),
  updated_by     uuid references public.users (id) on delete set null
);

create index app_settings_category_idx on public.app_settings (category);
create index app_settings_updated_by_idx on public.app_settings (updated_by);

-- Renvoie NULL si la valeur est conforme au type et aux bornes, sinon la raison du refus.
create function private.setting_value_error(p_type text, p_constraints jsonb, p_value jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_min numeric := (p_constraints ->> 'min')::numeric;
  v_max numeric := (p_constraints ->> 'max')::numeric;
  v_number numeric;
  v_text text;
  v_day jsonb;
begin
  case p_type
    when 'boolean' then
      if jsonb_typeof(p_value) <> 'boolean' then return 'Une valeur vrai/faux est attendue.'; end if;
    when 'number' then
      if jsonb_typeof(p_value) <> 'number' then return 'Un nombre est attendu.'; end if;
      v_number := (p_value #>> '{}')::numeric;
      if coalesce((p_constraints ->> 'integer')::boolean, false) and v_number <> trunc(v_number) then
        return 'Un nombre entier est attendu.';
      end if;
      if v_min is not null and v_number < v_min then return format('La valeur doit être au moins %s.', v_min); end if;
      if v_max is not null and v_number > v_max then return format('La valeur doit être au plus %s.', v_max); end if;
    when 'text' then
      if jsonb_typeof(p_value) <> 'string' then return 'Un texte est attendu.'; end if;
      v_text := p_value #>> '{}';
      if length(v_text) > coalesce((p_constraints ->> 'max_length')::int, 200) then
        return 'Le texte est trop long.';
      end if;
      if p_constraints ? 'options' and not (p_constraints -> 'options') @> to_jsonb(v_text) then
        return 'Valeur non autorisée.';
      end if;
    when 'time_window' then
      if jsonb_typeof(p_value) <> 'object' then return 'Une plage horaire est attendue.'; end if;
      if coalesce(p_value ->> 'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
         or coalesce(p_value ->> 'end', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        return 'Les heures de début et de fin doivent être au format HH:MM.';
      end if;
      if p_value ->> 'start' = p_value ->> 'end' then return 'Le début et la fin doivent différer.'; end if;
      if jsonb_typeof(p_value -> 'days') <> 'array' or jsonb_array_length(p_value -> 'days') = 0 then
        return 'Choisissez au moins un jour.';
      end if;
      for v_day in select * from jsonb_array_elements(p_value -> 'days') loop
        if jsonb_typeof(v_day) <> 'number' or (v_day #>> '{}') !~ '^[1-7]$' then
          return 'Les jours vont de 1 (lundi) à 7 (dimanche).';
        end if;
      end loop;
      if coalesce(p_value ->> 'timeZone', '') = '' then return 'Le fuseau horaire est requis.'; end if;
      if not exists (select 1 from pg_timezone_names where name = p_value ->> 'timeZone') then
        return 'Fuseau horaire inconnu.';
      end if;
    else
      return 'Type de réglage inconnu.';
  end case;
  return null;
end;
$$;

create function private.app_settings_validate()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_error text;
begin
  -- La définition d'un réglage ne change pas après sa création.
  if tg_op = 'UPDATE' and (new.key, new.category, new.value_type, new.constraints)
       is distinct from (old.key, old.category, old.value_type, old.constraints) then
    raise exception 'La définition du réglage % n''est pas modifiable.', old.key using errcode = 'check_violation';
  end if;
  v_error := private.setting_value_error(new.value_type, new.constraints, new.value);
  if v_error is not null then
    raise exception 'Réglage % : %', new.key, v_error using errcode = 'check_violation';
  end if;
  v_error := private.setting_value_error(new.value_type, new.constraints, new.default_value);
  if v_error is not null then
    raise exception 'Réglage % (valeur par défaut) : %', new.key, v_error using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger app_settings_validate
  before insert or update on public.app_settings
  for each row execute function private.app_settings_validate();
create trigger app_settings_set_updated_at
  before update on public.app_settings
  for each row execute function private.set_updated_at();
create trigger app_settings_audit
  after insert or update or delete on public.app_settings
  for each row execute function private.audit_row_change();

-- Catalogue initial.
insert into public.app_settings (key, category, label, description, value_type, value, default_value, constraints) values
  ('feature.agent_execution', 'feature_flag', 'Exécution automatique des agents',
   'Autorise les agents à lancer des missions d''eux-mêmes. Désactivé : aucune exécution automatique.',
   'boolean', 'false', 'false', '{}'),
  ('feature.report_generation', 'feature_flag', 'Génération de rapports',
   'Autorise la production automatique de rapports.', 'boolean', 'true', 'true', '{}'),
  ('feature.file_uploads', 'feature_flag', 'Dépôt de fichiers',
   'Autorise le dépôt de nouveaux fichiers. Désactivé : les fichiers existants restent consultables.',
   'boolean', 'true', 'true', '{}'),
  ('general.organization_name', 'preference', 'Nom de l''organisation',
   'Nom affiché dans les documents et les rapports.', 'text', '"Primeo"', '"Primeo"', '{"max_length": 80}'),
  ('general.default_time_zone', 'preference', 'Fuseau horaire par défaut',
   'Fuseau utilisé pour les dates quand une personne n''a pas choisi le sien.',
   'text', '"Europe/Paris"', '"Europe/Paris"', '{"max_length": 60}'),
  ('threshold.error_alert_per_hour', 'threshold', 'Seuil d''alerte : erreurs par heure',
   'Nombre d''erreurs par heure au-delà duquel une alerte est déclenchée.',
   'number', '20', '20', '{"min": 1, "max": 10000, "integer": true}'),
  ('threshold.approval_wait_hours', 'threshold', 'Seuil d''alerte : attente d''une validation (heures)',
   'Durée au-delà de laquelle une demande de validation en attente est signalée.',
   'number', '24', '24', '{"min": 1, "max": 720, "integer": true}'),
  ('threshold.agent_budget_alert_percent', 'threshold', 'Seuil d''alerte : budget IA consommé (%)',
   'Part du budget d''usage de l''IA à partir de laquelle une alerte est déclenchée.',
   'number', '80', '80', '{"min": 1, "max": 100, "integer": true}'),
  ('schedule.agent_execution_window', 'schedule', 'Plage horaire d''exécution des agents',
   'Jours et heures pendant lesquels les agents peuvent s''exécuter (1 = lundi … 7 = dimanche).',
   'time_window',
   '{"start": "07:00", "end": "20:00", "days": [1, 2, 3, 4, 5], "timeZone": "Europe/Paris"}',
   '{"start": "07:00", "end": "20:00", "days": [1, 2, 3, 4, 5], "timeZone": "Europe/Paris"}', '{}');

-- Lecture sous permission ; aucune écriture directe.
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon;
revoke insert, update, delete, truncate on public.app_settings from authenticated;
grant select on public.app_settings to authenticated;
create policy app_settings_select on public.app_settings
  for select to authenticated using ((select private.has_permission('settings.read')));

create function public.set_app_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('settings.manage');
  update public.app_settings set value = p_value, updated_by = auth.uid() where key = p_key;
  if not found then
    raise exception 'Réglage inconnu : %', p_key using errcode = 'no_data_found';
  end if;
end;
$$;

create function public.reset_app_setting(p_key text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('settings.manage');
  update public.app_settings set value = default_value, updated_by = auth.uid() where key = p_key;
  if not found then
    raise exception 'Réglage inconnu : %', p_key using errcode = 'no_data_found';
  end if;
end;
$$;

revoke all on function public.set_app_setting(text, jsonb) from public, anon;
revoke all on function public.reset_app_setting(text) from public, anon;
grant execute on function public.set_app_setting(text, jsonb) to authenticated;
grant execute on function public.reset_app_setting(text) to authenticated;
revoke execute on all functions in schema private from public;
grant execute on function private.has_permission(text) to authenticated;
