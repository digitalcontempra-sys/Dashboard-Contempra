import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { pickDriveFolder, type PickerConfig } from "../google/picker";

type Folder = { id: string; name: string; link: string };
type FolderKind = "dockets" | "photos";
type Status = {
  connected: boolean;
  email: string | null;
  sheetUrl: string | null;
  folders?: Record<FolderKind, Folder | null>;
  pickerReady?: boolean;
};

/** Admin panel: connect the sheet owner's Google account and choose the Workorder Books sheet. */
export function GoogleConnection() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [url, setUrl] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const status = useQuery({ queryKey: ["google-status"], queryFn: () => api<Status>("/api/google/status") });

  useEffect(() => {
    const result = params.get("google");
    if (!result) return;
    setToast(
      result === "connected"
        ? "Google connected"
        : result === "missing_permissions"
          ? "Google was not connected: allow both Google Sheets and Google Drive access, then try again."
          : `Google sign-in was not completed (${result})`,
    );
    const next = new URLSearchParams(params);
    next.delete("google");
    setParams(next, { replace: true });
  }, [params, setParams]);

  useEffect(() => {
    if (status.data?.sheetUrl) setUrl(status.data.sheetUrl);
  }, [status.data?.sheetUrl]);

  const save = useMutation({
    mutationFn: () => api("/api/google/sheet", { method: "PUT", json: { url } }),
    onSuccess: () => {
      setToast("Google Sheet saved");
      qc.invalidateQueries();
    },
  });
  const disconnect = useMutation({
    mutationFn: () => api("/api/google/disconnect", { method: "POST" }),
    onSettled: () => qc.invalidateQueries(),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  const s = status.data;
  return (
    <section className="card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold">Google Connection</h2>
          {s?.connected ? (
            <p className="text-sm text-ok">Connected as {s.email}</p>
          ) : (
            <p className="text-sm text-text-2">Connect the Google account that owns the Workorder Books sheet.</p>
          )}
        </div>
        {s?.connected ? (
          <button
            className="btn-ghost text-xs"
            onClick={() => window.confirm("Disconnect Google? Sync and new dockets stop until you connect again.") && disconnect.mutate()}
          >
            Disconnect
          </button>
        ) : (
          <a className="btn-primary" href="/api/google/connect">
            Connect Google
          </a>
        )}
      </div>

      {s?.connected && (
        <form onSubmit={submit} className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="block min-w-0 flex-1">
            <span className="mb-1.5 block text-sm font-medium">Google Sheet URL</span>
            <input
              className="field"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              inputMode="url"
            />
          </label>
          <button type="submit" className="btn-primary" disabled={!url.trim() || save.isPending}>
            {save.isPending ? "Saving…" : "Save"}
          </button>
        </form>
      )}
      {s?.connected && <DriveFolders status={s} onSaved={setToast} />}
      {save.error && (
        <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {(save.error as Error).message}
        </p>
      )}
      {toast && (
        <p role="status" className="mt-3 text-sm text-ok">
          {toast}
        </p>
      )}
    </section>
  );
}

const FOLDER_ROWS: { kind: FolderKind; label: string }[] = [
  { kind: "dockets", label: "Dockets folder" },
  { kind: "photos", label: "Photos folder" },
];

/** Where new docket PDFs and card photos go in Drive; each folder is chosen with the Google Picker. */
function DriveFolders({ status, onSaved }: { status: Status; onSaved: (msg: string) => void }) {
  const qc = useQueryClient();
  const choose = useMutation({
    mutationFn: async ({ kind, label, clear }: { kind: FolderKind; label: string; clear?: boolean }) => {
      if (clear) {
        await api("/api/google/folders", { method: "PUT", json: { kind, id: null } });
        return `${label}: back to default`;
      }
      const cfg = await api<PickerConfig>("/api/google/picker");
      const folder = await pickDriveFolder(cfg, `Choose the ${label.replace(" folder", "")} folder`);
      if (!folder) return null;
      await api("/api/google/folders", { method: "PUT", json: { kind, id: folder.id } });
      return `${label} saved`;
    },
    onSuccess: (msg) => {
      if (!msg) return;
      onSaved(msg);
      qc.invalidateQueries({ queryKey: ["google-status"] });
    },
  });
  const ready = status.pickerReady !== false;

  return (
    <div className="mt-4 flex flex-col gap-3">
      <p className="text-sm text-text-2">New docket PDFs and card photos go into a year folder inside these. Files already in Drive stay where they are.</p>
      {FOLDER_ROWS.map(({ kind, label }) => {
        const f = status.folders?.[kind] ?? null;
        const busy = choose.isPending && choose.variables?.kind === kind;
        return (
          <div key={kind} role="group" aria-label={label} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <div className="min-w-0 flex-1 basis-48">
              <span className="block text-sm font-medium">{label}</span>
              {f ? (
                <a className="block truncate text-sm text-accent underline" href={f.link} target="_blank" rel="noreferrer">
                  {f.name || f.id}
                </a>
              ) : (
                <span className="block text-sm text-text-2">Default: Contempra Dockets</span>
              )}
            </div>
            <div className="flex gap-2">
              {f && (
                <button
                  type="button"
                  className="btn-ghost text-xs"
                  disabled={choose.isPending}
                  onClick={() => choose.mutate({ kind, label, clear: true })}
                >
                  Use default
                </button>
              )}
              <button
                type="button"
                className="btn-ghost"
                disabled={!ready || choose.isPending}
                onClick={() => choose.mutate({ kind, label })}
              >
                {busy ? "Opening…" : "Choose folder"}
              </button>
            </div>
          </div>
        );
      })}
      {!ready && <p className="text-sm text-text-2">The folder picker isn't set up yet.</p>}
      {choose.error && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {(choose.error as Error).message}
        </p>
      )}
    </div>
  );
}
