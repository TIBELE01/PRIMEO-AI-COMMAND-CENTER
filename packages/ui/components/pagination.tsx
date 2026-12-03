import { cx } from "../utilities";
import { Icon } from "./icons";

/** Numéros de page à afficher, avec des ellipses (ex. 1 … 4 5 6 … 20). */
export function pageWindow(page: number, pageCount: number): Array<number | "ellipsis"> {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
  const pages = new Set([1, pageCount, page - 1, page, page + 1]);
  if (page <= 3) [2, 3, 4].forEach((value) => pages.add(value));
  if (page >= pageCount - 2)
    [pageCount - 3, pageCount - 2, pageCount - 1].forEach((value) => pages.add(value));
  const sorted = [...pages]
    .filter((value) => value >= 1 && value <= pageCount)
    .sort((a, b) => a - b);
  const result: Array<number | "ellipsis"> = [];
  sorted.forEach((value, index) => {
    if (index > 0 && value - sorted[index - 1]! > 1) result.push("ellipsis");
    result.push(value);
  });
  return result;
}

const buttonBase =
  "inline-flex h-9 min-w-9 items-center justify-center rounded-md px-2.5 text-sm font-medium transition disabled:pointer-events-none disabled:opacity-45";

/** Pagination contrôlée. Sur mobile, seuls « Précédent », « Suivant » et la position sont affichés. */
export function Pagination({
  page,
  pageCount,
  onPageChange,
  label = "Pagination",
}: {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  label?: string;
}) {
  return (
    <nav aria-label={label} className="flex items-center justify-between gap-3">
      <button
        type="button"
        onClick={() => onPageChange(page - 1)}
        disabled={page <= 1}
        className={cx(
          buttonBase,
          "border border-line-strong bg-surface text-ink hover:bg-surface-muted",
        )}
      >
        <Icon name="chevron-left" className="h-4 w-4" />
        <span className="ml-1">Précédent</span>
      </button>

      <p className="text-sm text-muted sm:hidden">
        Page <span className="tabular font-medium text-ink">{page}</span> sur {pageCount}
      </p>

      <ul className="hidden items-center gap-1 sm:flex">
        {pageWindow(page, pageCount).map((item, index) =>
          item === "ellipsis" ? (
            <li key={`e${index}`} aria-hidden className="px-1 text-subtle">
              …
            </li>
          ) : (
            <li key={item}>
              <button
                type="button"
                onClick={() => onPageChange(item)}
                aria-label={`Page ${item}`}
                aria-current={item === page ? "page" : undefined}
                className={cx(
                  buttonBase,
                  "tabular",
                  item === page
                    ? "bg-brand text-on-brand"
                    : "text-muted hover:bg-surface-muted hover:text-ink",
                )}
              >
                {item}
              </button>
            </li>
          ),
        )}
      </ul>

      <button
        type="button"
        onClick={() => onPageChange(page + 1)}
        disabled={page >= pageCount}
        className={cx(
          buttonBase,
          "border border-line-strong bg-surface text-ink hover:bg-surface-muted",
        )}
      >
        <span className="mr-1">Suivant</span>
        <Icon name="chevron-right" className="h-4 w-4" />
      </button>
    </nav>
  );
}
