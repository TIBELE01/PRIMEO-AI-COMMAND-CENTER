// @vitest-environment jsdom
import type { ActiveSession } from "@primeo/shared";
import { parsePreferences } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NotificationsProvider } from "../../../apps/web/src/components/notifications/notifications-provider";
import { PreferencesProvider } from "../../../apps/web/src/components/preferences-provider";
import { DisplayForm } from "../../../apps/web/src/components/settings/display-form";
import { NotificationPreferencesForm } from "../../../apps/web/src/components/settings/notification-preferences-form";
import { PasswordForm } from "../../../apps/web/src/components/settings/password-form";
import { ProfileForm } from "../../../apps/web/src/components/settings/profile-form";
import {
  SessionsPanel,
  describeDevice,
} from "../../../apps/web/src/components/settings/sessions-panel";
import type { ActionResult, PollResult } from "../../../apps/web/src/services/notifications/types";
import { expectNoA11yViolations } from "../ui/a11y";

vi.mock("next/navigation", () => ({ usePathname: () => "/settings/security" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const ok = <T,>(data: T): ActionResult<T> => ({ ok: true, data });
const wrap = (node: ReactNode) => render(<ToastProvider>{node}</ToastProvider>);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("ProfileForm", () => {
  const profile = { email: "pdg@primeo.fr", fullName: "Ada Lovelace", phone: null, jobTitle: null };

  it("envoie les champs nettoyés (vides → null) et confirme", async () => {
    const save = vi.fn().mockResolvedValue(ok({}));
    const user = userEvent.setup();
    wrap(<ProfileForm profile={profile} save={save} />);
    await user.clear(screen.getByLabelText(/nom complet/i));
    await user.type(screen.getByLabelText(/nom complet/i), "  Ada Byron ");
    await user.type(screen.getByLabelText(/fonction/i), "Présidente");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        fullName: "Ada Byron",
        phone: null,
        jobTitle: "Présidente",
      }),
    );
    expect(await screen.findByText("Profil enregistré")).toBeTruthy();
  });

  it("l'e-mail est en lecture seule", () => {
    wrap(<ProfileForm profile={profile} save={vi.fn()} />);
    expect((screen.getByLabelText(/adresse e-mail/i) as HTMLInputElement).readOnly).toBe(true);
  });

  it("affiche l'erreur de l'API, par champ", async () => {
    const save = vi.fn().mockResolvedValue({
      ok: false,
      message: "Certaines informations sont invalides.",
      fieldErrors: { phone: "Numéro de téléphone invalide." },
    });
    const user = userEvent.setup();
    wrap(<ProfileForm profile={profile} save={save} />);
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText("Numéro de téléphone invalide.")).toBeTruthy();
    expect(screen.getByText("Certaines informations sont invalides.")).toBeTruthy();
  });

  it("n'a pas de violation d'accessibilité", async () => {
    const { container } = wrap(<ProfileForm profile={profile} save={vi.fn()} />);
    await expectNoA11yViolations(container);
  });
});

describe("DisplayForm", () => {
  it("enregistre le thème et le fuseau choisis", async () => {
    const save = vi.fn().mockResolvedValue(ok({}));
    const user = userEvent.setup();
    wrap(<DisplayForm preferences={{ theme: "system", timeZone: "Europe/Paris" }} save={save} />);
    await user.selectOptions(screen.getByLabelText("Thème"), "dark");
    await user.selectOptions(screen.getByLabelText("Fuseau horaire"), "America/Montreal");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({ theme: "dark", timeZone: "America/Montreal" }),
    );
  });

  it("conserve un fuseau enregistré absent de la liste proposée", () => {
    wrap(<DisplayForm preferences={{ theme: "light", timeZone: "Asia/Tokyo" }} save={vi.fn()} />);
    expect((screen.getByLabelText("Fuseau horaire") as HTMLSelectElement).value).toBe("Asia/Tokyo");
  });
});

describe("NotificationPreferencesForm", () => {
  const toasts = parsePreferences({}).notifications.toasts;

  it("enregistre immédiatement un interrupteur", async () => {
    const save = vi.fn().mockResolvedValue(ok({}));
    const user = userEvent.setup();
    wrap(<NotificationPreferencesForm toasts={toasts} save={save} />);
    await user.click(screen.getByRole("switch", { name: "Système" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({ notifications: { toasts: { system: false } } }),
    );
    expect(screen.getByRole("switch", { name: "Système" }).getAttribute("aria-checked")).toBe(
      "false",
    );
  });

  it("annule l'interrupteur et prévient si l'enregistrement échoue", async () => {
    const save = vi.fn().mockResolvedValue({ ok: false, message: "Échec d'enregistrement." });
    const user = userEvent.setup();
    wrap(<NotificationPreferencesForm toasts={toasts} save={save} />);
    await user.click(screen.getByRole("switch", { name: "Alerte" }));
    expect(await screen.findByText("Échec d'enregistrement.")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Alerte" }).getAttribute("aria-checked")).toBe(
      "true",
    );
  });
});

describe("PasswordForm", () => {
  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText(/mot de passe actuel/i), "Ancien12345678");
    await user.type(screen.getByLabelText(/nouveau mot de passe/i), "Nouveau12345678");
    await user.type(screen.getByLabelText(/confirmation/i), "Nouveau12345678");
    await user.click(screen.getByRole("button", { name: "Changer le mot de passe" }));
  }

  it("envoie les trois champs, confirme et vide le formulaire", async () => {
    const change = vi.fn().mockResolvedValue(ok(null));
    const user = userEvent.setup();
    wrap(<PasswordForm change={change} />);
    await fill(user);
    await waitFor(() =>
      expect(change).toHaveBeenCalledWith({
        currentPassword: "Ancien12345678",
        password: "Nouveau12345678",
        passwordConfirmation: "Nouveau12345678",
      }),
    );
    expect(await screen.findByText("Mot de passe modifié")).toBeTruthy();
    expect((screen.getByLabelText(/mot de passe actuel/i) as HTMLInputElement).value).toBe("");
  });

  it("signale un mot de passe actuel incorrect sur le champ concerné", async () => {
    const change = vi.fn().mockResolvedValue({
      ok: false,
      message: "Le mot de passe actuel est incorrect.",
      fieldErrors: { currentPassword: "Mot de passe incorrect." },
    });
    const user = userEvent.setup();
    wrap(<PasswordForm change={change} />);
    await fill(user);
    expect(await screen.findByText("Mot de passe incorrect.")).toBeTruthy();
  });
});

describe("SessionsPanel", () => {
  const sessions: ActiveSession[] = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      createdAt: "2026-12-03T08:00:00+00:00",
      lastSeenAt: "2026-12-03T09:00:00+00:00",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Firefox/130.0",
      ip: "203.0.113.7",
      current: true,
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      createdAt: "2026-12-02T08:00:00+00:00",
      lastSeenAt: "2026-12-02T09:00:00+00:00",
      userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36",
      ip: null,
      current: false,
    },
  ];

  it("identifie la session en cours, qui n'a pas de bouton de fermeture", () => {
    wrap(<SessionsPanel initialSessions={sessions} revoke={vi.fn()} revokeOthers={vi.fn()} />);
    expect(screen.getByText("Cette session")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Fermer" })).toHaveLength(1);
    expect(screen.getByText("Firefox sur macOS")).toBeTruthy();
    expect(screen.getByText("Chrome sur Windows")).toBeTruthy();
  });

  it("ferme une session puis la retire de la liste", async () => {
    const revoke = vi.fn().mockResolvedValue(ok({ revoked: 1 }));
    const user = userEvent.setup();
    wrap(<SessionsPanel initialSessions={sessions} revoke={revoke} revokeOthers={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith(sessions[1]!.id));
    await waitFor(() => expect(screen.queryByText("Chrome sur Windows")).toBeNull());
  });

  it("ferme toutes les autres sessions", async () => {
    const revokeOthers = vi.fn().mockResolvedValue(ok({ revoked: 1 }));
    const user = userEvent.setup();
    wrap(<SessionsPanel initialSessions={sessions} revoke={vi.fn()} revokeOthers={revokeOthers} />);
    await user.click(screen.getByRole("button", { name: "Fermer toutes les autres sessions" }));
    await waitFor(() => expect(revokeOthers).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Chrome sur Windows")).toBeNull());
  });

  it("garde la session et affiche l'erreur si la fermeture échoue", async () => {
    const revoke = vi
      .fn()
      .mockResolvedValue({ ok: false, message: "Impossible de fermer cette session." });
    const user = userEvent.setup();
    wrap(<SessionsPanel initialSessions={sessions} revoke={revoke} revokeOthers={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    expect(await screen.findByText("Impossible de fermer cette session.")).toBeTruthy();
    expect(screen.getByText("Chrome sur Windows")).toBeTruthy();
  });

  it("describeDevice reste prudent sans User-Agent", () => {
    expect(describeDevice(null)).toBe("Appareil inconnu");
  });

  it("n'a pas de violation d'accessibilité", async () => {
    const { container } = wrap(
      <SessionsPanel initialSessions={sessions} revoke={vi.fn()} revokeOthers={vi.fn()} />,
    );
    await expectNoA11yViolations(container);
  });
});

describe("préférences de bulles dans le sondage des notifications", () => {
  const item = (
    id: string,
    type: PollResult["latest"][number]["type"],
    severity: PollResult["latest"][number]["severity"],
  ) => ({
    id,
    type,
    severity,
    title: `Titre ${id}`,
    body: null,
  });

  it("n'affiche pas la bulle d'un type désactivé, mais affiche toujours les alertes critiques", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const poll = vi
      .fn()
      .mockResolvedValueOnce(ok<PollResult>({ unreadCount: 0, latest: [] }))
      .mockResolvedValue(
        ok<PollResult>({
          unreadCount: 3,
          latest: [
            item("a", "system", "info"),
            item("b", "system", "critical"),
            item("c", "alert", "info"),
          ],
        }),
      );
    render(
      <ToastProvider>
        <NotificationsProvider
          initialUnreadCount={0}
          poll={poll}
          intervalMs={1000}
          toastPreferences={{ system: false }}
        >
          <p>contenu</p>
        </NotificationsProvider>
      </ToastProvider>,
    );
    await waitFor(() => expect(poll).toHaveBeenCalledTimes(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(await screen.findByText("Titre b")).toBeTruthy(); // critique : toujours montrée
    expect(screen.getByText("Titre c")).toBeTruthy(); // type actif
    expect(screen.queryByText("Titre a")).toBeNull(); // type désactivé
  });
});

describe("PreferencesProvider", () => {
  it("applique le thème choisi sur la page et le mémorise dans un cookie", () => {
    render(
      <PreferencesProvider preferences={parsePreferences({ theme: "dark" })}>
        <p>x</p>
      </PreferencesProvider>,
    );
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.cookie).toContain("primeo-theme=dark");
  });

  it("« suivre l'appareil » retire tout thème forcé", () => {
    document.documentElement.setAttribute("data-theme", "dark");
    render(
      <PreferencesProvider preferences={parsePreferences({ theme: "system" })}>
        <p>x</p>
      </PreferencesProvider>,
    );
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });
});
