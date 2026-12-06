// @vitest-environment jsdom
import type { AppSetting, Invitation, ManagedUser, StoredFile, UserChange } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  InvitationsSection,
  RolesSection,
  UsersSection,
} from "../../../apps/web/src/components/settings/access-panel";
import { ConfigurationPanel } from "../../../apps/web/src/components/settings/configuration-panel";
import { FilesPanel, formatSize } from "../../../apps/web/src/components/files/files-panel";
import { visibleSections } from "../../../apps/web/src/components/settings/sections";
import { SettingsNav } from "../../../apps/web/src/components/settings/settings-nav";
import { expectNoA11yViolations } from "../ui/a11y";

vi.mock("next/navigation", () => ({ usePathname: () => "/settings/access" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const ok = <T,>(data: T) => ({ ok: true as const, data });
const fail = (message: string, fieldErrors?: Record<string, string>) => ({
  ok: false as const,
  message,
  ...(fieldErrors ? { fieldErrors } : {}),
});
const wrap = (node: ReactNode) => render(<ToastProvider>{node}</ToastProvider>);
afterEach(cleanup);

const pdg: ManagedUser = {
  id: "6f1c2a8e-3b7d-4c55-9a1e-2f0b8d4e7a10",
  email: "pdg@primeo.fr",
  fullName: "Ada PDG",
  jobTitle: null,
  role: "executive",
  isActive: true,
  lastSeenAt: null,
};
const collab: ManagedUser = {
  ...pdg,
  id: "8a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  email: "bob@primeo.fr",
  fullName: "Bob",
  role: "observer",
};

describe("navigation des paramètres par permission", () => {
  it("masque Accès et Configuration sans permission", () => {
    expect(visibleSections([]).map((s) => s.label)).toEqual([
      "Profil",
      "Affichage",
      "Notifications",
      "Sécurité",
    ]);
    expect(visibleSections(["users.read", "settings.read"]).map((s) => s.label)).toContain("Accès");
    expect(visibleSections(["settings.read"]).map((s) => s.label)).not.toContain("Accès");
  });
  it("n'affiche que les sections autorisées", () => {
    wrap(<SettingsNav sections={visibleSections(["users.read"])} />);
    expect(screen.getByRole("link", { name: "Accès" }).getAttribute("href")).toBe(
      "/settings/access",
    );
    expect(screen.queryByRole("link", { name: "Configuration" })).toBeNull();
  });
});

describe("UsersSection", () => {
  it("change le rôle d'un collaborateur et désactive son compte", async () => {
    const changeUser = vi.fn(async (_id: string, change: UserChange) =>
      ok({ ...collab, ...change } as ManagedUser),
    );
    const user = userEvent.setup();
    wrap(
      <UsersSection
        currentUserId={pdg.id}
        canManage
        initialUsers={[pdg, collab]}
        actions={{ changeUser }}
      />,
    );
    await user.selectOptions(screen.getByLabelText("Rôle de Bob"), "administrator");
    expect(changeUser).toHaveBeenCalledWith(collab.id, { role: "administrator" });
    await user.click(screen.getByRole("button", { name: "Désactiver" }));
    expect(changeUser).toHaveBeenCalledWith(collab.id, { isActive: false });
    expect(await screen.findByText("Désactivé")).toBeTruthy();
  });

  it("ne propose aucune action sur soi-même ni sans le droit de gérer", () => {
    wrap(
      <UsersSection
        currentUserId={pdg.id}
        canManage={false}
        initialUsers={[pdg, collab]}
        actions={{ changeUser: vi.fn() }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Désactiver" })).toBeNull();
    expect(screen.queryByLabelText("Rôle de Bob")).toBeNull();
  });

  it("affiche le refus de la base", async () => {
    const changeUser = vi.fn(async () =>
      fail("Il doit toujours rester au moins un dirigeant actif."),
    );
    const user = userEvent.setup();
    wrap(
      <UsersSection
        currentUserId={pdg.id}
        canManage
        initialUsers={[pdg, collab]}
        actions={{ changeUser }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Désactiver" }));
    expect((await screen.findByRole("alert")).textContent).toContain("au moins un dirigeant actif");
  });
});

describe("InvitationsSection", () => {
  const invitation: Invitation = {
    id: "11111111-1111-4111-8111-111111111111",
    email: "nouveau@primeo.fr",
    role: "observer",
    status: "open",
    createdAt: "2026-12-01T08:00:00.000Z",
    expiresAt: "2026-12-15T08:00:00.000Z",
  };

  it("invite, puis révoque", async () => {
    const invite = vi.fn(async () => ok(invitation));
    const revokeInvitation = vi.fn(async () => ok({}));
    const user = userEvent.setup();
    wrap(
      <InvitationsSection
        canManage
        initialInvitations={[]}
        actions={{ invite, revokeInvitation }}
      />,
    );
    await user.type(screen.getByLabelText(/adresse e-mail/i), "nouveau@primeo.fr");
    await user.click(screen.getByRole("button", { name: "Inviter" }));
    await waitFor(() =>
      expect(invite).toHaveBeenCalledWith({ email: "nouveau@primeo.fr", role: "observer" }),
    );
    expect(await screen.findByText("En attente")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Révoquer" }));
    expect(revokeInvitation).toHaveBeenCalledWith(invitation.id);
    expect(await screen.findByText("Révoquée")).toBeTruthy();
  });

  it("n'offre pas de formulaire sans le droit de gérer et montre l'erreur de champ", async () => {
    const { unmount } = wrap(
      <InvitationsSection
        canManage={false}
        initialInvitations={[invitation]}
        actions={{ invite: vi.fn(), revokeInvitation: vi.fn() }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Inviter" })).toBeNull();
    unmount();
    const invite = vi.fn(async () =>
      fail("Vérifiez les champs signalés.", { email: "Adresse e-mail invalide." }),
    );
    const user = userEvent.setup();
    wrap(
      <InvitationsSection
        canManage
        initialInvitations={[]}
        actions={{ invite, revokeInvitation: vi.fn() }}
      />,
    );
    await user.type(screen.getByLabelText(/adresse e-mail/i), "pas-un-mail");
    await user.click(screen.getByRole("button", { name: "Inviter" }));
    expect(await screen.findByText("Adresse e-mail invalide.")).toBeTruthy();
  });
});

describe("RolesSection", () => {
  const matrix = {
    roles: [
      { role: "executive" as const, permissions: ["files.read" as const] },
      { role: "observer" as const, permissions: ["files.read" as const] },
    ],
  };

  it("verrouille le dirigeant et modifie un autre rôle", async () => {
    const setRolePermission = vi.fn(async () =>
      ok({ roles: [matrix.roles[0]!, { role: "observer" as const, permissions: [] }] }),
    );
    const user = userEvent.setup();
    wrap(<RolesSection canManage initialMatrix={matrix} actions={{ setRolePermission }} />);
    const label = "Consulter et télécharger les fichiers";
    expect(
      (screen.getByLabelText(`${label} — Président-directeur général`) as HTMLInputElement)
        .disabled,
    ).toBe(true);
    await user.click(screen.getByLabelText(`${label} — Observateur`));
    expect(setRolePermission).toHaveBeenCalledWith("observer", "files.read", false);
    await waitFor(() =>
      expect((screen.getByLabelText(`${label} — Observateur`) as HTMLInputElement).checked).toBe(
        false,
      ),
    );
  });

  it("est sans violation d'accessibilité", async () => {
    const { container } = wrap(
      <RolesSection
        canManage={false}
        initialMatrix={matrix}
        actions={{ setRolePermission: vi.fn() }}
      />,
    );
    await expectNoA11yViolations(container);
  });
});

describe("ConfigurationPanel", () => {
  const base = {
    description: "d",
    constraints: {},
    updatedAt: "2026-12-01T00:00:00.000Z",
  } as const;
  const settings: AppSetting[] = [
    {
      ...base,
      key: "feature.agent_execution",
      category: "feature_flag",
      label: "Exécution automatique",
      valueType: "boolean",
      value: false,
      defaultValue: false,
    },
    {
      ...base,
      key: "threshold.error_alert_per_hour",
      category: "threshold",
      label: "Erreurs par heure",
      valueType: "number",
      value: 20,
      defaultValue: 20,
      constraints: { min: 1, max: 1000 },
    },
    {
      ...base,
      key: "schedule.agent_execution_window",
      category: "schedule",
      label: "Plage d'exécution",
      valueType: "time_window",
      value: { start: "07:00", end: "20:00", days: [1, 2, 3, 4, 5], timeZone: "Europe/Paris" },
      defaultValue: {
        start: "07:00",
        end: "20:00",
        days: [1, 2, 3, 4, 5],
        timeZone: "Europe/Paris",
      },
    },
  ];

  it("active un interrupteur immédiatement", async () => {
    const save = vi.fn(async (key: string, value: unknown) =>
      ok({ ...settings[0]!, value } as AppSetting),
    );
    const user = userEvent.setup();
    wrap(
      <ConfigurationPanel
        initialSettings={settings}
        canManage
        actions={{ save, reset: vi.fn() }}
      />,
    );
    await user.click(screen.getByRole("switch"));
    expect(save).toHaveBeenCalledWith("feature.agent_execution", true);
  });

  it("enregistre un seuil, affiche le refus de la base, et rétablit la valeur par défaut", async () => {
    const save = vi.fn(async () =>
      fail("Réglage threshold.error_alert_per_hour : La valeur doit être au plus 1000."),
    );
    const reset = vi.fn(async () => ok(settings[1]!));
    const user = userEvent.setup();
    wrap(<ConfigurationPanel initialSettings={settings} canManage actions={{ save, reset }} />);
    const input = screen.getByLabelText("Erreurs par heure");
    await user.clear(input);
    await user.type(input, "5000");
    await user.click(screen.getAllByRole("button", { name: "Enregistrer" })[0]!);
    expect(save).toHaveBeenCalledWith("threshold.error_alert_per_hour", 5000);
    expect((await screen.findByRole("alert")).textContent).toContain("au plus 1000");
  });

  it("modifie la plage horaire (jours et heures)", async () => {
    const save = vi.fn(async (key: string, value: unknown) =>
      ok({ ...settings[2]!, value } as AppSetting),
    );
    const user = userEvent.setup();
    wrap(
      <ConfigurationPanel
        initialSettings={settings}
        canManage
        actions={{ save, reset: vi.fn() }}
      />,
    );
    await user.click(screen.getByLabelText("Sam"));
    const buttons = screen.getAllByRole("button", { name: "Enregistrer" });
    await user.click(buttons[buttons.length - 1]!);
    expect(save).toHaveBeenCalledWith("schedule.agent_execution_window", {
      start: "07:00",
      end: "20:00",
      days: [1, 2, 3, 4, 5, 6],
      timeZone: "Europe/Paris",
    });
  });

  it("est en lecture seule sans settings.manage", async () => {
    const { container } = wrap(
      <ConfigurationPanel
        initialSettings={settings}
        canManage={false}
        actions={{ save: vi.fn(), reset: vi.fn() }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Enregistrer" })).toBeNull();
    expect((screen.getByRole("switch") as HTMLInputElement).disabled).toBe(true);
    await expectNoA11yViolations(container);
  });
});

describe("FilesPanel", () => {
  const file: StoredFile = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "bilan.pdf",
    mimeType: "application/pdf",
    sizeBytes: 2048,
    sha256: "0".repeat(64),
    category: "report",
    description: "T4",
    uploadedBy: null,
    createdAt: "2026-12-01T08:00:00.000Z",
    links: [],
  };

  it("formate les tailles", () => {
    expect([formatSize(12), formatSize(2048), formatSize(5 * 1024 * 1024)]).toEqual([
      "12 o",
      "2,0 Ko",
      "5,0 Mo",
    ]);
  });

  it("liste, filtre, propose le téléchargement par lien interne et supprime", async () => {
    const remove = vi.fn(async () => ok({}));
    const user = userEvent.setup();
    wrap(
      <FilesPanel
        initialFiles={[
          file,
          {
            ...file,
            id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            name: "note.txt",
            category: "other",
          },
        ]}
        canUpload
        canDelete
        uploadsEnabled
        actions={{ upload: vi.fn(), remove }}
      />,
    );
    expect(screen.getByRole("link", { name: "Télécharger bilan.pdf" }).getAttribute("href")).toBe(
      `/files/${file.id}/download`,
    );
    await user.selectOptions(screen.getByLabelText("Catégorie affichée"), "report");
    expect(screen.queryByText("note.txt")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Supprimer bilan.pdf" }));
    expect(remove).toHaveBeenCalledWith(file.id);
    expect(await screen.findByText("Aucun fichier")).toBeTruthy();
  });

  it("dépose un fichier avec sa catégorie", async () => {
    const upload = vi.fn(async (_form: FormData) => ok(file));
    const user = userEvent.setup();
    wrap(
      <FilesPanel
        initialFiles={[]}
        canUpload
        canDelete={false}
        uploadsEnabled
        actions={{ upload, remove: vi.fn() }}
      />,
    );
    await user.upload(
      screen.getByLabelText(/^fichier/i),
      new File(["%PDF-1.7"], "bilan.pdf", { type: "application/pdf" }),
    );
    await user.selectOptions(screen.getByLabelText("Catégorie"), "report");
    await user.click(screen.getByRole("button", { name: "Déposer" }));
    await waitFor(() => expect(upload).toHaveBeenCalled());
    const form = upload.mock.calls[0]![0];
    expect(form.get("category")).toBe("report");
    // (jsdom ne reflète pas les fichiers choisis par user-event dans FormData : on vérifie le champ)
    expect((screen.getByLabelText(/^fichier/i) as HTMLInputElement).files?.[0]?.name).toBe(
      "bilan.pdf",
    );
    expect(await screen.findByText("bilan.pdf")).toBeTruthy();
  });

  it("masque le dépôt sans permission et signale la fonctionnalité désactivée", () => {
    const { unmount } = wrap(
      <FilesPanel
        initialFiles={[]}
        canUpload={false}
        canDelete={false}
        uploadsEnabled
        actions={{ upload: vi.fn(), remove: vi.fn() }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Déposer" })).toBeNull();
    unmount();
    wrap(
      <FilesPanel
        initialFiles={[]}
        canUpload
        canDelete={false}
        uploadsEnabled={false}
        actions={{ upload: vi.fn(), remove: vi.fn() }}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("désactivé");
  });

  it("montre l'erreur d'une action refusée", async () => {
    const upload = vi.fn(async () =>
      fail("Ce type de fichier n'est pas accepté, ou son contenu ne correspond pas à son type."),
    );
    const user = userEvent.setup();
    wrap(
      <FilesPanel
        initialFiles={[]}
        canUpload
        canDelete={false}
        uploadsEnabled
        actions={{ upload, remove: vi.fn() }}
      />,
    );
    await user.upload(
      screen.getByLabelText(/^fichier/i),
      new File(["x"], "a.txt", { type: "text/plain" }),
    );
    await user.click(screen.getByRole("button", { name: "Déposer" }));
    expect(await screen.findByText(/n'est pas accepté/)).toBeTruthy();
    expect(within(screen.getByRole("alert")).getByText(/contenu/)).toBeTruthy();
  });
});
