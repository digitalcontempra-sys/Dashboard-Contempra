import { Hono } from "hono";
import { DASH_FOCUS } from "../../shared/dashboard";
import { DASH_SECTIONS } from "../../shared/rules";
import type { DocketView, HistoryFilter, NonBilledTab } from "../../shared/types";
import type { AppEnv } from "../app";
import { requireAuth, requireLevel } from "../auth/sessions";
import { userCodes } from "../users/codes";
import { accountManagerOptions, getDocket, listDockets, listNonBilled, listReview, resolveAm } from "../db/dockets";
import { packedAt } from "../cards/packed";
import { cachedJson, timeSlot } from "../http/etag";
import { todayInBusinessTz } from "../../shared/rules";

const VIEWS: DocketView[] = ["active", "on_hold", "history"];
const HISTORY: HistoryFilter[] = ["all", "completed", "cancelled"];
const TABS: NonBilledTab[] = ["ready", "open"];

function pick<T extends string>(value: string | undefined, allowed: T[], fallback?: T): T | undefined {
  if (value === undefined || value === "") return fallback;
  return allowed.includes(value as T) ? (value as T) : (null as unknown as T);
}

export const docketRoutes = new Hono<AppEnv>();
for (const p of ["/dockets", "/dockets/*", "/non-billed", "/needs-review", "/account-managers"]) {
  docketRoutes.use(p, requireAuth, requireLevel("admin", "manager"));
}

docketRoutes.get("/dockets", async (c) => {
  const q = c.req.query();
  const view = pick(q.view, VIEWS, "active");
  const history = pick(q.history, HISTORY, "all");
  const bucket = pick(q.bucket, DASH_SECTIONS);
  const focus = pick(q.focus, DASH_FOCUS);
  if (view === null || history === null || bucket === null || focus === null) return c.json({ error: "Invalid filter" }, 400);
  const me = c.get("user").id;
  // A header card's filter (At risk / Waiting on you) is personal: it replaces the scope and shows active dockets.
  // At risk = my dockets (J is one of my codes); Waiting on you is not tied to J.
  // Otherwise My Dockets = the dockets whose J is one of my codes, My List = the dockets I follow.
  const codes = focus === "risk" || (!focus && q.mine === "1") ? await userCodes(c.env.DB, me) : undefined;
  const followed = !focus && q.list === "1";
  const now = new Date();
  // Sections depend on the date; Waiting on you also ages with the clock.
  const extra = [todayInBusinessTz(now), focus ? timeSlot(now) : ""];
  // `am` is resolved inside: a 304 (nothing changed, user_codes included) reads nothing more.
  return cachedJson(c, extra, async () =>
    listDockets(
      c.env.DB,
      { view: focus ? "active" : view!, history, bucket, am: await resolveAm(c.env.DB, q.am), q: q.q, page: Number(q.page) || 1, codes, viewerId: me, followed, focus },
      now,
    ),
  );
});

docketRoutes.get("/dockets/:wo", async (c) => {
  const d = await getDocket(c.env.DB, c.req.param("wo"), new Date(), c.get("user").id);
  return d ? c.json({ ...d, packed: await packedAt(c.env.DB, d.workOrder) }) : c.json({ error: "Work order not found" }, 404);
});

// My List: follow or unfollow a docket. Personal; nothing else changes on the docket.
docketRoutes.put("/dockets/:wo/follow", async (c) => {
  const wo = c.req.param("wo");
  const exists = await c.env.DB.prepare("SELECT 1 FROM dockets WHERE work_order = ?").bind(wo).first();
  if (!exists) return c.json({ error: "Work order not found" }, 404);
  await c.env.DB.prepare("INSERT OR IGNORE INTO docket_follows (user_id, work_order, added_at) VALUES (?, ?, ?)")
    .bind(c.get("user").id, wo, new Date().toISOString())
    .run();
  return c.json({ followed: true });
});

docketRoutes.delete("/dockets/:wo/follow", async (c) => {
  await c.env.DB.prepare("DELETE FROM docket_follows WHERE user_id = ? AND work_order = ?").bind(c.get("user").id, c.req.param("wo")).run();
  return c.json({ followed: false });
});

docketRoutes.get("/non-billed", async (c) => {
  const q = c.req.query();
  const tab = pick(q.tab, TABS, "ready");
  if (tab === null) return c.json({ error: "Invalid filter" }, 400);
  const now = new Date();
  // Days (age) change with the Winnipeg date; anything else comes from data_version.
  return cachedJson(c, [todayInBusinessTz(now)], async () =>
    listNonBilled(c.env.DB, { tab: tab!, am: await resolveAm(c.env.DB, q.am), q: q.q }, now),
  );
});

docketRoutes.get("/needs-review", async (c) => c.json(await listReview(c.env.DB)));

docketRoutes.get("/account-managers", async (c) => c.json(await accountManagerOptions(c.env.DB)));
