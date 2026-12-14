import { businessClock, occursOn, type Repeat } from "../../shared/scheduledTasks";
import type { Env } from "../env";

/**
 * 5-minute cron: one Task Card per active recipient for each live, unpaused schedule whose day is
 * today (Winnipeg) and whose time has come. Each schedule's day is stamped (`last_date`) whether or not
 * it applies, so later runs that day read no rows. Missed past days are never made.
 * A deactivated creator's schedules make no cards (an admin can still see and delete them).
 * Returns the number of cards created.
 */
export async function generateScheduledTasks(env: Env, now: Date): Promise<number> {
  const { date: today, time } = businessClock(now);
  const { results } = await env.DB.prepare(
    `SELECT id, repeat, starts_on, ends_on FROM scheduled_tasks
     WHERE deleted_at IS NULL AND paused_at IS NULL AND (last_date IS NULL OR last_date < ?1)
       AND starts_on <= ?1 AND time <= ?2`,
  )
    .bind(today, time)
    .all<{
      id: number;
      repeat: Repeat;
      starts_on: string;
      ends_on: string | null;
    }>();
  if (results.length === 0) return 0;
  const created = now.toISOString();
  const stmts: D1PreparedStatement[] = [];
  const inserts: number[] = [];
  for (const s of results) {
    if (occursOn({ repeat: s.repeat, startsOn: s.starts_on, endsOn: s.ends_on }, today)) {
      // Guarded by last_date inside the batch: a second run the same day inserts nothing.
      inserts.push(stmts.length);
      stmts.push(
        env.DB.prepare(
          `INSERT INTO task_cards (from_user, to_user, note, due_kind, due_date, created_at, schedule_id)
           SELECT s.created_by, u.id, s.note, 'date', ?1, ?2, s.id
           FROM scheduled_tasks s JOIN users c ON c.id = s.created_by AND c.active = 1
           CROSS JOIN json_each(s.to_user_ids) j CROSS JOIN users u ON u.id = j.value
           WHERE s.id = ?3 AND u.active = 1 AND (s.last_date IS NULL OR s.last_date < ?1)
           RETURNING id`,
        ).bind(today, created, s.id),
      );
    }
    stmts.push(env.DB.prepare("UPDATE scheduled_tasks SET last_date = ?1 WHERE id = ?2").bind(today, s.id));
  }
  const out = await env.DB.batch(stmts);
  // meta.changes also counts the data_version trigger's writes: count the returned rows instead.
  return inserts.reduce((n, i) => n + (out[i].results?.length ?? 0), 0);
}
