# Intégration vocale (ElevenLabs)

Deux usages, un seul fournisseur : **dicter** un message au directeur (transcription), **écouter** sa réponse
(synthèse vocale).

## Configuration requise

| Élément               | Où                                  | Détail                                                                                                                                     |
| --------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ELEVENLABS_API_KEY`  | environnement de l'**API** (secret) | Clé d'un compte ElevenLabs avec les droits _Speech to Text_ et _Text to Speech_. Sans elle : voix désactivée (aucune erreur au démarrage). |
| `ELEVENLABS_VOICE_ID` | environnement de l'API (public)     | Identifiant d'une voix de votre bibliothèque ElevenLabs. Défaut : `21m00Tcm4TlvDq8ikWAM` (« Rachel »). Lettres et chiffres, 10 à 40 car.   |
| Autorisation du micro | navigateur du PDG                   | Le navigateur la demande au premier message vocal ; page servie en HTTPS (ou `localhost`). Sans micro : message d'erreur explicite.        |
| Permissions           | rôle de la personne                 | `agents.read` pour l'état, `agents.invoke` pour dicter et écouter (un observateur n'a ni l'un ni l'autre des usages actifs).               |
| Réseau sortant        | serveur de l'API                    | Accès à `https://api.elevenlabs.io`.                                                                                                       |

Après ajout de la clé : redémarrer l'API ; `GET /voice/status` renvoie `{"enabled": true, …}`.
Modèles utilisés : `scribe_v1` (transcription, français par défaut) et `eleven_multilingual_v2` (synthèse MP3
44,1 kHz).

## Fonctionnement

```
navigateur ──▶ /api/voice/{transcribe|speak} (Next, même origine, jeton côté serveur)
           ──▶ API /voice/{transcribe|speak} (permission, validation, limites)
           ──▶ ElevenLabs (xi-api-key, jamais exposée)
```

- **Message vocal** : `MediaRecorder` enregistre, « Terminer » envoie l'audio (base64, **10 Mo** maximum) ;
  le texte transcrit est remis dans la zone de saisie **pour relecture** ; la case « Envoyer directement après la
  transcription » l'envoie aussitôt comme un message normal (donc traité par le directeur comme tout message).
- **Écouter** : bouton sur chaque réponse de directeur ; le Markdown est retiré (`plainTextForSpeech`), le texte
  est limité à **5 000 caractères** ; relecture arrêtable.
- Les audios ne sont **ni stockés ni journalisés** : seul le texte transite et reste, comme n'importe quel
  message.

## Erreurs

| Situation                  | Réponse API                                                   |
| -------------------------- | ------------------------------------------------------------- |
| Clé absente                | 503 `dependency_unavailable` (« ajoutez ELEVENLABS_API_KEY ») |
| Clé refusée par ElevenLabs | 503 (« vérifiez la clé »)                                     |
| Quota ou débit atteints    | 429 `rate_limited`                                            |
| Audio ou texte refusé      | 400 `validation_error`                                        |
| Audio > 10 Mo              | 413 `payload_too_large`                                       |
| Service lent ou en panne   | 503 (délai de 60 s)                                           |

Les messages d'erreur montrés ne contiennent jamais la clé ni le détail technique du fournisseur.

## Fichiers

`packages/integrations/external-apis/elevenlabs.ts` (client), `packages/shared/schemas/voice.ts`,
`apps/api/src/modules/voice/voice.routes.ts`, `apps/web/src/app/api/voice/*`,
`apps/web/src/components/communication/voice-controls.tsx`.
Tests : `tests/unit/integrations/elevenlabs.test.ts`, `tests/integration/api/voice.test.ts`,
`tests/unit/web/{voice-ui,voice-route}.test.ts(x)`.

## Limites

Aucun appel réel à ElevenLabs n'a été fait depuis ce dépôt (aucune clé n'y est configurée) : le client est vérifié
avec un `fetch` simulé, d'après la documentation publique de l'API. Un essai réel est à faire dès qu'une clé est
fournie. Pas de lecture en continu (l'audio complet est reçu avant lecture) ni de dictée en temps réel.
