import { cx } from "../utilities";

const tones = {
  brand: "bg-gradient-to-r from-[#0055ff] to-[#5b9bff]",
  success: "bg-gradient-to-r from-[#00a352] to-[#34d399]",
  warning: "bg-gradient-to-r from-[#e07f1a] to-[#fbbf24]",
  danger: "bg-gradient-to-r from-[#d41313] to-[#fb7185]",
  accent: "bg-gradient-to-r from-[#ff6600] to-[#ff9a4d]",
  violet: "bg-gradient-to-r from-[#7c3aed] to-[#a78bfa]",
} as const;

/** Barre de progression (avancement d'une mission, atteinte d'un objectif). */
export function ProgressBar({
  value,
  label,
  tone = "brand",
  showValue = false,
}: {
  /** Pourcentage de 0 à 100. */
  value: number;
  label: string;
  tone?: keyof typeof tones;
  showValue?: boolean;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(value)));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="font-medium text-muted">{label}</span>
        {showValue ? <span className="tabular font-semibold text-ink">{clamped} %</span> : null}
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        className="h-2 overflow-hidden rounded-full bg-line/70"
      >
        <div
          className={cx("h-full rounded-full transition-[width] duration-500", tones[tone])}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}
