-- =============================================================================
-- 2000 — Rôles et permissions des utilisateurs humains
--
-- Socle d'autorisation de l'application. Les trois rôles existants (`user_role` : executive,
-- administrator, observer) restent l'identité d'une personne ; ce qu'ils permettent est décrit
-- en DONNÉES (catalogue `permissions` + table `role_permissions`), donc modifiable sans
-- redéploiement. Un nouveau module déclare ses permissions par une simple insertion.
-- Le rôle « executive » (PDG) possède toujours toutes les permissions et ne peut pas être
-- restreint : impossible de se verrouiller hors de l'application.
-- Les permissions des AGENTS IA relèvent d'un autre mécanisme (`agent_permissions`).
-- =============================================================================

create table public.permissions (
  code         text primary key check (code ~ '^[a-z_]+(\.[a-z_]+)+$'),
  category     text not null,
  description  text not null,
  created_at   timestamptz not null default now()
);

create table public.role_permissions (
  role         public.user_role not null,
  permission   text not null references public.permissions (code) on delete cascade,
  granted_at   timestamptz not null default now(),
  primary key (role, permission)
);

create index role_permissions_permission_idx on public.role_permissions (permission);

insert into public.permissions (code, category, description) values
  ('users.read',      'Utilisateurs',  'Voir les utilisateurs et les invitations'),
  ('users.manage',    'Utilisateurs',  'Inviter, changer le rôle, activer ou désactiver un utilisateur'),
  ('roles.read',      'Rôles',         'Consulter les rôles et leurs permissions'),
  ('roles.manage',    'Rôles',         'Modifier les permissions d''un rôle'),
  ('settings.read',   'Configuration', 'Consulter la configuration de l''application'),
  ('settings.manage', 'Configuration', 'Modifier la configuration de l''application'),
  ('files.read',      'Fichiers',      'Consulter et télécharger les fichiers'),
  ('files.upload',    'Fichiers',      'Déposer des fichiers'),
  ('files.delete',    'Fichiers',      'Supprimer des fichiers'),
  ('audit.read',      'Audit',         'Consulter le journal d''audit');

-- Le PDG a tout, y compris les permissions déclarées plus tard.
insert into public.role_permissions (role, permission)
select 'executive', code from public.permissions;

insert into public.role_permissions (role, permission) values
  ('administrator', 'users.read'),
  ('administrator', 'roles.read'),
  ('administrator', 'settings.read'),
  ('administrator', 'settings.manage'),
  ('administrator', 'files.read'),
  ('administrator', 'files.upload'),
  ('administrator', 'files.delete'),
  ('administrator', 'audit.read'),
  ('observer', 'settings.read'),
  ('observer', 'files.read');

create function private.grant_new_permission_to_executive()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.role_permissions (role, permission) values ('executive', new.code)
  on conflict do nothing;
  return new;
end;
$$;

create trigger permissions_grant_executive
  after insert on public.permissions
  for each row execute function private.grant_new_permission_to_executive();

-- Le rôle « executive » ne peut pas perdre une permission (verrouillage impossible).
create function private.protect_executive_permissions()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and old.role = 'executive' and exists (
    select 1 from public.permissions p where p.code = old.permission
  ) then
    raise exception 'Le rôle executive conserve toutes les permissions.'
      using errcode = 'insufficient_privilege';
  end if;
  return old;
end;
$$;

create trigger role_permissions_protect_executive
  before delete on public.role_permissions
  for each row execute function private.protect_executive_permissions();

-- -----------------------------------------------------------------------------
-- Interrogation des permissions
-- -----------------------------------------------------------------------------
create function private.has_permission(p_code text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.users u
    join public.role_permissions rp on rp.role = u.role
    where u.id = auth.uid()
      and u.is_active
      and rp.permission = p_code
  );
$$;

create function public.my_permissions()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(rp.permission order by rp.permission), '{}'::text[])
  from public.users u
  join public.role_permissions rp on rp.role = u.role
  where u.id = auth.uid() and u.is_active;
$$;

revoke all on function public.my_permissions() from public, anon;
grant execute on function public.my_permissions() to authenticated;
revoke execute on all functions in schema private from public;
grant execute on function private.has_permission(text) to authenticated;

-- -----------------------------------------------------------------------------
-- Lecture : sous permission (en plus du PDG, qui les a toutes)
-- -----------------------------------------------------------------------------
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
revoke all on public.permissions, public.role_permissions from anon;
revoke insert, update, delete, truncate on public.permissions, public.role_permissions from authenticated;
grant select on public.permissions, public.role_permissions to authenticated;

create policy permissions_select on public.permissions
  for select to authenticated using ((select private.has_permission('roles.read')));
create policy role_permissions_select on public.role_permissions
  for select to authenticated using ((select private.has_permission('roles.read')));

-- Utilisateurs et invitations visibles pour qui a `users.read`.
create policy users_select_permission on public.users
  for select to authenticated using ((select private.has_permission('users.read')));
create policy user_invitations_select_permission on public.user_invitations
  for select to authenticated using ((select private.has_permission('users.read')));
-- Le journal d'audit est lisible pour qui a `audit.read`.
create policy activity_logs_select_permission on public.activity_logs
  for select to authenticated using ((select private.has_permission('audit.read')));

-- -----------------------------------------------------------------------------
-- Actions de gestion des accès (seul chemin d'écriture, contrôlé par permission).
-- Chaque écriture est journalisée par le déclencheur d'audit (acteur = auth.uid()).
-- -----------------------------------------------------------------------------
create function private.require_permission(p_code text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_permission(p_code) then
    raise exception 'Permission requise : %', p_code using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- Garde-fou : il doit toujours rester au moins un PDG actif.
create function private.assert_active_executive_remains(p_excluded uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.users u where u.role = 'executive' and u.is_active and u.id <> p_excluded
  ) then
    raise exception 'Il doit toujours rester au moins un dirigeant actif.' using errcode = 'check_violation';
  end if;
end;
$$;

create function public.set_user_role(p_user uuid, p_role public.user_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current public.user_role;
begin
  perform private.require_permission('users.manage');
  if p_user = auth.uid() then
    raise exception 'Vous ne pouvez pas modifier votre propre rôle.' using errcode = 'check_violation';
  end if;
  select role into v_current from public.users where id = p_user;
  if not found then
    raise exception 'Utilisateur introuvable.' using errcode = 'no_data_found';
  end if;
  if v_current = 'executive' and p_role <> 'executive' then
    perform private.assert_active_executive_remains(p_user);
  end if;
  update public.users set role = p_role where id = p_user;
end;
$$;

create function public.set_user_active(p_user uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.user_role;
begin
  perform private.require_permission('users.manage');
  if p_user = auth.uid() then
    raise exception 'Vous ne pouvez pas modifier l''état de votre propre compte.' using errcode = 'check_violation';
  end if;
  select role into v_role from public.users where id = p_user;
  if not found then
    raise exception 'Utilisateur introuvable.' using errcode = 'no_data_found';
  end if;
  if v_role = 'executive' and not p_active then
    perform private.assert_active_executive_remains(p_user);
  end if;
  update public.users set is_active = p_active where id = p_user;
end;
$$;

create function public.set_role_permission(p_role public.user_role, p_permission text, p_granted boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('roles.manage');
  if p_role = 'executive' then
    raise exception 'Les permissions du rôle executive ne sont pas modifiables.' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.permissions where code = p_permission) then
    raise exception 'Permission inconnue : %', p_permission using errcode = 'no_data_found';
  end if;
  if p_granted then
    insert into public.role_permissions (role, permission) values (p_role, p_permission)
    on conflict do nothing;
  else
    delete from public.role_permissions where role = p_role and permission = p_permission;
  end if;
end;
$$;

-- Invitation d'un collaborateur : jamais avec le rôle « executive » (le PDG est unique ici).
create function public.invite_user(p_email text, p_role public.user_role)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_email text := lower(btrim(p_email));
begin
  perform private.require_permission('users.manage');
  if p_role = 'executive' then
    raise exception 'Le rôle executive ne peut pas être attribué par invitation.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.users u where u.email = v_email) then
    raise exception 'Cette adresse a déjà un compte.' using errcode = 'unique_violation';
  end if;
  insert into public.user_invitations (email, role, invited_by_user_id)
  values (v_email, p_role, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create function public.revoke_invitation(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform private.require_permission('users.manage');
  update public.user_invitations set revoked_at = now()
  where id = p_id and accepted_at is null and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.set_user_role(uuid, public.user_role)',
    'public.set_user_active(uuid, boolean)',
    'public.set_role_permission(public.user_role, text, boolean)',
    'public.invite_user(text, public.user_role)',
    'public.revoke_invitation(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- Journal d'audit : tout changement de permission ou de rôle est tracé.
create trigger permissions_audit
  after insert or update or delete on public.permissions
  for each row execute function private.audit_row_change();
create trigger role_permissions_audit
  after insert or update or delete on public.role_permissions
  for each row execute function private.audit_row_change();
