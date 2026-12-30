-- Intégration ElevenLabs : voix naturelles pour le studio audiovisuel Primeo.
-- La clé API n'est JAMAIS stockée ici ni dans app_settings : elle réside
-- exclusivement dans le coffre chiffré `integration_secrets` (AES-256-GCM)
-- sous l'intégration `elevenlabs`, nom `api_key` (permission `secrets.manage`).
-- Tant que la clé est absente, le studio retombe sur la synthèse locale mespeak (0 FCFA).

insert into public.integrations (slug, provider, name, status) values
  ('elevenlabs', 'elevenlabs', 'ElevenLabs — voix naturelles et narration multilingue', 'not_configured')
on conflict (slug) do nothing;
