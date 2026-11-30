import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import {
  DEFAULT_SORT,
  headerCheck,
  nextSort,
  PAGE_SIZES,
  pageCount,
  pageItems,
  rowsToExport,
  sortRows,
  toggleAll,
  type Sort,
} from "../../shared/nonBilledTable";
import type { NonBilledResponse, NonBilledTab } from "../../shared/types";
import { api, withQuery } from "../api";
import { exportNonBilled } from "../billing/exportXlsx";
import { NonBilledTable } from "../billing/NonBilledTable";
import { Pagination } from "../billing/Pagination";
import { DocketDetail } from "../components/DocketDetail";
import { EmptyState } from "../components/DocketList";
import { AccountManagerSelect, SearchBox, Tabs } from "../components/Filters";
import { Icon } from "../components/Icon";
import { PageHeader } from "../components/Layout";
import { useParam } from "../hooks";

const SIZE_KEY = "nonBilled.pageSize";
const EMPTY: ReadonlySet<string> = new Set();

function savedSize(): number {
  try {
    const n = Number(localStorage.getItem(SIZE_KEY));
    return (PAGE_SIZES as readonly number[]).includes(n) ? n : 50;
  } catch {
    return 50;
  }
}

export function NonBilled() {
  const [tabParam, setTab] = useParam("tab");
  const [am, setAm] = useParam("am");
  const [q, setQ] = useParam("q");
  const [open, setOpen] = useState<string | null>(null);
  const tab = (tabParam || "ready") as NonBilledTab;

  // Every filtered row of the tab in one answer (304 while nothing changed); sorting, pages,
  // selection and the export happen here. Billing changes slowly and any card move bumps
  // data_version, so the refresh runs every 5 minutes (like History), not every minute.
  const list = useQuery({
    queryKey: ["non-billed", tab, am, q],
    queryFn: () => api<NonBilledResponse>(withQuery("/api/non-billed", { tab, am, q })),
    refetchInterval: 5 * 60_000,
  });

  // Tab counts stay put while the other tab loads (same search and account manager).
  const filterKey = `${am}|${q}`;
  const lastCounts = useRef<{ key: string; counts: NonBilledResponse["counts"] } | null>(null);
  if (list.data) lastCounts.current = { key: filterKey, counts: list.data.counts };
  const counts = list.data?.counts ?? (lastCounts.current?.key === filterKey ? lastCounts.current.counts : undefined);

  const [sort, setSort] = useState<Sort>(DEFAULT_SORT);
  const [size, setSize] = useState(savedSize);
  // Selection and page belong to one tab + filter: changing either starts clean (no hidden marks).
  const viewKey = `${tab}|${filterKey}`;
  const [sel, setSel] = useState<{ key: string; set: ReadonlySet<string> }>({ key: viewKey, set: EMPTY });
  const selected = sel.key === viewKey ? sel.set : EMPTY;
  const pageKey = `${viewKey}|${sort.key}|${sort.dir}|${size}`;
  const [pg, setPg] = useState({ key: pageKey, page: 1 });

  const rows = useMemo(() => sortRows(list.data?.items ?? [], sort), [list.data, sort]);
  const ids = useMemo(() => rows.map((r) => r.workOrder), [rows]);
  const count = pageCount(rows.length, size);
  const page = Math.min(pg.key === pageKey ? pg.page : 1, count);
  const marked = ids.filter((wo) => selected.has(wo)).length;

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const setSelected = (set: ReadonlySet<string>) => setSel({ key: viewKey, set });
  const toggle = (wo: string) => {
    const next = new Set(selected);
    if (next.has(wo)) next.delete(wo);
    else next.add(wo);
    setSelected(next);
  };
  const changeSize = (s: number) => {
    setSize(s);
    try {
      localStorage.setItem(SIZE_KEY, String(s));
    } catch {
      /* private mode: the size just is not remembered */
    }
  };
  const doExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await exportNonBilled(tab, rowsToExport(rows, selected));
    } catch {
      setExportError("Export failed. Try again.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader title="Non Billed Jobs" subtitle="Work orders with no invoice yet" />
      <div className="space-y-3 px-4 md:px-6">
        <div className="max-w-md">
          <Tabs
            label="Billing"
            value={tab}
            onChange={(t) => setTab(t === "ready" ? null : t)}
            tabs={[
              { id: "ready", label: "Ready to Bill", icon: "check", count: counts?.ready },
              { id: "open", label: "Open – Not Billed", icon: "billing", count: counts?.open },
            ]}
          />
        </div>
        <p className="text-sm text-text-2">
          {tab === "ready"
            ? "Completed jobs that still need an invoice. Oldest first."
            : "Jobs in production or on hold that have not been invoiced yet."}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <SearchBox value={q} onChange={(t) => setQ(t || null)} />
          <div className="flex gap-2">
            <div className="min-w-0 flex-1 sm:flex-none">
              <AccountManagerSelect value={am} onChange={(a) => setAm(a || null)} />
            </div>
            <button
              type="button"
              className="btn-ghost shrink-0"
              onClick={doExport}
              disabled={exporting || rows.length === 0}
              aria-label={exporting ? "Exporting…" : "Export to Excel"}
              aria-busy={exporting}
              title={marked ? `Export the ${marked} selected rows` : "Export every row shown in this tab"}
            >
              <Icon name="download" className="size-4" />
              {exporting ? (
                <span>Exporting…</span>
              ) : (
                <>
                  <span className="sm:hidden">Export</span>
                  <span className="max-sm:hidden">Export to Excel</span>
                </>
              )}
            </button>
          </div>
        </div>
        {exportError && (
          <p role="alert" className="text-sm font-semibold text-danger">
            {exportError}
          </p>
        )}
        {marked > 0 && (
          <div className="flex items-center gap-3 text-sm">
            <span className="font-semibold tabular-nums">{marked} selected</span>
            <button type="button" className="font-semibold text-accent hover:underline" onClick={() => setSelected(EMPTY)}>
              Clear
            </button>
          </div>
        )}
        {list.isPending ? (
          <div className="card h-64 animate-pulse" aria-label="Loading" role="status" />
        ) : list.error ? (
          <EmptyState text={(list.error as Error).message} />
        ) : rows.length === 0 ? (
          <EmptyState text={tab === "ready" ? "Everything completed has been billed." : "No open unbilled jobs."} />
        ) : (
          <>
            <NonBilledTable
              rows={pageItems(rows, page, size)}
              sort={sort}
              onSort={(k) => setSort((s) => nextSort(s, k))}
              selected={selected}
              onToggle={toggle}
              headerState={headerCheck(ids, selected)}
              onToggleAll={() => setSelected(toggleAll(ids, selected))}
              onOpen={setOpen}
            />
            <Pagination
              page={page}
              count={count}
              total={rows.length}
              size={size}
              onPage={(p) => setPg({ key: pageKey, page: p })}
              onSize={changeSize}
            />
          </>
        )}
      </div>
      {open && <DocketDetail workOrder={open} onClose={() => setOpen(null)} />}
    </>
  );
}
