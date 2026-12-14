import type { CardFields } from "../../shared/cards";
import { approvalKind } from "../../shared/handoff";
import { deriveTimeBucket, todayInBusinessTz } from "../../shared/rules";
import type { CardDTO } from "../../shared/types";
import { ServiceError } from "../dockets/errors";
import type { CardRow } from "./service";

type HeaderRow = {
  work_order: string;
  customer: string | null;
  account_manager: string | null;
  project: string | null;
  address: string | null;
  due_iso: string | null;
  due_raw: string | null;
  due_rush: number | null;
  form_json: string | null;
};

// D1 accepts at most 100 bound parameters per statement: lists go in as one JSON array (json_each),
// joined to the table so each lookup still uses its index.
const list = (xs: unknown[]) => JSON.stringify(xs);

/** Builds DTOs for cards, with the docket header from the mirror and the virtual docket. */
export async function toCardDTOs(db: D1Database, userId: number, rows: CardRow[], now = new Date()): Promise<CardDTO[]> {
  if (rows.length === 0) return [];
  const wos = [...new Set(rows.map((r) => r.work_order))];
  const { results: headers } = await db
    .prepare(
      `SELECT v.work_order, d.customer, d.account_manager, d.project, d.address, d.due_iso, d.due_raw, d.due_rush, v.form_json
       FROM json_each(?1) j CROSS JOIN virtual_dockets v ON v.work_order = j.value LEFT JOIN dockets d ON d.work_order = v.work_order`,
    )
    .bind(list(wos))
    .all<HeaderRow>();
  const { results: siblings } = await db
    .prepare(
      // Covered by idx_cards_wo_job (migration 0017); sorted here, not in a temp b-tree D1 would count.
      // Only designer cards read their row, for the File name every card shows (deferred seek).
      `SELECT c.work_order, c.job_sort, c.step, c.role_id, c.id,
         CASE WHEN c.role_id = 'designer' THEN json_extract(c.fields_json, '$.file') END AS file
       FROM json_each(?1) j CROSS JOIN cards c ON c.work_order = j.value`,
    )
    .bind(list(wos))
    .all<{ work_order: string; job_sort: number; step: number; role_id: string; id: number; file: unknown }>();
  // The file name every card shows: the newest designer card's, else the docket's SAVED AS.
  const fileOf = new Map<string, { id: number; file: string }>();
  for (const f of siblings) {
    const name = typeof f.file === "string" ? f.file.trim() : "";
    const had = fileOf.get(f.work_order);
    if (name && (!had || f.id > had.id)) fileOf.set(f.work_order, { id: f.id, file: name });
  }
  const jobs = new Map<string, typeof siblings>();
  for (const sib of [...siblings].sort((a, b) => a.step - b.step)) {
    const key = `${sib.work_order}|${sib.job_sort}`;
    jobs.set(key, [...(jobs.get(key) ?? []), sib]);
  }
  const userIds = [...new Set(rows.flatMap((r) => [r.claimed_by, r.returned_by, r.from_user_id]).filter((x): x is number => x !== null))];
  const names = new Map<number, string>();
  if (userIds.length) {
    const { results } = await db
      .prepare("SELECT u.id, u.full_name FROM json_each(?1) j CROSS JOIN users u ON u.id = j.value")
      .bind(list(userIds))
      .all<{ id: number; full_name: string }>();
    for (const u of results) names.set(u.id, u.full_name);
  }
  const teamIds = [...new Set(rows.map((r) => r.team_id).filter((x): x is number => x !== null))];
  const teams = new Map<number, string>();
  if (teamIds.length) {
    const { results } = await db
      .prepare("SELECT t.id, t.name FROM json_each(?1) j CROSS JOIN teams t ON t.id = j.value")
      .bind(list(teamIds))
      .all<{ id: number; name: string }>();
    for (const t of results) teams.set(t.id, t.name);
  }
  const seen = new Map<number, string>();
  const { results: seenRows } = await db
    .prepare("SELECT s.card_id, s.seen_at FROM json_each(?2) j CROSS JOIN card_seen s ON s.user_id = ?1 AND s.card_id = j.value")
    .bind(userId, list(rows.map((r) => r.id)))
    .all<{ card_id: number; seen_at: string }>();
  for (const s of seenRows) seen.set(s.card_id, s.seen_at);
  const today = todayInBusinessTz(now);

  return rows.map((r) => {
    const h = headers.find((x) => x.work_order === r.work_order);
    const job = jobs.get(`${r.work_order}|${r.job_sort}`) ?? [];
    const assignees = JSON.parse(r.assignee_ids) as number[];
    const form = h?.form_json ? (JSON.parse(h.form_json) as { proofRequired?: boolean; savedAs?: string }) : {};
    const seenAt = seen.get(r.id);
    return {
      id: r.id,
      workOrder: r.work_order,
      jobName: r.job_name,
      step: r.step,
      roleId: r.role_id,
      status: r.status,
      assigneeIds: assignees,
      team: assignees.length === 0,
      teamName: r.team_id !== null ? (teams.get(r.team_id) ?? null) : null,
      claimedBy: r.claimed_by ? { id: r.claimed_by, name: names.get(r.claimed_by) ?? "Someone" } : null,
      fields: JSON.parse(r.fields_json) as CardFields,
      returned: r.returned_reason ? { reason: r.returned_reason, by: names.get(r.returned_by ?? -1) ?? "Someone" } : null,
      version: r.version,
      activatedAt: r.activated_at,
      isNew: r.status === "active" && (!seenAt || (r.activated_at !== null && seenAt < r.activated_at)),
      nextRoleId: job.find((s) => s.step === r.step + 1)?.role_id ?? null,
      // Only route cards go back by step; a hand-off card goes back to whoever handed it over.
      earlier: r.handoff ? [] : job.filter((s) => s.step < r.step).map((s) => ({ step: s.step, roleId: s.role_id })),
      handoff: r.handoff === 1,
      instruction: r.instruction,
      from: r.from_user_id ? { id: r.from_user_id, name: names.get(r.from_user_id) ?? "Someone" } : null,
      stage: r.stage,
      withdrawn: Boolean(r.withdrawn_at),
      approval: r.stage ? null : approvalKind(r.role_id),
      waitingClient: r.waiting_client ?? null,
      header: {
        customer: h?.customer ?? null,
        accountManager: h?.account_manager ?? null,
        project: h?.project ?? null,
        address: h?.address ?? null,
        bucket: deriveTimeBucket(h?.due_iso ?? null, h?.due_rush === 1, today).bucket,
        dueIso: h?.due_iso ?? null,
        dueRaw: h?.due_raw ?? null,
        proofRequired: form.proofRequired === true,
        fileName: fileOf.get(r.work_order)?.file ?? (form.savedAs?.trim() || null),
      },
    };
  });
}

export async function cardDTO(db: D1Database, userId: number, id: number): Promise<CardDTO> {
  const row = await db.prepare("SELECT * FROM cards WHERE id = ?").bind(id).first<CardRow>();
  if (!row) throw new ServiceError(404, "Card not found");
  return (await toCardDTOs(db, userId, [row]))[0];
}
