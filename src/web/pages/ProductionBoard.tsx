import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { sortAreaCards, summarizeArea } from "../../shared/boardAreas";
import { AREA_LABEL, ROLE_ORDER } from "../../shared/cards";
import { GENERAL_ROLE } from "../../shared/handoff";
import { todayInBusinessTz, type TimeBucket } from "../../shared/rules";
import type { AssigneeDTO, BoardDTO, CardDTO } from "../../shared/types";
import { api, withQuery } from "../api";
import { useAuth } from "../auth";
import { AreaSummaryCard, BoardSkeleton } from "../board/AreaSummaryCard";
import { CardTile } from "../cards/CardTile";
import { CardView } from "../cards/CardView";
import { areaColor } from "../components/AreaChip";
import { BucketFilter } from "../components/BucketChip";
import { Icon } from "../components/Icon";
import { PageHeader } from "../components/Layout";
import { AreaMenu } from "../dashboard/AreaMenu";
import { Clock } from "../dashboard/Clock";
import { CARD_GRID } from "./MyCards";

/** Every area of the board, in order; General (people without an area, the creators' cards) last. */
const AREAS: string[] = [...ROLE_ORDER, GENERAL_ROLE];
const MENU_COLS = "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-2 min-[90rem]:grid-cols-3";

/** Every word must appear in the card's work order, customer, project, job, note, people or crew. */
function matches(c: CardDTO, query: string, names: Map<number, string>): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [
    c.workOrder,
    c.jobName,
    c.instruction,
    c.header.customer,
    c.header.project,
    c.header.address,
    c.header.accountManager,
    c.claimedBy?.name,
    c.from?.name,
    c.teamName,
    ...c.assigneeIds.map((id) => names.get(id)),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return words.every((w) => text.includes(w));
}

/**
 * Managers: every active card. All areas shows one summary card per area; picking an area (summary
 * card, Areas menu, Area dropdown or ?area= from the Main Dashboard) shows its cards in a grid that
 * grows down. Spec 2026-11-30-production-board-areas-design.md.
 */
export function ProductionBoard() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const asked = params.get("area");
  const area = asked && AREAS.includes(asked) ? asked : null;
  const [person, setPerson] = useState("");
  const [bucket, setBucket] = useState<TimeBucket | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<CardDTO | null>(null);
  const people = useQuery({ queryKey: ["assignees"], queryFn: () => api<AssigneeDTO[]>("/api/assignees"), staleTime: 60_000 });
  // Always the whole board (one poll, answered 304 while nothing changed): areas are picked here.
  const { data, error } = useQuery({
    queryKey: ["board", person, bucket],
    queryFn: () => api<BoardDTO>(withQuery("/api/production-board", { user: person, bucket })),
    refetchInterval: 20_000,
  });

  const names = useMemo(() => new Map((people.data ?? []).map((p) => [p.id, p.fullName])), [people.data]);
  const byArea = useMemo(() => {
    const m = new Map<string, (CardDTO & { noMembers?: boolean })[]>(AREAS.map((r) => [r, []]));
    for (const col of data?.columns ?? []) for (const c of col.cards) if (matches(c, query, names)) m.get(c.roleId)?.push(c);
    return m;
  }, [data, query, names]);
  const now = new Date();
  const summaries = AREAS.map((r) => summarizeArea(r, byArea.get(r) ?? [], names, now));
  const filtered = Boolean(person || bucket || query.trim());

  // Picking an area is a step forward (Back returns to All areas); the view starts at its top.
  const results = useRef<HTMLDivElement>(null);
  const pick = (roleId: string | null) => {
    // Compared with the link itself, so All areas also clears an unknown ?area=.
    if (roleId === asked) return;
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (roleId) next.set("area", roleId);
      else next.delete("area");
      return next;
    });
  };
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const el = results.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView?.({ block: "start" });
  }, [area]);

  const label = area ? AREA_LABEL[area] : "";
  const shown = area ? sortAreaCards(byArea.get(area) ?? [], todayInBusinessTz(now)) : [];

  return (
    <>
      <PageHeader title="Production Board" subtitle="Every active card, by area" />
      <div className="space-y-4 px-4 md:px-6">
        {data && !data.productionColumnsReady && user?.accessLevel === "admin" && (
          <p className="card px-4 py-3 text-sm">
            Production columns are not set up in the Google Sheet yet.{" "}
            <Link to="/admin/users" className="font-semibold text-accent underline">
              Set them up in Admin
            </Link>
          </p>
        )}
        <div className="board-head">
          <div data-slot="clock">
            <Clock />
          </div>
          <div data-slot="filters" className="min-w-0 space-y-3">
            <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
              <label className="flex min-w-0 flex-col gap-1 text-[13px] font-medium text-text-2">
                Area
                <select className="field w-full sm:min-w-40" value={area ?? ""} onChange={(e) => pick(e.target.value || null)}>
                  <option value="">All areas</option>
                  {AREAS.map((r) => (
                    <option key={r} value={r}>
                      {AREA_LABEL[r]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-[13px] font-medium text-text-2">
                Person
                <select className="field w-full sm:min-w-40" value={person} onChange={(e) => setPerson(e.target.value)}>
                  <option value="">Everyone</option>
                  {(people.data ?? []).map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="col-span-2 flex min-w-0 flex-col gap-1 text-[13px] font-medium text-text-2 sm:min-w-48 sm:flex-1 md:max-w-sm">
                Search
                <span className="relative block">
                  <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-3" />
                  <input
                    type="search"
                    className="field pl-9"
                    placeholder="Work order, customer, person…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </span>
              </label>
            </div>
            <BucketFilter value={bucket} onChange={setBucket} wrap />
          </div>
          <div data-slot="areas" className="min-w-0">
            <AreaMenu
              counts={data ? summaries.map((s) => ({ roleId: s.roleId, count: s.total })) : undefined}
              selected={area}
              onSelect={pick}
              storageKey="production.areasOpen"
              listClassName={MENU_COLS}
            />
          </div>
        </div>
        {error && <p className="text-danger">{(error as Error).message}</p>}

        <div ref={results} className="scroll-mt-4 pb-6">
          {!data ? (
            !error && <BoardSkeleton />
          ) : area ? (
            <section aria-labelledby="board-area-title" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="board-area-title" className="flex items-center gap-2 text-lg font-bold">
                  <span className="size-3 shrink-0 rounded-full" style={{ background: areaColor(area) }} aria-hidden="true" />
                  {`${label} (${shown.length})`}
                </h2>
                <button type="button" onClick={() => pick(null)} aria-label="Back to all areas" className="btn-ghost min-h-11 text-sm">
                  All areas
                </button>
              </div>
              {shown.length ? (
                <div className={CARD_GRID}>
                  {shown.map((c) => (
                    <CardTile key={c.id} card={c} noMembers={c.noMembers} onOpen={() => setOpen(c)} />
                  ))}
                </div>
              ) : (
                <div className="card px-4 py-8 text-center text-text-2">
                  <p className="font-semibold text-text">{`No active cards in ${label}.`}</p>
                  {filtered && <p className="mt-1 text-sm">Try clearing the filters.</p>}
                </div>
              )}
            </section>
          ) : (
            <ul aria-label="Areas" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {summaries.map((s) => (
                <li key={s.roleId} className="min-w-0">
                  <AreaSummaryCard s={s} onPick={() => pick(s.roleId)} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {open && <CardView key={open.id} card={open} onClose={() => setOpen(null)} />}
    </>
  );
}
