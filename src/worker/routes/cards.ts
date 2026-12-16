import { cachedJson } from "../http/etag";
import { Hono, type Context } from "hono";
import { TIME_BUCKETS, todayInBusinessTz, type TimeBucket } from "../../shared/rules";
import type { CardDTO } from "../../shared/types";
import type { AppEnv } from "../app";
import { requireAuth, requireLevel } from "../auth/sessions";
import { claimCard, saveCardFields } from "../cards/actions";
import { approveClient, closeDocket, continueTo, finishCard, restoreCard, sendBackCard, sendToClient } from "../cards/handoff";
import { board, boardStamp, cardHistory, docketHistory, getCard, listMyCards, markSeen, myCardsSummary, setSound } from "../cards/read";
import { listNowWith, reassignCard, sendMore, takeBackCard } from "../cards/nowWith";
import { flushCardSheet, retryCardSheet, setupProductionColumns } from "../cards/sheetSync";
import { ServiceError } from "../dockets/errors";

type Body = { fields?: unknown; version?: unknown; toStep?: unknown; reason?: unknown; to?: unknown; note?: unknown };

export const cardRoutes = new Hono<AppEnv>();
cardRoutes.use("/cards/*", requireAuth);

cardRoutes.onError((e, c) => {
  if (e instanceof ServiceError) return c.json({ error: e.message }, e.status);
  throw e;
});

const cardId = (c: Context<AppEnv>) => {
  const n = Number(c.req.param("id"));
  if (!Number.isInteger(n)) throw new ServiceError(404, "Card not found");
  return n;
};
const body = (c: Context<AppEnv>) => c.req.json<Body>().catch(() => ({}) as Body);

/** Returns the card and writes the sheet in the background. */
function reply(c: Context<AppEnv>, dto: CardDTO) {
  c.executionCtx.waitUntil(flushCardSheet(c.env, dto.workOrder));
  return c.json(dto);
}

const managers = requireLevel("admin", "manager");
const BUCKETS: TimeBucket[] = TIME_BUCKETS;

cardRoutes.get("/my-cards", requireAuth, async (c) => c.json(await listMyCards(c.env, c.get("user"))));
// Polled every 20 s by every signed-in user (alerts): 304 while nothing changed.
cardRoutes.get("/my-cards/summary", requireAuth, async (c) => cachedJson(c, [], () => myCardsSummary(c.env, c.get("user"))));

cardRoutes.put("/me/sound", requireAuth, async (c) => {
  const b = await c.req.json<{ on?: unknown }>().catch(() => ({}) as { on?: unknown });
  await setSound(c.env, c.get("user"), b.on);
  return c.json({ ok: true });
});

cardRoutes.get("/production-board", requireAuth, managers, async (c) => {
  const q = c.req.query();
  const userId = Number(q.user);
  // Managers poll the whole board every 20 s: 304 while nothing on it changed. Buckets follow the date.
  const extra = [todayInBusinessTz(new Date()), await boardStamp(c.env.DB)];
  return cachedJson(c, extra, () =>
    board(c.env, c.get("user"), {
      area: q.area || undefined,
      userId: Number.isInteger(userId) && userId > 0 ? userId : undefined,
      bucket: BUCKETS.includes(q.bucket as TimeBucket) ? (q.bucket as TimeBucket) : undefined,
      wo: q.wo || undefined,
    }),
  );
});

// Registered before virtualDocketRoutes so it never falls into /virtual-dockets/:wo.
cardRoutes.get("/virtual-dockets/:wo/history", requireAuth, managers, async (c) => c.json(await docketHistory(c.env, c.req.param("wo"))));

// Edit Docket "Now with" (managers): who has the docket, and Send to someone else.
cardRoutes.get("/virtual-dockets/:wo/now-with", requireAuth, async (c) => c.json(await listNowWith(c.env, c.get("user"), c.req.param("wo"))));
cardRoutes.post("/virtual-dockets/:wo/send", requireAuth, async (c) => {
  const wo = c.req.param("wo");
  const out = await sendMore(c.env, c.get("user"), wo, (await body(c)).to);
  c.executionCtx.waitUntil(flushCardSheet(c.env, wo));
  return c.json(out);
});

// Whoever lost a card to a reassign or a take back pressed Got it.
cardRoutes.post("/card-notices/seen", requireAuth, async (c) => {
  await c.env.DB.prepare("UPDATE card_notices SET seen_at = ? WHERE user_id = ? AND seen_at IS NULL")
    .bind(new Date().toISOString(), c.get("user").id)
    .run();
  return c.json({ ok: true });
});

cardRoutes.post("/admin/production-columns", requireAuth, requireLevel("admin"), async (c) => {
  const b = await c.req.json<{ confirm?: unknown }>().catch(() => ({}) as { confirm?: unknown });
  if (b.confirm !== "SET UP") return c.json({ error: "Type SET UP to confirm" }, 400);
  const out = await setupProductionColumns(c.env, c.get("user"));
  c.executionCtx.waitUntil(retryCardSheet(c.env));
  return c.json(out);
});

cardRoutes.get("/cards/:id", async (c) => c.json(await getCard(c.env, c.get("user"), cardId(c))));
cardRoutes.get("/cards/:id/history", async (c) => c.json(await cardHistory(c.env, c.get("user"), cardId(c))));

cardRoutes.post("/cards/:id/seen", async (c) => {
  await markSeen(c.env, c.get("user"), cardId(c));
  return c.json({ ok: true });
});

cardRoutes.post("/cards/:id/claim", async (c) => reply(c, await claimCard(c.env, c.get("user"), cardId(c))));

cardRoutes.put("/cards/:id/fields", async (c) => {
  const b = await body(c);
  // Field edits arrive every second while someone types; the 5-minute cron writes them to the sheet,
  // which keeps Google calls well under quota. Moves (claim, continue, send back) write right away.
  return c.json(await saveCardFields(c.env, c.get("user"), cardId(c), b.fields, b.version));
});

cardRoutes.post("/cards/:id/continue", async (c) => {
  const b = await body(c);
  return reply(c, await continueTo(c.env, c.get("user"), cardId(c), b.to, b.version));
});

cardRoutes.post("/cards/:id/done", async (c) => reply(c, await finishCard(c.env, c.get("user"), cardId(c), (await body(c)).version)));
cardRoutes.post("/cards/:id/proof-sent", async (c) => reply(c, await sendToClient(c.env, c.get("user"), cardId(c), "proof", (await body(c)).version)));
cardRoutes.post("/cards/:id/sample-sent", async (c) => reply(c, await sendToClient(c.env, c.get("user"), cardId(c), "sample", (await body(c)).version)));
cardRoutes.post("/cards/:id/approved", async (c) => reply(c, await approveClient(c.env, c.get("user"), cardId(c), (await body(c)).version)));
cardRoutes.post("/cards/:id/close", async (c) => reply(c, await closeDocket(c.env, c.get("user"), cardId(c), (await body(c)).version)));
cardRoutes.post("/cards/:id/restore", async (c) => reply(c, await restoreCard(c.env, c.get("user"), cardId(c))));

cardRoutes.post("/cards/:id/reassign", async (c) => {
  const b = await body(c);
  return reply(c, await reassignCard(c.env, c.get("user"), cardId(c), b.to, b.note, b.version));
});
cardRoutes.post("/cards/:id/take-back", async (c) => reply(c, await takeBackCard(c.env, c.get("user"), cardId(c), (await body(c)).version)));

cardRoutes.post("/cards/:id/send-back", async (c) => {
  const b = await body(c);
  return reply(c, await sendBackCard(c.env, c.get("user"), cardId(c), b.toStep, b.reason, b.version));
});
