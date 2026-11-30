import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CardEventDTO, DocketDetail, PackedDTO, VirtualDocketDTO } from "../../src/shared/types";
import { cardOf, errorOf, handDocket, move, put, setupCards, teardownCards } from "./cardHelpers";
import { api } from "./helpers";

let s: Awaited<ReturnType<typeof setupCards>>;
beforeEach(async () => {
  s = await setupCards();
  await env.DB.batch([env.DB.prepare("DELETE FROM card_photos"), env.DB.prepare("DELETE FROM card_events")]);
});
afterEach(teardownCards);

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const THUMB = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]);

function upload(cardId: number, cookie: string) {
  const form = new FormData();
  form.append("photo", new File([JPEG], "IMG_0001.jpg", { type: "image/jpeg" }));
  form.append("thumb", new File([THUMB], "thumb.jpg", { type: "image/jpeg" }));
  return api(`/api/cards/${cardId}/photos`, { method: "POST", cookie, body: form });
}

/** A docket handed by the manager to Pat (Finishing staff). */
async function packing() {
  const pat = await s.staffWith("pat", "finishing");
  const d = await handDocket(s.manager, [{ userId: s.ids.pat, roleId: "finishing", instruction: "Pack it" }]);
  const card = await cardOf(d.workOrder, s.ids.pat);
  return { pat, wo: d.workOrder, card };
}

const saveFields = (c: { id: number; version: number }, cookie: string, fields: Record<string, unknown>) =>
  put(`/api/cards/${c.id}/fields`, cookie, { fields, version: c.version });

describe("Finishing / Packaging photos", () => {
  it("Finishing staff add photos to their own card; the files land in the docket's photo folder", async () => {
    const { pat, wo, card } = await packing();
    const res = await upload(card.id, pat);
    expect(res.status).toBe(200);
    const list = (await res.json()) as { photos: { name: string }[] };
    expect(list.photos[0].name).toMatch(new RegExp(`^${wo} Finishing \\d{4}-\\d{2}-\\d{2} \\d{2}-\\d{2}\\.jpg$`));
    const row = await env.DB.prepare("SELECT fields_json FROM cards WHERE id = ?").bind(card.id).first<{ fields_json: string }>();
    expect(JSON.parse(row!.fields_json).photos).toBe("1");
  });

  it("Continue and Done stay blocked until \"I left this job at…\" is filled, photos or not", async () => {
    const { pat, wo, card } = await packing();
    expect((await upload(card.id, pat)).status).toBe(200);
    let c = await cardOf(wo, s.ids.pat);
    expect((await saveFields(c, pat, { packaged: "ready" })).status).toBe(200);
    c = await cardOf(wo, s.ids.pat);
    const done = await move(c, "done", pat);
    expect(done.status).toBe(409);
    expect(await errorOf(done)).toBe('Fill in "I left this job at…" to continue');
    const cont = await move(c, "continue", pat, { to: [{ userId: s.ids.mgr, instruction: "Pick up" }] });
    expect(cont.status).toBe(409);
    expect(await errorOf(cont)).toBe('Fill in "I left this job at…" to continue');
    expect((await saveFields(c, pat, { leftAt: "Rack 3" })).status).toBe(200);
    expect((await move(await cardOf(wo, s.ids.pat), "done", pat)).status).toBe(200);
  });

  it("Read Docket and the docket detail show where it was packed, with thumbnails anyone signed in can see", async () => {
    const { pat, wo, card } = await packing();
    expect((await upload(card.id, pat)).status).toBe(200);
    const c = await cardOf(wo, s.ids.pat);
    expect((await saveFields(c, pat, { packaged: "ready", leftAt: "Rack 3" })).status).toBe(200);
    expect((await move(await cardOf(wo, s.ids.pat), "done", pat)).status).toBe(200);

    // Another staff member (not on the card) reads the docket: no prices, but where it is.
    const lee = await s.staffWith("lee", "installer");
    const v = (await (await api(`/api/virtual-dockets/${wo}`, { cookie: lee })).json()) as VirtualDocketDTO;
    expect(v.packed).toHaveLength(1);
    const p: PackedDTO = v.packed[0];
    expect(p).toMatchObject({ leftAt: "Rack 3", by: "pat" });
    expect(p.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(p.photos).toHaveLength(1);
    expect(p.photos[0].link).toMatch(/^https:\/\/drive\.google\.com\//);
    expect(p.photos[0].thumbUrl).toBe(`/api/virtual-dockets/${wo}/photos/${p.photos[0].id}/thumb`);

    const thumb = await api(p.photos[0].thumbUrl, { cookie: lee });
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await thumb.arrayBuffer())).toEqual(THUMB);
    // A photo id of another docket is not served under this docket.
    expect((await api(`/api/virtual-dockets/91487/photos/${p.photos[0].id}/thumb`, { cookie: lee })).status).toBe(404);
    expect((await api(p.photos[0].thumbUrl)).status).toBe(401);

    const detail = await api(`/api/dockets/${wo}`, { cookie: s.manager });
    expect(detail.status).toBe(200);
    expect(((await detail.json()) as DocketDetail).packed).toEqual(v.packed);
  });

  it("dockets with no Finishing data have an empty Packed at", async () => {
    const { wo } = await packing();
    const v = (await (await api(`/api/virtual-dockets/${wo}`, { cookie: s.manager })).json()) as VirtualDocketDTO;
    expect(v.packed).toEqual([]);
  });

  it("a stale move names who moved the card, not who added a photo later", async () => {
    const { pat, wo, card } = await packing();
    const stale = await cardOf(wo, s.ids.pat);
    expect((await saveFields(stale, pat, { leftAt: "Rack 3" })).status).toBe(200);
    expect((await upload(card.id, s.manager)).status).toBe(200);
    const res = await saveFields(stale, pat, { leftAt: "Rack 4" });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("This card was already moved by pat.");
  });

  it("History shows where it was left and photo changes", async () => {
    const { pat, wo, card } = await packing();
    const c = await cardOf(wo, s.ids.pat);
    expect((await saveFields(c, pat, { leftAt: "Rack 3" })).status).toBe(200);
    expect((await upload(card.id, pat)).status).toBe(200);
    expect((await upload(card.id, pat)).status).toBe(200);
    const h = (await (await api(`/api/virtual-dockets/${wo}/history`, { cookie: s.manager })).json()) as CardEventDTO[];
    const details = h.map((e) => e.detail);
    expect(details).toContain("Updated I left this job at… (Rack 3)");
    expect(details).toContain("Updated Photos (1)");
    expect(details).toContain("Updated Photos (2)");
  });
});
