# Coordination multi-agents (P59)

Sur une mission à plusieurs directeurs, **un agent est le coordinateur** (rôle `lead` dans `mission_agents`,
désigné à la création de la mission) ; les autres sont **contributeurs** (ou relecteurs). Les agents échangent par
un canal **structuré, limité et journalisé** : l'outil `mission_exchange` (capacité `agents.coordinate`),
fonction `agent_mission_exchange`, table `mission_exchanges` (ajout seul — ni modification ni suppression).

## Protocole

Un échange = `{ type, destinataire, objet, contenu (≤ 1 500 car.), répond-à }`.

| Type         | Qui l'émet              | Destinataire                | Sens                              |
| ------------ | ----------------------- | --------------------------- | --------------------------------- |
| `assignment` | coordinateur uniquement | un contributeur ou l'équipe | confie un travail                 |
| `decision`   | coordinateur uniquement | un contributeur ou l'équipe | tranche, clôt un point            |
| `question`   | tout membre             | un membre précis            | demande une information           |
| `answer`     | tout membre             | l'auteur de la question     | répond (`répond-à` = identifiant) |
| `report`     | un contributeur         | le coordinateur             | rend compte de son travail        |
| `handoff`    | tout membre             | un membre précis            | passe la main sur un sujet        |

Règles : seul le coordinateur s'adresse à toute l'équipe · on n'écrit pas à soi-même · le destinataire doit
être affecté à la mission · la mission doit être active (la coordination est fermée sinon).

## Limites (anti-boucle, anti-bavardage)

| Limite                                            | Valeur                                           |
| ------------------------------------------------- | ------------------------------------------------ |
| Échanges par mission                              | 60                                               |
| Échanges par agent et par mission                 | 15                                               |
| Échanges par agent et par heure (toutes missions) | 30                                               |
| Longueur d'un message                             | 1 500 caractères                                 |
| Profondeur d'une chaîne de réponses               | 4 (au-delà : escalade au coordinateur ou au PDG) |
| Questions sans réponse par destinataire           | 2                                                |

Un dépassement est refusé avec un message clair ; l'agent est invité à conclure ou escalader (P57).

## Contexte et traçabilité

- À chaque invocation sur une mission d'équipe, l'agent reçoit la section **Coordination de la mission** :
  équipe, son rôle, derniers échanges.
- Chaque échange est journalisé (`activity_logs`, action `agent.mission_exchange`) et visible par le PDG dans
  le panneau **Coordination** de la page de la mission (`GET /missions/:id/coordination`) : équipe, compteurs,
  limites, fil des échanges.
- `consult_agent` (P34, question ponctuelle en salle partagée) reste distinct : `mission_exchange` est le canal
  durable de la mission.
