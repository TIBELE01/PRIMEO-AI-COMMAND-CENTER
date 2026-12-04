import { Card, CardHeader } from "@primeo/ui";
import type { Metadata } from "next";
import { InvitationsSection, RolesSection, UsersSection } from "@/components/settings/access-panel";
import { SettingsLoadError } from "@/components/settings/load-error";
import {
  changeUserAction,
  inviteUserAction,
  revokeInvitationAction,
  setRolePermissionAction,
} from "@/services/access/actions";
import { fetchAccess, fetchInvitations, fetchRoles, fetchUsers } from "@/services/access/api";
import { fetchProfile } from "@/services/profile/api";

export const metadata: Metadata = { title: "Paramètres · Accès" };

const quiet = <T,>(promise: Promise<T>, what: string) =>
  promise.catch((error: unknown) => {
    console.error(`[access] ${what} : chargement impossible`, {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  });

export default async function AccessSettingsPage() {
  const access = await quiet(fetchAccess(), "droits");
  const permissions = access?.permissions ?? [];
  const canRead = permissions.includes("users.read");
  const [profile, users, invitations, roles] = await Promise.all([
    quiet(fetchProfile(), "profil"),
    canRead ? quiet(fetchUsers(), "utilisateurs") : null,
    canRead ? quiet(fetchInvitations(), "invitations") : null,
    permissions.includes("roles.read") ? quiet(fetchRoles(), "rôles") : null,
  ]);
  const canManageUsers = permissions.includes("users.manage");
  const timeZone = profile?.preferences.timeZone;

  return (
    <>
      <Card>
        <CardHeader title="Utilisateurs" description="Personnes ayant accès au Command Center." />
        {users && profile ? (
          <UsersSection
            currentUserId={profile.id}
            canManage={canManageUsers}
            initialUsers={users.items}
            actions={{ changeUser: changeUserAction }}
          />
        ) : (
          <SettingsLoadError href="/settings/access" what="Les utilisateurs" />
        )}
      </Card>
      <Card>
        <CardHeader
          title="Invitations"
          description="Un collaborateur invité obtient le rôle choisi en créant son compte avec son adresse. Aucun e-mail n'est envoyé : transmettez-lui l'adresse de connexion."
        />
        {invitations ? (
          <InvitationsSection
            canManage={canManageUsers}
            initialInvitations={invitations.items}
            {...(timeZone ? { timeZone } : {})}
            actions={{ invite: inviteUserAction, revokeInvitation: revokeInvitationAction }}
          />
        ) : (
          <SettingsLoadError href="/settings/access" what="Les invitations" />
        )}
      </Card>
      {roles ? (
        <Card>
          <CardHeader
            title="Rôles et permissions"
            description="Le dirigeant dispose toujours de toutes les permissions."
          />
          <RolesSection
            canManage={permissions.includes("roles.manage")}
            initialMatrix={roles}
            actions={{ setRolePermission: setRolePermissionAction }}
          />
        </Card>
      ) : null}
    </>
  );
}
