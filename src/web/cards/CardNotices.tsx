import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { MyCardsSummary } from "../../shared/types";
import { api } from "../api";
import { alertsInterval } from "./useCardAlerts";

/**
 * My Cards: a manager reassigned or took back one of my cards. The notices come with the alerts
 * summary (same query as the badge, which counts them) and stay until Got it.
 */
export function CardNotices() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["my-cards-summary"],
    queryFn: () => api<MyCardsSummary>("/api/my-cards/summary"),
    refetchInterval: alertsInterval,
    refetchIntervalInBackground: true,
  });
  const [busy, setBusy] = useState(false);
  const notices = data?.notices ?? [];
  if (notices.length === 0) return null;

  async function gotIt() {
    setBusy(true);
    try {
      await api("/api/card-notices/seen", { method: "POST" });
      qc.setQueryData<MyCardsSummary>(["my-cards-summary"], (s) =>
        s ? { ...s, notices: [], newCount: Math.max(0, s.newCount - notices.length) } : s,
      );
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["my-cards-summary"] });
    }
  }

  return (
    <section aria-label="Card changes" className="mb-4 rounded-2xl bg-warn-soft px-4 py-3">
      <ul className="space-y-1 text-sm font-semibold text-warn">
        {notices.map((n) => (
          <li key={n.id} className="break-words">
            {n.text}
          </li>
        ))}
      </ul>
      <button type="button" className="btn-ghost mt-2 min-h-9 px-3 text-xs" disabled={busy} onClick={() => void gotIt()}>
        Got it
      </button>
    </section>
  );
}
