import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cfg = { apiKey: "k", appId: "555", accessToken: "tok" };
let fire: (d: { action: string; docs?: { id: string; name: string }[] }) => void;
let built: Record<string, unknown>;

/** A stand-in for gapi + google.picker that records the builder calls and lets the test fire the callback. */
function fakeGoogle(load: (name: string, opts: { callback: () => void; onerror: () => void; timeout: number; ontimeout: () => void }) => void) {
  built = {};
  class View {
    constructor(public viewId: string) {
      built.viewId = viewId;
    }
    setIncludeFolders = () => this;
    setSelectFolderEnabled = (v: boolean) => ((built.selectFolder = v), this);
    setMimeTypes = (m: string) => ((built.mime = m), this);
  }
  class Builder {
    addView = () => this;
    setOAuthToken = (t: string) => ((built.token = t), this);
    setDeveloperKey = (k: string) => ((built.key = k), this);
    setAppId = (a: string) => ((built.appId = a), this);
    setOrigin = () => this;
    setTitle = () => this;
    setCallback = (cb: typeof fire) => ((fire = cb), this);
    build = () => ({ setVisible: () => undefined });
  }
  window.google = {
    picker: { DocsView: View, PickerBuilder: Builder, ViewId: { FOLDERS: "folders" }, Action: { PICKED: "picked", CANCEL: "cancel", ERROR: "error" } },
  } as unknown as Window["google"];
  window.gapi = { load: load as never };
}

beforeEach(() => vi.resetModules());
afterEach(() => {
  delete window.gapi;
  delete window.google;
});

describe("pickDriveFolder", () => {
  it("opens a folder-only picker with the key, token and App ID, and returns the pick", async () => {
    fakeGoogle((_n, o) => o.callback());
    const { pickDriveFolder } = await import("../../src/web/google/picker");
    const p = pickDriveFolder(cfg, "Choose the Dockets folder");
    await vi.waitFor(() => expect(fire).toBeTypeOf("function"));
    expect(built).toMatchObject({ viewId: "folders", selectFolder: true, mime: "application/vnd.google-apps.folder", token: "tok", key: "k", appId: "555" });
    fire({ action: "loaded" });
    fire({ action: "picked", docs: [{ id: "dp", name: "DOCKETS PORTAL" }] });
    await expect(p).resolves.toEqual({ id: "dp", name: "DOCKETS PORTAL" });
  });

  it("returns null when closed or picked empty, and fails on a picker error", async () => {
    fakeGoogle((_n, o) => o.callback());
    const { pickDriveFolder } = await import("../../src/web/google/picker");
    let p = pickDriveFolder(cfg, "t");
    await vi.waitFor(() => expect(fire).toBeTypeOf("function"));
    fire({ action: "cancel" });
    await expect(p).resolves.toBeNull();
    p = pickDriveFolder(cfg, "t");
    await Promise.resolve();
    fire({ action: "picked", docs: [] });
    await expect(p).resolves.toBeNull();
    p = pickDriveFolder(cfg, "t");
    await Promise.resolve();
    fire({ action: "error" });
    await expect(p).rejects.toThrow("Google couldn't open the folder picker. Try again.");
  });

  it("fails, and loads again next time, when the picker module doesn't load", async () => {
    let calls = 0;
    fakeGoogle((_n, o) => (++calls === 1 ? o.ontimeout() : o.callback()));
    const { pickDriveFolder } = await import("../../src/web/google/picker");
    await expect(pickDriveFolder(cfg, "t")).rejects.toThrow("Could not load the Google folder picker.");
    const p = pickDriveFolder(cfg, "t");
    await vi.waitFor(() => expect(calls).toBe(2));
    fire({ action: "cancel" });
    await expect(p).resolves.toBeNull();
  });
});
