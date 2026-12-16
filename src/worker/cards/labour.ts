import { LABOUR_ROWS, type DocketForm } from "../../shared/docketForm";
import { firstName, LABOUR_FILLS_KEPT, labourWork, nextEmptyLabourRow, type LabourFill, type LabourRow } from "../../shared/labour";
import { todayInBusinessTz } from "../../shared/rules";
import type { CardRow } from "./service";

/**
 * Labour autofill (spec 2026-12-08-labour-autofill-design.md): when a production card finishes its
 * part (Done, Continue, Proof sent, Sample sent), the docket's next empty LABOUR row gets who did
 * it, the area and the date, in the same batch as the move.
 */
export type LabourPlan = { wo: string; row: LabourRow; full: boolean; write: D1PreparedStatement | null };

type VirtualLabour = { form_json: string; version: number; labour_fills: string };

const readVirtual = (db: D1Database, wo: string) =>
  db
    .prepare("SELECT form_json, version, labour_fills FROM virtual_dockets WHERE work_order = ? AND state = 'saved' AND deleted_at IS NULL")
    .bind(wo)
    .first<VirtualLabour>();

/** The guarded write of `row` into the first empty row, or null when the table is full. */
function writeStmt(db: D1Database, wo: string, v: VirtualLabour, row: LabourRow): D1PreparedStatement | null {
  const form = JSON.parse(v.form_json) as Partial<DocketForm>;
  const labour = Array.from({ length: Math.max(LABOUR_ROWS, form.labour?.length ?? 0) }, (_, i) => form.labour?.[i] ?? { name: "", work: "", hrs: "", date: "" });
  const index = nextEmptyLabourRow(labour);
  if (index < 0) return null;
  labour[index] = row;
  const fills = [...(JSON.parse(v.labour_fills) as LabourFill[]), { version: v.version + 1, index, row }].slice(-LABOUR_FILLS_KEPT);
  // Guarded by version: an editor save or another fill in between makes this a no-op (retried).
  return db
    .prepare(
      `UPDATE virtual_dockets SET form_json = json_set(form_json, '$.labour', json(?1)), version = version + 1, labour_fills = ?2
       WHERE work_order = ?3 AND version = ?4`,
    )
    .bind(JSON.stringify(labour), JSON.stringify(fills), wo, v.version);
}

/**
 * What this move writes in LABOUR. Null for the creator's card and for a docket without a virtual
 * docket. `full` = no empty row (nothing is written; the move's History says so).
 */
export async function planLabourFill(
  db: D1Database,
  card: Pick<CardRow, "work_order" | "stage" | "assignee_ids" | "team_id" | "role_id" | "fields_json">,
  actorId: number,
  now: Date,
): Promise<LabourPlan | null> {
  if (card.stage !== null) return null;
  try {
    const v = await readVirtual(db, card.work_order);
    if (!v) return null;
    // The person the card was sent to; a team card (or an old area card) names whoever moved it.
    const sentTo = card.team_id === null ? ((JSON.parse(card.assignee_ids) as number[])[0] ?? null) : null;
    const who = await db.prepare("SELECT full_name FROM users WHERE id = ?").bind(sentTo ?? actorId).first<{ full_name: string }>();
    const row: LabourRow = {
      name: firstName(who?.full_name ?? ""),
      work: labourWork(card.role_id, JSON.parse(card.fields_json) as Record<string, unknown>),
      hrs: "",
      date: todayInBusinessTz(now),
    };
    const write = writeStmt(db, card.work_order, v, row);
    return { wo: card.work_order, row, full: write === null, write };
  } catch {
    // The LABOUR row is a convenience: a bad stored form never blocks the move itself.
    return null;
  }
}

/** Extra History detail for the move: a full table is noted on the card. */
export const labourDetail = (plan: LabourPlan | null) => (plan?.full ? { labourFull: true } : {});

/**
 * Runs the move's statements and the labour write in one batch. If the docket changed between the
 * plan and the batch (version guard), the row is written again on its own (never over a written row).
 */
export async function batchWithLabour(db: D1Database, stmts: D1PreparedStatement[], plan: LabourPlan | null): Promise<void> {
  if (!plan?.write) {
    await db.batch(stmts);
    return;
  }
  let results: D1Result[];
  try {
    results = await db.batch([...stmts, plan.write]);
  } catch {
    // The labour write failed (e.g. a malformed stored form): the move goes through without it.
    await db.batch(stmts);
    return;
  }
  if (results[results.length - 1].meta.changes > 0) return;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const v = await readVirtual(db, plan.wo);
      const write = v && writeStmt(db, plan.wo, v, plan.row);
      if (!write || (await write.run()).meta.changes > 0) return;
    }
  } catch {
    /* the move is already saved; the row is best effort */
  }
}
