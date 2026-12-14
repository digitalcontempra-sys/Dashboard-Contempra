import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { dayLabel, timeLabel } from "../../shared/scheduledTasks";
import type { ScheduledTaskDTO, ScheduleHistoryPage } from "../../shared/types";
import { api } from "../api";
import { useAuth } from "../auth";
import { Icon } from "../components/Icon";
import { isTopDialog } from "../components/topDialog";
import { NewTaskCardDialog } from "./NewTaskCard";
import { firstName, weekdayTime } from "./time";

const TASK_STYLE = {
  background: "var(--task-bg)",
  borderColor: "var(--task-border)",
  color: "var(--task-ink)",
};

const status = (s: ScheduledTaskDTO) =>
  s.paused ? "Paused" : s.next ? `Next: ${dayLabel(s.next)}` : "Ended";
const dates = (s: ScheduledTaskDTO) =>
  `Starts ${dayLabel(s.startsOn)}${s.endsOn ? ` · Ends ${dayLabel(s.endsOn)}` : ""}`;
const recipients = (s: ScheduledTaskDTO, meId: number | undefined) =>
  `To ${s.to.map((t) => (t.id === meId ? "Me" : t.name)).join(", ")}`;

/** My schedules (an admin: everyone's), newest first. Opening one manages it. */
export function ScheduledList() {
  const { user } = useAuth();
  const [openId, setOpenId] = useState<number | null>(null);
  const list = useQuery({
    queryKey: ["scheduled-tasks"],
    queryFn: () => api<ScheduledTaskDTO[]>("/api/scheduled-tasks"),
  });

  if (list.error)
    return <p className="py-6 text-danger">{(list.error as Error).message}</p>;
  if (!list.data) return null;
  if (list.data.length === 0) {
    return (
      <div className="card px-6 py-14 text-center text-text-2">
        No scheduled tasks yet. Choose Repeat in New Task Card.
      </div>
    );
  }
  const open = list.data.find((s) => s.id === openId) ?? null;
  return (
    <>
      <ul className="card divide-y divide-border overflow-hidden">
        {list.data.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              className="flex w-full min-w-0 flex-col items-start gap-1 px-4 py-3 text-left hover:bg-surface-2"
              onClick={() => setOpenId(s.id)}
            >
              <span className="line-clamp-2 text-sm font-semibold break-words">
                {s.note}
              </span>
              <span className="text-sm text-text-2">{`${s.label} · ${timeLabel(s.time)}`}</span>
              <span className="text-xs text-text-2">
                {recipients(s, user?.id)}
              </span>
              <span className="text-xs text-text-3">{dates(s)}</span>
              <span className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-xs font-semibold ${s.paused ? "text-text-3" : "text-ok"}`}
                >
                  {status(s)}
                </span>
                {s.createdBy.id !== user?.id && (
                  <span className="text-xs text-text-3">{`By ${s.createdBy.name}`}</span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <ScheduleView
          key={open.id}
          schedule={open}
          onClose={() => setOpenId(null)}
        />
      )}
    </>
  );
}

/** One schedule: its details, Edit / Pause or Resume / Delete, and the cards it made. */
export function ScheduleView({
  schedule: s,
  onClose,
}: {
  schedule: ScheduledTaskDTO;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) =>
      e.key === "Escape" &&
      isTopDialog(dialogRef.current) &&
      onCloseRef.current();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const history = useInfiniteQuery({
    queryKey: ["scheduled-tasks", s.id, "history"],
    queryFn: ({ pageParam }) =>
      api<ScheduleHistoryPage>(
        `/api/scheduled-tasks/${s.id}/history?page=${pageParam}`,
      ),
    initialPageParam: 1,
    getNextPageParam: (last, pages) =>
      last.hasMore ? pages.length + 1 : undefined,
  });

  async function act(path: string, method: "POST" | "DELETE", close = false) {
    setBusy(true);
    setError(null);
    try {
      await api(path, { method });
      void qc.invalidateQueries({ queryKey: ["scheduled-tasks"] });
      if (close) onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const items = history.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center sm:items-center sm:p-6">
      <div
        className="animate-fade-in absolute inset-0 bg-black/25 backdrop-blur-[3px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Scheduled task"
        style={TASK_STYLE}
        className="animate-sheet-in relative max-h-[92dvh] w-full overflow-x-hidden overflow-y-auto rounded-t-[var(--radius-panel)] border p-5 shadow-[var(--shadow-lift)] sm:max-w-md sm:rounded-[var(--radius-panel)]"
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <span className="rounded-md bg-black/10 px-1.5 py-px text-[10px] font-black uppercase tracking-wide">
              Scheduled
            </span>
            <p className="mt-2 text-sm font-semibold opacity-80">{`${s.label} · ${timeLabel(s.time)}`}</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close"
            className="grid size-11 place-items-center rounded-full bg-black/10"
            onClick={onClose}
          >
            <Icon name="close" className="size-4" />
          </button>
        </div>
        <p className="mt-3 text-[16px] leading-relaxed break-words whitespace-pre-wrap">
          {s.note}
        </p>
        <p className="mt-2 text-sm">{recipients(s, user?.id)}</p>
        <p className="text-sm opacity-80">{dates(s)}</p>
        <p className="mt-1 text-sm font-semibold">{status(s)}</p>
        {error && (
          <p role="alert" className="mt-3 text-sm font-medium text-danger">
            {error}
          </p>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="btn-ghost"
            disabled={busy}
            onClick={() =>
              window.confirm(
                "Delete this schedule? Cards already sent stay.",
              ) && void act(`/api/scheduled-tasks/${s.id}`, "DELETE", true)
            }
          >
            Delete
          </button>
          <button
            type="button"
            className="btn-ghost"
            disabled={busy}
            onClick={() =>
              void act(
                `/api/scheduled-tasks/${s.id}/${s.paused ? "resume" : "pause"}`,
                "POST",
              )
            }
          >
            {s.paused ? "Resume" : "Pause"}
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
        </div>

        <h3 className="mt-5 mb-2 text-xs font-semibold uppercase tracking-wide opacity-70">
          History
        </h3>
        {history.error && (
          <p className="text-sm text-danger">
            {(history.error as Error).message}
          </p>
        )}
        {history.data && items.length === 0 && (
          <p className="text-sm opacity-70">No cards yet.</p>
        )}
        {items.length > 0 && (
          <ul
            aria-label="Schedule history"
            className="divide-y divide-black/10 rounded-xl bg-black/5"
          >
            {items.map((h) => (
              <li key={h.id} className="px-3 py-2 text-sm">
                {`${dayLabel(h.date)} · ${firstName(h.to.name)} · `}
                {h.status === "done" ? (
                  <span className="font-semibold text-ok">{`Done ${weekdayTime(h.doneAt ?? h.date)}`}</span>
                ) : (
                  <span
                    className={`font-semibold ${h.overdue ? "text-danger" : ""}`}
                  >
                    Open
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {history.hasNextPage && (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              className="btn-ghost"
              disabled={history.isFetchingNextPage}
              onClick={() => void history.fetchNextPage()}
            >
              Show more
            </button>
          </div>
        )}
        {/* Portal: this sheet animates with a transform, which would trap a fixed overlay inside it. */}
        {editing &&
          createPortal(
            <NewTaskCardDialog
              schedule={s}
              onClose={() => setEditing(false)}
              onSent={() => setEditing(false)}
            />,
            document.body,
          )}
      </section>
    </div>
  );
}
