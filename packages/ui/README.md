# @primeo/ui

Bibliothèque de composants du Command Center, aux couleurs de la charte Primeo.
Exemples vivants : page **`/design-system`** de l'application. Principes, accessibilité et contrôles :
[`docs/design-system.md`](../../docs/design-system.md).

```tsx
import { Button, Card, CardHeader, TextField } from "@primeo/ui";
```

Les composants à état portent `"use client"` ; ceux qui n'en ont pas fonctionnent aussi dans des
composants serveur. Aucun ne fait d'appel réseau ni ne contient de logique métier.

## Catalogue

### Actions

| Composant      | Propriétés principales                                                                           | Notes                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `Button`       | `variant` (`primary` · `secondary` · `ghost` · `danger`), `size` (`sm` · `md` · `lg`), `loading` | `buttonClasses()` donne les mêmes classes à un lien                                                                  |
| `Badge`        | `tone`, `dot`                                                                                    | Statut d'une mission, d'une validation…                                                                              |
| `StatusDot`    | `tone`, `label`                                                                                  | Pastille avec libellé pour lecteurs d'écran                                                                          |
| `DropdownMenu` | `label`, `trigger(props)`, `align`                                                               | Enfants : `MenuItem`, `MenuLink` (`href`, `linkComponent`), `MenuLabel`, `MenuSeparator`. Flèches, Début, Fin, Échap |
| `Avatar`       | `name`, `src`, `size`, `decorative`                                                              | Initiales par défaut                                                                                                 |
| `Spinner`      | `className`                                                                                      | Décoratif                                                                                                            |

### Formulaires

| Composant   | Propriétés principales                                                          | Notes                                             |
| ----------- | ------------------------------------------------------------------------------- | ------------------------------------------------- |
| `TextField` | `label`, `hint`, `error`, + attributs de `<input>`                              | Libellé, aide, erreur reliés (`aria-describedby`) |
| `Select`    | `label`, `hint`, `error`, + attributs de `<select>`                             | Liste native                                      |
| `Textarea`  | `label`, `hint`, `error`, `rows`                                                |                                                   |
| `Checkbox`  | `label`, `description`, `error`                                                 |                                                   |
| `Switch`    | `label`, `description`, `checked` / `defaultChecked`, `onCheckedChange`, `name` | Rôle `switch` ; réglage appliqué aussitôt         |
| `Field`     | `label`, `hint`, `error`, `children(control)`                                   | Pour créer un nouveau type de champ               |

### Navigation

| Composant    | Propriétés principales                                                                             | Notes                                   |
| ------------ | -------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `Tabs`       | `label`, `items[{id, label, content, count, disabled}]`, `value` / `defaultValue`, `onValueChange` | Flèches, Début, Fin ; défile sur mobile |
| `Breadcrumb` | `items[{label, href}]`, `linkComponent`, `label`                                                   | Dernier élément = page courante         |
| `Pagination` | `page`, `pageCount`, `onPageChange`, `label`                                                       | Compacte sur mobile                     |

### Retours et états

| Composant                     | Propriétés principales                                            | Notes                                                                |
| ----------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------- |
| `Alert`                       | `tone` (`info` · `success` · `warning` · `danger`), `title`       | `role="alert"` pour `danger`                                         |
| `ToastProvider`, `useToast()` | `toast({ title, description, tone, duration })`                   | À placer une fois près de la racine ; `duration: 0` = reste affichée |
| `ProgressBar`                 | `value` (0–100), `label`, `tone`, `showValue`                     |                                                                      |
| `Skeleton`, `SkeletonText`    | `className`, `lines`                                              | À regrouper dans un conteneur `role="status"`                        |
| `EmptyState`                  | `icon`, `tone`, `title`, `description`, `actions`, `headingLevel` | Liste vide, module à venir, erreur, 404                              |

### Données

| Composant                                                                                   | Propriétés principales                    | Notes                                                         |
| ------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------- |
| `Table`, `TableHead`, `TableBody`, `TableRow`, `TableHeaderCell`, `TableCell`, `TableEmpty` | `caption`, `align`                        | Zone de défilement focalisable, nommée par la légende         |
| `StatCard`                                                                                  | `label`, `value`, `trend`, `hint`, `icon` | `trend.sentiment` précise si une hausse est bonne ou mauvaise |

### Surfaces et fenêtres

| Composant                                      | Propriétés principales                                      | Notes                               |
| ---------------------------------------------- | ----------------------------------------------------------- | ----------------------------------- |
| `Card`, `CardHeader`, `CardBody`, `CardFooter` | `title`, `description`, `eyebrow`, `actions`                |                                     |
| `PageHeader`                                   | `eyebrow`, `title`, `description`, `actions`                | Contient le `h1` de la page         |
| `Modal`                                        | `open`, `onClose`, `title`, `description`, `footer`, `size` | Élément natif `<dialog>`            |
| `Drawer`                                       | `open`, `onClose`, `title`, `side`, `tone`                  | Navigation mobile, fiches de détail |

### Icônes

`Icon` (`name`, `label`) : 28 icônes (`iconNames`), tracé de 1,75 px, couleur du texte. Décorative
tant qu'aucun `label` n'est fourni.

## Organisation

| Dossier / fichier         | Contenu                                                           |
| ------------------------- | ----------------------------------------------------------------- |
| `design-system/theme.css` | Jetons : échelles de marque, rôles clair / sombre, rayons, ombres |
| `design-system/tokens.ts` | Liste des rôles, couleurs de marque, tonalités                    |
| `components/`             | Un fichier par composant                                          |
| `charts/`                 | Graphiques des tableaux de bord (à venir)                         |

## Ajouter un composant

1. Un fichier dans `components/`, avec des rôles de couleur (jamais de couleur brute).
2. L'exporter dans `index.ts`.
3. Un exemple dans `apps/web/src/app/(command-center)/design-system/page.tsx`.
4. Un test dans `tests/unit/ui/` : rôles, clavier, et `expectNoA11yViolations`.
