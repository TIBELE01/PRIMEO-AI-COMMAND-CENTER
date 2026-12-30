import type { PermissionCode } from "@primeo/shared";
import type { onRequestAsyncHookHandler } from "fastify";
import type { TypedApp } from "./typed-app";

/**
 * Ce que le socle fournit à chaque module de l'API. Un module futur (missions, validations,
 * rapports…) n'a besoin de rien d'autre : il déclare ses routes avec leurs schémas et reçoit ici
 * l'authentification et ses dépendances déjà prêtes.
 */
export interface ModuleContext {
  /**
   * À placer en `onRequest` de toute route privée : exige un utilisateur connecté et actif.
   * `onRequest` (et non `preHandler`) : l'authentification passe AVANT la validation du corps,
   * pour qu'une personne non connectée reçoive 401 et jamais le détail d'un schéma.
   */
  requireUser: onRequestAsyncHookHandler;
  /**
   * À placer APRÈS `requireUser` : exige une permission (`onRequest: [requireUser, requirePermission("x")]`).
   * Les permissions sont celles de la base (`my_permissions`), lues une fois par requête ; la base
   * reste de toute façon la dernière barrière (RLS et fonctions).
   */
  requirePermission: (code: PermissionCode) => onRequestAsyncHookHandler;
}

export type ApiModule<Dependencies = void> = (
  app: TypedApp,
  context: ModuleContext,
  dependencies: Dependencies,
) => void;

/** Tags OpenAPI : un par module, dans l'ordre d'affichage de la documentation. */
export const API_TAGS = [
  { name: "Système", description: "Santé de l'API et supervision." },
  { name: "Authentification", description: "Identité de la personne connectée." },
  { name: "Notifications", description: "Centre de notifications du PDG." },
  { name: "Profil", description: "Profil, préférences d'affichage et de notification." },
  { name: "Sécurité", description: "Sessions actives du compte." },
  { name: "Accès", description: "Utilisateurs, invitations, rôles et permissions." },
  { name: "Configuration", description: "Réglages dynamiques : fonctionnalités, seuils, plages." },
  { name: "Fichiers", description: "Dépôt, téléchargement et rattachement de fichiers." },
  {
    name: "Agents IA",
    description: "Directeurs et sous-agents : profil, objectifs, outils, activité.",
  },
  {
    name: "Communication",
    description:
      "Conversations avec les directeurs : streaming, historique, recherche, groupes, missions multi-directeurs.",
  },
  {
    name: "Missions",
    description:
      "Missions du PDG : création, tableau de bord, assignation, cycle de vie et historique.",
  },
  {
    name: "Validations",
    description:
      "Demandes de validation et escalades des agents : consultation et décision du PDG.",
  },
  {
    name: "Audit de sécurité",
    description:
      "Journal d'audit des actions sensibles : consultation filtrée, vérification d'intégrité, export tracé.",
  },
  {
    name: "Garde-fous",
    description:
      "Arrêt d'urgence, quotas par agent, contrôle des sorties et coffre de secrets chiffrés.",
  },
  {
    name: "Outils des agents",
    description: "Journal d'exécution, limites de fréquence et simulation (dry-run) des outils.",
  },
  {
    name: "Tableau de bord",
    description: "Vue exécutive consolidée et mise en page personnalisée.",
  },
  {
    name: "Alertes",
    description: "Anomalies, événements, dérives et risques : qualification, traitement, escalade.",
  },
  {
    name: "Intégrations",
    description:
      "Workflows n8n, rappels signés, connecteurs Zoho et serveurs MCP : catalogue, exécutions, tests.",
  },
  {
    name: "Rapports",
    description:
      "Centre de rapports : consultation, export et rapports périodiques des directeurs.",
  },
  {
    name: "Performance",
    description: "Objectifs et indicateurs par directeur : mesures, séries et comparaison.",
  },
  {
    name: "Réunions de direction",
    description: "Réunions animées : ordre du jour, tours de parole, compte-rendu et actions.",
  },
  {
    name: "Mémoire longue durée",
    description: "Index sémantique des conversations, missions, décisions et documents.",
  },
  {
    name: "Coûts IA",
    description: "Consommation, coût estimé et budget des appels aux modèles d'IA.",
  },
  {
    name: "Opérations",
    description:
      "Moteur d'orchestration, file de traitement, planificateur, surveillance des agents et périmètre d'outils.",
  },
  {
    name: "Voix",
    description:
      "Messages vocaux (transcription) et lecture des réponses à voix haute (ElevenLabs).",
  },
  {
    name: "Équipe IA",
    description:
      "Équipe OpenCode (26 agents), conversation directe avec chaque agent, validations de primeo-ai-team et permissions d'outils via Primeo Link.",
  },
  {
    name: "Primeo Link",
    description:
      "Connecteur sortant Termux ↔ OpenCode : battement, file de commandes, synchronisation des agents et des données de travail.",
  },
  { name: "Supervision", description: "Remontée des erreurs du navigateur." },
] as const;
