# Approbations à plusieurs niveaux (P64)

Première version : une **politique par capacité** (`approval_policies`) définit comment une action de cette capacité
doit être validée.

| Champ                | Sens                                                  |
| -------------------- | ----------------------------------------------------- |
| `required_approvals` | 1 (par défaut), 2 ou 3 validations distinctes         |
| `designated_user_id` | humain spécifique seul habilité à décider (optionnel) |
| `note`               | motif affiché aux approbateurs                        |

## Logique

- **Double validation** : chaque décision d'un approbateur est un vote (`approval_decisions`, unique par demande +
  utilisateur, ajout seul). La demande reste `pending` (« 1/2, il manque 1 ») jusqu'au nombre requis de votes
  `approve`. Le même utilisateur ne peut pas voter deux fois.
- **Veto** : un seul `reject` ou `changes` clôt la demande immédiatement.
- **Approbateur désigné** : seul lui peut décider, sauf si plusieurs validations sont requises (les votes de tous
  les porteurs de `approvals.decide` comptent alors, le désigné restant notifié).
- Niveau 3 : justification obligatoire et décideur identifié, quel que soit le nombre de validations.
- La politique est **figée à la création** de la demande (changer la politique ne modifie pas les demandes en cours).
- Enregistrer une politique est refusé si `required_approvals` dépasse le nombre d'approbateurs actifs éligibles.

## Limites de cette version

- Une double validation nécessite un **second utilisateur actif** avec `approvals.decide` ; un PDG seul ne peut pas se
  valider deux fois.
- Si le désigné devient inactif après la création, n'importe quel approbateur peut décider.
- Pas encore de validation séquencée (A puis B) ni de groupes d'approbateurs : tous les votes sont équivalents.
