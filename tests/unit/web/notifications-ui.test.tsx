// @vitest-environment jsdom
import type { Notification } from "@primeo/shared";
import { ToastProvider } from "@primeo/ui";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationBell } from "../../../apps/web/src/components/notifications/notification-bell";
import { NotificationList } from "../../../apps/web/src/components/notifications/notification-list";
import {
  NotificationsProvider,
  useNotificationsState,
} from "../../../apps/web/src/components/notifications/notifications-provider";
import { UnreadBadge } from "../../../apps/web/src/components/notifications/unread-badge";
import type {
  ActionResult,
  NotificationActions,
  PollResult,
} from "../../../apps/web/src/services/notifications/types";
import { expectNoA11yViolations } from "../ui/a11y";

vi.mock("next/navigation", () => ({ usePathname: () => "/missions" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const ok = <T,>(data: T): ActionResult<T> => ({ ok: true, data });
const poll = (unreadCount: number, latest: PollResult["latest"] = []) =>
  ok<PollResult>({ unreadCount, latest });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("NotificationsProvider : compteur et sondage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  function Probe() {
    const { unreadCount } = useNotificationsState();
    return <p data-testid="count">{String(unreadCount)}</p>;
  }

  function mount(pollFn: () => Promise<ActionResult<PollResult>>, initial: number | null = 2) {
    return render(
      <ToastProvider>
        <NotificationsProvider initialUnreadCount={initial} poll={pollFn} intervalMs={1000}>
          <Probe />
          <NotificationBell />
          <UnreadBadge />
        </NotificationsProvider>
      </ToastProvider>,
    );
  }

  it("affiche le compteur initial, puis le met à jour à chaque sondage", async () => {
    const pollFn = vi.fn().mockResolvedValueOnce(poll(2)).mockResolvedValue(poll(5));
    mount(pollFn);
    expect(screen.getByTestId("count").textContent).toBe("2");
    await waitFor(() => expect(pollFn).toHaveBeenCalledTimes(1));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByTestId("count").textContent).toBe("5");
    expect(screen.getByRole("link", { name: "Notifications, 5 non lues" })).toBeTruthy();
  });

  it("n'affiche pas de toast pour les notifications présentes au chargement, mais pour les nouvelles", async () => {
    const existing = {
      id: "a",
      type: "alert" as const,
      severity: "warning" as const,
      title: "Déjà là",
      body: null,
    };
    const fresh = {
      id: "b",
      type: "approval_required" as const,
      severity: "warning" as const,
      title: "Nouvelle validation",
      body: "À traiter",
    };
    const pollFn = vi
      .fn()
      .mockResolvedValueOnce(poll(1, [existing]))
      .mockResolvedValue(poll(2, [fresh, existing]));
    mount(pollFn, 1);
    await waitFor(() => expect(pollFn).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("status")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const toast = await screen.findByRole("status");
    expect(toast.textContent).toContain("Nouvelle validation");
    expect(toast.textContent).toContain("À traiter");

    // La même notification ne déclenche pas un second toast.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("une alerte critique est annoncée comme alerte et reste affichée", async () => {
    const critical = {
      id: "c",
      type: "alert" as const,
      severity: "critical" as const,
      title: "Panne détectée",
      body: null,
    };
    const pollFn = vi
      .fn()
      .mockResolvedValueOnce(poll(0))
      .mockResolvedValue(poll(1, [critical]));
    mount(pollFn, 0);
    await waitFor(() => expect(pollFn).toHaveBeenCalledTimes(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(await screen.findByRole("alert")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByRole("alert").textContent).toContain("Panne détectée");
  });

  it("conserve le dernier compteur et espace les essais quand le sondage échoue", async () => {
    const pollFn = vi.fn().mockResolvedValue({ ok: false, message: "API injoignable" });
    mount(pollFn, 3);
    await waitFor(() => expect(pollFn).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("count").textContent).toBe("3");
    expect(console.warn).toHaveBeenCalledWith("[notifications] sondage en échec", {
      consecutiveFailures: 1,
    });

    // Délai doublé après un échec : rien à 1 s, un nouvel essai à 2 s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(pollFn).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(pollFn).toHaveBeenCalledTimes(2);
  });

  it("traite une exception du sondage comme un échec, sans casser la page", async () => {
    const pollFn = vi.fn().mockRejectedValue(new Error("réseau coupé"));
    mount(pollFn, 4);
    await waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(screen.getByTestId("count").textContent).toBe("4");
  });

  it("cesse de sonder quand le composant est retiré", async () => {
    const pollFn = vi.fn().mockResolvedValue(poll(1));
    const { unmount } = mount(pollFn);
    await waitFor(() => expect(pollFn).toHaveBeenCalledTimes(1));
    unmount();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(pollFn).toHaveBeenCalledTimes(1);
  });

  it("masque la pastille à zéro et plafonne l'affichage à 99+", async () => {
    const { unmount } = mount(vi.fn().mockResolvedValue(poll(0)), 0);
    expect(screen.queryByTestId("unread-badge")).toBeNull();
    expect(screen.getByRole("link", { name: "Notifications" })).toBeTruthy();
    unmount();
    mount(vi.fn().mockResolvedValue(poll(250)), 250);
    expect(screen.getAllByTestId("unread-badge")[0]!.textContent).toBe("99+");
  });

  it("la cloche ne présente aucune violation d'accessibilité", async () => {
    const { container } = mount(vi.fn().mockResolvedValue(poll(3)), 3);
    await expectNoA11yViolations(container);
  });
});

function item(id: string, overrides: Partial<Notification> = {}): Notification {
  return {
    id,
    type: "approval_required",
    severity: "warning",
    title: `Notification ${id}`,
    body: "Détail de la notification",
    linkPath: "/approvals",
    entityType: null,
    entityId: null,
    readAt: null,
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    ...overrides,
  };
}

describe("NotificationList", () => {
  function Count() {
    return <p data-testid="count">{String(useNotificationsState().unreadCount)}</p>;
  }

  function mount(
    items: Notification[],
    actions: Partial<NotificationActions> = {},
    nextCursor: string | null = null,
    unread = items.filter((entry) => entry.readAt === null).length,
  ) {
    const props = {
      load: vi.fn().mockResolvedValue(ok({ items: [], nextCursor: null, unreadCount: 0 })),
      markRead: vi.fn().mockResolvedValue(ok({ updated: 1, unreadCount: Math.max(0, unread - 1) })),
      markUnread: vi.fn().mockResolvedValue(ok({ updated: 1, unreadCount: unread + 1 })),
      markAllRead: vi.fn().mockResolvedValue(ok({ updated: unread, unreadCount: 0 })),
      ...actions,
    };
    const view = render(
      <ToastProvider>
        <NotificationsProvider
          initialUnreadCount={unread}
          poll={async () => poll(unread)}
          intervalMs={3_600_000}
        >
          <Count />
          <NotificationList
            initialItems={items}
            initialNextCursor={nextCursor}
            filter="all"
            {...props}
          />
        </NotificationsProvider>
      </ToastProvider>,
    );
    return { ...view, props };
  }

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it("affiche titre, type, détail, date relative et lien, et signale les non lues", () => {
    mount([item("1"), item("2", { readAt: new Date().toISOString(), title: "Déjà lue" })]);
    expect(screen.getByText("Notification 1")).toBeTruthy();
    expect(screen.getAllByText("Validation requise").length).toBeGreaterThan(0);
    expect(screen.getAllByText("il y a 5 minutes")).toHaveLength(2);
    expect(screen.getAllByText("Non lue.")).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: /Ouvrir/ })[0]!.getAttribute("href")).toBe(
      "/approvals",
    );
  });

  it("marque une notification lue tout de suite et met à jour le compteur", async () => {
    const user = userEvent.setup();
    const { props } = mount([item("1"), item("2")]);
    expect(screen.getByTestId("count").textContent).toBe("2");
    await user.click(screen.getByRole("button", { name: "Marquer « Notification 1 » comme lue" }));
    expect(props.markRead).toHaveBeenCalledWith(["1"]);
    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("1"));
    expect(
      screen.getByRole("button", { name: "Marquer « Notification 1 » comme non lue" }),
    ).toBeTruthy();
  });

  it("annule le changement et prévient l'utilisateur si l'action échoue", async () => {
    const user = userEvent.setup();
    const { props } = mount([item("1")], {
      markRead: vi.fn().mockResolvedValue({
        ok: false,
        message: "Impossible de mettre à jour les notifications.",
      }),
    });
    await user.click(screen.getByRole("button", { name: "Marquer « Notification 1 » comme lue" }));
    expect(props.markRead).toHaveBeenCalled();
    // Retour à l'état initial et message d'erreur annoncé.
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("Impossible de mettre à jour"),
    );
    expect(screen.getByTestId("count").textContent).toBe("1");
    expect(
      screen.getByRole("button", { name: "Marquer « Notification 1 » comme lue" }),
    ).toBeTruthy();
  });

  it("remet une notification en non lue", async () => {
    const user = userEvent.setup();
    const { props } = mount([item("1", { readAt: new Date().toISOString() })]);
    await user.click(
      screen.getByRole("button", { name: "Marquer « Notification 1 » comme non lue" }),
    );
    expect(props.markUnread).toHaveBeenCalledWith(["1"]);
    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("1"));
  });

  it("marque tout comme lu et confirme par un toast", async () => {
    const user = userEvent.setup();
    const { props } = mount([item("1"), item("2"), item("3")]);
    await user.click(screen.getByRole("button", { name: "Tout marquer comme lu" }));
    expect(props.markAllRead).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("0"));
    expect(screen.queryAllByText("Non lue.")).toHaveLength(0);
    expect(screen.getByText("Tout est lu")).toBeTruthy();
  });

  it("restaure l'état précédent si « tout marquer comme lu » échoue", async () => {
    const user = userEvent.setup();
    mount([item("1"), item("2")], {
      markAllRead: vi.fn().mockResolvedValue({ ok: false, message: "Panne." }),
    });
    await user.click(screen.getByRole("button", { name: "Tout marquer comme lu" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Panne."));
    expect(screen.getByTestId("count").textContent).toBe("2");
    expect(screen.getAllByText("Non lue.")).toHaveLength(2);
  });

  it("charge la page suivante sans doublon", async () => {
    const user = userEvent.setup();
    const load = vi
      .fn()
      .mockResolvedValue(ok({ items: [item("2"), item("3")], nextCursor: null, unreadCount: 3 }));
    mount([item("1"), item("2")], { load }, "curseur-1", 3);
    await user.click(screen.getByRole("button", { name: "Charger plus" }));
    expect(load).toHaveBeenCalledWith({ filter: "all", cursor: "curseur-1" });
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(3));
    expect(screen.queryByRole("button", { name: "Charger plus" })).toBeNull();
  });

  it("affiche un état vide explicite", () => {
    mount([], {}, null, 0);
    expect(screen.getByRole("heading", { name: "Aucune notification" })).toBeTruthy();
  });

  it("ne présente aucune violation d'accessibilité", async () => {
    const { container } = mount([
      item("1"),
      item("2", { readAt: new Date().toISOString(), severity: "critical", type: "alert" }),
    ]);
    await expectNoA11yViolations(container);
  });
});
