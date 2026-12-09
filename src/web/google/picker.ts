/**
 * Google Picker for one Drive folder on the connected account. Picking a folder grants the app drive.file
 * access to it (the App ID ties the grant to the Cloud project). The script loads on first use only.
 */
export type PickerConfig = { apiKey: string; appId: string; accessToken: string };
export type PickedFolder = { id: string; name: string };

type PickerDoc = { id: string; name: string };
type PickerData = { action: string; docs?: PickerDoc[] };
type Builder = {
  addView(v: unknown): Builder;
  setOAuthToken(t: string): Builder;
  setDeveloperKey(k: string): Builder;
  setAppId(id: string): Builder;
  setTitle(t: string): Builder;
  setOrigin(o: string): Builder;
  setCallback(cb: (d: PickerData) => void): Builder;
  build(): { setVisible(v: boolean): void };
};
type PickerNs = {
  DocsView: new (viewId?: string) => {
    setIncludeFolders(v: boolean): PickerNs["DocsView"]["prototype"];
    setSelectFolderEnabled(v: boolean): PickerNs["DocsView"]["prototype"];
    setMimeTypes(m: string): PickerNs["DocsView"]["prototype"];
  };
  PickerBuilder: new () => Builder;
  ViewId: { FOLDERS: string };
  Action: { PICKED: string; CANCEL: string; ERROR: string };
};
type GapiLoad = { callback: () => void; onerror: () => void; timeout: number; ontimeout: () => void };
declare global {
  interface Window {
    gapi?: { load(name: string, opts: GapiLoad): void };
    google?: { picker?: PickerNs };
  }
}

const FOLDER_MIME = "application/vnd.google-apps.folder";
let loading: Promise<PickerNs> | null = null;

const LOAD_TIMEOUT_MS = 15_000;

function loadPicker(): Promise<PickerNs> {
  if (loading) return loading;
  const p = new Promise<PickerNs>((resolve, reject) => {
    const fail = () => reject(new Error("Could not load the Google folder picker. Check the connection and try again."));
    const done = () =>
      window.gapi!.load("picker", {
        callback: () => (window.google?.picker ? resolve(window.google.picker) : fail()),
        onerror: fail,
        timeout: LOAD_TIMEOUT_MS,
        ontimeout: fail,
      });
    if (window.gapi) return done();
    const s = document.createElement("script");
    s.src = "https://apis.google.com/js/api.js";
    s.async = true;
    s.onload = done;
    s.onerror = fail;
    document.head.appendChild(s);
  });
  loading = p;
  // After a failure the next Choose folder loads again.
  p.catch(() => {
    if (loading === p) loading = null;
  });
  return p;
}

/** Opens the Picker; resolves with the chosen folder, or null if the owner closed it. */
export async function pickDriveFolder(cfg: PickerConfig, title: string): Promise<PickedFolder | null> {
  const picker = await loadPicker();
  return new Promise((resolve, reject) => {
    const view = new picker.DocsView(picker.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes(FOLDER_MIME);
    new picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(cfg.accessToken)
      .setDeveloperKey(cfg.apiKey)
      .setAppId(cfg.appId)
      .setOrigin(window.location.origin)
      .setTitle(title)
      .setCallback((d) => {
        // Every ending settles, so the buttons never stay disabled ("loaded" is not an ending).
        if (d.action === picker.Action.PICKED) resolve(d.docs?.[0] ? { id: d.docs[0].id, name: d.docs[0].name } : null);
        else if (d.action === picker.Action.CANCEL) resolve(null);
        else if (d.action === picker.Action.ERROR) reject(new Error("Google couldn't open the folder picker. Try again."));
      })
      .build()
      .setVisible(true);
  });
}
