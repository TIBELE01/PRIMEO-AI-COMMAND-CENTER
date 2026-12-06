# Orchestration — moteur, file de traitement, planificateur, surveillance, périmètre d'outils

Prompts 51 à 55. Tout ce qui s'exécute **hors de l'interface** passe par ces cinq mécanismes. Le code vit dans
`packages/orchestration` (moteur, exécuteur, tâches), `packages/agent-system/tools` (outils et périmètre),
`packages/integrations/supabase/jobs.ts` (accès base) et `database/migrations/20261127003100_orchestration_jobs_scheduler.sql`.

```
 Interface / planificateur / événements
            │  POST /orchestration/requests · POST /jobs · pg_cron + tick
            ▼
   ┌─────────────────┐   job_enqueue    ┌───────────────┐
   │   API (202)     │ ───────────────▶ │  table jobs   │◀──── scheduler_tick (toutes les minutes)
   └─────────────────┘                  └──────┬────────┘
                                               │ job_claim (FOR UPDATE SKIP LOCKED)
                                               ▼
                                      ┌───────────────────┐   battement (job_heartbeat)
                                      │   JobRunner       │──────────────▶ jobs.heartbeat_at
                                      │ (API intégrée ou  │   journal (job_log_add) ─▶ job_logs
                                      │  service workers) │   fin (job_complete / job_fail)
                                      └──────┬────────────┘
                              orchestrate    │    periodic_report · indicator_watch · consistency_check
                                      ▼
                              ┌───────────────┐
                              │ Orchestrator  │  contexte → routage → invokeAgent → outils (périmètre vérifié)
                              └───────────────┘
```

## P51 — Moteur d'orchestration central

`Orchestrator.run(demande, trace)` (`packages/orchestration/engine`). Une demande est l'un de trois types
(`orchestrationRequestSchema`) :

| Type      | Contenu                                                                                           | Qui intervient (`routeRequest`)                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mission` | `missionId`, consigne facultative                                                                 | Le **responsable** de la mission ; sans responsable actif, le directeur le plus pertinent d'après le contenu ; mission brouillon ou terminée → ignorée avec explication |
| `message` | texte, directeur visé facultatif                                                                  | Le directeur désigné (s'il est actif) ; sinon le plus pertinent d'après le texte ; sinon la direction générale                                                          |
| `event`   | `mission.blocked`, `mission.overdue`, `deliverable.submitted`, `indicator.alert`, `agent.failure` | Le responsable de la mission concernée ; sinon la direction générale                                                                                                    |

Déroulé, chaque étape étant écrite dans le journal du traitement (`job_logs`, visible dans **Opérations → Traitements**) :

1. `reception` — validation de la demande (invalide : échec définitif, jamais relancé) ;
2. `contexte` — directeurs actifs, mission (statut, priorité, assignations) ;
3. `decision` — qui intervient, avec le rôle et la **raison** du choix ;
4. `invocation` — `invokeAgent` : instructions, mémoire, mission, modèle configuré de l'agent, boucle d'outils ;
5. `outil` — un enregistrement par appel d'outil (`ok` en information, refus ou erreur en avertissement) ;
6. `reponse` — modèle, tours, jetons, durée.

Le routage est **déterministe et expliqué** : il réutilise `suggestAgentsForMission` (comparaison des mots de la demande
avec fonction, responsabilités, direction et profil), sans appel à un modèle. Un seul agent mène à la fois ; la
collaboration passe par l'outil `consult_agent`. Les consommations d'IA et chaque action restent consignées par
`invokeAgent` (tables d'usage et journal d'activité).

## P52 — File de traitement

Table `jobs` : `queued → running → succeeded | failed | cancelled`, priorité 1–9, `run_at` (exécution différée),
`attempts/max_attempts`, `locked_by`, `heartbeat_at`, `result`, `error`, clé d'idempotence (`p_key`).

- **Ne bloque jamais l'interface** : `POST /jobs` et `POST /orchestration/requests` répondent **202** avec l'identifiant ;
  le travail est repris par un `JobRunner`.
- **Prise en charge sûre** : `job_claim` utilise `FOR UPDATE SKIP LOCKED` ; deux moteurs ne prennent jamais le même traitement.
- **Statut en direct** : la page _Opérations_ interroge la file toutes les 3 s (2 s pour un traitement ouvert), seulement
  quand l'onglet est visible, sans cumuler deux requêtes ; une panne d'actualisation est signalée sans perdre les données affichées.
- **Où tourne l'exécuteur** : intégré à l'API (`apps/api/src/job-runner.ts`, actif si `SUPABASE_SECRET_KEY` est défini,
  désactivable avec `JOB_RUNNER=off`) et/ou dans `apps/workers`. Plusieurs exécuteurs peuvent coexister.
  Un service gratuit qui se met en veille ne traite rien pendant son sommeil : les traitements restent en file, et
  l'interface affiche « Aucun moteur de traitement actif » (voir _Limites_).
- **Annuler / relancer** : `POST /jobs/{id}/cancel` (en file ou en cours), `POST /jobs/{id}/retry` (échoué ou annulé).

## P53 — Planificateur

Table `scheduled_tasks` (nom, type, charge utile, fréquence : intervalle en minutes, quotidien, hebdomadaire, mensuel ;
heure et fuseau). Types planifiables :

| Type                | Effet                                                                                                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `periodic_report`   | Collecte les indicateurs réels, publie un rapport (`reports`) signé de la direction générale, notifie le PDG (aucun modèle d'IA)                                             |
| `indicator_watch`   | Mesure un indicateur (missions en retard, bloquées, à valider, traitements en échec 24 h, respect des échéances 30 j) ; alerte **une fois par jour** si le seuil est franchi |
| `consistency_check` | `consistency_check()` : missions sans responsable, avancement incohérent, traitements bloqués… ; alerte s'il y a des anomalies                                               |

`scheduler_tick()` est appelé **chaque minute par pg_cron** (job `primeo-scheduler`) et, en plus, toutes les 30 s par
l'exécuteur : il met en file les tâches échues (une exécution par échéance, `FOR UPDATE SKIP LOCKED`), reprend les
traitements bloqués et crée les occurrences de missions récurrentes. « Exécuter maintenant » met la tâche en file sans
décaler son échéance. Le calcul de l'échéance suivante tient compte du fuseau et de l'heure d'été.

### Reprise après échec et relance

Politique **par type de traitement** (`job_policies`, modifiable dans _Opérations → Relances_) :

| Réglage                    | Rôle                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------ |
| tentatives maximum         | au-delà : échec définitif                                                                              |
| attente initiale × facteur | attente **exponentielle** entre deux tentatives, plafonnée (`maxBackoffSeconds`)                       |
| délai maximal d'exécution  | l'exécuteur interrompt le travail (`AbortSignal`) ; l'échec est relançable                             |
| tolérance sans battement   | un traitement qui ne bat plus est **repris** (`jobs_reap_stale`) : remis en file ou en échec définitif |
| relance automatique        | désactivable                                                                                           |
| alerte en cas d'échec      | notification au PDG quand l'échec est **définitif**                                                    |

Une erreur est **relançable** si une nouvelle tentative peut aboutir (réseau, délai, surcharge ou limite de débit du
fournisseur d'IA, erreur serveur) et **définitive** sinon (crédit épuisé 402, authentification, demande invalide,
mission introuvable, aucun directeur disponible). Une tâche planifiée compte ses échecs consécutifs
(`consecutive_failures`) et l'interface avertit à partir de 3.

## P54 — Surveillance des agents

Chaque traitement exécuté par un agent produit : un **heartbeat** (`heartbeat_at`, toutes les 15 s tant qu'il tourne),
un **statut**, un **journal** (`job_logs`) et un **résultat** (`jobs.result` : réponse, outils appelés, jetons). Le moteur
lui-même bat dans `engine_heartbeats` ; l'état « moteur actif » est vrai si un battement date de moins de 60 s.

`agent_runtime_overview()` classe chaque agent actif : **Au travail**, **Disponible**, **Ne répond plus** (traitement
sans battement au-delà de sa tolérance — il sera repris) ou **En échec** (échec récent sans réussite depuis), avec
compteurs 24 h, dernier battement, dernière erreur. Page : **Opérations → Surveillance** (actualisée toutes les 5 s),
qui affiche aussi le **contrôle de cohérence**. Les échecs définitifs sont remontés par notification et visibles dans le
détail du traitement.

## P55 — Périmètre d'outils par agent

Le registre complet est la **matrice** _Opérations → Outils par agent_ (`GET /tool-matrix`) : chaque outil du moteur ×
chaque directeur, avec niveau d'autorisation (1 autonome · 2 validation du PDG · 3 humain), expiration et **périmètre**.

| Outil (capacité)                           | Effet    | Périmètre configurable                |
| ------------------------------------------ | -------- | ------------------------------------- |
| `database_query` (`database.query`)        | lecture  | jeux de données consultables          |
| `read_file` (`files.read`)                 | lecture  | —                                     |
| `create_task` (`tasks.create`)             | écriture | priorité maximale des missions créées |
| `save_memory` (`memory.save`)              | écriture | —                                     |
| `propose_decision` (`decisions.propose`)   | écriture | —                                     |
| `send_notification` (`notifications.send`) | écriture | appels maximum par exécution          |
| `generate_report` (`reports.generate`)     | écriture | appels maximum par exécution          |
| `http_fetch` (`http.fetch`)                | lecture  | **domaines autorisés** (obligatoire)  |
| `consult_agent`                            | —        | salles partagées uniquement           |

**Vérification systématique avant chaque exécution** (`ToolRegistry.execute`), dans cet ordre : outil connu → outil
accordé à l'agent (sinon il n'est même pas proposé au modèle) → périmètre (`evaluateToolPolicy`) → arguments valides →
validation requise (écriture + niveau ≥ 2) → exécution → sortie conforme. Le refus est renvoyé au modèle (statut
`denied`, message lisible) et consigné au journal d'activité. Fermé par défaut : un périmètre illisible bloque l'outil,
et `http_fetch` est refusé tant qu'aucun domaine n'est autorisé. Le compteur d'appels est tenu par exécution.

`http_fetch` est protégé contre le SSRF : HTTPS uniquement, pas d'identifiants dans l'URL, nom résolu et refusé s'il
pointe vers une adresse privée/locale/réservée, redirections (3 au plus) revalidées une à une, délai 10 s, taille bornée.

## Droits et sécurité

- Lecture de la file, du planificateur et de la surveillance : `jobs.read` (PDG, administrateur) ; gestion : `jobs.manage` (PDG) ;
  matrice : `agents.read` / `agents.manage`. Toutes les tables sont sous RLS ; les écritures passent par des fonctions
  `SECURITY DEFINER` qui vérifient le droit (`require_jobs_actor`) ou le rôle de service (`require_worker`).
- Les fonctions du moteur (`job_claim`, `job_heartbeat`, `job_complete`, `job_fail`, `engine_beat`…) ne sont appelables
  qu'avec la **clé de service** ou depuis une session base de données ; elles sont refusées à un utilisateur connecté.
- Le moteur agit au nom du dirigeant actif le plus ancien (`private.system_actor()`) lorsqu'il utilise la clé de service.

## Limites connues (honnêteté)

- Les réponses des agents n'ont **pas été vérifiées avec un vrai modèle** : le compte DeepSeek n'a plus de crédit (402).
  Le chemin complet (file → moteur → routage → invocation → journal) est testé avec un modèle simulé ; les rapports,
  surveillances et contrôles planifiés n'ont pas besoin de modèle et sont vérifiés en conditions réelles.
- Le routage des demandes est à base de règles (mots-clés et domaines), pas de compréhension sémantique : il peut
  se tromper ; le PDG peut désigner le directeur.
- L'API gratuite se met en veille : le moteur intégré s'arrête avec elle. `pg_cron` continue de mettre les tâches planifiées
  en file, qui s'exécutent au réveil. Pour un traitement continu, déployer `apps/workers` sur un service permanent.
- La résolution DNS de `http_fetch` est vérifiée avant la requête, pas épinglée sur la connexion (fenêtre de
  « DNS rebinding » théorique).
- Pas de reprise partielle : un traitement relancé repart du début (les outils d'écriture ne sont pas rejoués côté
  modèle, mais une mission créée avant l'échec reste créée).
