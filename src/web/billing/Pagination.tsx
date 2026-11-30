import { PAGE_SIZES, pageRange } from "../../shared/nonBilledTable";
import { Icon } from "../components/Icon";

const PAGE_BTN =
  "inline-flex size-8 items-center sm:size-9 justify-center rounded-[10px] text-sm font-semibold tabular-nums transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 disabled:hover:bg-transparent";

export function Pagination({
  page,
  count,
  total,
  size,
  onPage,
  onSize,
}: {
  page: number;
  count: number;
  total: number;
  size: number;
  onPage: (p: number) => void;
  onSize: (s: number) => void;
}) {
  const from = total === 0 ? 0 : (page - 1) * size + 1;
  const to = Math.min(page * size, total);
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-1">
      <p className="text-sm text-text-2 tabular-nums">
        Showing {from}–{to} of {total}
      </p>
      <div className="flex flex-wrap items-center gap-0.5">
        <button type="button" className={PAGE_BTN} aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <Icon name="chevron" className="size-4 rotate-180" />
        </button>
        {pageRange(page, count).map((p, i) =>
          p === "gap" ? (
            <span key={`gap${i}`} className="inline-flex size-8 items-center sm:size-9 justify-center text-text-3" aria-hidden="true">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              aria-label={`Page ${p}`}
              aria-current={p === page ? "page" : undefined}
              className={`${PAGE_BTN} ${p === page ? "bg-[var(--seg-ink-bg)] text-[var(--seg-ink-ink)] hover:bg-[var(--seg-ink-bg)]" : "text-text-2"}`}
              onClick={() => onPage(p)}
            >
              {p}
            </button>
          ),
        )}
        <button type="button" className={PAGE_BTN} aria-label="Next page" disabled={page >= count} onClick={() => onPage(page + 1)}>
          <Icon name="chevron" className="size-4" />
        </button>
      </div>
      <div className="flex items-center gap-2 text-sm text-text-2">
        <span aria-hidden="true">Show</span>
        <select aria-label="Show" className="field min-h-9 w-auto py-1 pr-8 text-sm" value={size} onChange={(e) => onSize(Number(e.target.value))}>
          {PAGE_SIZES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
    </nav>
  );
}
