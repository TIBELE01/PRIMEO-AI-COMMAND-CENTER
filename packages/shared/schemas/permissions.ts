import { z } from "zod";

/**
 * Catalogue des permissions des utilisateurs humains. La source de vérité des ATTRIBUTIONS est la
 * base (`role_permissions`) ; ce catalogue donne aux codes un type, et un test garantit qu'il est
 * identique à la table `permissions`. Pour un nouveau module : ajouter le code ici ET dans une
 * migration (le rôle executive le reçoit automatiquement).
 */
export const PERMISSION_DEFINITIONS = [
  { code: "users.read", category: "Utilisateurs", label: "Voir les utilisateurs et invitations" },
  {
    code: "users.manage",
    category: "Utilisateurs",
    label: "Inviter, changer le rôle, activer ou désactiver",
  },
  { code: "roles.read", category: "Rôles", label: "Consulter les rôles et leurs permissions" },
  { code: "roles.manage", category: "Rôles", label: "Modifier les permissions d'un rôle" },
  { code: "settings.read", category: "Configuration", label: "Consulter la configuration" },
  { code: "settings.manage", category: "Configuration", label: "Modifier la configuration" },
  { code: "files.read", category: "Fichiers", label: "Consulter et télécharger les fichiers" },
  { code: "files.upload", category: "Fichiers", label: "Déposer des fichiers" },
  { code: "files.delete", category: "Fichiers", label: "Supprimer des fichiers" },
  { code: "audit.read", category: "Audit", label: "Consulter le journal d'audit" },
  { code: "agents.read", category: "Agents", label: "Consulter les agents IA" },
  { code: "agents.manage", category: "Agents", label: "Créer, modifier et retirer des agents IA" },
  {
    code: "agents.invoke",
    category: "Agents",
    label: "Faire travailler un agent IA (conversation, outils)",
  },
  {
    code: "missions.read",
    category: "Missions",
    label: "Consulter les missions et leur historique",
  },
  {
    code: "missions.manage",
    category: "Missions",
    label: "Créer, assigner, faire avancer, valider et supprimer des missions",
  },
  {
    code: "jobs.read",
    category: "Opérations",
    label: "Consulter la file de traitement, le planificateur et la surveillance des agents",
  },
  {
    code: "jobs.manage",
    category: "Opérations",
    label:
      "Lancer, annuler et relancer des traitements ; gérer le planificateur et les politiques de relance",
  },
  {
    code: "approvals.read",
    category: "Gouvernance",
    label: "Consulter les demandes de validation et les escalades des agents",
  },
  {
    code: "approvals.configure",
    category: "Gouvernance",
    label: "Définir les règles de validation (double validation, approbateur désigné)",
  },
  { code: "audit.export", category: "Audit", label: "Exporter le journal d'audit de sécurité" },
  {
    code: "killswitch.read",
    category: "Sécurité",
    label: "Consulter l'état des arrêts d'urgence",
  },
  {
    code: "killswitch.trigger",
    category: "Sécurité",
    label: "Déclencher et lever un arrêt d'urgence (agent, direction, système)",
  },
  {
    code: "quotas.read",
    category: "Sécurité",
    label: "Consulter les quotas et les dépassements des agents",
  },
  {
    code: "quotas.manage",
    category: "Sécurité",
    label: "Définir les quotas et limites des agents",
  },
  {
    code: "outputs.read",
    category: "Sécurité",
    label: "Consulter les contrôles de sortie et les sorties bloquées",
  },
  {
    code: "outputs.configure",
    category: "Sécurité",
    label: "Régler les règles de validation des sorties des agents",
  },
  {
    code: "secrets.manage",
    category: "Sécurité",
    label: "Gérer les secrets d'intégration chiffrés",
  },
  {
    code: "approvals.decide",
    category: "Gouvernance",
    label: "Trancher une demande de validation ou une escalade",
  },
  {
    code: "costs.read",
    category: "Opérations",
    label: "Consulter la consommation et le budget d'IA",
  },
  {
    code: "alerts.read",
    category: "Alertes",
    label: "Consulter les alertes et leur historique",
  },
  {
    code: "alerts.manage",
    category: "Alertes",
    label: "Qualifier, traiter et escalader les alertes",
  },
  {
    code: "performance.read",
    category: "Performance",
    label: "Consulter les objectifs, indicateurs et comparaisons de performance",
  },
  {
    code: "performance.manage",
    category: "Performance",
    label: "Définir, ajuster et archiver les objectifs et indicateurs",
  },
  {
    code: "reports.read",
    category: "Rapports",
    label: "Consulter et exporter les rapports",
  },
  {
    code: "reports.manage",
    category: "Rapports",
    label: "Archiver les rapports et planifier les rapports des directeurs",
  },
  {
    code: "meetings.read",
    category: "Réunions",
    label: "Consulter les réunions de direction, comptes-rendus et actions",
  },
  {
    code: "meetings.manage",
    category: "Réunions",
    label: "Convoquer, animer, clôturer et annuler les réunions de direction",
  },
  {
    code: "integrations.read",
    category: "Intégrations",
    label: "Consulter les connecteurs, workflows n8n et serveurs MCP",
  },
  {
    code: "integrations.manage",
    category: "Intégrations",
    label: "Déclarer les workflows et serveurs MCP, lancer et tester les connecteurs",
  },
  {
    code: "opencode.read",
    category: "Équipe IA",
    label: "Consulter l'équipe OpenCode, les conversations, missions et validations",
  },
  {
    code: "opencode.manage",
    category: "Équipe IA",
    label: "Dialoguer avec les agents, décider des validations et gérer Primeo Link",
  },
] as const;

export const PERMISSION_CODES = PERMISSION_DEFINITIONS.map((definition) => definition.code);
export type PermissionCode = (typeof PERMISSION_DEFINITIONS)[number]["code"];
export const permissionCodeSchema = z.enum(
  PERMISSION_CODES as [PermissionCode, ...PermissionCode[]],
);

export const USER_ROLE_VALUES = ["executive", "administrator", "observer"] as const;
export const userRoleSchema = z.enum(USER_ROLE_VALUES);
export type UserRoleValue = z.infer<typeof userRoleSchema>;

export const ROLE_LABELS: Record<UserRoleValue, string> = {
  executive: "Président-directeur général",
  administrator: "Administrateur",
  observer: "Observateur",
};

export const accessSchema = z
  .object({ role: userRoleSchema, permissions: z.array(permissionCodeSchema) })
  .meta({ id: "Access" });
export type Access = z.infer<typeof accessSchema>;

export const managedUserSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    fullName: z.string(),
    jobTitle: z.string().nullable(),
    role: userRoleSchema,
    isActive: z.boolean(),
    lastSeenAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .meta({ id: "ManagedUser" });
export type ManagedUser = z.infer<typeof managedUserSchema>;
export const managedUserListSchema = z.object({ items: z.array(managedUserSchema) });

export const userChangeSchema = z
  .strictObject({ role: userRoleSchema.optional(), isActive: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, { error: "Aucune modification fournie." });
export type UserChange = z.infer<typeof userChangeSchema>;

export const invitationSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    role: userRoleSchema,
    expiresAt: z.iso.datetime({ offset: true }),
    createdAt: z.iso.datetime({ offset: true }),
    status: z.enum(["open", "accepted", "revoked", "expired"]),
  })
  .meta({ id: "Invitation" });
export type Invitation = z.infer<typeof invitationSchema>;
export const invitationListSchema = z.object({ items: z.array(invitationSchema) });

export const inviteInputSchema = z.strictObject({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "Adresse e-mail invalide." })),
  role: z.enum(["administrator", "observer"]),
});
export type InviteInput = z.infer<typeof inviteInputSchema>;

export const roleMatrixSchema = z
  .object({
    roles: z.array(z.object({ role: userRoleSchema, permissions: z.array(permissionCodeSchema) })),
  })
  .meta({ id: "RoleMatrix" });
export type RoleMatrix = z.infer<typeof roleMatrixSchema>;

export const rolePermissionParamsSchema = z.object({
  role: userRoleSchema,
  code: permissionCodeSchema,
});
export const rolePermissionBodySchema = z.strictObject({ granted: z.boolean() });
export const idParamsSchema = z.object({ id: z.uuid() });
