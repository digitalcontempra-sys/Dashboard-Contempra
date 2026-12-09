import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DriveFileNotFoundError, realDriveGateway } from "../../src/worker/google/drive";
import { __setGoogleFetch, _resetAccessTokenCache } from "../../src/worker/google/oauth";
import { realSheetGateway } from "../../src/worker/google/sheets";
import { seedConnection } from "./helpers";

type Call = { method: string; url: string; body: string };
let calls: Call[] = [];

function google(handler: (c: Call) => Response | unknown) {
  calls = [];
  __setGoogleFetch(async (input, init) => {
    const raw = init?.body;
    const body = raw instanceof ArrayBuffer ? new TextDecoder().decode(raw) : raw ? String(raw) : "";
    const c = { method: init?.method ?? "GET", url: String(input), body };
    if (c.url.includes("oauth2")) return Response.json({ access_token: "t", expires_in: 3600 });
    calls.push(c);
    const out = handler(c);
    return out instanceof Response ? out : Response.json(out ?? {});
  });
}

beforeEach(async () => {
  _resetAccessTokenCache();
  await seedConnection();
  await env.DB.prepare("UPDATE google_connection SET sheet_gid = 42").run();
});
afterEach(() => __setGoogleFetch(null));

describe("SheetGateway", () => {
  it("inserts a top row with one batchUpdate", async () => {
    google(() => ({}));
    await realSheetGateway(env).insertTopRow({ C: 91488, G: "Encore Lounge", D: false });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toContain("/spreadsheets/test-sheet:batchUpdate");
    const body = JSON.parse(calls[0].body);
    expect(body.requests[0].insertDimension.range).toMatchObject({ sheetId: 42, dimension: "ROWS", startIndex: 1, endIndex: 2 });
    const values = body.requests[1].updateCells.rows[0].values;
    expect(values[2]).toEqual({ userEnteredValue: { numberValue: 91488 } });
    expect(values[3]).toEqual({ userEnteredValue: { boolValue: false } });
    expect(values[6]).toEqual({ userEnteredValue: { stringValue: "Encore Lounge" } });
  });

  it("finds a row by work order", async () => {
    google(() => ({ values: [["Work Order"], [91488], [91377], ["91376"]] }));
    expect(await realSheetGateway(env).findRow("91376")).toBe(4);
    expect(await realSheetGateway(env).findRow("1")).toBeNull();
  });

  it("updates only the given cells of a row", async () => {
    google(() => ({}));
    await realSheetGateway(env).updateCells(7, { M: "CANCEL 5-NOV-26", G: "X" });
    const body = JSON.parse(calls[0].body);
    expect(calls[0].url).toContain("/values:batchUpdate");
    expect(body.valueInputOption).toBe("RAW");
    expect(body.data).toEqual([
      { range: "Contempra!M7", values: [["CANCEL 5-NOV-26"]] },
      { range: "Contempra!G7", values: [["X"]] },
    ]);
  });

  it("deletes a row by number", async () => {
    google(() => ({}));
    await realSheetGateway(env).deleteRow(9);
    const body = JSON.parse(calls[0].body);
    expect(body.requests[0].deleteDimension.range).toMatchObject({ sheetId: 42, startIndex: 8, endIndex: 9 });
  });
});

describe("DriveGateway", () => {
  it("replaces an existing file with a PATCH media upload", async () => {
    google(() => ({ id: "file-1", webViewLink: "https://drive.google.com/file/d/file-1/view" }));
    const r = await realDriveGateway(env).upload("91488", "Encore Lounge", 2026, new ArrayBuffer(8), "file-1");
    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].url).toContain("/upload/drive/v3/files/file-1");
    expect(r).toEqual({ id: "file-1", link: "https://drive.google.com/file/d/file-1/view" });
  });

  it("creates the root and year folders once, then uploads into the year", async () => {
    google((c) => {
      if (c.url.includes("/drive/v3/files?q=")) return { files: [] };
      if (c.url.endsWith("/drive/v3/files?fields=id") && c.body.includes("Contempra Dockets")) return { id: "root" };
      if (c.url.endsWith("/drive/v3/files?fields=id")) return { id: "y2026" };
      return { id: "new-file", webViewLink: "https://drive/new" };
    });
    const drive = realDriveGateway(env);
    const r = await drive.upload("91488", "Encore Lounge", 2026, new ArrayBuffer(8), null);
    expect(r.id).toBe("new-file");
    const upload = calls.find((c) => c.url.includes("uploadType=multipart"))!;
    expect(upload.body).toContain('"parents":["y2026"]');
    expect(upload.body).toContain("91488 - Encore Lounge.pdf");
    const row = await env.DB.prepare("SELECT drive_folder_id FROM google_connection").first<{ drive_folder_id: string }>();
    expect(row?.drive_folder_id).toBe("root");
  });

  it("puts the year folder inside a chosen parent folder without creating the root", async () => {
    google((c) => {
      if (c.url.includes("/drive/v3/files?q=")) return { files: [] };
      if (c.url.endsWith("/drive/v3/files?fields=id")) return { id: "y2026" };
      return { id: "new-file", webViewLink: "https://drive/new" };
    });
    await realDriveGateway(env).upload("91488", "Encore Lounge", 2026, new ArrayBuffer(8), null, "portal");
    const search = calls.find((c) => c.url.includes("/drive/v3/files?q="))!;
    expect(decodeURIComponent(search.url)).toContain("'portal' in parents");
    const year = calls.find((c) => c.url.endsWith("/drive/v3/files?fields=id"))!;
    expect(JSON.parse(year.body)).toMatchObject({ name: "2026", parents: ["portal"] });
    expect(calls.some((c) => c.body.includes("Contempra Dockets"))).toBe(false);
    expect(calls.find((c) => c.url.includes("uploadType=multipart"))!.body).toContain('"parents":["y2026"]');
  });

  it("creates a photo folder under the chosen parent's year folder", async () => {
    google((c) => {
      if (c.url.includes("/drive/v3/files?q=")) return { files: [{ id: "y2026" }] };
      return { id: "pf", webViewLink: "https://drive.google.com/drive/folders/pf" };
    });
    const r = await realDriveGateway(env).createPhotoFolder("91488", "Encore Lounge", 2026, "photos-portal");
    expect(decodeURIComponent(calls[0].url)).toContain("'photos-portal' in parents");
    expect(JSON.parse(calls[1].body)).toMatchObject({ name: "91488 - Encore Lounge Photos", parents: ["y2026"] });
    expect(r).toEqual({ id: "pf", link: "https://drive.google.com/drive/folders/pf" });
  });

  it("reads a folder's name, and refuses files, read-only, shared-drive and unknown folders", async () => {
    const folder = { mimeType: "application/vnd.google-apps.folder", trashed: false, capabilities: { canAddChildren: true } };
    google((c) =>
      c.url.includes("/files/f1?")
        ? { id: "f1", name: "DOCKETS PORTAL", ...folder }
        : c.url.includes("/files/doc?")
          ? { id: "doc", name: "a.pdf", ...folder, mimeType: "application/pdf" }
          : c.url.includes("/files/ro?")
            ? { id: "ro", name: "Viewer only", ...folder, capabilities: { canAddChildren: false } }
            : c.url.includes("/files/sd?")
              ? { id: "sd", name: "Team", ...folder, driveId: "0AAA" }
              : new Response("{}", { status: 404 }),
    );
    const drive = realDriveGateway(env);
    expect(await drive.folderInfo("f1")).toEqual({ id: "f1", name: "DOCKETS PORTAL" });
    expect(decodeURIComponent(calls[0].url)).toContain("capabilities(canAddChildren)");
    await expect(drive.folderInfo("doc")).rejects.toThrow("not a folder");
    await expect(drive.folderInfo("ro")).rejects.toThrow("can't add files");
    await expect(drive.folderInfo("sd")).rejects.toThrow("shared drive");
    await expect(drive.folderInfo("nope")).rejects.toBeInstanceOf(DriveFileNotFoundError);
  });

  it("reports a missing photo folder as not found, other failures as errors", async () => {
    google((c) => (c.url.includes("uploadType=multipart") ? new Response("{}", { status: 404 }) : {}));
    await expect(realDriveGateway(env).uploadImage("gone", "a.jpg", new ArrayBuffer(2), "image/jpeg")).rejects.toBeInstanceOf(
      DriveFileNotFoundError,
    );
    google(() => new Response("{}", { status: 503 }));
    const err = await realDriveGateway(env).uploadImage("f", "a.jpg", new ArrayBuffer(2), "image/jpeg").catch((e) => e);
    expect(err).not.toBeInstanceOf(DriveFileNotFoundError);
  });
});
