import { areaCellText, fieldsSummary, ROLE_ORDER, stageText, type CardFields } from "../../shared/cards";
import { CLIENT_STATUS, STAGE_STATUS, type CardStage, type ClientWait } from "../../shared/handoff";
import type { SessionUser } from "../../shared/types";
import { ServiceError } from "../dockets/errors";
import { withLock } from "../dockets/lock";
import { locateRow, readRow, SHEET_LOCK, upsertMirror } from "../dockets/service";
import type { Env } from "../env";
import { getGateways, getRawGateways } from "../google/gateways";
import { INSERT_INDEX, markNotesColumn, markStatusColumn, STATUS_HEADER, STATUS_KEY, STICKY_NOTES_HEADER, STICKY_NOTES_KEY } from "../sheet/layout";
import { stickyNotesCell, type SheetNote } from "../../shared/stickyNotes";
import { tabRef, type RowCells } from "../google/sheets";

/** Q..AD. Bump PRODUCTION_COLUMNS_VERSION whenever this layout changes. */
export const STAGE_HEADERS = [
  "Stage",
  "Design",
  "Print Roll",
  "Print FB",
  "Laminate",
  "Contour Cut",
  "Liquid Lam",
  "Colex",
  "Finishing",
  "Install",
  "Measure",
  "Sub Contract",
  "Assigned",
  "Photos",
];
/** app_settings.production_columns once the sheet has the current layout ("ready" = Q–Z, "v2" = Q–AA, "v3" = Q–AB with Photos). */
/**
 * v4: column K shows who has the docket, and the "Docket Tracking" tab exists.
 * v5: a real STATUS column is inserted after ROLE (see sheet/layout.ts).
 * v6: a Measure column after Install (Assigned moves to AB, Photos to AC).
 * v7: a Sub Contract column after Measure (Assigned moves to AC, Photos to AD).
 * v8: a real Sticky Notes column inserted in L (STATUS moves to M); Q–AD unchanged.
 */
export const PRODUCTION_COLUMNS_VERSION = "v8";
/** The last layout whose Q–AD equals today's: upgrading from it only inserts the Sticky Notes column. */
const SAME_STAGE_COLUMNS = "v7";
export const PRODUCTION_HEADERS = [
  "Work Order",
  "Job",
  "Step",
  "Role",
  "Assigned To",
  "Status",
  "Fields",
  "Returned Reason",
  "Updated By",
  "Updated At",
];
const PRODUCTION_TAB = "Production";
const LEGACY_TAB = "Legacy Q-Y";
/** One row per docket: who received work in it and who started it, with date and time. */
export const TRACKING_TAB = "Docket Tracking";
export const TRACKING_HEADERS = ["Work Order", "Customer", "Tracking"];

const WHEN = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Winnipeg",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** "Ira - received - November 23 2026 - 9:37 AM" (Winnipeg time). */
export function trackingLine(name: string, kind: string, iso: string): string {
  const p = Object.fromEntries(WHEN.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${name} - ${kind} - ${p.month} ${p.day} ${p.year} - ${p.hour}:${p.minute} ${String(p.dayPeriod).toUpperCase()}`;
}
/** Sheet columns R..AB, one per area, in role order; AC is Assigned. */
/** The docket's sticky notes (Task Cards pinned to it), for the Sticky Notes cell. */
async function docketNotes(db: D1Database, wo: string): Promise<SheetNote[]> {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.note, t.status, t.created_at AS createdAt, t.done_at AS doneAt, u.full_name AS authorName,
         (SELECT c.code FROM user_codes c WHERE c.user_id = t.from_user ORDER BY c.sort LIMIT 1) AS code
       FROM task_cards t JOIN users u ON u.id = t.from_user WHERE t.work_order = ?`,
    )
    .bind(wo)
    .all<SheetNote>();
  return results;
}

const AREA_COLS = ["R", "S", "T", "U", "V", "W", "X", "Y", "Z", "AA", "AB"];
const RETRY_BATCH = 20;

/** Marks a docket's sheet columns as needing a rewrite. hold/comp: a later non-null value wins. */
export async function queueCardSheet(db: D1Database, wo: string, patch: { hold?: 0 | 1; comp?: 0 | 1 } = {}): Promise<void> {
  await db
    .prepare(
      `INSERT INTO card_sheet_queue (work_order, hold, comp, queued_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (work_order) DO UPDATE SET hold = coalesce(excluded.hold, hold), comp = coalesce(excluded.comp, comp),
         queued_at = excluded.queued_at, attempts = 0, last_error = NULL`,
    )
    .bind(wo, patch.hold ?? null, patch.comp ?? null, new Date().toISOString())
    .run();
}

async function columnsReady(db: D1Database): Promise<boolean> {
  const r = await db.prepare("SELECT value FROM app_settings WHERE key = 'production_columns'").first<{ value: string }>();
  return r?.value === PRODUCTION_COLUMNS_VERSION;
}

type SheetCard = {
  id: number;
  job_name: string;
  job_sort: number;
  step: number;
  role_id: string;
  role_label: string;
  status: "waiting" | "active" | "done";
  assignee_ids: string;
  fields_json: string;
  returned_reason: string | null;
  done_at: string | null;
  updated_at: string;
  claimed_name: string | null;
  team_name: string | null;
  done_name: string | null;
  last_actor: string | null;
  stage: CardStage | null;
  /** Taken back by a manager (the card is done). */
  withdrawn_at?: string | null;
  /** Proof / sample sent: waiting for the client. */
  waiting_client?: ClientWait | null;
};

async function sheetCards(db: D1Database, wo: string): Promise<SheetCard[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.job_name, c.job_sort, c.step, c.role_id, r.label AS role_label, c.status, c.assignee_ids, c.fields_json,
         c.returned_reason, c.done_at, c.updated_at, c.stage, c.withdrawn_at, c.waiting_client, uc.full_name AS claimed_name, ud.full_name AS done_name,
         tm.name AS team_name,
         (SELECT u.full_name FROM card_events e JOIN users u ON u.id = e.user_id WHERE e.card_id = c.id ORDER BY e.id DESC LIMIT 1) AS last_actor
       FROM cards c JOIN roles r ON r.id = c.role_id
       LEFT JOIN users uc ON uc.id = c.claimed_by LEFT JOIN users ud ON ud.id = c.done_by LEFT JOIN teams tm ON tm.id = c.team_id
       WHERE c.work_order = ? ORDER BY c.job_sort, c.step`,
    )
    .bind(wo)
    .all<SheetCard>();
  return results;
}

async function userNames(db: D1Database, ids: number[]): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  if (!ids.length) return names;
  const { results } = await db
    .prepare(`SELECT id, full_name FROM users WHERE id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids)
    .all<{ id: number; full_name: string }>();
  for (const u of results) names.set(u.id, u.full_name);
  return names;
}

const assigneeIds = (c: SheetCard) => JSON.parse(c.assignee_ids) as number[];

function assignedText(c: SheetCard, names: Map<number, string>): string {
  if (c.claimed_name) return c.claimed_name;
  if (c.team_name) return c.team_name;
  const ids = assigneeIds(c);
  return ids.length ? ids.map((id) => names.get(id) ?? "?").join(", ") : "Team";
}

/** Who has an active card: whoever took it, else its team or assignees, else its area. */
function holderText(c: SheetCard, names: Map<number, string>): string {
  if (c.claimed_name) return c.claimed_name;
  if (c.team_name) return c.team_name;
  const ids = assigneeIds(c);
  return ids.length ? ids.map((id) => names.get(id) ?? "?").join(", ") : c.role_label;
}

/** STATUS of an active card. The creator's card says why the docket came back, unless it was returned to them. */
function holderStatus(c: SheetCard): string {
  if (c.stage && !c.returned_reason) return STAGE_STATUS[c.stage];
  if (c.waiting_client) return CLIENT_STATUS[c.waiting_client];
  return c.claimed_name ? "In progress" : c.returned_reason ? "Returned" : "Starting";
}

export const NEW_ORDER_STATUS = "Waiting for more info";

/** ROLE (K) and STATUS: who has the docket now and in what state, in the same order. */
function holderCells(cards: SheetCard[], names: Map<number, string>, newOrderBy: string | null): RowCells {
  if (!cards.length) {
    // A new order is with its creator, waiting for more info; any other docket without cards keeps whatever K holds.
    return newOrderBy !== null ? { K: newOrderBy, [STATUS_KEY]: NEW_ORDER_STATUS } : {};
  }
  const active = cards.filter((c) => c.status === "active");
  if (active.length) {
    const pairs = new Map<string, string>();
    for (const c of active) {
      const who = holderText(c, names);
      if (!pairs.has(who)) pairs.set(who, holderStatus(c));
    }
    return { K: [...pairs.keys()].join(", "), [STATUS_KEY]: [...pairs.values()].join(", ") };
  }
  if (cards.every((c) => c.status === "done")) {
    const last = [...cards].sort((a, b) => String(b.done_at ?? "").localeCompare(String(a.done_at ?? "")))[0];
    return { K: last.done_name ?? "", [STATUS_KEY]: "Done" };
  }
  return { K: "", [STATUS_KEY]: "" };
}

const TRACKED = [
  "activated",
  "claimed",
  "continued",
  "sent_back",
  "completed",
  "done",
  "proof_sent",
  "sample_sent",
  "approved",
  "closed",
  "restored",
  "reassigned",
  "taken_back",
];
type TrackingEvent = { action: string; role_label: string; detail_json: string; at: string; actor: string | null };

/** The docket's tracked events, starting with a "created" one from the docket itself. */
async function trackingEvents(db: D1Database, wo: string): Promise<TrackingEvent[]> {
  const { results } = await db
    .prepare(
      `SELECT e.action, r.label AS role_label, e.detail_json, e.at, u.full_name AS actor
       FROM card_events e JOIN roles r ON r.id = e.role_id LEFT JOIN users u ON u.id = e.user_id
       WHERE e.work_order = ? AND e.action IN (${TRACKED.map(() => "?").join(",")}) ORDER BY e.at, e.id`,
    )
    .bind(wo, ...TRACKED)
    .all<TrackingEvent>();
  if (!results.length) return results;
  const created = await db
    .prepare("SELECT v.created_at AS at, u.full_name AS actor FROM virtual_dockets v LEFT JOIN users u ON u.id = v.created_by WHERE v.work_order = ?")
    .bind(wo)
    .first<{ at: string; actor: string | null }>();
  return created?.actor ? [{ action: "created", role_label: "", detail_json: "{}", at: created.at, actor: created.actor }, ...results] : results;
}

type Detail = {
  assignees?: number[];
  from?: number;
  returned?: boolean;
  toCreator?: boolean;
  /** Proof / sample sent to the client: the card stayed with its person. */
  toClient?: boolean;
  to?: string | { userId: number; instruction: string; team?: { name: string } }[];
  /** A team received the card (one line with its name, not each member). */
  team?: string;
  toUser?: number;
  back?: number;
  reason?: string;
  /** Reassigned / taken back: who had the card (whoever started it, else its people or team). */
  holders?: number[];
  holderTeam?: string;
  /** Reassigned to a team. */
  toTeam?: string;
  note?: string;
};
const detailOf = (e: TrackingEvent) => JSON.parse(e.detail_json) as Detail;

/** Every person an event names, so their names can be looked up at once. */
export const trackingIds = (e: TrackingEvent): number[] => {
  const d = detailOf(e);
  return [...(d.assignees ?? []), ...(d.holders ?? []), ...(Array.isArray(d.to) ? d.to.map((t) => t.userId) : []), d.from, d.toUser, d.back].filter(
    (x): x is number => typeof x === "number",
  );
};

/** Who had a card when it was reassigned or taken back: whoever started it, else its team or people. */
export function holderName(d: { holders?: unknown; holderTeam?: unknown }, names: Map<number, string>): string {
  if (typeof d.holderTeam === "string") return d.holderTeam;
  const ids = Array.isArray(d.holders) ? (d.holders as number[]) : [];
  return ids.length ? ids.map((id) => names.get(id) ?? "?").join(", ") : "?";
}

export function trackingText(events: TrackingEvent[], names: Map<number, string>): string {
  const name = (id: number | undefined) => (id === undefined ? "?" : (names.get(id) ?? "?"));
  const back = (d: Detail) => `back to ${name(d.back)}`;
  return events
    .map((e) => {
      const actor = e.actor ?? "?";
      const d = detailOf(e);
      const line = (kind: string) => trackingLine(actor, kind, e.at);
      switch (e.action) {
        case "created":
          return line("created");
        case "claimed":
          return line("started");
        case "completed": // old route: the last Continue finished the docket
          return line("done");
        case "done":
          return line(`done, ${back(d)}`);
        case "proof_sent":
          return line(d.toClient ? "proof sent to client" : `proof sent, ${back(d)}`);
        case "sample_sent":
          return line(d.toClient ? "sample sent to client" : `sample sent, ${back(d)}`);
        case "approved":
          return line("approved");
        case "closed":
          return line("closed");
        case "restored":
          return line("restored");
        case "reassigned": {
          const to = d.toTeam ?? name(d.toUser);
          return line(`reassigned to ${to}${d.note ? ` (${d.note})` : ""}`);
        }
        case "taken_back":
          return line(`took back from ${holderName(d, names)}`);
        case "continued":
          if (Array.isArray(d.to)) {
            const to = (t: { userId: number; team?: { name: string } }) => t.team?.name ?? name(t.userId);
            return line(`sent to ${d.to.map((t) => (t.instruction ? `${to(t)} (${t.instruction})` : to(t))).join(", ")}`);
          }
          // Old route: its last Continue is logged as "completed" too, one "done" line is enough.
          return d.to && d.to !== "Done" ? line(`sent to ${d.to}`) : null;
        case "sent_back": {
          const to = d.toUser !== undefined ? name(d.toUser) : (d.to as string | undefined) ?? "?";
          return line(`returned to ${to}${d.reason ? ` (${d.reason})` : ""}`);
        }
        default: {
          // activated: someone received the docket. A return already has its own line.
          if (d.returned || d.toCreator) return null;
          const ids = d.assignees ?? [];
          const who = d.team ?? (ids.length ? ids.map((id) => name(id)).join(", ") : e.role_label);
          return trackingLine(who, d.from !== undefined ? `received from ${name(d.from)}` : "received", e.at);
        }
      }
    })
    .filter((l): l is string => l !== null)
    .join("\n");
}

const AT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Winnipeg",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** Q–Z cells (plus D/E when the queue asks for COMP/HOLD). */
export function stageRowCells(
  cards: SheetCard[],
  names: Map<number, string>,
  q: { hold: number | null; comp: number | null },
  /** The creator's name when the docket is a New Order. */
  newOrderBy: string | null = null,
): RowCells {
  const cells: RowCells = {};
  const active = cards.filter((c) => c.status === "active");
  const allDone = cards.length > 0 && cards.every((c) => c.status === "done");
  cells.Q = stageText(active.map((c) => ({ roleId: c.role_id })), allDone);
  ROLE_ORDER.forEach((roleId, i) => {
    const mine = cards.filter((c) => c.role_id === roleId);
    cells[AREA_COLS[i]] = mine.length
      ? mine
          .map((c) =>
            areaCellText({
              status: c.status,
              withdrawn: Boolean(c.withdrawn_at),
              returnedReason: c.returned_reason,
              // A card for named people shows them; a team card says "Team".
              claimedByName: c.claimed_name ?? (assigneeIds(c).length && !c.team_name ? assignedText(c, names) : null),
              teamName: c.team_name,
              doneByName: c.done_name,
              doneAt: c.done_at,
              fields: JSON.parse(c.fields_json) as CardFields,
              roleId: c.role_id,
            }),
          )
          .join(" | ")
      : "—";
  });
  cells.AC = active.length ? [...new Set(active.map((c) => assignedText(c, names)))].join(", ") : "";
  Object.assign(cells, holderCells(cards, names, newOrderBy));
  if (q.comp === 1) cells.D = true;
  if (q.comp === 0) cells.D = false; // restored
  if (q.hold !== null) cells.E = q.hold === 1;
  return cells;
}

function productionRow(wo: string, c: SheetCard, names: Map<number, string>): unknown[] {
  const status =
    c.withdrawn_at ? "Taken back" : c.status === "done" ? "Done" : c.status === "waiting" ? "Waiting" : c.returned_reason ? "Returned" : c.stage ? STAGE_STATUS[c.stage] : c.waiting_client ? CLIENT_STATUS[c.waiting_client] : "Active";
  return [
    wo,
    c.job_name,
    c.step + 1,
    c.role_label,
    assignedText(c, names),
    status,
    fieldsSummary(c.role_id, JSON.parse(c.fields_json) as CardFields),
    c.returned_reason ?? "",
    c.last_actor ?? "",
    AT.format(new Date(c.updated_at)),
  ];
}

/** Writes the queued docket to the Google Sheet. Never throws: failures stay queued for the cron. */
export async function flushCardSheet(env: Env, wo: string): Promise<void> {
  const db = env.DB;
  if (!(await columnsReady(db))) return;
  try {
    const sheet = getGateways(env).sheet;
    await withLock(db, SHEET_LOCK, async () => {
      // Read the state only once we hold the lock, so an older flush can never overwrite a newer one.
      const q = await db
        .prepare("SELECT hold, comp, queued_at FROM card_sheet_queue WHERE work_order = ?")
        .bind(wo)
        .first<{ hold: number | null; comp: number | null; queued_at: string }>();
      if (!q) return;
      const cards = await sheetCards(db, wo);
      const events = await trackingEvents(db, wo);
      const names = await userNames(db, [...new Set([...cards.flatMap(assigneeIds), ...events.flatMap(trackingIds)])]);
      const { row, values: sheetValues } = await locateRow(env, wo);
      const photos = await db
        .prepare(
          `SELECT (SELECT count(*) FROM card_photos WHERE work_order = ?1) AS n,
                  (SELECT link FROM docket_photo_folders WHERE work_order = ?1) AS link`,
        )
        .bind(wo)
        .first<{ n: number; link: string | null }>();
      const hasPhotos = (photos?.n ?? 0) > 0 && photos?.link;
      const newOrder = await db
        .prepare(
          `SELECT coalesce(u.full_name, '') AS name FROM virtual_dockets v LEFT JOIN users u ON u.id = coalesce(v.created_by, v.updated_by)
           WHERE v.work_order = ? AND v.new_order = 1`,
        )
        .bind(wo)
        .first<{ name: string }>();
      const notes = { [STICKY_NOTES_KEY]: stickyNotesCell(await docketNotes(db, wo)) };
      // A docket without cards that is not a New Order is queued only for its notes: its Q–AD stay as they are.
      const onlyNotes = !cards.length && !newOrder;
      await sheet.updateCells(
        row,
        onlyNotes ? notes : { ...stageRowCells(cards, names, q, newOrder?.name ?? null), ...(hasPhotos ? {} : { AD: "" }), ...notes },
      );
      if (hasPhotos) {
        // A clickable "Photos (n)" that opens the docket's Drive folder (a formula, so it is written USER_ENTERED).
        const link = String(photos!.link).replace(/"/g, "");
        await sheet.writeRanges([{ range: `Contempra!AD${row}`, values: [[`=HYPERLINK("${link}","Photos (${photos!.n})")`]] }], "USER_ENTERED");
      }

      // Production tab: one row per (Work Order, Job, Step), updated in place in one request.
      const existing = await sheet.readRange(`${tabRef(PRODUCTION_TAB)}!A2:F`);
      const updates: { range: string; values: unknown[][] }[] = [];
      const fresh: unknown[][] = [];
      const seen = new Set<number>();
      for (const c of cards) {
        const values = productionRow(wo, c, names);
        const i = existing.findIndex((r) => String(r?.[0] ?? "") === wo && String(r?.[1] ?? "") === c.job_name && Number(r?.[2]) === c.step + 1);
        if (i >= 0) {
          seen.add(i);
          updates.push({ range: `${tabRef(PRODUCTION_TAB)}!A${i + 2}`, values: [values] });
        } else fresh.push(values);
      }
      // Rows of this docket that no longer match a card were removed from the route.
      for (const [i, r] of existing.entries()) {
        if (String(r?.[0] ?? "") === wo && !seen.has(i) && r?.[5] !== "Removed") {
          updates.push({ range: `${tabRef(PRODUCTION_TAB)}!F${i + 2}`, values: [["Removed"]] });
        }
      }
      // Docket Tracking tab: this docket's row, located by Work Order and rewritten whole (same batch).
      let freshTracking: unknown[] | null = null;
      if (events.length) {
        const tracking = [wo, sheetValues[6] ?? "", trackingText(events, names)];
        const range = `${tabRef(TRACKING_TAB)}!A2:A`;
        // A sheet set up before v4 (or a newly connected sheet) may lack the tab: create it rather than stay queued forever.
        const wos = await sheet.readRange(range).catch(async () => {
          await setupTrackingTab(sheet);
          return sheet.readRange(range);
        });
        const at = wos.findIndex((r) => String(r?.[0] ?? "") === wo);
        if (at >= 0) updates.push({ range: `${tabRef(TRACKING_TAB)}!A${at + 2}`, values: [tracking] });
        else freshTracking = tracking;
      }
      if (updates.length) await sheet.writeRanges(updates);
      if (fresh.length) await sheet.appendRows(PRODUCTION_TAB, fresh);
      if (freshTracking) await sheet.appendRows(TRACKING_TAB, [freshTracking]);
      await upsertMirror(db, await readRow(env, row), row).catch(() => undefined);
      // A change queued while we were writing keeps its row for the next flush.
      await db.prepare("DELETE FROM card_sheet_queue WHERE work_order = ? AND queued_at = ?").bind(wo, q.queued_at).run();
    });
  } catch (e) {
    await db
      .prepare("UPDATE card_sheet_queue SET attempts = attempts + 1, last_error = ? WHERE work_order = ?")
      .bind(String((e as Error).message ?? e).slice(0, 300), wo)
      .run();
  }
}

/**
 * Cron: retries queued dockets, fewest failures first, so a docket that keeps failing never blocks
 * the others and nothing is ever given up on (the sheet catches up once Google is back).
 */
export async function retryCardSheet(env: Env): Promise<void> {
  if (!(await columnsReady(env.DB))) return;
  const { results } = await env.DB.prepare(
    "SELECT work_order FROM card_sheet_queue ORDER BY attempts, queued_at LIMIT ?",
  )
    .bind(RETRY_BATCH)
    .all<{ work_order: string }>();
  for (const r of results) await flushCardSheet(env, r.work_order);
}

/** Creates the Docket Tracking tab (if missing) and writes its headers; its rows are left alone. */
async function setupTrackingTab(sheet: ReturnType<typeof getGateways>["sheet"]): Promise<void> {
  await sheet.ensureTab(TRACKING_TAB);
  await sheet.writeRange(`${tabRef(TRACKING_TAB)}!A1`, [TRACKING_HEADERS]);
}

/**
 * One-time: archives Q–Y to "Legacy Q-Y", clears them, and writes the production headers.
 * A sheet set up with an older layout (before Contour Cut) only gets its stage columns and headers
 * rewritten; its legacy tab is left alone.
 */
export async function setupProductionColumns(env: Env, _user: SessionUser): Promise<{ archivedRows: number; updated?: true }> {
  const db = env.DB;
  const setting = await db.prepare("SELECT value FROM app_settings WHERE key = 'production_columns'").first<{ value: string }>();
  const archivedRows = await withLock(db, SHEET_LOCK, async () => {
    // Real columns after ROLE, each inserted once (a sheet that already has one is left as is):
    // Sticky Notes in L, STATUS in M. A v5–v7 sheet already has STATUS in L; it moves to M by itself.
    const raw = getRawGateways(env).sheet;
    const lm = (await raw.readRange("Contempra!L1:M1"))[0] ?? [];
    const h = (i: number) => String(lm[i] ?? "").trim();
    const hasNotes = h(0) === STICKY_NOTES_HEADER;
    const hasStatus = h(hasNotes ? 1 : 0) === STATUS_HEADER;
    // Each column is remembered right after it exists: if the second insert fails, the layout still
    // matches the sheet and logical writes land in the right columns until set up is pressed again.
    if (!hasStatus) await raw.insertColumn(INSERT_INDEX + (hasNotes ? 1 : 0), STATUS_HEADER);
    await markStatusColumn(db);
    if (!hasNotes) await raw.insertColumn(INSERT_INDEX, STICKY_NOTES_HEADER);
    await markNotesColumn(db);
    const inserted = !hasStatus || !hasNotes;
    const sheet = getGateways(env).sheet; // speaks the original letters from here on
    const head = await sheet.readRange("Contempra!Q1:AD1");
    if (String(head[0]?.[0] ?? "").trim() === "Stage") {
      if (!inserted && setting?.value === PRODUCTION_COLUMNS_VERSION) throw new ServiceError(409, "Production columns are already set up.");
      // Same Q–AD as today (v7 -> v8): only the Sticky Notes column was new; the stage cells stay.
      if (setting?.value === SAME_STAGE_COLUMNS || setting?.value === PRODUCTION_COLUMNS_VERSION) return "notes" as const;
      // Older layout: the stage cells are rewritten from the cards by the flushes queued below.
      await sheet.clearColumns("Q", "AD", 2);
      await sheet.writeRange("Contempra!Q1", [STAGE_HEADERS]);
      await setupTrackingTab(sheet);
      return null;
    }
    const wos = await sheet.readRange("Contempra!C1:C");
    const old = await sheet.readRange("Contempra!Q1:Y");
    const pad = (r: unknown[] | undefined) => Array.from({ length: 9 }, (_, i) => r?.[i] ?? "");
    const legacy: unknown[][] = [["Work Order", ...pad(old[0])]];
    for (let i = 1; i < old.length; i++) {
      const vals = pad(old[i]);
      if (vals.some((v) => String(v).trim() !== "")) legacy.push([wos[i]?.[0] ?? "", ...vals]);
    }
    await sheet.ensureTab(LEGACY_TAB);
    await sheet.writeRange(`${tabRef(LEGACY_TAB)}!A1`, legacy);
    await sheet.clearColumns("Q", "AD", 2);
    await sheet.writeRange("Contempra!Q1", [STAGE_HEADERS]);
    await sheet.ensureTab(PRODUCTION_TAB);
    await sheet.writeRange(`${tabRef(PRODUCTION_TAB)}!A1`, [PRODUCTION_HEADERS]);
    await setupTrackingTab(sheet);
    return legacy.length - 1;
  });
  await db
    .prepare("INSERT INTO app_settings (key, value) VALUES ('production_columns', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .bind(PRODUCTION_COLUMNS_VERSION)
    .run();
  const now = new Date().toISOString();
  // Dockets with notes get their Sticky Notes cell; a full rewrite also redoes every docket with cards.
  const notes = "SELECT t.work_order FROM task_cards t JOIN dockets d ON d.work_order = t.work_order WHERE t.work_order IS NOT NULL";
  await db
    .prepare(
      `INSERT INTO card_sheet_queue (work_order, queued_at)
       SELECT work_order, ? FROM (${archivedRows === "notes" ? notes : `SELECT work_order FROM cards UNION ${notes}`}) WHERE true
       ON CONFLICT (work_order) DO NOTHING`,
    )
    .bind(now)
    .run();
  return archivedRows === null || archivedRows === "notes" ? { archivedRows: 0, updated: true } : { archivedRows };
}
