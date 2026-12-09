import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { adminUser, mockApi } from "./mockApi";
import { renderApp } from "./render";
import { pickDriveFolder } from "../../src/web/google/picker";

vi.mock("../../src/web/google/picker", () => ({ pickDriveFolder: vi.fn() }));
const picked = vi.mocked(pickDriveFolder);

afterEach(() => {
  vi.unstubAllGlobals();
  picked.mockReset();
});

const common = {
  "GET /api/auth/me": () => adminUser,
  "GET /api/roles": () => [],
  "GET /api/users": () => [],
  "GET /api/sync/status": () => ({ lastRunAt: null, lastSuccessAt: null, lastError: null, rowsSeen: 0, rowsChanged: 0, rowsDeleted: 0, configured: false }),
};

describe("Google Connection panel", () => {
  it("offers to connect when disconnected", async () => {
    mockApi({ ...common, "GET /api/google/status": () => ({ connected: false, email: null, sheetUrl: null }) });
    renderApp("/admin/users");
    expect(await screen.findByText("Connect the Google account that owns the Workorder Books sheet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect Google" })).toHaveAttribute("href", "/api/google/connect");
  });

  it("saves the sheet URL and shows server errors", async () => {
    let bad = true;
    const { calls } = mockApi({
      ...common,
      "GET /api/google/status": () => ({ connected: true, email: "owner@gmail.com", sheetUrl: null }),
      "PUT /api/google/sheet": () => (bad ? Response.json({ error: "This sheet has no 'Contempra' tab" }, { status: 400 }) : { ok: true }),
    });
    renderApp("/admin/users");
    expect(await screen.findByText("Connected as owner@gmail.com")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Google Sheet URL"), "https://docs.google.com/spreadsheets/d/abc/edit");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("This sheet has no 'Contempra' tab")).toBeInTheDocument();
    bad = false;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "PUT")[1]?.body).toEqual({ url: "https://docs.google.com/spreadsheets/d/abc/edit" }),
    );
  });

  it("shows the default Drive folders and picks a new one with the Google Picker", async () => {
    let folders: Record<string, unknown> = { dockets: null, photos: null };
    const { calls } = mockApi({
      ...common,
      "GET /api/google/status": () => ({ connected: true, email: "owner@gmail.com", sheetUrl: null, folders, pickerReady: true }),
      "GET /api/google/picker": () => ({ apiKey: "k", appId: "555", accessToken: "tok" }),
      "PUT /api/google/folders": () => {
        folders = { ...folders, dockets: { id: "dp", name: "DOCKETS PORTAL", link: "https://drive.google.com/drive/folders/dp" } };
        return { ok: true };
      },
    });
    picked.mockResolvedValue({ id: "dp", name: "DOCKETS PORTAL" });
    renderApp("/admin/users");
    const docketsRow = await screen.findByRole("group", { name: "Dockets folder" });
    expect(within(docketsRow).getByText("Default: Contempra Dockets")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Photos folder" })).getByText("Default: Contempra Dockets")).toBeInTheDocument();

    await userEvent.click(within(docketsRow).getByRole("button", { name: "Choose folder" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ kind: "dockets", id: "dp" }));
    expect(picked).toHaveBeenCalledWith({ apiKey: "k", appId: "555", accessToken: "tok" }, "Choose the Dockets folder");
    const link = await within(docketsRow).findByRole("link", { name: "DOCKETS PORTAL" });
    expect(link).toHaveAttribute("href", "https://drive.google.com/drive/folders/dp");
    expect(await screen.findByText("Dockets folder saved")).toBeInTheDocument();

    await userEvent.click(within(docketsRow).getByRole("button", { name: "Use default" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")[1]?.body).toEqual({ kind: "dockets", id: null }));
  });

  it("does nothing when the picker is closed, and explains when it isn't set up", async () => {
    const { calls } = mockApi({
      ...common,
      "GET /api/google/status": () => ({
        connected: true,
        email: "owner@gmail.com",
        sheetUrl: null,
        folders: { dockets: null, photos: null },
        pickerReady: true,
      }),
      "GET /api/google/picker": () => ({ apiKey: "k", appId: "555", accessToken: "tok" }),
    });
    picked.mockResolvedValue(null);
    renderApp("/admin/users");
    const photosRow = await screen.findByRole("group", { name: "Photos folder" });
    await userEvent.click(within(photosRow).getByRole("button", { name: "Choose folder" }));
    await waitFor(() => expect(picked).toHaveBeenCalled());
    expect(calls.some((c) => c.method === "PUT")).toBe(false);

    mockApi({
      ...common,
      "GET /api/google/status": () => ({
        connected: true,
        email: "owner@gmail.com",
        sheetUrl: null,
        folders: { dockets: null, photos: null },
        pickerReady: false,
      }),
    });
    renderApp("/admin/users");
    expect(await screen.findAllByText("The folder picker isn't set up yet.")).not.toHaveLength(0);
  });
});
