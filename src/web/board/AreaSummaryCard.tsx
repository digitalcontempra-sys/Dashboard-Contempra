import { AREA_LABEL, AREA_TOKEN } from "../../shared/cards";
import { oldestLabel, peopleLabel, type AreaSummary } from "../../shared/boardAreas";
import { areaColor } from "../components/AreaChip";

const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

/** Production Board, All areas: one area at a glance, on its own tint. The whole card picks the area. */
export function AreaSummaryCard({ s, onPick }: { s: AreaSummary; onPick: () => void }) {
  const color = areaColor(s.roleId);
  const label = AREA_LABEL[s.roleId] ?? s.roleId;
  const progress = [s.waiting ? `${s.waiting} waiting to start` : "", s.inProgress ? `${s.inProgress} in progress` : ""].filter(Boolean);
  return (
    <button
      type="button"
      data-area={s.roleId}
      aria-label={`Open ${label}: ${cards(s.total)}`}
      onClick={onPick}
      className="flex h-full min-h-32 w-full flex-col gap-1.5 rounded-[20px] border border-border p-4 text-left text-[13px] shadow-card transition-[filter,transform] duration-200 hover:brightness-95 active:scale-[0.99] dark:hover:brightness-125"
      style={{
        color: `var(--${AREA_TOKEN[s.roleId]}-ink, ${color})`,
        background: `color-mix(in srgb, ${color} calc(var(--area-soft-alpha) * 100%), var(--bg))`,
      }}
    >
      <span className="flex w-full items-baseline justify-between gap-3">
        <span className="truncate text-[17px] font-bold">{label}</span>
        <span className="text-[28px] leading-none font-bold tabular-nums">{s.total}</span>
      </span>
      {(s.rushToday > 0 || s.overdue > 0) && (
        <span className="flex flex-wrap gap-x-3 gap-y-0.5 font-semibold">
          {s.rushToday > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2 rounded-full bg-current text-rush" />
              <span>{`${s.rushToday} Rush/Today`}</span>
            </span>
          )}
          {s.overdue > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2 rounded-full bg-danger" />
              <span>{`${s.overdue} Overdue`}</span>
            </span>
          )}
        </span>
      )}
      {progress.length > 0 && <span>{progress.join(" · ")}</span>}
      {s.sentBack > 0 && <span className="font-semibold">{`${s.sentBack} sent back`}</span>}
      {s.oldest && <span>{oldestLabel(s.oldest)}</span>}
      {s.people.length > 0 && <span className="line-clamp-2">{peopleLabel(s.people)}</span>}
    </button>
  );
}

/** Gray placeholders while the board loads (instead of an empty page). */
export function BoardSkeleton() {
  return (
    <div aria-label="Loading the board" aria-busy="true" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="h-36 animate-pulse rounded-[20px] bg-surface-strong" />
      ))}
    </div>
  );
}
