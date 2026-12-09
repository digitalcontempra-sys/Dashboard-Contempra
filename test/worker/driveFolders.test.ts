import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { retryPendingDrive, storeDocketPdf, syncDocketPdfToDrive } from "../../src/worker/dockets/pdf";
import { getDriveFolders, pickerConfig, pickerResponse, setDriveFolder } from "../../src/worker/google/driveFolders";
import { __setGoogleFetch, _resetAccessTokenCache, getAccessToken } from "../../src/worker/google/oauth";
import { cardsOf, errorOf, newDocket, put, route, setupCards, teardownCards } from "./cardHelpers";
import { api, clearConnection, seedConnection } from "./helpers";

let s: Awaited<ReturnType<typeof setupCards>>;
beforeEach(async () => {
  s = await setupCards();
  await env.DB.prepare("DELETE FROM card_photos").run();
});
afterEach(() => {
  teardownCards();
  __setGoogleFetch(null);
});

const PDF = new Uint8Array([37, 80, 68, 70]).buffer;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);

async function pdfFileOf(wo: string) {
  const r = await env.DB.prepare("SELECT drive_file_id, drive_status FROM virtual_dockets WHERE work_order = ?")
    .bind(wo)
    .first<{ drive_file_id: string | null; drive_status: string }>();
  return { ...r!, file: r?.drive_file_id ? s.g.drive.files.get(r.drive_file_id) : undefined };
}

function uploadPhoto(cardId: number, cookie: string) {
  const form = new FormData();
  form.append("photo", new File([JPEG], "IMG.jpg", { type: "image/jpeg" }));
  return api(`/api/cards/${cardId}/photos`, { method: "POST", cookie, body: form });
}

async function installerCard() {
  const d = await newDocket(s.manager, route("installer"));
  const [c] = await cardsOf(d.workOrder);
  return { wo: d.workOrder, id: c.id };
}

describe("folder settings", () => {
  it("has no folders until the owner picks them, and stores id + name per kind", async () => {
    expect(await getDriveFolders(env.DB)).toEqual({ dockets: null, photos: null });
    await setDriveFolder(env.DB, "dockets", { id: "dp", name: "DOCKETS PORTAL" });
    await setDriveFolder(env.DB, "photos", { id: "pp", name: "Photos Portal" });
    expect(await getDriveFolders(env.DB)).toEqual({
      dockets: { id: "dp", name: "DOCKETS PORTAL" },
      photos: { id: "pp", name: "Photos Portal" },
    });
    await setDriveFolder(env.DB, "dockets", null);
    expect((await getDriveFolders(env.DB)).dockets).toBeNull();
  });

  it("reports the picker as set up only with both the API key and the App ID", () => {
    expect(pickerConfig({})).toBeNull();
    expect(pickerConfig({ GOOGLE_PICKER_API_KEY: "k" })).toBeNull();
    expect(pickerConfig({ GOOGLE_PICKER_API_KEY: "k", GOOGLE_APP_ID: " 123 " })).toEqual({ apiKey: "k", appId: "123" });
  });
});

describe("docket PDFs", () => {
  it("keep the Contempra Dockets layout when no folder is chosen", async () => {
    const d = await newDocket(s.manager, []);
    await storeDocketPdf(env, d.workOrder, PDF, d.version);
    await syncDocketPdfToDrive(env, d.workOrder);
    expect((await pdfFileOf(d.workOrder)).file?.parent).toBe("root");
  });

  it("go into the chosen Dockets folder", async () => {
    await setDriveFolder(env.DB, "dockets", { id: "dockets-portal", name: "DOCKETS PORTAL" });
    const d = await newDocket(s.manager, []);
    await storeDocketPdf(env, d.workOrder, PDF, d.version);
    await syncDocketPdfToDrive(env, d.workOrder);
    const f = await pdfFileOf(d.workOrder);
    expect(f.drive_status).toBe("done");
    expect(f.file).toMatchObject({ name: `${d.workOrder} - Encore Lounge.pdf`, parent: "dockets-portal" });
  });

  it("already in Drive are updated where they are, not moved", async () => {
    const d = await newDocket(s.manager, []);
    await storeDocketPdf(env, d.workOrder, PDF, d.version);
    await syncDocketPdfToDrive(env, d.workOrder);
    const before = await pdfFileOf(d.workOrder);
    await setDriveFolder(env.DB, "dockets", { id: "dockets-portal", name: "DOCKETS PORTAL" });
    await storeDocketPdf(env, d.workOrder, PDF, d.version);
    await syncDocketPdfToDrive(env, d.workOrder);
    const after = await pdfFileOf(d.workOrder);
    expect(after.drive_file_id).toBe(before.drive_file_id);
    expect(after.file?.parent).toBe("root");
    expect(s.g.drive.files.size).toBe(1);
  });

  it("retried by the queue use the folder chosen at retry time", async () => {
    const d = await newDocket(s.manager, []);
    await storeDocketPdf(env, d.workOrder, PDF, d.version);
    s.g.drive.failNext();
    await syncDocketPdfToDrive(env, d.workOrder);
    expect((await pdfFileOf(d.workOrder)).drive_status).toBe("failed");
    await setDriveFolder(env.DB, "dockets", { id: "dockets-portal", name: "DOCKETS PORTAL" });
    await retryPendingDrive(env);
    const f = await pdfFileOf(d.workOrder);
    expect(f.drive_status).toBe("done");
    expect(f.file?.parent).toBe("dockets-portal");
  });
});

describe("card photos", () => {
  it("keep the default layout when no folder is chosen", async () => {
    const gary = await s.staffWith("gary", "installer");
    const { id } = await installerCard();
    expect((await uploadPhoto(id, gary)).status).toBe(200);
    expect([...s.g.drive.folders.values()][0].parent).toBeUndefined();
  });

  it("get a docket folder inside the chosen Photos folder, and the AD link points to it", async () => {
    await setDriveFolder(env.DB, "photos", { id: "photos-portal", name: "Photos Portal" });
    const gary = await s.staffWith("gary", "installer");
    const { wo, id } = await installerCard();
    expect((await uploadPhoto(id, gary)).status).toBe(200);
    const [[folderId, folder]] = [...s.g.drive.folders.entries()];
    expect(folder).toMatchObject({ name: `${wo} - Encore Lounge Photos`, year: 2026, parent: "photos-portal" });
    const row = await env.DB.prepare("SELECT folder_id, link FROM docket_photo_folders WHERE work_order = ?")
      .bind(wo)
      .first<{ folder_id: string; link: string }>();
    expect(row).toEqual({ folder_id: folderId, link: `https://drive.google.com/drive/folders/${folderId}` });
  });

  it("keep the docket's folder when an upload fails for a passing reason", async () => {
    await setDriveFolder(env.DB, "photos", { id: "photos-portal", name: "Photos Portal" });
    const gary = await s.staffWith("gary", "installer");
    const { wo, id } = await installerCard();
    await uploadPhoto(id, gary);
    const before = await env.DB.prepare("SELECT folder_id FROM docket_photo_folders WHERE work_order = ?").bind(wo).first();
    s.g.drive.failImageNext();
    expect((await uploadPhoto(id, gary)).status).toBe(502);
    expect(await env.DB.prepare("SELECT folder_id FROM docket_photo_folders WHERE work_order = ?").bind(wo).first()).toEqual(before);
    expect(s.g.drive.folders.size).toBe(1);
  });

  it("of a docket that already has a photo folder keep going there", async () => {
    const gary = await s.staffWith("gary", "installer");
    const { id } = await installerCard();
    await uploadPhoto(id, gary);
    await setDriveFolder(env.DB, "photos", { id: "photos-portal", name: "Photos Portal" });
    expect((await uploadPhoto(id, gary)).status).toBe(200);
    expect(s.g.drive.folders.size).toBe(1);
  });
});

describe("routes", () => {
  it("save a folder the app can open, show it in status, and clear it", async () => {
    s.g.drive.openable.set("dockets-portal", "DOCKETS PORTAL");
    await seedConnection();
    const res = await put("/api/google/folders", s.admin, { kind: "dockets", id: "dockets-portal" });
    expect(res.status).toBe(200);
    const status = (await (await api("/api/google/status", { cookie: s.admin })).json()) as Record<string, unknown>;
    expect(status.folders).toEqual({
      dockets: { id: "dockets-portal", name: "DOCKETS PORTAL", link: "https://drive.google.com/drive/folders/dockets-portal" },
      photos: null,
    });
    expect(status.pickerReady).toBe(false);
    expect((await put("/api/google/folders", s.admin, { kind: "dockets", id: null })).status).toBe(200);
    expect((await getDriveFolders(env.DB)).dockets).toBeNull();
  });

  it("refuse a folder the app can't open, a bad kind, and non-admins", async () => {
    const res = await put("/api/google/folders", s.admin, { kind: "photos", id: "not-picked" });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe("The app can't open that folder. Choose it again with Choose folder.");
    expect((await put("/api/google/folders", s.admin, { kind: "music", id: "x" })).status).toBe(400);
    s.g.drive.openable.set("x", "X");
    expect((await put("/api/google/folders", s.manager, { kind: "photos", id: "x" })).status).toBe(403);
    expect(await getDriveFolders(env.DB)).toEqual({ dockets: null, photos: null });
  });

  it("picker config is admin-only and says when it isn't set up", async () => {
    expect((await api("/api/google/picker", { cookie: s.manager })).status).toBe(403);
    const res = await api("/api/google/picker", { cookie: s.admin });
    expect(res.status).toBe(503);
    expect(await errorOf(res)).toBe("The folder picker isn't set up yet.");
  });

  it("picker config hands the browser a fresh token limited to drive.file, never the Worker's cached one", async () => {
    _resetAccessTokenCache();
    await seedConnection();
    const bodies: string[] = [];
    __setGoogleFetch(async (_u, init) => {
      bodies.push(String(init?.body));
      return Response.json({ access_token: `ya29.t${bodies.length}`, expires_in: 3600 });
    });
    await getAccessToken(env); // the Worker's full-scope token, now cached
    const res = await pickerResponse({ ...env, GOOGLE_PICKER_API_KEY: "key-1", GOOGLE_APP_ID: "555" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ apiKey: "key-1", appId: "555", accessToken: "ya29.t2" });
    const scope = new URLSearchParams(bodies[1]).get("scope");
    expect(scope).toBe("https://www.googleapis.com/auth/drive.file");
    expect(await getAccessToken(env)).toBe("ya29.t1"); // the cache is untouched
  });

  it("picker config explains when Google is disconnected or the token can't be made", async () => {
    await clearConnection();
    const cfg = { ...env, GOOGLE_PICKER_API_KEY: "key-1", GOOGLE_APP_ID: "555" };
    let res = await pickerResponse(cfg);
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("Connect Google first.");
    await seedConnection();
    __setGoogleFetch(async () => Response.json({ error: "server_error" }, { status: 500 }));
    res = await pickerResponse(cfg);
    expect(res.status).toBe(502);
    expect(await errorOf(res)).toBe("Google didn't answer. Try again.");
  });
});
