# Squelette de l'application authentifiée

## Navigation : pourquoi une barre latérale

Neuf destinations, regroupées par famille et appelées à se multiplier avec les modules : une barre
supérieure ne les contiendrait pas, et son menu déroulant les cacherait. Le choix retenu :

- **Grand écran (≥ 1024 px)** : navigation latérale fixe bleu nuit (identité Primeo) + barre
  supérieure claire (fil d'Ariane, menu utilisateur).
- **Mobile et tablette** : barre supérieure avec bouton de menu ; la navigation s'ouvre en tiroir
  (`Drawer`) et se ferme dès qu'on choisit une page.

```
┌──────────┬──────────────────────────────────────────┐
│ Primeo   │ Tableau de bord › Missions   ◖ Marie ▾  │
│          ├──────────────────────────────────────────┤
│ PILOTAGE │                                          │
│ ▸ Tableau│   <main id="main-content">               │
│   Missions│     PageHeader                          │
│   …      │     contenu de la page                   │
│ ADMIN.   │                                          │
│  Param.  │                                          │
└──────────┴──────────────────────────────────────────┘
```

## Pages

| Adresse           | Module             | Cahier des charges           |
| ----------------- | ------------------ | ---------------------------- |
| `/`               | Tableau de bord    | Executive Dashboard          |
| `/missions`       | Missions           | Mission Control              |
| `/approvals`      | Validations        | Approval Center              |
| `/communications` | Communication      | Communication Center         |
| `/directors`      | Directeurs IA      | AI Directors                 |
| `/performance`    | Performance        | Performance Center           |
| `/reports`        | Rapports           | Reports Center               |
| `/activity`       | Journal d'activité | Activity Logs                |
| `/settings`       | Paramètres         | Administration               |
| `/design-system`  | Design system      | Référence (menu utilisateur) |

Les pages des modules sont **volontairement vides** : chacune annonce honnêtement que le module
« n'est pas encore activé » et liste ce qu'il permettra (d'après `Contexte.MD`). Aucune donnée
fictive n'est affichée.

## États

| Situation                | Mécanisme                                      | Comportement                                                                                                                                                                                             |
| ------------------------ | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chargement               | `(command-center)/loading.tsx`                 | Squelette instantané, annoncé (`role="status"`, `aria-busy`)                                                                                                                                             |
| Erreur dans une page     | `(command-center)/error.tsx`                   | Message générique, **navigation conservée**, boutons « Réessayer » et « Retour au tableau de bord », référence (`digest`) pour retrouver l'erreur dans les journaux. Aucun détail technique n'est montré |
| Erreur hors espace privé | `app/error.tsx`                                | Même affichage sans coquille                                                                                                                                                                             |
| Erreur du layout racine  | `app/global-error.tsx`                         | Page autonome (styles en ligne, charte Primeo)                                                                                                                                                           |
| Adresse inconnue         | `(command-center)/[...slug]` → `not-found.tsx` | 404 **dans la coquille**                                                                                                                                                                                 |
| 404 hors espace privé    | `app/not-found.tsx`                            | Page autonome (repli)                                                                                                                                                                                    |

**Code HTTP de la 404** : Next.js 16 démarre la réponse en streaming (`200`) avant que `notFound()`
puisse fixer le statut ; la page porte alors `<meta name="robots" content="noindex">`. Sans effet
pour une application privée. Si un `404` strict devenait nécessaire, la documentation de Next.js
indique de le produire dans `proxy.ts`.

## Accessibilité de la coquille

- Lien d'évitement « Aller au contenu principal » (premier élément focalisable).
- Repères : `<aside>`, `<nav aria-label="Navigation principale">`, `<header>`, `<main>` ; un seul `h1` par page.
- Page courante signalée par `aria-current="page"` ; groupes de navigation nommés.
- Menu utilisateur et tiroir conformes aux motifs WAI-ARIA (voir `docs/design-system.md`).

## Protection

Inchangée : `proxy.ts` redirige les visiteurs non connectés vers `/login?next=…` pour **toute**
adresse non publique (y compris inconnue), et le layout `(command-center)/layout.tsx` revérifie
côté serveur la session et le profil actif avant tout rendu.

## Ajouter un module

1. L'ajouter à `MODULES` dans `apps/web/src/config/modules.ts` (libellé, description, icône,
   groupe, capacités) : navigation, fil d'Ariane et titre d'onglet en découlent.
2. Créer `app/(command-center)/<adresse>/page.tsx` (voir les modules existants).
3. Un test (`tests/unit/web/modules.test.ts`) échoue si un module n'a pas sa page.

## Fichiers

| Fichier                                 | Rôle                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------- |
| `src/config/modules.ts`                 | Source unique des modules                                               |
| `src/layouts/command-center-layout.tsx` | Coquille (serveur)                                                      |
| `src/components/shell/`                 | `sidebar-nav`, `mobile-nav`, `user-menu`, `topbar-breadcrumb` (clients) |
| `src/components/module-page.tsx`        | Page de module à venir                                                  |
| `src/components/error-view.tsx`         | Affichage d'erreur partagé                                              |
