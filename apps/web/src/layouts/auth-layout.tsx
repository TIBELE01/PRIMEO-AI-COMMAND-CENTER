import type { ReactNode } from "react";
import { BrandMark } from "@/components/brand-mark";

/**
 * Gabarit des pages d'authentification : panneau de marque bleu nuit flottant (grand écran) et
 * formulaire sur carte claire. Sur mobile, seul le formulaire s'affiche, logo en tête.
 */
export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-4 lg:p-4">
      <aside className="relative hidden overflow-hidden rounded-[2.25rem] bg-[linear-gradient(155deg,#06142f_0%,#0a2454_48%,#0f3a9c_100%)] text-white shadow-sidebar ring-1 ring-white/10 lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              "linear-gradient(rgb(255 255 255) 1px, transparent 1px), linear-gradient(90deg, rgb(255 255 255) 1px, transparent 1px)",
            backgroundSize: "44px 44px",
            maskImage: "radial-gradient(75% 85% at 80% 20%, black, transparent)",
            WebkitMaskImage: "radial-gradient(75% 85% at 80% 20%, black, transparent)",
          }}
        />
        <span
          aria-hidden
          className="pointer-events-none absolute -top-24 right-1/4 h-72 w-72 rounded-full bg-[#2f7bff]/45 blur-3xl"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-accent/25 blur-3xl"
        />
        <svg
          aria-hidden
          viewBox="0 0 480 480"
          className="pointer-events-none absolute -right-32 -bottom-24 h-[32rem] w-[32rem] opacity-80"
        >
          <circle cx="240" cy="240" r="228" fill="none" stroke="white" strokeOpacity="0.07" />
          <circle cx="240" cy="240" r="176" fill="none" stroke="white" strokeOpacity="0.1" />
          <circle
            cx="240"
            cy="240"
            r="128"
            fill="none"
            stroke="#22d3ee"
            strokeOpacity="0.45"
            strokeWidth="2"
            strokeDasharray="2 11"
            strokeLinecap="round"
          />
          <path
            d="M64 352 A 228 228 0 0 1 420 138"
            fill="none"
            stroke="#22d3ee"
            strokeOpacity="0.55"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <path
            d="M256 462 A 228 228 0 0 0 466 264"
            fill="none"
            stroke="#ff8533"
            strokeOpacity="0.5"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
        <BrandMark tone="inverse" className="relative" />
        <div className="relative flex max-w-md flex-col gap-5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-orange-300">
            Centre de commandement
          </p>
          <p className="text-3xl font-bold leading-[1.12] tracking-[-0.03em] text-white">
            Dirigez Primeo avec une équipe de directeurs IA, sous votre contrôle.
          </p>
          <p className="text-sm leading-relaxed text-blue-100/80">
            Missions, validations, rapports et performance réunis dans un espace sécurisé et
            traçable.
          </p>
        </div>
        <p className="relative text-xs text-blue-200/65">
          Accès privé · Réservé aux personnes autorisées
        </p>
      </aside>

      <main className="flex items-center justify-center px-4 py-12 sm:px-8">
        <div className="flex w-full max-w-sm flex-col gap-7 rounded-[2rem] border border-line/40 bg-surface/85 p-6 shadow-card backdrop-blur sm:p-8">
          <BrandMark className="lg:hidden" />
          <header className="flex flex-col gap-2">
            <p className="inline-flex w-fit items-center gap-1.5 text-[10px] font-bold tracking-[0.17em] text-brand-ink uppercase">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent" />
              Espace sécurisé
            </p>
            <h1 className="text-[26px] leading-tight font-bold tracking-[-0.03em] text-ink sm:text-[30px]">
              {title}
            </h1>
            {description ? (
              <p className="text-sm leading-relaxed text-muted">{description}</p>
            ) : null}
          </header>
          {children}
          {footer ? (
            <div className="border-t border-line/50 pt-6 text-sm text-muted">{footer}</div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
