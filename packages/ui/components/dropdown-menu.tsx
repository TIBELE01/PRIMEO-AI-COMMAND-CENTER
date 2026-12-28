"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ElementType,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { cx } from "../utilities";

export interface MenuTriggerProps {
  ref: Ref<HTMLButtonElement>;
  id: string;
  type: "button";
  "aria-haspopup": "menu";
  "aria-expanded": boolean;
  "aria-controls": string;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

const MenuContext = createContext<{ close: () => void } | null>(null);

/**
 * Menu déroulant accessible (motif WAI-ARIA « menu button ») : ouverture au clic ou aux flèches,
 * navigation par flèches, Début, Fin, Échap (retour du focus au déclencheur), clic extérieur.
 * Le menu reste dans le DOM (masqué) quand il est fermé : un bouton d'envoi de formulaire placé
 * dedans fonctionne donc même si le menu se referme au clic.
 */
export function DropdownMenu({
  label,
  trigger,
  align = "end",
  menuClassName,
  children,
}: {
  /** Libellé du menu, annoncé par les lecteurs d'écran. */
  label: string;
  trigger: (props: MenuTriggerProps) => ReactNode;
  align?: "start" | "end";
  /** Largeur ou position complémentaire du panneau (défaut : w-64). */
  menuClassName?: string;
  children: ReactNode;
}) {
  const baseId = useId();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const items = useCallback(
    () =>
      Array.from(
        menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [],
      ),
    [],
  );

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  // À l'ouverture : focus sur le premier élément.
  useEffect(() => {
    if (open) items()[0]?.focus();
  }, [open, items]);

  // Clic ou focus en dehors : fermeture.
  useEffect(() => {
    if (!open) return;
    function onOutside(event: Event) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("focusin", onOutside);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("focusin", onOutside);
    };
  }, [open]);

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const move = (target: HTMLElement | undefined) => {
      event.preventDefault();
      target?.focus();
    };
    if (event.key === "ArrowDown") move(list[(index + 1) % list.length]);
    else if (event.key === "ArrowUp") move(list[(index - 1 + list.length) % list.length]);
    else if (event.key === "Home") move(list[0]);
    else if (event.key === "End") move(list.at(-1));
    else if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "Tab") close();
  }

  return (
    <MenuContext.Provider value={{ close: () => close() }}>
      <div ref={rootRef} className="relative">
        {trigger({
          ref: triggerRef,
          id: `${baseId}-trigger`,
          type: "button",
          "aria-haspopup": "menu",
          "aria-expanded": open,
          "aria-controls": `${baseId}-menu`,
          onClick: () => setOpen((value) => !value),
          onKeyDown: (event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
            }
          },
        })}
        <div
          ref={menuRef}
          id={`${baseId}-menu`}
          role="menu"
          aria-label={label}
          hidden={!open}
          onKeyDown={onMenuKeyDown}
          className={cx(
            "absolute z-40 mt-2 rounded-2xl border border-line bg-surface p-1.5 shadow-lg",
            menuClassName ?? "w-64",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {children}
        </div>
      </div>
    </MenuContext.Provider>
  );
}

const itemClasses =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm text-ink outline-none transition " +
  "hover:bg-surface-muted focus:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50";

/** Élément d'action. Se referme après le clic. */
export function MenuItem({
  tone = "default",
  onClick,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "default" | "danger" }) {
  const menu = useContext(MenuContext);
  return (
    <button
      {...props}
      type={props.type ?? "button"}
      role="menuitem"
      tabIndex={-1}
      onClick={(event) => {
        onClick?.(event);
        menu?.close();
      }}
      className={cx(itemClasses, tone === "danger" && "text-danger-ink", className)}
    >
      {children}
    </button>
  );
}

/** Élément de navigation. `linkComponent` permet d'utiliser le lien du routeur (ex. `next/link`). */
export function MenuLink({
  href,
  linkComponent,
  children,
  className,
}: {
  href: string;
  linkComponent?: ElementType;
  children: ReactNode;
  className?: string;
}) {
  const menu = useContext(MenuContext);
  const Component = linkComponent ?? "a";
  return (
    <Component
      href={href}
      role="menuitem"
      tabIndex={-1}
      onClick={() => menu?.close()}
      className={cx(itemClasses, className)}
    >
      {children}
    </Component>
  );
}

/** En-tête non interactif d'un menu (ex. identité de l'utilisateur). */
export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div role="presentation" className="px-3 py-2">
      {children}
    </div>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="my-1.5 h-px bg-line" />;
}
