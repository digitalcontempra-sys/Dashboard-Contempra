/** Docket sticky notes (Task Cards pinned to a docket): order and the sheet's Sticky Notes cell. */

type Orderable = { id: number; status: "open" | "done"; createdAt: string; doneAt: string | null };

/** Open notes first (newest first), then done ones (latest Done first). */
export function orderNotes<T extends Orderable>(notes: T[]): T[] {
  const open = notes.filter((t) => t.status === "open").sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const done = notes
    .filter((t) => t.status === "done")
    .sort((a, b) => String(b.doneAt ?? "").localeCompare(String(a.doneAt ?? "")) || b.id - a.id);
  return [...open, ...done];
}

export type SheetNote = Orderable & { note: string; code: string | null; authorName: string };

const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? n;

/** One line per note: `JB: text` (open) or `✓ JB: text` (done). JB = the author's main code, else first name. */
export function stickyNotesCell(notes: SheetNote[]): string {
  return orderNotes(notes)
    .map((t) => `${t.status === "done" ? "✓ " : ""}${t.code || firstName(t.authorName)}: ${t.note.replace(/\s*\r?\n\s*/g, " ").trim()}`)
    .join("\n");
}
