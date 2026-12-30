import type { Metadata } from "next";

/** Icônes disponibles dans le design system (voir @primeo/ui). Défini ici sans import React. */
type ModuleIcon =
  | "dashboard"
  | "directors"
  | "communications"
  | "missions"
  | "approvals"
  | "performance"
  | "reports"
  | "activity"
  | "settings"
  | "bell"
  | "alert"
  | "palette"
  | "team";

export type ModuleGroup = "pilotage" | "organisation" | "supervision" | "administration";

export interface ModuleDefinition {
  id: string;
  /** Chemin de la page (« / » pour le tableau de bord). */
  href: string;
  /** Libellé court de la navigation. */
  label: string;
  /** Nom du module dans le cahier des charges (affiché en surtitre). */
  eyebrow: string;
  description: string;
  icon: ModuleIcon;
  group: ModuleGroup;
  /** `available` : fonctionnel ; `soon` : page vide annonçant le module. */
  status: "available" | "soon";
  /** Ce que le module permettra, d'après le cahier des charges (Contexte.MD). */
  capabilities: string[];
}

export const GROUP_LABELS: Record<ModuleGroup, string> = {
  pilotage: "Pilotage",
  organisation: "Organisation",
  supervision: "Supervision",
  administration: "Administration",
};

/**
 * Les modules du centre de commandement, dans l'ordre d'affichage de la navigation.
 * Source unique : navigation latérale, fil d'Ariane, titres de page et pages vides en dérivent.
 */
export const MODULES = [
  {
    id: "dashboard",
    href: "/",
    label: "Tableau de bord",
    eyebrow: "Executive Dashboard",
    description:
      "La situation générale de Primeo, d'un coup d'œil : activité des directions, missions, validations en attente et alertes.",
    icon: "dashboard",
    group: "pilotage",
    status: "available",
    capabilities: [
      "Situation générale de Primeo et activité des différentes directions",
      "Missions en cours, terminées et en attente",
      "Demandes de validation et alertes importantes",
      "Rapports récents et indicateurs de performance",
    ],
  },
  {
    id: "missions",
    href: "/missions",
    label: "Missions",
    eyebrow: "Mission Control",
    description:
      "Créez des missions, attribuez-les aux directeurs IA et suivez leur avancement jusqu'à la validation.",
    icon: "missions",
    group: "pilotage",
    status: "available",
    capabilities: [
      "Création de missions, attribution aux agents, priorités et échéances",
      "Suivi de la progression et transmission des résultats",
      "Validation des travaux",
      "Missions confiées à plusieurs directeurs simultanément",
    ],
  },
  {
    id: "approvals",
    href: "/approvals",
    label: "Validations",
    eyebrow: "Approval Center",
    description:
      "Les décisions soumises par les agents qui attendent votre accord : approuver, refuser ou demander une modification.",
    icon: "approvals",
    group: "pilotage",
    status: "available",
    capabilities: [
      "File des décisions de niveau 2 en attente de votre validation",
      "Approuver, refuser ou demander une modification, avec commentaire",
      "Historique des décisions et de leur exécution",
    ],
  },
  {
    id: "communications",
    href: "/communications",
    label: "Communication",
    eyebrow: "Communication Center",
    description:
      "Dialoguez avec vos directeurs IA, individuellement ou en groupe, et organisez des réunions entre directions.",
    icon: "communications",
    group: "pilotage",
    status: "available",
    capabilities: [
      "Conversations avec un directeur ou avec plusieurs simultanément",
      "Réunions entre directions autour d'un sujet",
      "Échanges d'informations autorisées entre agents",
    ],
  },
  {
    id: "team",
    href: "/team",
    label: "Équipe IA",
    eyebrow: "AI Team",
    description:
      "Les 26 agents OpenCode de Primeo (DG IA, 7 directions, 18 agents opérationnels), joignables directement — le DG IA reste l'interlocuteur principal.",
    icon: "team",
    group: "pilotage",
    status: "available",
    capabilities: [
      "Vue d'ensemble des 26 agents, de leur rôle et de leur disponibilité",
      "Conversation directe du fondateur avec chaque agent (DG IA en premier)",
      "Validation des demandes N1/N2 et des permissions d'outils, sans réponse « always »",
      "Supervision de Primeo Link (connecteur Termux) et des missions, rapports et synthèses",
    ],
  },
  {
    id: "notifications",
    href: "/notifications",
    label: "Notifications",
    eyebrow: "Centre de notifications",
    description:
      "Les événements importants qui demandent votre attention : validations à traiter, alertes, rapports publiés.",
    icon: "bell",
    group: "pilotage",
    status: "available",
    capabilities: [
      "Notifications persistantes, conservées jusqu'à lecture",
      "Indicateur de non-lues dans la navigation",
      "Marquage lu / non lu, individuel ou en bloc",
      "Alertes critiques signalées immédiatement",
    ],
  },
  {
    id: "directors",
    href: "/directors",
    label: "Directeurs IA",
    eyebrow: "AI Directors",
    description:
      "Consultez et gérez l'équipe de direction IA : identité, rôle, objectifs, outils autorisés et historique.",
    icon: "directors",
    group: "organisation",
    status: "available",
    capabilities: [
      "Fiche de chaque directeur : nom, fonction, personnalité, instructions",
      "Objectifs, responsabilités et outils autorisés",
      "Mémoire opérationnelle et historique d'activité",
      "Ajout, modification et retrait de directions et d'agents",
    ],
  },
  {
    id: "organization",
    href: "/organization",
    label: "Organigramme",
    eyebrow: "Organization Chart",
    description:
      "La chaîne de commandement : Directeur Général, directeurs de département et sous-agents, avec leurs tâches et leurs résultats.",
    icon: "directors",
    group: "organisation",
    status: "available",
    capabilities: [
      "Organigramme complet : Directeur Général, directeurs, sous-agents",
      "Disponibilité et charge de chaque agent",
      "Tâches en cours, historique et résultats remis par agent",
      "Missions transmises niveau par niveau, jamais en dehors de la hiérarchie",
    ],
  },
  {
    id: "performance",
    href: "/performance",
    label: "Performance",
    eyebrow: "Performance Center",
    description:
      "Objectifs et indicateurs mesurables de chaque directeur : suivi dans le temps, comparaison entre directeurs, ajustement par le PDG.",
    icon: "performance",
    group: "organisation",
    status: "available",
    capabilities: [
      "Objectifs et indicateurs (KPI) par directeur, direction ou entreprise",
      "Mesures automatiques tirées de l'activité réelle ou saisies à la main",
      "Courbes d'évolution et comparaison entre directeurs",
      "Création, ajustement et archivage par le PDG",
    ],
  },
  {
    id: "reports",
    href: "/reports",
    label: "Rapports",
    eyebrow: "Reports Center",
    description:
      "Tous les rapports de l'entreprise au même endroit : lisibles, filtrables, exportables, avec leur auteur, leur date et leur mission d'origine.",
    icon: "reports",
    group: "supervision",
    status: "available",
    capabilities: [
      "Rapports quotidiens, hebdomadaires, mensuels et thématiques",
      "Filtres par type, direction, auteur, mission et période",
      "Export Markdown, JSON ou CSV",
      "Rapports périodiques générés automatiquement par chaque directeur",
    ],
  },
  {
    id: "alerts",
    href: "/alerts",
    label: "Alertes",
    eyebrow: "Alerts Center",
    description:
      "Anomalies, événements, dérives et risques remontés par les agents et le système : à qualifier, traiter ou escalader, avec historique.",
    icon: "alert",
    group: "supervision",
    status: "available",
    capabilities: [
      "Alertes classées par gravité et par catégorie",
      "Qualification, traitement et escalade vers une mission",
      "Historique complet des décisions prises",
    ],
  },
  {
    id: "integrations",
    href: "/integrations",
    label: "Intégrations",
    eyebrow: "Integrations",
    description:
      "Workflows n8n, Zoho et serveurs MCP : ce que vos directeurs peuvent déclencher à l'extérieur, avec le journal de chaque exécution.",
    icon: "settings",
    group: "administration",
    status: "available",
    capabilities: [
      "Catalogue de workflows n8n déclenchés par les agents (appel signé, résultat ou rappel)",
      "Zoho CRM et Books en lecture, création contrôlée",
      "Serveurs MCP autorisés outil par outil (lecture ou action)",
      "Journal des exécutions et test de chaque connecteur",
    ],
  },
  {
    id: "meetings",
    href: "/meetings",
    label: "Réunions",
    eyebrow: "Executive Meetings",
    description:
      "Réunions de direction animées : ordre du jour, tours de parole des directeurs, compte-rendu et actions concrètes transformables en missions.",
    icon: "communications",
    group: "organisation",
    status: "available",
    capabilities: [
      "Convocation de directeurs avec ordre du jour",
      "Tours de parole animés point par point",
      "Compte-rendu, décisions et actions à suivre",
    ],
  },
  {
    id: "activity",
    href: "/activity",
    label: "Audit de sécurité",
    eyebrow: "Security Audit",
    description:
      "Toutes les actions sensibles des agents et du PDG : horodatage, auteur, nature, validation ou refus, justification. Journal immuable, exportable, filtrable.",
    icon: "activity",
    group: "supervision",
    status: "available",
    capabilities: [
      "Actions sensibles, validations et refus, avec leur justification",
      "Filtres stricts : période, agent, action, issue, décision, niveau, mission",
      "Vérification de l'intégrité du journal (chaîne d'empreintes SHA-256)",
      "Export CSV ou JSON, lui-même tracé au journal",
    ],
  },
  {
    id: "safeguards",
    href: "/safeguards",
    label: "Garde-fous",
    eyebrow: "Safeguards",
    description:
      "Arrêt d'urgence d'un agent, d'une direction ou de tout le système, quotas par agent, contrôle automatique des sorties et coffre de secrets chiffrés.",
    icon: "approvals",
    group: "supervision",
    status: "available",
    capabilities: [
      "Arrêt d'urgence immédiat, journalisé et réversible (agent, direction, système)",
      "Quotas par agent : appels par heure, missions actives, budget quotidien",
      "Contrôle des sorties : fuites de secrets, incohérences, termes interdits",
      "Secrets chiffrés (AES-256-GCM), jamais réaffichés",
    ],
  },
  {
    id: "operations",
    href: "/operations",
    label: "Opérations",
    eyebrow: "Orchestration",
    description:
      "Le moteur d'orchestration au travail : file de traitement en direct, planificateur, surveillance des agents et périmètre d'outils.",
    icon: "activity",
    group: "supervision",
    status: "available",
    capabilities: [
      "Traitements en arrière-plan avec statut, journal et erreurs consultables",
      "Rapports, contrôles et surveillances d'indicateurs planifiés",
      "Surveillance des agents : battement, santé, relance après échec",
      "Registre des outils autorisés par agent",
    ],
  },
  {
    id: "files",
    href: "/files",
    label: "Documents",
    eyebrow: "Gestion des documents",
    description:
      "Les fichiers de Primeo : rapports, pièces jointes de missions et documents des agents, stockés de façon privée et rattachés aux éléments concernés.",
    icon: "reports",
    group: "administration",
    status: "available",
    capabilities: [
      "Dépôt et téléchargement sécurisés de fichiers (25 Mo maximum)",
      "Classement par catégorie et recherche par type de document",
      "Rattachement aux rapports, missions, agents et validations",
    ],
  },
  {
    id: "settings",
    href: "/settings",
    label: "Paramètres",
    eyebrow: "Administration",
    description:
      "Votre profil et la sécurité de votre compte ; pour les personnes autorisées, les accès (utilisateurs, rôles) et la configuration de l'application.",
    icon: "settings",
    group: "administration",
    status: "available",
    capabilities: [
      "Directions et agents de l'organisation",
      "Connexion des services externes (Zoho, n8n, ElevenLabs…)",
      "Utilisateurs et invitations",
    ],
  },
] as const satisfies readonly ModuleDefinition[];

export type ModuleId = (typeof MODULES)[number]["id"];

/** Pages hors modules, connues pour le fil d'Ariane. */
const OTHER_PAGES = [{ href: "/design-system", label: "Design system" }] as const;

export function getModule(id: ModuleId): ModuleDefinition {
  const found = MODULES.find((module) => module.id === id);
  if (!found) throw new Error(`Module inconnu : ${id}`);
  return found;
}

/** Vrai si `pathname` est la page du module ou l'une de ses sous-pages. */
export function isActivePath(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

/** Libellé de la section courante pour le fil d'Ariane ; null si le chemin est inconnu (404). */
export function sectionLabel(pathname: string): string | null {
  const found = MODULES.find((item) => isActivePath(pathname, item.href));
  if (found) return found.label;
  return OTHER_PAGES.find((page) => isActivePath(pathname, page.href))?.label ?? null;
}

/** Modules regroupés pour la navigation, dans l'ordre de `GROUP_LABELS`. */
export function modulesByGroup(): Array<{
  group: ModuleGroup;
  label: string;
  modules: ModuleDefinition[];
}> {
  return (Object.keys(GROUP_LABELS) as ModuleGroup[]).map((group) => ({
    group,
    label: GROUP_LABELS[group],
    modules: MODULES.filter((item) => item.group === group),
  }));
}

/** Métadonnées de page d'un module (titre de l'onglet). */
export function moduleMetadata(id: ModuleId): Metadata {
  const definition = getModule(id);
  return { title: definition.label, description: definition.description };
}
