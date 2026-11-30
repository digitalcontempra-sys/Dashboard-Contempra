import { useEffect, useRef } from "react";
import { statusLabel, statusTone, type PillTone, type Sort, type SortKey } from "../../shared/nonBilledTable";
import type { NonBilledItem } from "../../shared/types";
import { longDate } from "../format";

/**
 * Phone: checkbox, WO above Customer, AM, Status, Days. WO gets its own column from sm, dates from md,
 * Project and Quote/PO/Deposit from xl.
 */
const SM = "hidden sm:table-cell";
const MD = "hidden md:table-cell";
const XL = "hidden xl:table-cell";

const PILL: Record<PillTone, string> = {
  ok: "bg-[var(--pill-ok-bg)] text-[var(--pill-ok-ink)]",
  hold: "bg-[var(--pill-hold-bg)] text-[var(--pill-hold-ink)]",
  open: "bg-[var(--pill-open-bg)] text-[var(--pill-open-ink)]",
};

const TH = "px-2 py-2.5 text-left text-[11px] font-semibold tracking-wide text-text-3 uppercase sm:px-3";
const TD = "px-2 py-2.5 sm:px-3";

function SortHeader({ label, k, sort, onSort, className = "" }: { label: string; k: SortKey; sort: Sort; onSort: (k: SortKey) => void; className?: string }) {
  const active = sort.key === k;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={`${TH} ${className}`}>
      <button
        type="button"
        onClick={() => onSort(k)}
        className={`-mx-1 inline-flex items-center gap-1 rounded-md px-1 uppercase hover:text-text focus-visible:outline-2 focus-visible:outline-accent ${active ? "text-text" : ""}`}
      >
        {label}
        <span aria-hidden="true" className={active ? "" : "opacity-50"}>
          {active ? (sort.dir === "asc" ? "↑" : "↓") : "↕"}
        </span>
      </button>
    </th>
  );
}

function HeaderCheckbox({ state, onToggle }: { state: "none" | "some" | "all"; onToggle: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "some";
  }, [state]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="size-4 cursor-pointer accent-[var(--accent)]"
      aria-label="Select all filtered rows"
      checked={state === "all"}
      onChange={onToggle}
    />
  );
}

export function NonBilledTable({
  rows,
  sort,
  onSort,
  selected,
  onToggle,
  headerState,
  onToggleAll,
  onOpen,
}: {
  rows: NonBilledItem[];
  sort: Sort;
  onSort: (k: SortKey) => void;
  selected: ReadonlySet<string>;
  onToggle: (wo: string) => void;
  headerState: "none" | "some" | "all";
  onToggleAll: () => void;
  onOpen: (wo: string) => void;
}) {
  return (
    <div className="card overflow-hidden">
      <table className="w-full border-collapse text-sm">
        <thead className="border-b border-border bg-surface-2">
          <tr>
            <th scope="col" className="w-10 py-2.5 pl-2 sm:pl-3">
              <span className="flex items-center justify-center">
                <HeaderCheckbox state={headerState} onToggle={onToggleAll} />
              </span>
            </th>
            <SortHeader label="WO" k="workOrder" sort={sort} onSort={onSort} className={SM} />
            <SortHeader label="Customer" k="customer" sort={sort} onSort={onSort} />
            <th scope="col" className={`${TH} ${XL}`}>Project</th>
            <th scope="col" className={TH}>AM</th>
            <SortHeader label="Date" k="date" sort={sort} onSort={onSort} className={MD} />
            <SortHeader label="Due Date" k="due" sort={sort} onSort={onSort} className={MD} />
            <th scope="col" className={TH}>Status</th>
            <SortHeader label="Days" k="days" sort={sort} onSort={onSort} className="text-right" />
            <th scope="col" className={`${TH} ${XL}`}>Quote/PO/Deposit</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => {
            const marked = selected.has(d.workOrder);
            return (
              // The whole row opens the docket with the mouse; the keyboard and screen readers use the
              // customer button (no interactive row around the checkbox).
              <tr
                key={d.workOrder}
                onClick={() => onOpen(d.workOrder)}
                className={`cursor-pointer border-t border-border transition-colors first:border-t-0 hover:bg-surface-2 focus-within:bg-surface-2 ${marked ? "bg-accent-soft hover:bg-accent-soft" : ""}`}
              >
                {/* The checkbox cell never opens the docket. */}
                <td className="w-10 pl-2 sm:pl-3" onClick={(e) => e.stopPropagation()}>
                  <label className="flex cursor-pointer items-center justify-center py-2.5">
                    <input
                      type="checkbox"
                      className="size-4 cursor-pointer accent-[var(--accent)]"
                      aria-label={`Select work order ${d.workOrder}`}
                      checked={marked}
                      onChange={() => onToggle(d.workOrder)}
                    />
                  </label>
                </td>
                <td className={`${TD} ${SM} font-mono text-[12.5px] font-semibold whitespace-nowrap tabular-nums`}>{d.workOrder}</td>
                <td className={`${TD} w-[60%] max-w-0 sm:w-[40%] md:w-[30%] xl:w-[24%]`} title={d.customer ?? undefined}>
                  <button
                    type="button"
                    className="block w-full rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    aria-label={`Open work order ${d.workOrder}, ${d.customer ?? "no customer"}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen(d.workOrder);
                    }}
                  >
                    {/* Phone: the work order sits above the customer, so the name keeps its width. */}
                    <span className="block font-mono text-[11px] font-semibold text-text-3 tabular-nums sm:hidden">#{d.workOrder}</span>
                    <span className="block truncate font-medium">{d.customer ?? "—"}</span>
                  </button>
                </td>
                <td className={`${TD} ${XL} w-[22%] max-w-0 truncate text-text-2`} title={d.project ?? undefined}>
                  {d.project ?? ""}
                </td>
                <td className={`${TD} text-[12.5px] font-semibold text-text-2`}>{d.accountManager ?? ""}</td>
                <td className={`${TD} ${MD} whitespace-nowrap text-text-2 tabular-nums`}>{d.dateIso ? longDate(d.dateIso) : ""}</td>
                <td className={`${TD} ${MD} whitespace-nowrap text-text-2 tabular-nums`}>{d.dueIso ? longDate(d.dueIso) : (d.dueRaw ?? "")}</td>
                <td className={TD}>
                  <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${PILL[statusTone(d.status)]}`}>
                    {statusLabel(d.status)}
                  </span>
                </td>
                <td className={`${TD} text-right tabular-nums ${d.ageDays != null && d.ageDays > 30 ? "font-semibold text-danger" : "text-text-2"}`}>
                  {d.ageDays ?? ""}
                </td>
                <td className={`${TD} ${XL} w-[14%] max-w-0 truncate text-text-2`} title={d.quotePo ?? undefined}>
                  {d.quotePo ?? ""}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
