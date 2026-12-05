-- =============================================================================
-- 2800 — Statut « validated » des missions
-- =============================================================================
-- Cycle de vie : création (draft) → assignation (pending) → exécution (in_progress) →
-- soumission (awaiting_approval) → validation (validated) → clôture (completed).
-- La valeur est ajoutée dans sa propre migration : elle ne peut être utilisée qu'une fois validée.
-- =============================================================================
alter type public.mission_status add value if not exists 'validated' after 'awaiting_approval';
