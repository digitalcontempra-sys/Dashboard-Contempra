import type { DashSection } from "../../shared/rules";
import { BUCKET_TONE, BUCKETS, SECTION_TAG } from "../format";

export function BucketTag({ bucket, overdue }: { bucket: DashSection; overdue?: boolean }) {
  if (overdue) {
    return <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-danger">Overdue</span>;
  }
  const t = BUCKET_TONE[bucket];
  return <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${t.bg} ${t.fg}`}>{SECTION_TAG[bucket]}</span>;
}

export function BucketFilter<T extends DashSection>({
  value,
  counts,
  onChange,
  options = BUCKETS as { id: T; label: string }[],
  wrap = false,
}: {
  /** The chips wrap onto more lines instead of scrolling sideways (Production Board). */
  wrap?: boolean;
  value: T | null;
  counts?: Record<T, number>;
  onChange: (b: T | null) => void;
  /** The chips after All (default: the time groups). */
  options?: { id: T; label: string }[];
}) {
  const total = counts ? (Object.values(counts) as number[]).reduce((a, b) => a + b, 0) : undefined;
  const chip = (active: boolean, tone?: string) =>
    `flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-all duration-200 active:scale-[0.97] backdrop-blur-xl ${
      active ? `border-transparent ${tone ?? "bg-text text-[var(--bg)]"}` : "border-border bg-surface text-text-2 shadow-card hover:bg-surface-strong hover:text-text"
    }`;
  return (
    <div className={wrap ? "flex flex-wrap gap-2" : "-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:px-0"}>
      <button
        type="button"
        aria-pressed={value === null}
        aria-label={total === undefined ? "All" : `All (${total})`}
        className={chip(value === null)}
        onClick={() => onChange(null)}
      >
        All {total !== undefined && <span className="tabular-nums opacity-70">{total}</span>}
      </button>
      {options.map((b) => {
        const n = counts?.[b.id];
        const t = BUCKET_TONE[b.id];
        return (
          <button
            key={b.id}
            type="button"
            aria-pressed={value === b.id}
            aria-label={n === undefined ? b.label : `${b.label} (${n})`}
            className={chip(value === b.id, `${t.bg} ${t.fg}`)}
            onClick={() => onChange(value === b.id ? null : b.id)}
          >
            <span className={`size-2 rounded-full ${t.fg} bg-current`} aria-hidden="true" />
            {b.label}
            {n !== undefined && <span className="tabular-nums opacity-70">{n}</span>}
          </button>
        );
      })}
    </div>
  );
}
