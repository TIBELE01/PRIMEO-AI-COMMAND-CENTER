import type { ReactNode } from "react";
import type { Tone } from "../design-system/tokens";
import { cx } from "../utilities";

type AlertTone = Exclude<Tone, "neutral" | "accent" | "violet"> | "info";

const tones: Record<AlertTone, string> = {
  info: "border-brand/15 bg-brand-soft/70 text-ink",
  brand: "border-brand/15 bg-brand-soft/70 text-ink",
  success: "border-success/20 bg-success-soft/70 text-ink",
  warning: "border-warning/20 bg-warning-soft/80 text-ink",
  danger: "border-danger/20 bg-danger-soft/80 text-ink",
};

const bars: Record<AlertTone, string> = {
  info: "bg-gradient-to-b from-[#0055ff] to-[#5b9bff]",
  brand: "bg-gradient-to-b from-[#0055ff] to-[#5b9bff]",
  success: "bg-gradient-to-b from-[#00a352] to-[#34d399]",
  warning: "bg-gradient-to-b from-[#e07f1a] to-[#fbbf24]",
  danger: "bg-gradient-to-b from-[#d41313] to-[#fb7185]",
};

/** Message d'état annoncé aux technologies d'assistance. */
export function Alert({
  tone = "info",
  title,
  children,
}: {
  tone?: AlertTone;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cx(
        "flex gap-3 rounded-2xl border px-4 py-3 text-sm leading-relaxed shadow-xs",
        tones[tone],
      )}
    >
      <span aria-hidden className={cx("w-1.5 shrink-0 self-stretch rounded-full", bars[tone])} />
      <div className="flex min-w-0 flex-col gap-0.5">
        {title ? <p className="text-[13px] font-bold tracking-tight">{title}</p> : null}
        <div className="min-w-0 break-words">{children}</div>
      </div>
    </div>
  );
}
