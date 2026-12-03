-- =============================================================================
-- 1700 — error_events : mêmes droits que les autres tables (lecture seule pour `authenticated`)
--
-- Les tables créées après la migration 1100 reçoivent par défaut REFERENCES et TRIGGER pour
-- `authenticated`, que 1100 avait retirés aux tables existantes. Alignement ici.
-- =============================================================================

revoke references, trigger on public.error_events from authenticated;
