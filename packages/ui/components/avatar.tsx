import { cx } from "../utilities";

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

const sizes = { sm: "h-8 w-8 text-xs", md: "h-9 w-9 text-xs", lg: "h-12 w-12 text-sm" } as const;

/** Avatar : image si disponible, sinon initiales. Décoratif quand le nom est affiché à côté. */
export function Avatar({
  name,
  src,
  size = "md",
  decorative = true,
  className,
}: {
  name: string;
  src?: string;
  size?: keyof typeof sizes;
  decorative?: boolean;
  className?: string;
}) {
  return (
    <span
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": name })}
      className={cx(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand font-semibold text-on-brand",
        sizes[size],
        className,
      )}
    >
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : initialsOf(name)}
    </span>
  );
}
