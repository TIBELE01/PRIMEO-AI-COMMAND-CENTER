# Tableau de bord de sécurité / audit (P65)

Page **Audit de sécurité** (`/activity`). Source : la vue `security_audit_log` (security_invoker, inaccessible aux
clients directs), union de :

- les lignes **sensibles** d'`activity_logs` (approbations, audit, utilisateurs, téléchargements de fichiers,
  escalades, permissions d'agents, paramètres, secrets, ou tout résultat ≠ succès, ou niveau ≥ 2) ;
- les exécutions d'outils réelles en écriture, refusées, limitées ou en attente (`tool_executions`).

Chaque ligne porte : horodatage, agent, nature de l'action (libellé via `describeAuditAction`), décision
(validée / refusée / en attente / exécutée / échec), résultat et justification.

## Immuabilité

`activity_logs` et `tool_executions` sont **ajout seul** (triggers) et chaînés par SHA-256 ; `audit_verify_chain()`
recalcule la chaîne et le tableau de bord affiche « intègre » ou la première rupture détectée.

## Filtres stricts et droits

`audit_events(...)` (permission `audit.read`) : période, agent, utilisateur, action, décision, résultat, sévérité,
recherche, pagination ≤ 500. Les filtres sont validés par `auditFilterSchema` côté API.

## Export

`GET /api/export/audit` (permission `audit.export`, rôle admin) : CSV (avec BOM) ou JSON, jusqu'à **5 000 lignes**,
mêmes filtres que l'écran. Avant livraison l'export est **enregistré** (`audit_record_export` → `audit.exported`) avec
l'empreinte SHA-256 du fichier, renvoyée dans `X-Export-Sha256` ; `X-Audit-Chain-Intact` indique l'état de la chaîne.

## Limites

Les bornes de date sont interprétées avec le fuseau du navigateur ; au-delà de 5 000 lignes il faut affiner les filtres.
