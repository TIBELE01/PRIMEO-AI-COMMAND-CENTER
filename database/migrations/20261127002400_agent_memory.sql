-- =============================================================================
-- 2400 — Mémoire opérationnelle des agents : types d'entrées et résumés périodiques
--
-- Chaque agent conserve un contexte persistant : échanges, missions, décisions, apprentissages.
-- Pour que ce contexte ne sature jamais la fenêtre des modèles, les entrées « brutes » les plus
-- anciennes sont périodiquement RÉSUMÉES : le résumé (kind = 'summary') remplace les entrées dans le
-- contexte envoyé aux modèles, et celles-ci restent en base, rattachées à leur résumé
-- (`summarized_into`), donc auditables. Voir docs/architecture/agent-memory.md.
-- =============================================================================

create type public.memory_kind as enum ('exchange', 'mission', 'decision', 'learning', 'summary');

alter table public.agent_memories
  add column kind public.memory_kind not null default 'learning',
  add column summarized_into uuid references public.agent_memories (id) on delete set null,
  add column covers_from timestamptz,
  add column covers_to timestamptz,
  add column source_count integer check (source_count is null or source_count > 0),
  add constraint agent_memories_content_length check (length(btrim(content)) between 1 and 8000),
  add constraint agent_memories_not_own_summary check (summarized_into is null or summarized_into <> id),
  add constraint agent_memories_summary_shape check (
    kind <> 'summary' or (scope = 'long_term' and covers_from is not null and covers_to is not null
                          and source_count is not null)
  );

create index agent_memories_summarized_into_idx on public.agent_memories (summarized_into);
-- Le « contexte vivant » : entrées pas encore résumées, de la plus récente à la plus ancienne.
create index agent_memories_live_idx on public.agent_memories (agent_id, created_at desc)
  where summarized_into is null;

-- Un résumé ne se rattache qu'à un résumé du même agent.
create function private.agent_memories_check_summary_target()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_target record;
begin
  if new.summarized_into is not null then
    select m.agent_id, m.kind into v_target from public.agent_memories m where m.id = new.summarized_into;
    if v_target.kind is distinct from 'summary' or v_target.agent_id <> new.agent_id then
      raise exception 'Une entrée ne se rattache qu''à un résumé du même agent.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
create trigger agent_memories_check_summary_target
  before insert or update of summarized_into on public.agent_memories
  for each row execute function private.agent_memories_check_summary_target();

-- Écriture : agents.manage (entrées manuelles, résumés, rattachement). Les entrées créées par les
-- agents eux-mêmes passeront par le backend (clé de service) quand elle sera disponible.
grant insert (agent_id, mission_id, scope, visibility, content, importance, source, metadata,
              expires_at, kind, summarized_into, covers_from, covers_to, source_count)
  on public.agent_memories to authenticated;
grant update (importance, content, visibility, metadata, summarized_into) on public.agent_memories to authenticated;
grant delete on public.agent_memories to authenticated;
create policy agent_memories_insert on public.agent_memories
  for insert to authenticated with check ((select private.has_permission('agents.manage')));
create policy agent_memories_update on public.agent_memories
  for update to authenticated
  using ((select private.has_permission('agents.manage')))
  with check ((select private.has_permission('agents.manage')));
create policy agent_memories_delete on public.agent_memories
  for delete to authenticated using ((select private.has_permission('agents.manage')));

revoke execute on function private.agent_memories_check_summary_target() from public;
