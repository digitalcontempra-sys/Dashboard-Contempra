import type { Env } from "../env";
import { GoogleDisconnectedError, mintScopedAccessToken } from "./oauth";

const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

/**
 * The Drive folders the owner chose in Admin → Google connection (Google Picker), stored in app_settings.
 * Without one, uploads keep the app's own `Contempra Dockets` root. Read at upload time, so queue retries
 * use whatever is configured when they run.
 */
export type DriveFolderKind = "dockets" | "photos";
export type DriveFolder = { id: string; name: string };

export const DRIVE_FOLDER_KINDS: readonly DriveFolderKind[] = ["dockets", "photos"];
const KEY: Record<DriveFolderKind, string> = { dockets: "drive_dockets_folder", photos: "drive_photos_folder" };

export const folderLink = (id: string) => `https://drive.google.com/drive/folders/${id}`;

function parse(value: string | null | undefined): DriveFolder | null {
  if (!value) return null;
  try {
    const v = JSON.parse(value) as Partial<DriveFolder>;
    return typeof v.id === "string" && v.id ? { id: v.id, name: String(v.name ?? "") } : null;
  } catch {
    return null;
  }
}

export async function getDriveFolders(db: D1Database): Promise<Record<DriveFolderKind, DriveFolder | null>> {
  const r = await db
    .prepare(
      `SELECT (SELECT value FROM app_settings WHERE key = '${KEY.dockets}') AS dockets,
              (SELECT value FROM app_settings WHERE key = '${KEY.photos}') AS photos`,
    )
    .first<{ dockets: string | null; photos: string | null }>();
  return { dockets: parse(r?.dockets), photos: parse(r?.photos) };
}

/** The chosen folder's id for one kind, or null for the default layout. */
export async function driveFolderId(db: D1Database, kind: DriveFolderKind): Promise<string | null> {
  const r = await db.prepare("SELECT value FROM app_settings WHERE key = ?").bind(KEY[kind]).first<{ value: string }>();
  return parse(r?.value)?.id ?? null;
}

export async function setDriveFolder(db: D1Database, kind: DriveFolderKind, folder: DriveFolder | null): Promise<void> {
  if (!folder) {
    await db.prepare("DELETE FROM app_settings WHERE key = ?").bind(KEY[kind]).run();
    return;
  }
  await db
    .prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .bind(KEY[kind], JSON.stringify({ id: folder.id, name: folder.name }))
    .run();
}

type PickerEnv = Partial<Pick<Env, "GOOGLE_PICKER_API_KEY" | "GOOGLE_APP_ID">>;

/** The Google Picker needs a browser API key and the Cloud project number (App ID); both are Worker secrets. */
export function pickerConfig(env: PickerEnv): { apiKey: string; appId: string } | null {
  const apiKey = env.GOOGLE_PICKER_API_KEY?.trim();
  const appId = env.GOOGLE_APP_ID?.trim();
  return apiKey && appId ? { apiKey, appId } : null;
}

/**
 * What the admin's browser needs to open the Picker on the connected account: a fresh access token minted
 * from the stored refresh token and limited to drive.file (no Sheets access, full hour of life), so nobody
 * signs in again and the Worker's own token never leaves it. Never cached.
 */
export async function pickerResponse(env: Env): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  const cfg = pickerConfig(env);
  if (!cfg) return Response.json({ error: "The folder picker isn't set up yet." }, { status: 503, headers });
  try {
    const accessToken = await mintScopedAccessToken(env, [DRIVE_FILE_SCOPE]);
    return Response.json({ ...cfg, accessToken }, { headers });
  } catch (e) {
    if (e instanceof GoogleDisconnectedError) return Response.json({ error: "Connect Google first." }, { status: 409, headers });
    return Response.json({ error: "Google didn't answer. Try again." }, { status: 502, headers });
  }
}
