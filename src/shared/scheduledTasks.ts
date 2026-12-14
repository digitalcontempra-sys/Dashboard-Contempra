import { BUSINESS_TZ } from "./rules";

/** How a scheduled task repeats. "weekday" = Monday to Friday. */
export type Repeat = "weekday" | "weekly" | "monthly";
export const REPEATS: Repeat[] = ["weekday", "weekly", "monthly"];
export type ScheduleRule = {
  repeat: Repeat;
  startsOn: string;
  endsOn: string | null;
};

export const DEFAULT_TIME = "07:00";
const DAY_MS = 86_400_000;
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dow = (iso: string) => new Date(toMs(iso)).getUTCDay();
const lastDayOfMonth = (iso: string) => {
  const d = new Date(toMs(iso));
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
  ).getUTCDate();
};

export const addDays = (iso: string, n: number) =>
  toIso(toMs(iso) + n * DAY_MS);

/** A Saturday or Sunday moves to the next Monday: nobody sees a card on the weekend. */
const shift = (iso: string) =>
  dow(iso) === 6 ? addDays(iso, 2) : dow(iso) === 0 ? addDays(iso, 1) : iso;

/** The day the rule names (before the weekend shift). */
function isNominal(rule: ScheduleRule, iso: string): boolean {
  if (rule.repeat === "weekday") return dow(iso) >= 1 && dow(iso) <= 5;
  if (rule.repeat === "weekly") return dow(iso) === dow(rule.startsOn);
  // Monthly: the start date's day of the month, or the month's last day when it is shorter.
  const want = Math.min(
    Number(rule.startsOn.slice(8, 10)),
    lastDayOfMonth(iso),
  );
  return Number(iso.slice(8, 10)) === want;
}

/** Whether a card is due on this Winnipeg calendar day. */
export function occursOn(rule: ScheduleRule, date: string): boolean {
  if (date < rule.startsOn || (rule.endsOn && date > rule.endsOn)) return false;
  // date is the shifted day of a nominal day up to two days earlier (Saturday, Sunday → Monday).
  for (let back = 0; back <= 2; back++) {
    const n = addDays(date, -back);
    if (n >= rule.startsOn && isNominal(rule, n) && shift(n) === date)
      return true;
  }
  return false;
}

/** The first day on or after `from` with a card, or null (ended, or nothing within ~13 months). */
export function nextOccurrence(
  rule: ScheduleRule,
  from: string,
): string | null {
  let d = from < rule.startsOn ? rule.startsOn : from;
  for (let i = 0; i < 400; i++, d = addDays(d, 1)) {
    if (rule.endsOn && d > rule.endsOn) return null;
    if (occursOn(rule, d)) return d;
  }
  return null;
}

const ordinal = (n: number) => {
  const tens = n % 100;
  const suffix =
    tens >= 11 && tens <= 13
      ? "th"
      : (({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ??
        "th");
  return `${n}${suffix}`;
};

/** "Every weekday", "Every Monday", "Monthly on the 15th". */
export function repeatLabel(repeat: Repeat, startsOn: string): string {
  if (repeat === "weekday") return "Every weekday";
  if (repeat === "weekly") return `Every ${WEEKDAYS[dow(startsOn)]}`;
  return `Monthly on the ${ordinal(Number(startsOn.slice(8, 10)))}`;
}

const CLOCK = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Winnipeg calendar date (YYYY-MM-DD) and time (HH:MM, 24 h). */
export function businessClock(now: Date): { date: string; time: string } {
  const p = Object.fromEntries(
    CLOCK.formatToParts(now).map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
  };
}

export const isTime = (s: unknown): s is string =>
  typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

const DAY = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "short",
  day: "numeric",
});
/** "Mon Dec 14" for a calendar date. */
export const dayLabel = (iso: string) =>
  DAY.format(new Date(toMs(iso))).replace(",", "");

/** "7:00 AM" for "07:00". */
export function timeLabel(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
