import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { CardEventDTO } from "../../shared/types";
import { api } from "../api";
import { eventTime } from "../components/DocketHistory";

/** The docket's moves on the card itself: closed until tapped, loaded only then. */
export function CardHistory({ cardId }: { cardId: number }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="mt-5 border-t border-border pt-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? `card-history-${cardId}` : undefined}
        className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-semibold text-text-2 transition hover:text-text"
        onClick={() => setOpen((o) => !o)}
      >
        History
        <span aria-hidden="true" className={`text-xs transition-transform ${open ? "rotate-180" : ""}`}>
          ▾
        </span>
      </button>
      {open && (
        <div id={`card-history-${cardId}`}>
          <HistoryList cardId={cardId} />
        </div>
      )}
    </section>
  );
}

function HistoryList({ cardId }: { cardId: number }) {
  const { data, isPending, error } = useQuery({
    queryKey: ["card-history", cardId],
    queryFn: () => api<CardEventDTO[]>(`/api/cards/${cardId}/history`),
  });
  if (error) return <p className="py-2 text-sm text-danger">{(error as Error).message}</p>;
  if (isPending) return <p className="py-2 text-sm text-text-3">Loading…</p>;
  if (data.length === 0) return <p className="py-2 text-sm text-text-2">No history yet.</p>;
  return (
    <ol aria-label="Card history" className="mt-1 space-y-1.5 border-l-2 border-border pl-4">
      {data.map((e, i) => (
        <li
          key={i}
          className={`relative text-sm break-words ${
            e.action === "sent_back" ? "font-semibold text-danger" : e.thisCard ? "font-medium text-text" : "text-text-2"
          }`}
        >
          {e.thisCard && <span aria-hidden="true" className="absolute top-1.5 -left-[21px] size-2.5 rounded-full bg-accent" />}
          {eventTime(e.at)} · {e.area} · {e.user ?? "—"} · {e.detail}
          {e.thisCard && <span className="sr-only"> · This card</span>}
        </li>
      ))}
    </ol>
  );
}
