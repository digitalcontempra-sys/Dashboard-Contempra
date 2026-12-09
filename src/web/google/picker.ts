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
  Action: { PICKED: string; CANCEL: string };
};
declare global {
  interface Window {
    gapi?: { load(name: string, cb: () => void): void };
    google?: { picker?: PickerNs };
  }
}

const FOLDER_MIME = "application/vnd.google-apps.folder";
let loading: Promise<PickerNs> | null = null;

function loadPicker(): Promise<PickerNs> {
  loading ??= new Promise<PickerNs>((resolve, reject) => {
    const done = () => window.gapi!.load("picker", () => resolve(window.google!.picker!));
    if (window.gapi) return done();
    const s = document.createElement("script");
    s.src = "https://apis.google.com/js/api.js";
    s.async = true;
    s.onload = done;
    s.onerror = () => {
      loading = null;
      reject(new Error("Could not load the Google folder picker. Check the connection and try again."));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** Opens the Picker; resolves with the chosen folder, or null if the owner closed it. */
export async function pickDriveFolder(cfg: PickerConfig, title: string): Promise<PickedFolder | null> {
  const picker = await loadPicker();
  return new Promise((resolve) => {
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
        if (d.action === picker.Action.PICKED && d.docs?.[0]) resolve({ id: d.docs[0].id, name: d.docs[0].name });
        else if (d.action === picker.Action.CANCEL) resolve(null);
      })
      .build()
      .setVisible(true);
  });
}
