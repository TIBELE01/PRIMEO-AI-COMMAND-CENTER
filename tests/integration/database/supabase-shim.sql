-- Reproduction minimale de l'environnement Supabase pour tester les migrations sur un
-- PostgreSQL standard : rôles, schéma auth (auth.users, auth.uid()) et schéma extensions.
-- NE PAS appliquer sur un vrai projet Supabase (ces objets y existent déjà).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end;
$$;

create schema if not exists extensions;
grant usage on schema extensions to anon, authenticated, service_role;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table if not exists auth.users (
  id                  uuid primary key,
  email               text,
  raw_user_meta_data  jsonb not null default '{}'::jsonb
);

do $$
begin
  if not exists (select 1 from pg_type where typname = 'aal_level' and typnamespace = 'auth'::regnamespace) then
    create type auth.aal_level as enum ('aal1', 'aal2', 'aal3');
  end if;
end;
$$;

-- Sessions de connexion (colonnes utilisées par les fonctions de gestion des sessions).
create table if not exists auth.sessions (
  id            uuid primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  created_at    timestamptz,
  updated_at    timestamptz,
  aal           auth.aal_level,
  not_after     timestamptz,
  refreshed_at  timestamp,
  user_agent    text,
  ip            inet
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

grant execute on function auth.uid() to anon, authenticated, service_role;

-- Droits par défaut accordés par Supabase sur le schéma public.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
