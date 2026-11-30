import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { AREA_LABEL, AREA_TOKEN, ROLE_ORDER } from "../../shared/cards";
import { GENERAL_ROLE } from "../../shared/handoff";
import { areaColor } from "../components/AreaChip";
import { Icon } from "../components/Icon";

const OPEN_KEY = "dashboard.areasOpen";
const TITLE = "Areas · Open board";
const DASHBOARD_COLS = "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 min-[105rem]:grid-cols-3";

function readOpen(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

const ITEM =
  "flex min-h-9 w-full items-center justify-between gap-1.5 rounded-[10px] px-2.5 text-[13px] font-semibold transition-[filter,transform] duration-200 hover:brightness-95 active:scale-[0.98] dark:hover:brightness-125";
const PICKED = "aria-pressed:ring-2 aria-pressed:ring-current aria-pressed:ring-inset";

const tint = (roleId: string) => {
  const color = areaColor(roleId);
  return {
    color: `var(--${AREA_TOKEN[roleId]}-ink, ${color})`,
    background: `color-mix(in srgb, ${color} calc(var(--area-soft-alpha) * 100%), transparent)`,
  };
};

/**
 * Tertiary menu: one button per production area with its open cards, and the color legend. On a
 * phone it folds away (closed by default, remembered).
 *
 * Main Dashboard: each area opens the Production Board on it. Production Board (`onSelect`): each
 * area picks it on the page, with All areas first and General last; the picked one is marked.
 */
export function AreaMenu({
  counts,
  selected,
  onSelect,
  storageKey = OPEN_KEY,
  listClassName = DASHBOARD_COLS,
}: {
  counts?: { roleId: string; count: number }[];
  /** Production Board: the picked area, null for All areas. */
  selected?: string | null;
  onSelect?: (roleId: string | null) => void;
  /** Where the phone's open / folded choice is remembered. */
  storageKey?: string;
  listClassName?: string;
}) {
  const [open, setOpen] = useState(() => readOpen(storageKey));
  const listId = useId();
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(storageKey, open ? "0" : "1");
    } catch {
      // Blocked storage: the choice lasts for this visit only.
    }
  };
  const byArea = new Map(counts?.map((a) => [a.roleId, a.count]));
  const total = counts?.reduce((n, a) => n + a.count, 0);
  const areas: string[] = onSelect ? [...ROLE_ORDER, GENERAL_ROLE] : [...ROLE_ORDER];
  const count = (n: number | undefined) => <span className="shrink-0 font-bold tabular-nums">{n ?? "–"}</span>;
  return (
    <section aria-label={TITLE} className="glass h-full rounded-[20px] p-3 md:p-4">
      <h2 className="mb-2.5 hidden text-[12px] font-semibold tracking-wider text-text-3 uppercase md:block">{TITLE}</h2>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={toggle}
        className="flex min-h-9 w-full items-center justify-between rounded-[10px] px-1 text-[12px] font-semibold tracking-wider text-text-3 uppercase md:hidden"
      >
        {TITLE}
        <Icon name="chevron" className={`size-4 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      <ul id={listId} className={`${open ? "grid" : "hidden"} mt-2 gap-1.5 md:mt-0 md:grid ${listClassName}`}>
        {onSelect && (
          <li className="min-w-0">
            <button
              type="button"
              aria-pressed={selected == null}
              aria-label={`All areas ${total ?? ""}`.trim()}
              onClick={() => onSelect(null)}
              className={`${ITEM} ${PICKED} bg-surface-strong text-text`}
            >
              <span className="truncate">All areas</span>
              {count(total)}
            </button>
          </li>
        )}
        {areas.map((roleId) => {
          const n = byArea.get(roleId);
          return (
            <li key={roleId} className="min-w-0">
              {onSelect ? (
                <button
                  type="button"
                  data-area={roleId}
                  aria-pressed={selected === roleId}
                  aria-label={`${AREA_LABEL[roleId]} ${n ?? ""}`.trim()}
                  onClick={() => onSelect(roleId)}
                  className={`${ITEM} ${PICKED}`}
                  style={tint(roleId)}
                >
                  <span className="truncate">{AREA_LABEL[roleId]}</span>
                  {count(n)}
                </button>
              ) : (
                <Link
                  to={`/production?area=${roleId}`}
                  data-area={roleId}
                  title={`${AREA_LABEL[roleId]}: open the Production Board`}
                  className={ITEM}
                  style={tint(roleId)}
                >
                  <span className="truncate">{AREA_LABEL[roleId]}</span>
                  {count(n)}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
