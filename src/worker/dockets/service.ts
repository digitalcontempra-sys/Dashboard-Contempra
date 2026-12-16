import { hasCards, parseHandoff, startHandoff } from "../cards/handoff";
import { reconcileCards } from "../cards/service";
import { docketFileName, packedAt } from "../cards/packed";
import { queueCardSheet } from "../cards/sheetSync";
import {
  cancelStamp,
  emptyForm,
  formFromDocket,
  stripPrices,
  toSheetCells,
  WHOLE_DOCKET,
  type DocketForm,
  type ProductionJob,
} from "../../shared/docketForm";
import { mergeLabourFills, type LabourFill } from "../../shared/labour";
import type { SessionUser, VirtualDocketDTO } from "../../shared/types";
import { forgetAccountManagersIfNew, getDocket } from "../db/dockets";
import type { Env } from "../env";
import { getGateways } from "../google/gateways";
import { GoogleDisconnectedError } from "../google/oauth";
import type { RowCells } from "../google/sheets";
import { EXPECTED_HEADERS, mapSheet } from "../sheet/mapRows";
import { UPSERT_SQL, upsertParams } from "../sync/syncDockets";
import { ServiceError } from "./errors";
import { SHEET_LOCK, withLock } from "./lock";
import { userCodes } from "../users/codes";

/** All app writes to the sheet go through this lease. */
export { SHEET_LOCK } from "./lock";

export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;
const MAX_WO_ATTEMPTS = 5;
const COLUMNS = "ABCDEFGHIJKLMNOP".split("");
export const SAVE_FAILED = "Could not save to Google Sheet. Nothing was saved. Try again.";
const UPDATE_FAILED = "Could not update the Google Sheet. Try again.";
const ROW_GONE = "This work order is no longer in the Google Sheet";

export { ServiceError };

type VirtualRow = {
  work_order: string;
  state: string;
  form_json: string;
  version: number;
  pdf_key: string | null;
  drive_file_id: string | null;
  drive_link: string | null;
  drive_status: string;
  pdf_version: number | null;
  updated_by: number | null;
  deleted_at: string | null;
  deleted_row_json: string | null;
  new_order: number;
  labour_fills: string;
};

const fillsOf = (row: Pick<VirtualRow, "labour_fills"> | null): LabourFill[] => (row ? (JSON.parse(row.labour_fills ?? "[]") as LabourFill[]) : []);

/** Google failures become user-facing errors; a disconnected account says so. */
function googleError(e: unknown, message: string): ServiceError {
  if (e instanceof ServiceError) return e;
  if (e instanceof GoogleDisconnectedError) return new ServiceError(503, e.message);
  return new ServiceError(502, message);
}

const toRowValues = (cells: RowCells): unknown[] => COLUMNS.map((c) => cells[c] ?? "");
const toCells = (values: unknown[]): RowCells => Object.fromEntries(COLUMNS.map((c, i) => [c, (values[i] ?? "") as never]));

/** Refreshes the D1 mirror from one sheet row so the dashboard updates without waiting for the sync. */
export async function upsertMirror(db: D1Database, values: unknown[], sheetRow: number): Promise<void> {
  const { dockets } = await mapSheet([EXPECTED_HEADERS, values], sheetRow);
  const d = dockets[0];
  if (!d) return;
  await db.prepare(UPSERT_SQL).bind(...upsertParams(d, new Date().toISOString())).run();
  await forgetAccountManagersIfNew(db, [d.accountManager]);
}

export async function readRow(env: Env, row: number): Promise<unknown[]> {
  const values = await getGateways(env).sheet.readRange(`Contempra!A${row}:P${row}`);
  return values[0] ?? [];
}

async function loadVirtual(db: D1Database, wo: string): Promise<VirtualRow | null> {
  return db.prepare("SELECT * FROM virtual_dockets WHERE work_order = ?").bind(wo).first<VirtualRow>();
}

async function loadJobs(db: D1Database, wo: string): Promise<ProductionJob[]> {
  const { results } = await db
    .prepare(
      `SELECT j.id, j.name, s.role_id, s.assignee_ids FROM docket_jobs j
       LEFT JOIN job_steps s ON s.job_id = j.id WHERE j.work_order = ? ORDER BY j.sort, s.step`,
    )
    .bind(wo)
    .all<{ id: number; name: string; role_id: string | null; assignee_ids: string | null }>();
  const jobs = new Map<number, ProductionJob>();
  for (const r of results) {
    const job = jobs.get(r.id) ?? { name: r.name, steps: [] };
    if (r.role_id) job.steps.push({ roleId: r.role_id, assigneeIds: JSON.parse(r.assignee_ids ?? "[]") });
    jobs.set(r.id, job);
  }
  return jobs.size ? [...jobs.values()] : [{ name: WHOLE_DOCKET, steps: [] }];
}

async function validateJobs(db: D1Database, jobs: ProductionJob[] | undefined): Promise<ProductionJob[]> {
  const list = jobs?.length ? jobs : [{ name: WHOLE_DOCKET, steps: [] }];
  const { results } = await db.prepare("SELECT id FROM roles").all<{ id: string }>();
  const known = new Set(results.map((r) => r.id));
  for (const j of list) {
    if (!j.name?.trim()) throw new ServiceError(400, "Every job needs a name");
    for (const s of j.steps) if (!known.has(s.roleId)) throw new ServiceError(400, `Unknown role: ${s.roleId}`);
  }
  return list;
}

function jobStatements(db: D1Database, wo: string, jobs: ProductionJob[]): D1PreparedStatement[] {
  const stmts = [db.prepare("DELETE FROM docket_jobs WHERE work_order = ?").bind(wo)];
  jobs.forEach((j, i) => {
    // Job ids are derived so steps can reference them inside the same batch.
    const id = `(SELECT id FROM docket_jobs WHERE work_order = ? AND sort = ${i})`;
    stmts.push(db.prepare("INSERT INTO docket_jobs (work_order, name, sort) VALUES (?, ?, ?)").bind(wo, j.name.trim(), i));
    j.steps.forEach((s, step) =>
      stmts.push(
        db
          .prepare(`INSERT INTO job_steps (job_id, step, role_id, assignee_ids) VALUES (${id}, ?, ?, ?)`)
          .bind(wo, step, s.roleId, JSON.stringify(s.assigneeIds ?? [])),
      ),
    );
  });
  return stmts;
}

/** `allowMissingCustomer` is only for the WhatsApp assistant (RPC); no HTTP route passes it. */
function validateForm(form: DocketForm | undefined, allowMissingCustomer = false): DocketForm {
  if (!form || (!allowMissingCustomer && !form.forName?.trim())) throw new ServiceError(400, "FOR is required");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date ?? "")) throw new ServiceError(400, "DATE is not valid");
  return form;
}

/** "Save as New Order": only the customer and a note (the description), and nobody to hand it to yet. */
function validateNewOrder(form: DocketForm, input: { newOrder?: unknown; handoff?: unknown; jobs?: ProductionJob[] }): boolean {
  if (input.newOrder !== true) return false;
  const routed = Array.isArray(input.jobs) && input.jobs.some((j) => j?.steps?.length);
  if (input.handoff !== undefined || routed) throw new ServiceError(400, "A new order is saved without Send to.");
  if (!form.body?.trim()) throw new ServiceError(400, "Write what's missing in the description (for example, waiting for measurements).");
  return true;
}

async function toDto(db: D1Database, row: VirtualRow, jobs: ProductionJob[], actor: SessionUser): Promise<VirtualDocketDTO> {
  const form = JSON.parse(row.form_json) as DocketForm;
  return {
    workOrder: row.work_order,
    inProduction: await hasCards(db, row.work_order),
    newOrder: row.new_order === 1,
    form: actor.accessLevel === "staff" ? stripPrices(form) : form,
    jobs,
    version: row.version,
    source: "virtual",
    pdf: {
      stored: Boolean(row.pdf_key) && row.pdf_version === row.version,
      // The Drive copy includes prices, so Staff never get its link.
      driveLink: actor.accessLevel === "staff" ? null : row.drive_link,
      driveStatus: row.drive_status,
    },
    deletedAt: row.deleted_at,
    sheet: await sheetExtras(db, row.work_order),
    packed: await packedAt(db, row.work_order),
    fileName: await docketFileName(db, row.work_order, form.savedAs),
    labourFills: fillsOf(row),
  };
}

async function sheetExtras(db: D1Database, wo: string): Promise<VirtualDocketDTO["sheet"]> {
  const r = await db.prepare("SELECT notes FROM dockets WHERE work_order = ?").bind(wo).first<{ notes: string | null }>();
  return { notes: r?.notes ?? null };
}

export async function nextWorkOrder(env: Env): Promise<number> {
  const db = env.DB;
  const mirror = await db.prepare("SELECT max(CAST(work_order AS INTEGER)) AS n FROM dockets").first<{ n: number | null }>();
  const virt = await db.prepare("SELECT max(CAST(work_order AS INTEGER)) AS n FROM virtual_dockets").first<{ n: number | null }>();
  const top = await getGateways(env).sheet.readRange("Contempra!C2:C51");
  const sheetMax = Math.max(0, ...top.map((r) => Number(r?.[0])).filter((n) => Number.isInteger(n)));
  return Math.max(mirror?.n ?? 0, virt?.n ?? 0, sheetMax) + 1;
}

export async function createDocket(
  env: Env,
  actor: SessionUser,
  input: { form?: DocketForm; jobs?: ProductionJob[]; handoff?: unknown; newOrder?: unknown },
  options: {
    allowMissingCustomer?: boolean;
    onWorkOrderReserved?: (workOrder: string) => Promise<void>;
  } = {},
): Promise<VirtualDocketDTO> {
  const db = env.DB;
  // SALESPERSON (sheet J) is the creator's main code: it makes the docket theirs in My Dockets.
  const [code] = await userCodes(db, actor.id);
  if (!code) throw new ServiceError(400, "Ask an admin to set your initials first.");
  const form = { ...validateForm(input.form, options.allowMissingCustomer === true), salesperson: code };
  const newOrder = validateNewOrder(form, input);
  const jobs = await validateJobs(db, input.jobs);
  const targets = input.handoff === undefined ? null : await parseHandoff(db, input.handoff, actor);
  const now = new Date().toISOString();

  // Reserve the number in D1 first: the primary key makes two saves at once pick different numbers.
  let wo = "";
  try {
    let candidate = await nextWorkOrder(env);
    for (let attempt = 0; attempt < MAX_WO_ATTEMPTS && !wo; attempt++, candidate++) {
      const ok = await db
        .prepare(
          `INSERT INTO virtual_dockets (work_order, state, form_json, created_by, created_at, updated_by, updated_at, new_order)
           VALUES (?, 'saving', ?, ?, ?, ?, ?, ?) ON CONFLICT (work_order) DO NOTHING`,
        )
        .bind(String(candidate), JSON.stringify(form), actor.id, now, actor.id, now, newOrder ? 1 : 0)
        .run();
      if (ok.meta.changes > 0) wo = String(candidate);
    }
  } catch (e) {
    throw googleError(e, SAVE_FAILED);
  }
  if (!wo) throw new ServiceError(409, "Could not reserve a work order number. Try again.");
  // The assistant records the number before Google is called, so a lost response can be reconciled.
  if (options.onWorkOrderReserved) await options.onWorkOrderReserved(wo);
  const cells = toSheetCells(form, wo, "create");
  const sheet = getGateways(env).sheet;
  try {
    await withLock(db, SHEET_LOCK, async () => {
      try {
        await sheet.insertTopRow(cells);
      } catch (e) {
        // The response may be lost after Google applied the insert: if the row exists, the save went through.
        const landed = await sheet.findRow(wo).catch(() => null);
        if (landed === null) throw e;
      }
    });
  } catch (e) {
    // With a reservation callback the caller owns the outcome (it marks the request for review): keep the row.
    if (!options.onWorkOrderReserved) {
      await db.prepare("DELETE FROM virtual_dockets WHERE work_order = ? AND state = 'saving'").bind(wo).run();
    }
    throw googleError(e, SAVE_FAILED);
  }
  await db.batch([
    db.prepare("UPDATE virtual_dockets SET state = 'saved' WHERE work_order = ?").bind(wo),
    ...jobStatements(db, wo, jobs),
  ]);
  // An old fixed route (API only) still makes route cards; the app hands the docket to people.
  if (targets) await startHandoff(db, wo, actor.id, targets, now);
  else await reconcileCards(db, wo, jobs, actor.id, now);
  // ROLE and STATUS say who has the new order and that it waits for more info.
  if (newOrder) await queueCardSheet(db, wo);
  await upsertMirror(db, toRowValues(cells), 2);
  return toDto(db, (await loadVirtual(db, wo))!, jobs, actor);
}

export async function getVirtualDocket(env: Env, actor: SessionUser, wo: string): Promise<VirtualDocketDTO> {
  const db = env.DB;
  const row = await loadVirtual(db, wo);
  if (row && row.state === "saved") return toDto(db, row, await loadJobs(db, wo), actor);
  const detail = await getDocket(db, wo, new Date());
  if (!detail) throw new ServiceError(404, "Work order not found");
  const form = formFromDocket(detail);
  return {
    workOrder: wo,
    form: actor.accessLevel === "staff" ? stripPrices(form) : form,
    jobs: [{ name: WHOLE_DOCKET, steps: [] }],
    inProduction: false,
    newOrder: false,
    version: 0,
    source: "sheet",
    pdf: { stored: false, driveLink: null, driveStatus: "none" },
    deletedAt: null,
    sheet: { notes: detail.notes },
    packed: await packedAt(db, wo),
  };
}

/**
 * Finds the docket's row and re-reads it right before a write, so a row inserted by hand in the
 * meantime cannot redirect the write to another docket. Call inside the sheet lock.
 */
export async function locateRow(env: Env, wo: string): Promise<{ row: number; values: unknown[] }> {
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await getGateways(env).sheet.findRow(wo);
      if (row === null) throw new ServiceError(409, ROW_GONE);
      const values = await readRow(env, row);
      if (String(values[2] ?? "").trim() === wo) return { row, values };
    }
  } catch (e) {
    throw googleError(e, UPDATE_FAILED);
  }
  throw new ServiceError(409, "The Google Sheet is changing right now. Try again.");
}

/** Only the cells that differ from what the docket held before (its last save, or the sheet for sheet-born dockets). */
function changedCells(next: RowCells, base: RowCells | null): RowCells {
  if (!base) return next;
  return Object.fromEntries(Object.entries(next).filter(([k, v]) => String(v ?? "") !== String(base[k] ?? "")));
}

export async function updateDocket(
  env: Env,
  actor: SessionUser,
  wo: string,
  input: { form?: DocketForm; jobs?: ProductionJob[]; version?: number; handoff?: unknown; newOrder?: unknown },
): Promise<VirtualDocketDTO> {
  const db = env.DB;
  const form = { ...validateForm(input.form) };
  const newOrder = validateNewOrder(form, input);
  // Without a route the docket's cards are left alone (they move by hand-off).
  const jobs = input.jobs === undefined ? null : await validateJobs(db, input.jobs);
  const targets = input.handoff === undefined ? null : await parseHandoff(db, input.handoff, actor);
  return withLock(db, SHEET_LOCK, async () => {
    // Inside the lock, read-check-write is atomic for the app's own saves.
    const existing = await loadVirtual(db, wo);
    if (existing?.deleted_at) throw new ServiceError(409, "This docket is in the Trash");
    let current = existing?.version ?? 0;
    // Labour rows the server filled since the editor opened (or since an old draft) are merged, not a conflict.
    const merged = existing && (input.version ?? 0) !== current ? mergeLabourFills(form.labour ?? [], input.version ?? 0, current, fillsOf(existing)) : null;
    if (merged) form.labour = merged;
    else if ((input.version ?? 0) !== current) {
      const who = existing?.updated_by
        ? await db.prepare("SELECT full_name FROM users WHERE id = ?").bind(existing.updated_by).first<{ full_name: string }>()
        : null;
      throw new ServiceError(409, `This docket was changed by ${who?.full_name ?? "someone else"}. Reload to see the latest version.`);
    }
    if ((targets || newOrder) && (await hasCards(db, wo))) throw new ServiceError(409, "This docket is already in production.");
    let baseline: DocketForm | null = existing ? (JSON.parse(existing.form_json) as DocketForm) : null;
    if (!baseline) {
      const detail = await getDocket(db, wo, new Date());
      baseline = detail ? formFromDocket(detail) : null;
    }
    // SALESPERSON never changes on edit: the docket stays with its owner (sheet J is typed by hand there).
    if (baseline) form.salesperson = baseline.salesperson;
    const { row, values } = await locateRow(env, wo);
    // Not mirrored yet: keep the J the sheet row has.
    if (!baseline) form.salesperson = String(values[9] ?? "").trim().toUpperCase();
    const cells = changedCells(toSheetCells(form, wo, "edit"), baseline ? toSheetCells(baseline, wo, "edit") : null);
    try {
      await getGateways(env).sheet.updateCells(row, cells);
    } catch (e) {
      throw googleError(e, UPDATE_FAILED);
    }
    const now = new Date().toISOString();
    // Handing it to people ends a new order; a plain save leaves the flag as it was.
    const flag = targets ? 0 : newOrder ? 1 : null;
    // Guarded by version: a labour autofill landing while the sheet was written is merged and saved again.
    const upsert = () =>
      db
        .prepare(
          `INSERT INTO virtual_dockets (work_order, state, form_json, version, created_by, created_at, updated_by, updated_at, new_order)
           VALUES (?1, 'saved', ?2, ?3, ?4, ?5, ?4, ?5, coalesce(?6, 0))
           ON CONFLICT (work_order) DO UPDATE SET form_json = excluded.form_json, version = excluded.version,
             updated_by = excluded.updated_by, updated_at = excluded.updated_at, state = 'saved',
             new_order = coalesce(?6, new_order)
           WHERE virtual_dockets.version = ?7`,
        )
        .bind(wo, JSON.stringify(form), current + 1, actor.id, now, flag, current);
    // The form first: route changes are written only once the save is sure to go through.
    for (let attempt = 0, changes = (await upsert().run()).meta.changes; changes === 0; attempt++) {
      const fresh = await loadVirtual(db, wo);
      const again = fresh && attempt < 3 ? mergeLabourFills(form.labour ?? [], current, fresh.version, fillsOf(fresh)) : null;
      if (!again) throw new ServiceError(409, "This docket was changed by someone else. Reload to see the latest version.");
      form.labour = again;
      current = fresh!.version;
      changes = (await upsert().run()).meta.changes;
    }
    if (jobs) await db.batch(jobStatements(db, wo, jobs));
    if (jobs) await reconcileCards(db, wo, jobs, actor.id, now);
    if (targets) await startHandoff(db, wo, actor.id, targets, now);
    if (newOrder) await queueCardSheet(db, wo);
    await upsertMirror(db, await readRow(env, row), row).catch(() => undefined);
    return toDto(db, (await loadVirtual(db, wo))!, jobs ?? (await loadJobs(db, wo)), actor);
  });
}

export async function cancelDocket(env: Env, wo: string, now = new Date()): Promise<void> {
  await withLock(env.DB, SHEET_LOCK, async () => {
    const { row } = await locateRow(env, wo);
    try {
      await getGateways(env).sheet.updateCells(row, { M: cancelStamp(now) });
    } catch (e) {
      throw googleError(e, UPDATE_FAILED);
    }
    await upsertMirror(env.DB, await readRow(env, row), row).catch(() => undefined);
  });
}

export async function deleteDocket(env: Env, actor: SessionUser, wo: string, confirm: unknown): Promise<void> {
  if (confirm !== wo) throw new ServiceError(400, "Type the work order number to confirm");
  const db = env.DB;
  const values = await withLock(db, SHEET_LOCK, async () => {
    const located = await locateRow(env, wo);
    try {
      await getGateways(env).sheet.deleteRow(located.row);
    } catch (e) {
      throw googleError(e, UPDATE_FAILED);
    }
    return located.values;
  });
  const now = new Date().toISOString();
  const existing = await loadVirtual(db, wo);
  // A docket born in the sheet gets a virtual row now, so the Trash can hold its copy.
  let formJson = existing?.form_json;
  if (!formJson) {
    const detail = await getDocket(db, wo, new Date());
    const form = detail ? formFromDocket(detail) : { ...emptyForm(now.slice(0, 10), actor.fullName), forName: String(values[6] ?? "") };
    formJson = JSON.stringify(form);
  }
  await db.batch([
    db
      .prepare(
        `INSERT INTO virtual_dockets (work_order, state, form_json, created_by, created_at, updated_by, updated_at,
           deleted_at, deleted_by, deleted_row_json)
         VALUES (?, 'saved', ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (work_order) DO UPDATE SET deleted_at = excluded.deleted_at, deleted_by = excluded.deleted_by,
           deleted_row_json = excluded.deleted_row_json`,
      )
      .bind(wo, formJson, actor.id, now, actor.id, now, now, actor.id, JSON.stringify(values)),
    db.prepare("DELETE FROM dockets WHERE work_order = ?").bind(wo),
  ]);
}

export async function restoreDocket(env: Env, wo: string): Promise<void> {
  const db = env.DB;
  const row = await loadVirtual(db, wo);
  if (!row?.deleted_at || !row.deleted_row_json) throw new ServiceError(404, "This docket is not in the Trash");
  const values = JSON.parse(row.deleted_row_json) as unknown[];
  await withLock(db, SHEET_LOCK, async () => {
    const sheet = getGateways(env).sheet;
    try {
      // Idempotent: a double click (or a lost response) must not insert the row twice.
      if ((await sheet.findRow(wo)) === null) await sheet.insertTopRow(toCells(values));
    } catch (e) {
      if ((await sheet.findRow(wo).catch(() => null)) === null) throw googleError(e, UPDATE_FAILED);
    }
  });
  await db
    .prepare("UPDATE virtual_dockets SET deleted_at = NULL, deleted_by = NULL, deleted_row_json = NULL WHERE work_order = ?")
    .bind(wo)
    .run();
  await upsertMirror(db, values, 2);
}

export async function listTrash(env: Env, now = new Date()) {
  const { results } = await env.DB.prepare(
    `SELECT v.work_order, v.form_json, v.deleted_at, u.full_name AS deleted_by
     FROM virtual_dockets v LEFT JOIN users u ON u.id = v.deleted_by
     WHERE v.deleted_at IS NOT NULL ORDER BY v.deleted_at DESC`,
  ).all<{ work_order: string; form_json: string; deleted_at: string; deleted_by: string | null }>();
  return results.map((r) => ({
    workOrder: r.work_order,
    forName: (JSON.parse(r.form_json) as DocketForm).forName,
    deletedAt: r.deleted_at,
    deletedBy: r.deleted_by,
    daysLeft: Math.max(0, TRASH_DAYS - Math.floor((now.getTime() - Date.parse(r.deleted_at)) / DAY_MS)),
  }));
}

/** Nightly: permanently removes dockets that stayed in the Trash for more than 30 days. */
export async function purgeTrash(env: Env, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - TRASH_DAYS * DAY_MS).toISOString();
  const { results } = await env.DB.prepare(
    "SELECT work_order, pdf_key, drive_file_id FROM virtual_dockets WHERE deleted_at IS NOT NULL AND deleted_at < ?",
  )
    .bind(cutoff)
    .all<{ work_order: string; pdf_key: string | null; drive_file_id: string | null }>();
  for (const r of results) {
    if (r.pdf_key) await env.DOCKETS_BUCKET.delete(r.pdf_key);
    if (r.drive_file_id) await getGateways(env).drive.trash(r.drive_file_id).catch(() => undefined);
    // card_notices has no foreign key to the docket (migration 0027): its notices go by hand.
    await env.DB.batch([
      env.DB.prepare("DELETE FROM card_notices WHERE work_order = ?").bind(r.work_order),
      env.DB.prepare("DELETE FROM virtual_dockets WHERE work_order = ?").bind(r.work_order),
    ]);
  }
  return results.length;
}

/** The number the next new docket will most likely get (a preview: the real one is reserved on save). */
export async function previewNextWorkOrder(env: Env): Promise<string> {
  try {
    return String(await nextWorkOrder(env));
  } catch (e) {
    throw googleError(e, "Could not read the Google Sheet. Try again.");
  }
}
