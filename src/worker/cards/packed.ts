import type { PackedDTO } from "../../shared/types";

type Row = {
  id: number;
  fields_json: string;
  done_at: string | null;
  updated_at: string;
  done_name: string | null;
  sent_name: string | null;
};
type PhotoRow = { id: number; card_id: number; name: string; link: string };

/** The docket's photo thumbnail, served to anyone who can read the docket. */
export const packedThumbUrl = (wo: string, photoId: number) => `/api/virtual-dockets/${encodeURIComponent(wo)}/photos/${photoId}/thumb`;

/**
 * Where Finishing / Packaging left the job: each Finishing card of the docket that has
 * "I left this job at…" or photos, newest first. No prices here, so Staff see it too.
 */
export async function packedAt(db: D1Database, wo: string): Promise<PackedDTO[]> {
  const { results: cards } = await db
    .prepare(
      `SELECT c.id, c.fields_json, c.done_at, c.updated_at, d.full_name AS done_name, s.full_name AS sent_name
       FROM cards c
       LEFT JOIN users d ON d.id = c.done_by
       LEFT JOIN users s ON c.team_id IS NULL AND s.id = json_extract(c.assignee_ids, '$[0]')
       WHERE c.work_order = ? AND c.role_id = 'finishing'`,
    )
    .bind(wo)
    .all<Row>();
  if (cards.length === 0) return [];
  const { results: photos } = await db
    .prepare("SELECT id, card_id, name, link FROM card_photos WHERE work_order = ? ORDER BY id")
    .bind(wo)
    .all<PhotoRow>();
  const out: PackedDTO[] = [];
  for (const c of cards) {
    const f = JSON.parse(c.fields_json) as Record<string, unknown>;
    const leftAt = typeof f.leftAt === "string" && f.leftAt.trim() !== "" ? f.leftAt.trim() : null;
    const mine = photos.filter((p) => p.card_id === c.id);
    if (!leftAt && mine.length === 0) continue;
    out.push({
      cardId: c.id,
      leftAt,
      by: c.done_name ?? c.sent_name,
      at: c.done_at ?? c.updated_at,
      photos: mine.map((p) => ({ id: p.id, name: p.name, link: p.link, thumbUrl: packedThumbUrl(wo, p.id) })),
    });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.cardId - a.cardId));
}

/** The docket's file name: the newest designer card's File name, else the docket's SAVED AS. */
export async function docketFileName(db: D1Database, wo: string, savedAs: string | undefined): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT trim(json_extract(fields_json, '$.file')) AS file FROM cards
       WHERE work_order = ? AND role_id = 'designer' AND trim(coalesce(json_extract(fields_json, '$.file'), '')) != ''
       ORDER BY id DESC LIMIT 1`,
    )
    .bind(wo)
    .first<{ file: string }>();
  return row?.file ?? (savedAs?.trim() || null);
}
