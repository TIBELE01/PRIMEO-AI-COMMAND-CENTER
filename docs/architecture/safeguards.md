# Garde-fous : arrêt d'urgence, quotas, contrôle des sorties

Migration `20261127003400_safeguards_kill_switch_quotas_output_validation.sql`. Page : **Garde-fous** (`/safeguards`).
Sécurité applicative générale : [../security.md](../security.md).

## 1. Arrêt d'urgence (kill switch)

Le PDG peut suspendre **un agent**, **une direction entière** ou **tout le système**, immédiatement.

- Droits : `killswitch.read` (lire), `killswitch.trigger` (activer/lever, PDG). Motif obligatoire (3 caractères min.).
- Un seul arrêt actif par cible. Priorité : système > direction > agent (`private.kill_state`).
- **Effet immédiat, côté base** : `agent_safeguard_check` (avant chaque appel au modèle), `tool_begin` (avant chaque
  appel d'outil), `job_claim` (les traitements d'un agent à l'arrêt ne sont plus pris en charge) et
  `approval_execution_claim` (pas d'exécution d'une action approuvée) refusent tant que l'arrêt est actif.
- À l'activation, les traitements d'agents **en cours** sont remis en file (statut `queued`, tentative non comptée) ;
  ils reprennent à la levée. **Rien n'est annulé ni supprimé.** Sous arrêt système, seuls la surveillance du budget et
  l'indexation de la mémoire continuent.
- **Réversible** : `kill_switch_release` (motif obligatoire). La table `kill_switches` n'est jamais supprimée ni
  modifiée autrement que par la levée (une seule fois) : l'historique est complet.
- **Journalisé** : `killswitch.activated`, `killswitch.released`, `killswitch.blocked` (une ligne d'audit par agent et par
  tranche de 5 minutes, pas une par tentative) ; notification critique au PDG ; tentatives bloquées listées dans la page.
- Côté TypeScript : `invokeAgent` appelle le garde-fou avant chaque tour de modèle ; refus → `forbidden` (message
  français). **Fermé par défaut** : si le contrôle échoue, l'appel n'est pas fait.

Limite : une génération **déjà en cours** au moment de l'activation termine son tour de modèle ; l'arrêt prend effet au
prochain appel (modèle ou outil).

## 2. Quotas et limites par agent

| Limite                                       | Défaut | Appliquée par                                                     |
| -------------------------------------------- | ------ | ----------------------------------------------------------------- |
| Appels au modèle par heure                   | 200    | `agent_safeguard_check` (avant chaque tour)                       |
| Appels d'outils par heure                    | 300    | `tool_begin` (outils exécutés pour de vrai)                       |
| Missions actives simultanées                 | 8      | triggers sur `mission_assignments` et `missions` (erreur `P0429`) |
| Budget maximal par jour (USD, jour de Paris) | 10,00  | `agent_safeguard_check`, d'après `ai_usage`                       |

- Valeurs par défaut (`quota_defaults`, modifiables) + surcharge par agent (`agent_quotas`). Vide = illimité.
  Droits : `quotas.read` / `quotas.manage`. Défauts volontairement généreux : ils bornent les dérives sans gêner l'usage.
- **Le moteur respecte strictement les limites et signale tout dépassement tenté** : la tentative est refusée
  (`rate_limited`), inscrite dans `safeguard_events` (une ligne par agent/limite/5 min), au journal d'audit
  (`quota.exceeded`) et notifiée (au plus une fois par heure). Visible dans la page, avec la consommation courante.
- Dépassement de missions actives : refusé par la base ; l'API reporte ensuite la tentative (`quota_violation_report`)
  car la transaction refusée est annulée. Limite : une création de mission par un **outil d'agent** est refusée et
  apparaît au journal des outils, mais n'alimente pas encore la liste « dépassements tentés ».
- Les calculs de consommation lisent `ai_usage` et `tool_executions` : un dépassement ponctuel de quelques appels est
  possible sous forte concurrence (contrôle avant l'appel, comptage après).

## 3. Contrôle des sorties des agents

Moteur pur et testé : `packages/agent-system/validation/`. Règles (mode par règle : **bloquer**, **avertir**,
**désactivé**, réglable par le PDG avec `outputs.configure`) :

| Règle                 | Détecte                                                                        | Défaut  |
| --------------------- | ------------------------------------------------------------------------------ | ------- |
| `secret_leak`         | clés d'API, jetons, clés privées, URL de base avec mot de passe                | bloquer |
| `pii_leak`            | cartes bancaires (Luhn), IBAN (modulo 97), numéros de sécurité sociale (clé)   | bloquer |
| `unsafe_markup`       | `<script>`, iframe, gestionnaires d'événements, `javascript:`                  | bloquer |
| `consistency`         | montants négatifs ou > plafond, % hors 0–100, fin avant début, échéance passée | bloquer |
| `format`              | livrable vide/trop court, texte démesuré, répétition en boucle                 | bloquer |
| `forbidden_terms`     | formulations interdites définies par le PDG (vide par défaut)                  | bloquer |
| `prompt_injection`    | « ignore les instructions précédentes », « révèle ton prompt »…                | avertir |
| `placeholder_content` | lorem ipsum, TODO, `{{champ}}`, `[à compléter]`                                | avertir |
| `external_links`      | liens http, IP, raccourcisseurs, domaines hors liste autorisée                 | avertir |

Où elles s'appliquent :

1. **Actions des agents** : arguments de tout outil qui **écrit** (`registry.execute`), avant la simulation et la
   validation humaine. Bloqué → refus journalisé (« Sortie bloquée »), l'outil n'est pas exécuté.
2. **Réponses des agents** : avant l'enregistrement. Bloquée → remplacée par un avis, l'original n'est jamais stocké.
3. **Livrables de mission** : `POST /missions/:id/deliverables` refuse (400) un livrable bloqué avant enregistrement.

Chaque blocage ou avertissement est écrit dans `output_validations` (non modifiable) avec un **extrait masqué**
(secrets et numéros bancaires remplacés), journalisé (`output.blocked`/`output.flagged`) et notifié (blocage : au plus
une fois par heure et par agent). La page permet d'essayer un texte contre les règles sans rien enregistrer.

Limites honnêtes : ce sont des **contrôles déterministes par motifs**, pas une compréhension du sens : un secret
reformulé, une incohérence logique subtile ou un mensonge plausible passent. Un texte déjà **diffusé en streaming**
avant le contrôle de la réponse finale ne peut pas être rappelé à l'écran (il n'est simplement pas enregistré). Les
règles sont mises en cache 15 s par processus ; si leur lecture échoue, les règles par défaut s'appliquent.
