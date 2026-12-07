# Pilotage exécutif (P70–P75)

Six fonctions pour le PDG : un tableau de bord d'ouverture, un centre de rapports, des rapports périodiques
rédigés par les directeurs, un centre de performance, des réunions de direction et un centre d'alertes. Tout est
porté par la base (droits, états, historique) ; l'API et l'interface ne font que l'exposer.

## Droits

| Permission                          | Donne accès à                                              |
| ----------------------------------- | ---------------------------------------------------------- |
| `alerts.read` / `alerts.manage`     | consulter / qualifier, traiter, escalader les alertes      |
| `reports.read` / `reports.manage`   | consulter et exporter / archiver, marquer lu, planifier    |
| `performance.read` / `.manage`      | consulter / définir, ajuster, archiver, saisir des mesures |
| `meetings.read` / `meetings.manage` | consulter / convoquer, animer, clore, créer des missions   |
| capacité d'agent `alerts.raise`     | l'outil `raise_alert` (accordée aux agents existants)      |

Le tableau de bord n'exige aucune permission propre : `executive_overview()` ne renvoie que les sections que le
rôle peut lire (une section absente de la réponse n'est pas affichée). Les nouveaux agents n'ont **pas**
`alerts.raise` par défaut : le PDG la leur accorde comme toute capacité.

## Tableau de bord (P70)

Vue d'ouverture (`/`) : activité des directions, missions en cours et en retard, validations en attente, alertes,
rapports récents, indicateurs, sécurité, budget d'IA du mois, réunions. Chaque bloc renvoie vers son module.
La mise en page (ordre, visibilité, taille demi/pleine largeur) est personnelle, stockée dans
`users.preferences->'dashboard'` (`dashboard_layout_get/save`) ; « Rétablir par défaut » la supprime. Un bloc ajouté
plus tard apparaît automatiquement ; un bloc inconnu est ignoré.

## Centre de rapports (P71)

`/reports` : liste filtrable (type, direction, statut, lu/non lu, période, texte), lecteur avec métadonnées (auteur,
date de publication, origine, mission source, période couverte), marquage lu/non lu (ouvrir un rapport le marque lu),
archivage, et export de la sélection filtrée en Markdown, CSV ou JSON (`GET /reports/export`, relayé par
`/api/export/reports` pour que le jeton reste côté serveur). Table `reports` étendue (type, source, période,
direction, mission, planification, lecture).

## Rapports automatiques des directeurs (P72)

Une planification (`report_schedules`, quotidienne / hebdomadaire / mensuelle, heure en fuseau Europe/Paris) crée une
tâche planifiée qui déclenche un traitement `director_report`. Le traitement :

1. relève les **faits réels de la période** (`agent_period_facts` : missions, livrables, validations, alertes,
   indicateurs, coûts) ;
2. demande au directeur de rédiger son rapport **selon le format défini dans ses instructions système** (un format par
   défaut est utilisé sinon ; l'écran signale « pas de consignes de rapport ») ;
3. publie le rapport (`report_publish`, idempotent : un rapport automatique est unique par directeur, type et début de période — relancer le remplace) dans le centre de rapports.

L'écran montre pour chaque planification le prochain passage, le dernier résultat et les échecs consécutifs ;
« Lancer maintenant » exécute le même traitement à la demande.

## Centre de performance (P73)

`objectives` et `kpis` par directeur, par direction ou pour l'entreprise ; `kpi_measurements` (ajout seul).
Un indicateur peut être **automatique** (`metric` : missions terminées, taux de livraison à l'heure, retards,
durée moyenne, taux de réussite des outils, validation des livrables, coût d'IA, appels, alertes ouvertes, calculés
sur sa fenêtre en jours) ou **manuel** (mesure saisie). La tâche planifiée `kpi_snapshot` (03 h 30) relève les
mesures automatiques chaque nuit ; `performance_snapshot` peut aussi être appelée à la demande. L'état (dans la
cible, à risque, hors cible, sans mesure) tient compte du sens de l'indicateur (plus haut / plus bas / proche de la
cible). Le PDG crée, ajuste et archive objectifs et indicateurs ; l'onglet « Comparaison » met les directeurs côte
à côte sur 7, 30 ou 90 jours.

## Réunions de direction (P74)

`meetings`, `meeting_agenda_items`, `meeting_actions` ; chaque réunion s'appuie sur une conversation de groupe
existante. Cycle : planifiée → en cours → compte-rendu en cours → terminée (ou annulée).

- **Animation** : `meeting_round` met en file un traitement `meeting_round` ; chaque directeur participant répond à
  tour de rôle (consigne libre ou point de l'ordre du jour), en voyant ce qui a déjà été dit. Un seul traitement à la
  fois par réunion (`busy`).
- **Clôture** : `meeting_close` met en file `meeting_minutes` : le modèle rédige un compte-rendu structuré (résumé,
  décisions, actions, issue par point), **validé par un schéma** avant enregistrement ; le compte-rendu est aussi
  publié comme rapport.
- **Actions** : chaque action (issue du compte-rendu ou ajoutée à la main) a un responsable, une échéance, une
  priorité ; elle peut être marquée faite, annulée ou **transformée en mission** (`meeting_action_to_mission`).

## Centre d'alertes (P75)

`alerts` + `alert_events` (historique, ajout seul). Sources : un agent (outil `raise_alert`, 10 alertes par heure
au plus) ou la plateforme (traitement en échec, quota dépassé, arrêt d'urgence rencontré, sortie bloquée, seuil
d'indicateur). Une même cause n'ouvre qu'**une** alerte active (clé de déduplication) : les répétitions
incrémentent le compteur d'occurrences. Le PDG **qualifie** (confirmée, faux positif, à surveiller), **traite** (en
cours, résolue, classée sans suite, rouverte) ou **escalade** (note, directeur désigné, mission d'urgence
optionnelle). Les dirigeants reçoivent une notification pour toute nouvelle alerte de gravité « avertissement » ou « critique » (et pour une escalade).

## Limites connues

- Aucune réponse réelle d'un modèle n'a été observée pour les rapports de directeurs, les tours de parole et les
  comptes-rendus : le chemin complet est testé avec un modèle simulé, pas avec un fournisseur réel.
- Les rapports automatiques et les mesures dépendent du planificateur : si le worker est arrêté, rien n'est produit
  (l'écran des opérations le montre).
- La mise en page du tableau de bord est par personne ; il n'y a pas de glisser-déposer (boutons monter/descendre).
