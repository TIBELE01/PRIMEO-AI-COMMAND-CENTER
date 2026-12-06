"use client";

import {
  PERMISSION_DEFINITIONS,
  ROLE_LABELS,
  type Invitation,
  type ManagedUser,
  type RoleMatrix,
  type UserChange,
  type UserRoleValue,
} from "@primeo/shared";
import {
  Alert,
  Badge,
  Button,
  CardBody,
  EmptyState,
  Select,
  TextField,
  useToast,
} from "@primeo/ui";
import { useState, useTransition, type FormEvent } from "react";
import type { ActionResult } from "@/services/api/action-result";
import { formatFullDate } from "@/utils/relative-time";

export interface AccessActions {
  changeUser: (id: string, change: UserChange) => Promise<ActionResult<ManagedUser>>;
  invite: (input: {
    email: string;
    role: "administrator" | "observer";
  }) => Promise<ActionResult<Invitation>>;
  revokeInvitation: (id: string) => Promise<ActionResult<unknown>>;
  setRolePermission: (
    role: string,
    code: string,
    granted: boolean,
  ) => Promise<ActionResult<RoleMatrix>>;
}

const INVITATION_STATUS = {
  open: "En attente",
  accepted: "Acceptée",
  revoked: "Révoquée",
  expired: "Expirée",
} as const;

export interface UsersSectionProps {
  currentUserId: string;
  canManage: boolean;
  initialUsers: ManagedUser[];
  actions: Pick<AccessActions, "changeUser">;
}

/** Liste des utilisateurs : rôle et activation modifiables par qui en a le droit. */
export function UsersSection({
  currentUserId,
  canManage,
  initialUsers,
  actions,
}: UsersSectionProps) {
  const { toast } = useToast();
  const [users, setUsers] = useState(initialUsers);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function change(user: ManagedUser, patch: UserChange) {
    setBusy(user.id);
    const result = await actions.changeUser(user.id, patch);
    setBusy(null);
    if (result.ok) {
      setError(null);
      setUsers((current) => current.map((item) => (item.id === user.id ? result.data : item)));
      toast({ title: `${user.fullName} : modification enregistrée`, tone: "success" });
    } else {
      setError(result.message);
    }
  }

  return (
    <CardBody>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <ul className="flex flex-col divide-y divide-line">
        {users.map((user) => {
          const self = user.id === currentUserId;
          const locked = !canManage || self;
          return (
            <li key={user.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium text-ink">
                  {user.fullName} {self ? <Badge tone="brand">Vous</Badge> : null}
                </span>
                <span className="truncate text-xs text-subtle">{user.email}</span>
              </div>
              <div className="flex items-center gap-2">
                {!user.isActive ? <Badge tone="warning">Désactivé</Badge> : null}
                {user.role === "executive" || locked ? (
                  <Badge>{ROLE_LABELS[user.role]}</Badge>
                ) : (
                  <Select
                    label={`Rôle de ${user.fullName}`}
                    value={user.role}
                    disabled={busy === user.id}
                    onChange={(event) =>
                      void change(user, { role: event.target.value as UserRoleValue })
                    }
                  >
                    <option value="administrator">{ROLE_LABELS.administrator}</option>
                    <option value="observer">{ROLE_LABELS.observer}</option>
                  </Select>
                )}
                {!locked ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={busy === user.id}
                    onClick={() => void change(user, { isActive: !user.isActive })}
                  >
                    {user.isActive ? "Désactiver" : "Réactiver"}
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </CardBody>
  );
}

export interface InvitationsSectionProps {
  canManage: boolean;
  initialInvitations: Invitation[];
  timeZone?: string;
  actions: Pick<AccessActions, "invite" | "revokeInvitation">;
}

/** Invitations : un collaborateur invité reçoit son rôle en créant un compte avec son adresse. */
export function InvitationsSection({
  canManage,
  initialInvitations,
  timeZone,
  actions,
}: InvitationsSectionProps) {
  const { toast } = useToast();
  const [invitations, setInvitations] = useState(initialInvitations);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    startTransition(async () => {
      const result = await actions.invite({
        email: String(data.get("email") ?? ""),
        role: String(data.get("role")) as "administrator" | "observer",
      });
      if (result.ok) {
        setError(null);
        setFieldError(null);
        setInvitations((current) => [result.data, ...current]);
        form.reset();
        toast({ title: "Invitation enregistrée", tone: "success" });
      } else {
        setError(result.message);
        setFieldError(result.fieldErrors?.email ?? null);
      }
    });
  }

  async function revoke(id: string) {
    const result = await actions.revokeInvitation(id);
    if (result.ok) {
      setInvitations((current) =>
        current.map((item) => (item.id === id ? { ...item, status: "revoked" } : item)),
      );
      toast({ title: "Invitation révoquée", tone: "success" });
    } else {
      setError(result.message);
    }
  }

  return (
    <CardBody>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {canManage ? (
        <form
          onSubmit={onSubmit}
          noValidate
          className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end"
        >
          <TextField
            label="Adresse e-mail"
            name="email"
            type="email"
            autoComplete="off"
            required
            error={fieldError ?? undefined}
          />
          <Select label="Rôle" name="role" defaultValue="observer">
            <option value="administrator">{ROLE_LABELS.administrator}</option>
            <option value="observer">{ROLE_LABELS.observer}</option>
          </Select>
          <Button type="submit" loading={pending}>
            Inviter
          </Button>
        </form>
      ) : null}
      {invitations.length === 0 ? (
        <EmptyState
          title="Aucune invitation"
          description="Les collaborateurs invités apparaîtront ici."
        />
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {invitations.map((invitation) => (
            <li
              key={invitation.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5"
            >
              <div className="flex flex-col">
                <span className="text-sm text-ink">{invitation.email}</span>
                <span className="text-xs text-subtle">
                  {ROLE_LABELS[invitation.role]} · expire le{" "}
                  {formatFullDate(invitation.expiresAt, timeZone)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={invitation.status === "open" ? "brand" : "neutral"}>
                  {INVITATION_STATUS[invitation.status]}
                </Badge>
                {canManage && invitation.status === "open" ? (
                  <Button variant="secondary" size="sm" onClick={() => void revoke(invitation.id)}>
                    Révoquer
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </CardBody>
  );
}

export interface RolesSectionProps {
  canManage: boolean;
  initialMatrix: RoleMatrix;
  actions: Pick<AccessActions, "setRolePermission">;
}

/** Matrice rôles × permissions. Le rôle dirigeant garde toutes ses permissions (non modifiable). */
export function RolesSection({ canManage, initialMatrix, actions }: RolesSectionProps) {
  const { toast } = useToast();
  const [matrix, setMatrix] = useState(initialMatrix);
  const [error, setError] = useState<string | null>(null);

  async function toggle(role: UserRoleValue, code: string, granted: boolean) {
    const result = await actions.setRolePermission(role, code, granted);
    if (result.ok) {
      setError(null);
      setMatrix(result.data);
      toast({ title: "Permission mise à jour", tone: "success" });
    } else {
      setError(result.message);
    }
  }

  return (
    <CardBody>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Permissions accordées à chaque rôle</caption>
          <thead>
            <tr className="border-b border-line text-xs text-subtle">
              <th scope="col" className="py-2 pr-3 font-medium">
                Permission
              </th>
              {matrix.roles.map((entry) => (
                <th key={entry.role} scope="col" className="px-2 py-2 text-center font-medium">
                  {ROLE_LABELS[entry.role]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERMISSION_DEFINITIONS.map((permission) => (
              <tr key={permission.code} className="border-b border-line last:border-0">
                <th scope="row" className="py-2 pr-3 font-normal text-ink">
                  {permission.label}
                </th>
                {matrix.roles.map((entry) => {
                  const granted = (entry.permissions as string[]).includes(permission.code);
                  const locked = entry.role === "executive" || !canManage;
                  return (
                    <td key={entry.role} className="px-2 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={granted}
                        disabled={locked}
                        aria-label={`${permission.label} — ${ROLE_LABELS[entry.role]}`}
                        onChange={(event) =>
                          void toggle(entry.role, permission.code, event.target.checked)
                        }
                        className="h-4 w-4 accent-[var(--color-brand)]"
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </CardBody>
  );
}
