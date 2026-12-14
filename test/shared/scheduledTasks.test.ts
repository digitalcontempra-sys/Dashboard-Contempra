import { describe, expect, it } from "vitest";
import {
  addDays,
  businessClock,
  dayLabel,
  isTime,
  nextOccurrence,
  occursOn,
  repeatLabel,
  timeLabel,
  type ScheduleRule,
} from "../../src/shared/scheduledTasks";

const rule = (over: Partial<ScheduleRule> = {}): ScheduleRule => ({
  repeat: "weekday",
  startsOn: "2026-12-14",
  endsOn: null,
  ...over,
});
const hits = (r: ScheduleRule, from: string, days: number) =>
  Array.from({ length: days }, (_, i) => addDays(from, i)).filter((d) =>
    occursOn(r, d),
  );

describe("occursOn", () => {
  it("every weekday: Monday to Friday, from the start date on", () => {
    expect(hits(rule({ startsOn: "2026-12-15" }), "2026-12-14", 8)).toEqual([
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-21",
    ]);
  });

  it("stops after the end date", () => {
    expect(hits(rule({ endsOn: "2026-12-16" }), "2026-12-14", 7)).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
    ]);
  });

  it("weekly: the start date's day of the week", () => {
    expect(hits(rule({ repeat: "weekly" }), "2026-12-14", 15)).toEqual([
      "2026-12-14",
      "2026-12-21",
      "2026-12-28",
    ]);
  });

  it("weekly from a Saturday: the next Monday, never the weekend", () => {
    expect(
      hits(
        rule({ repeat: "weekly", startsOn: "2026-12-12" }),
        "2026-12-10",
        14,
      ),
    ).toEqual(["2026-12-14", "2026-12-21"]);
  });

  it("monthly on the 31st: the last day of shorter months, a weekend moves to Monday", () => {
    const r = rule({ repeat: "monthly", startsOn: "2026-01-31" });
    // Jan 31 2026 is a Saturday → Mon Feb 2; Feb 28 is a Saturday → Mon Mar 2; Mar 31 Tue; Apr 30 Thu.
    expect(hits(r, "2026-01-01", 125)).toEqual([
      "2026-02-02",
      "2026-03-02",
      "2026-03-31",
      "2026-04-30",
    ]);
  });

  it("monthly on the 15th: a Sunday 15th moves to Monday the 16th", () => {
    const r = rule({ repeat: "monthly", startsOn: "2026-01-15" });
    expect(occursOn(r, "2026-11-16")).toBe(true);
    expect(occursOn(r, "2026-11-15")).toBe(false);
    expect(occursOn(r, "2026-12-15")).toBe(true);
  });
});

describe("nextOccurrence", () => {
  it("finds the next day it applies, or null after the end", () => {
    expect(nextOccurrence(rule(), "2026-12-19")).toBe("2026-12-21");
    expect(nextOccurrence(rule({ startsOn: "2027-01-04" }), "2026-12-19")).toBe(
      "2027-01-04",
    );
    expect(
      nextOccurrence(rule({ endsOn: "2026-12-18" }), "2026-12-19"),
    ).toBeNull();
  });
});

describe("labels and clock", () => {
  it("names the repeat", () => {
    expect(repeatLabel("weekday", "2026-12-14")).toBe("Every weekday");
    expect(repeatLabel("weekly", "2026-12-14")).toBe("Every Monday");
    expect(repeatLabel("weekly", "2026-12-12")).toBe("Every Saturday");
    expect(repeatLabel("monthly", "2026-01-31")).toBe("Monthly on the 31st");
    expect(repeatLabel("monthly", "2026-01-02")).toBe("Monthly on the 2nd");
    expect(repeatLabel("monthly", "2026-01-13")).toBe("Monthly on the 13th");
    expect(repeatLabel("monthly", "2026-01-22")).toBe("Monthly on the 22nd");
  });

  it("reads the Winnipeg date and time", () => {
    // July: CDT (UTC-5) in every time-zone database.
    expect(businessClock(new Date("2026-07-14T12:05:00Z"))).toEqual({
      date: "2026-07-14",
      time: "07:05",
    });
    expect(businessClock(new Date("2026-07-15T04:30:00Z"))).toEqual({
      date: "2026-07-14",
      time: "23:30",
    });
    expect(businessClock(new Date("2026-07-01T05:00:00Z"))).toEqual({
      date: "2026-07-01",
      time: "00:00",
    });
  });

  it("formats days and times", () => {
    expect(dayLabel("2026-12-14")).toBe("Mon Dec 14");
    expect(timeLabel("07:00")).toBe("7:00 AM");
    expect(timeLabel("13:30")).toBe("1:30 PM");
    expect(timeLabel("00:15")).toBe("12:15 AM");
    expect(isTime("07:00")).toBe(true);
    expect(isTime("24:00")).toBe(false);
    expect(isTime("7:00")).toBe(false);
  });
});
