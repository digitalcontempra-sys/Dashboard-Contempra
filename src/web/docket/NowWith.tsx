import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AREA_LABEL } from "../../shared/cards";
import { reassignChoices } from "../../shared/handoff";
import type { AssigneeDTO, NowWithCardDTO, NowWithDTO, TeamDTO } from "../../shared/types";
import { api } from "../api";
import { emptyRow, HandoffPicker, rowsComplete, toTargets, type HandoffRow } from "../cards/HandoffPicker";
import { areaColor } from "../components/AreaChip";
import { Icon } from "../components/Icon";
import { isTopDialog } from "../components/topDialog";

/**
 * Edit Docket, once the docket is in production (managers): who has it now, with Reassign and
 * Take back per card, and Send to someone else (spec 2026-12-08-now-with-reassign-design.md).
 */
export function NowWith({ workOrder, people, teams }: { workOrder: string; people: AssigneeDTO[]; teams: TeamDTO[] }) {
  const qc = useQueryClient();
  const key = ["now-with", workOrder];
  const list = useQuery({ queryKey: key, queryFn: () => api<NowWithDTO>(`/api/virtual-dockets/${encodeURIComponent(workOrder)}/now-with`) });
  const [reassigning, setReassigning] = useState<NowWithCardDTO | null>(null);
  const [sending, setSending] = useState(false);
  const [rows, setRows] = useState<HandoffRow[]>([emptyRow()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** After any move: this list, the dashboard tiles and the docket's own views. */
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["dockets"] });
    void qc.invalidateQueries({ queryKey: ["docket", workOrder] });
  };

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
      refresh();
    }
  }

  const takeBack = (c: NowWithCardDTO) => {
    if (!window.confirm(`Take this card back from ${c.holder}?`)) return;
    void run(() => api(`/api/cards/${c.id}/take-back`, { method: "POST", json: { version: c.version } }));
  };

  async function send() {
    const ok = await run(() =>
      api<NowWithDTO>(`/api/virtual-dockets/${encodeURIComponent(workOrder)}/send`, { method: "POST", json: { to: toTargets(rows) } }),
    );
    if (ok) {
      setSending(false);
      setRows([emptyRow()]);
    }
  }

  const cards = list.data?.cards ?? [];
  return (
    <div className="mt-2">
      <h3 className="text-[13px] font-semibold text-text-2">Now with:</h3>
      {list.isPending ? (
        <p className="mt-1 text-sm text-text-3">Loading…</p>
      ) : list.error ? (
        <p className="mt-1 text-sm text-danger">{(list.error as Error).message}</p>
      ) : cards.length === 0 ? (
        <p className="mt-1 text-sm text-text-2">Nobody has it right now.</p>
      ) : null}
      {cards.length > 0 && (
        <ul aria-label="Now with" className="mt-1.5 space-y-1.5">
          {cards.map((c) => (
            <li key={c.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl bg-surface-2 px-3 py-2">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: areaColor(c.roleId) }} aria-hidden="true" />
              <span data-holder className="min-w-0 flex-1 basis-40 text-sm font-semibold break-words">
                {`${c.holder} · ${AREA_LABEL[c.roleId] ?? c.roleId} · ${c.state}`}
              </span>
              <span className="ml-auto flex shrink-0 gap-1.5">
                <button
                  type="button"
                  className="btn-ghost min-h-9 px-2.5 text-xs"
                  aria-label={`Reassign ${c.holder}`}
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setReassigning(c);
                  }}
                >
                  Reassign
                </button>
                <button
                  type="button"
                  className="btn-ghost min-h-9 px-2.5 text-xs"
                  aria-label={`Take back from ${c.holder}`}
                  disabled={busy}
                  onClick={() => takeBack(c)}
                >
                  Take back
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {error && !reassigning && (
        <p role="alert" className="mt-2 rounded-xl bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
          {error}
        </p>
      )}

      {sending ? (
        <div className="mt-3">
          <HandoffPicker people={people} teams={teams} canSubcontract rows={rows} onChange={setRows} disabled={busy} />
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              className="btn-ghost"
              disabled={busy}
              onClick={() => {
                setSending(false);
                setRows([emptyRow()]);
              }}
            >
              Cancel
            </button>
            <button type="button" className="btn-primary" disabled={busy || !rowsComplete(rows)} onClick={() => void send()}>
              Send
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn-ghost mt-3 min-h-11 px-3 text-xs" disabled={busy} onClick={() => setSending(true)}>
          <Icon name="plus" className="size-4" />
          Send to someone else
        </button>
      )}

      {reassigning && (
        <ReassignDialog
          workOrder={workOrder}
          card={reassigning}
          people={people}
          teams={teams}
          busy={busy}
          error={error}
          onClose={() => {
            setReassigning(null);
            setError(null);
          }}
          onReassign={async (to, note) => {
            const ok = await run(() => api(`/api/cards/${reassigning.id}/reassign`, { method: "POST", json: { to, note, version: reassigning.version } }));
            if (ok) setReassigning(null);
          }}
        />
      )}
    </div>
  );
}

type Choice = { key: string; label: string; to: { userId: number } | { teamId: number } };

/** Reassign: a person (or a team) of the card's same area, found by name, and an optional note. */
function ReassignDialog({
  workOrder,
  card,
  people,
  teams,
  busy,
  error,
  onClose,
  onReassign,
}: {
  workOrder: string;
  card: NowWithCardDTO;
  people: AssigneeDTO[];
  teams: TeamDTO[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onReassign: (to: Choice["to"], note: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [pick, setPick] = useState<Choice | null>(null);
  const [note, setNote] = useState("");
  const dialogRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Once per open dialog: a refresh behind it must not move the cursor while someone types.
  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && isTopDialog(dialogRef.current) && onCloseRef.current();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const crews = teams.filter((t) => t.members.length > 0);
  const allowed = reassignChoices(people, crews, card);
  const choices: Choice[] = [
    ...crews.filter((t) => allowed.teams.includes(t.id)).map((t) => ({ key: `team:${t.id}`, label: t.name, to: { teamId: t.id } })),
    ...people.filter((p) => allowed.people.includes(p.id)).map((p) => ({ key: `user:${p.id}`, label: p.fullName, to: { userId: p.id } })),
  ];
  const q = query.trim().toLowerCase();
  const shown = choices.filter((c) => !q || c.label.toLowerCase().includes(q));
  const area = AREA_LABEL[card.roleId] ?? card.roleId;

  // On the body: the sticky Send to panel is its own stacking context, which would trap the overlay under the header.
  return createPortal(
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6">
      <div className="animate-fade-in absolute inset-0 bg-black/25 backdrop-blur-[3px]" onClick={onClose} aria-hidden="true" />
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Reassign #${workOrder}`}
        className="glass-strong animate-sheet-in relative max-h-[92dvh] w-full overflow-x-hidden overflow-y-auto rounded-t-[var(--radius-panel)] p-5 sm:max-w-md sm:rounded-[var(--radius-panel)]"
      >
        <h2 className="text-lg font-bold">Reassign #{workOrder}</h2>
        <p className="mt-1 mb-4 text-sm text-text-2">
          {area} · now with {card.holder}. Fields, photos and history stay with the card.
        </p>

        <label htmlFor="reassign-to" className="mb-1 block text-[13px] font-medium text-text-2">
          To
        </label>
        {pick ? (
          <div className="flex min-h-11 items-center justify-between rounded-[var(--radius-control)] bg-surface-2 px-3">
            <span className="font-semibold">{pick.label}</span>
            <button type="button" className="text-sm text-accent" onClick={() => setPick(null)}>
              Change
            </button>
          </div>
        ) : (
          <>
            <input
              id="reassign-to"
              ref={searchRef}
              className="field"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search people in ${area}`}
              autoComplete="off"
              role="combobox"
              aria-expanded="true"
              aria-controls="reassign-to-list"
            />
            <ul id="reassign-to-list" role="listbox" aria-label="People" className="mt-1 max-h-44 overflow-y-auto rounded-xl bg-surface-2">
              {shown.map((c) => (
                <li
                  key={c.key}
                  role="option"
                  aria-selected="false"
                  tabIndex={0}
                  className="flex min-h-11 cursor-pointer items-center px-3 text-sm hover:bg-surface-strong"
                  onClick={() => setPick(c)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setPick(c)}
                >
                  {c.label}
                </li>
              ))}
              {shown.length === 0 && <li className="px-3 py-3 text-sm text-text-3">{choices.length ? "No match." : `Nobody else works in ${area}.`}</li>}
            </ul>
          </>
        )}

        <label htmlFor="reassign-note" className="mt-4 mb-1 block text-[13px] font-medium text-text-2">
          Note (optional)
        </label>
        <textarea
          id="reassign-note"
          className="field min-h-20 py-2"
          maxLength={300}
          placeholder="Becomes the new What to do"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />

        {error && (
          <p role="alert" className="mt-3 rounded-xl bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn-primary" disabled={busy || !pick} onClick={() => pick && onReassign(pick.to, note.trim())}>
            Reassign
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
