import type { ReactNode } from "react";
import type { PackedDTO } from "../../shared/types";

/** Some ICU versions put a narrow no-break space before AM/PM. */
const NARROW_SPACE = new RegExp(String.fromCharCode(0x202f), "g");
const WHEN = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Winnipeg",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** "Pat Lee · Nov 30, 3:15 PM" (Winnipeg time). */
export function packedBy(p: PackedDTO): string {
  const when = WHEN.format(new Date(p.at)).replace(NARROW_SPACE, " ");
  return p.by ? `${p.by} · ${when}` : when;
}

/** Thumbnails of the packed job; each opens the photo in Drive. */
export function PackedPhotos({ photos }: { photos: PackedDTO["photos"] }) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(4rem,1fr))] gap-2">
      {photos.map((p, i) => (
        <li key={p.id}>
          <a href={p.link} target="_blank" rel="noreferrer" aria-label={`Packed photo ${i + 1}`} className="block">
            <img src={p.thumbUrl} alt="" className="aspect-square w-full rounded-xl object-cover" loading="lazy" />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Location, By and Photos rows of each Finishing card ("Packed at" group). Empty values are left out. */
export function packedRows(packed: PackedDTO[] | undefined): [label: string, value: ReactNode][] {
  return (packed ?? []).flatMap((p) => {
    const rows: [string, ReactNode][] = [];
    if (p.leftAt) rows.push(["Location", <span className="whitespace-pre-wrap">{p.leftAt}</span>]);
    rows.push(["By", packedBy(p)]);
    if (p.photos.length > 0) rows.push(["Photos", <PackedPhotos photos={p.photos} />]);
    return rows;
  });
}
