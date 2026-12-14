const NARROW_SPACE = new RegExp(String.fromCharCode(0x202f), "g");
const TIME = new Intl.DateTimeFormat("en-US", { timeZone: "America/Winnipeg", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** "Nov 21, 9:00 AM" in Winnipeg time. */
export const taskTime = (iso: string) => TIME.format(new Date(iso)).replace(NARROW_SPACE, " ");
export const firstName = (n: string) => n.trim().split(/\s+/)[0] ?? n;
const WEEKDAY_TIME = new Intl.DateTimeFormat("en-US", { timeZone: "America/Winnipeg", weekday: "short", hour: "numeric", minute: "2-digit" });
/** "Mon 9:40 AM" in Winnipeg time. */
export const weekdayTime = (iso: string) => WEEKDAY_TIME.format(new Date(iso)).replace(NARROW_SPACE, " ");
