import { describe, expect, it } from "vitest";
import { calendarSchema, describeDay, moonPhase, parseCalendar, type Calendar } from "../src/campaign/calendar.js";

// 4 months of 10 days (a 40 day year), 5 weekdays. Day 11 is the 4th of Reapmoon, 1423, a Hearthday.
const cal: Calendar = calendarSchema.parse({
  months: [
    { name: "Frostmoon", days: 10, season: "winter" },
    { name: "Seedmoon", days: 10, season: "spring" },
    { name: "Sunmoon", days: 10, season: "summer" },
    { name: "Reapmoon", days: 10, season: "autumn" },
  ],
  weekdays: ["Hearthday", "Windsday", "Rainday", "Stoneday", "Moonday"],
  era: "AR",
  anchor: { day: 11, year: 1423, month: "reapmoon", date: 4, weekday: "hearthday" },
  moon: { name: "Selm", cycle_days: 16, new_moon_day: 15 },
});

describe("describeDay", () => {
  it("returns the anchor date for the anchor day", () => {
    expect(describeDay(cal, 11)).toMatchObject({ short: "4 Reapmoon", month: "Reapmoon", date: 4, year: 1423, weekday: "Hearthday", season: "autumn" });
    expect(describeDay(cal, 11)!.long).toBe("Hearthday, 4th of Reapmoon, 1423 AR");
  });

  it("moves forward and rolls over months and years", () => {
    expect(describeDay(cal, 12)).toMatchObject({ short: "5 Reapmoon", weekday: "Windsday" });
    expect(describeDay(cal, 16)).toMatchObject({ short: "9 Reapmoon", weekday: "Hearthday" }); // 5 days on: a full week wraps back
    expect(describeDay(cal, 17)).toMatchObject({ short: "10 Reapmoon", weekday: "Windsday" });
    expect(describeDay(cal, 18)).toMatchObject({ short: "1 Frostmoon", year: 1424, season: "winter" });
    expect(describeDay(cal, 11 + 40)).toMatchObject({ short: "4 Reapmoon", year: 1424 });
  });

  it("moves backwards across month and year boundaries", () => {
    expect(describeDay(cal, 8)).toMatchObject({ short: "1 Reapmoon", year: 1423 });
    expect(describeDay(cal, 7)).toMatchObject({ short: "10 Sunmoon", season: "summer" });
    // Day 11 is day-of-year 33 (0-based), so campaign day -22 is the first day of 1423... check by walking.
    expect(describeDay(cal, 11 - 33)).toMatchObject({ short: "1 Frostmoon", year: 1423 });
    expect(describeDay(cal, 11 - 34)).toMatchObject({ short: "10 Reapmoon", year: 1422 });
  });

  it("keeps weekdays consistent when stepping a day at a time, in both directions", () => {
    for (let d = -60; d < 100; d++) {
      const a = describeDay(cal, d)!;
      const b = describeDay(cal, d + 1)!;
      const ai = cal.weekdays.indexOf(a.weekday);
      expect(cal.weekdays[(ai + 1) % 5]).toBe(b.weekday);
    }
  });

  it("walks every date exactly once per year", () => {
    const seen = new Set<string>();
    for (let d = 0; d < 40; d++) {
      const x = describeDay(cal, d)!;
      seen.add(`${x.year}-${x.short}`);
    }
    expect(seen.size).toBe(40);
  });

  it("uses ordinal suffixes correctly", () => {
    // A single 31-day month with the 1st on the anchor day, so the date is simply day - 0.
    const long = calendarSchema.parse({ months: [{ name: "M", days: 31 }], weekdays: ["D"], anchor: { day: 1, year: 1, month: "M", date: 1, weekday: "D" } });
    const suffix = (n: number) => describeDay(long, n)!.long.split(", ")[1];
    expect([1, 2, 3, 4, 10, 11, 12, 13, 21, 22, 23, 31].map(suffix)).toEqual([
      "1st of M", "2nd of M", "3rd of M", "4th of M", "10th of M", "11th of M", "12th of M", "13th of M", "21st of M", "22nd of M", "23rd of M", "31st of M",
    ]);
  });

  it("returns null without a calendar", () => {
    expect(describeDay(null, 5)).toBeNull();
    expect(parseCalendar({})).toBeNull();
    expect(parseCalendar(null)).toBeNull();
  });

  it("copes with a single month and a single weekday", () => {
    const tiny = calendarSchema.parse({ months: [{ name: "Only", days: 3 }], weekdays: ["Same"], anchor: { day: 1, year: 1, month: "Only", date: 1, weekday: "Same" } });
    expect(describeDay(tiny, 4)).toMatchObject({ short: "1 Only", year: 2, weekday: "Same" });
    expect(describeDay(tiny, 4)!.long).toBe("Same, 1st of Only, 2");
  });
});

describe("moonPhase", () => {
  it("is new on the new moon day and every cycle after, in both directions", () => {
    expect(moonPhase(cal, 15)).toBe("new moon");
    expect(moonPhase(cal, 15 + 16)).toBe("new moon");
    expect(moonPhase(cal, 15 - 16)).toBe("new moon");
  });

  it("passes through the phases in order and is full halfway", () => {
    expect(moonPhase(cal, 15 + 8)).toBe("full moon");
    const order = Array.from({ length: 16 }, (_, i) => moonPhase(cal, 15 + i));
    const unique = order.filter((p, i) => i === 0 || p !== order[i - 1]);
    // The last day before the next new moon is still dark, so the run ends where it began.
    expect(unique).toEqual(["new moon", "waxing crescent", "first quarter", "waxing gibbous", "full moon", "waning gibbous", "last quarter", "waning crescent", "new moon"]);
  });

  it("is absent without a moon", () => {
    const { moon: _m, ...rest } = cal;
    expect(moonPhase(rest as Calendar, 5)).toBeUndefined();
    expect(describeDay(rest as Calendar, 5)).not.toHaveProperty("moon");
  });
});

describe("calendarSchema validation", () => {
  const base = { months: [{ name: "A", days: 5 }, { name: "B", days: 5 }], weekdays: ["X", "Y"], anchor: { day: 1, year: 1, month: "A", date: 1, weekday: "X" } };
  it("accepts a valid calendar", () => expect(calendarSchema.safeParse(base).success).toBe(true));
  it.each([
    ["unknown anchor month", { anchor: { ...base.anchor, month: "Z" } }, "Not one of the months"],
    ["date past the month's end", { anchor: { ...base.anchor, date: 6 } }, "only 5 days"],
    ["unknown weekday", { anchor: { ...base.anchor, weekday: "Q" } }, "Not one of the weekdays"],
    ["duplicate months", { months: [{ name: "A", days: 5 }, { name: "a", days: 5 }] }, "different"],
    ["no months", { months: [] }, ""],
    ["zero-day month", { months: [{ name: "A", days: 0 }] }, ""],
  ])("rejects %s", (_n, patch, message) => {
    const r = calendarSchema.safeParse({ ...base, ...patch });
    expect(r.success).toBe(false);
    if (message) expect(JSON.stringify((r as { error: unknown }).error)).toContain(message);
  });
});
