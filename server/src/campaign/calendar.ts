import { z } from "zod";

/*
 * Each campaign has its own calendar, designed to suit its world. Campaign days (1, 2, 3...) stay
 * the underlying clock; the calendar turns a day number into a date, weekday, season and moon phase.
 * One anchor ties the two together: "campaign day D is the Nth of Month, Year, and a Weekday".
 */

export const calendarSchema = z
  .object({
    months: z
      .array(
        z.object({
          name: z.string().min(1).max(40),
          days: z.number().int().min(1).max(100),
          season: z.string().min(1).max(30).optional(),
        }),
      )
      .min(1)
      .max(30),
    weekdays: z.array(z.string().min(1).max(30)).min(1).max(14),
    /** Text after the year, e.g. "of the Tidewives" or "AR". */
    era: z.string().max(40).optional(),
    anchor: z.object({
      day: z.number().int().min(0).describe("The campaign day number this date belongs to."),
      year: z.number().int(),
      month: z.string().min(1).describe("Month name, exactly as in months."),
      date: z.number().int().min(1).describe("Day of the month, from 1."),
      weekday: z.string().min(1).describe("Weekday name, exactly as in weekdays."),
    }),
    moon: z
      .object({
        name: z.string().max(40).optional(),
        cycle_days: z.number().int().min(2).max(120),
        new_moon_day: z.number().int().describe("A campaign day number on which the moon is new (dark). It may be in the past or future."),
      })
      .optional(),
  })
  .superRefine((c, ctx) => {
    const month = c.months.find((m) => m.name.toLowerCase() === c.anchor.month.toLowerCase());
    if (!month) ctx.addIssue({ code: "custom", path: ["anchor", "month"], message: `Not one of the months: ${c.months.map((m) => m.name).join(", ")}` });
    else if (c.anchor.date > month.days) ctx.addIssue({ code: "custom", path: ["anchor", "date"], message: `${month.name} has only ${month.days} days` });
    if (!c.weekdays.some((w) => w.toLowerCase() === c.anchor.weekday.toLowerCase())) {
      ctx.addIssue({ code: "custom", path: ["anchor", "weekday"], message: `Not one of the weekdays: ${c.weekdays.join(", ")}` });
    }
    const names = c.months.map((m) => m.name.toLowerCase());
    if (new Set(names).size !== names.length) ctx.addIssue({ code: "custom", path: ["months"], message: "Month names must be different" });
  });

export type Calendar = z.infer<typeof calendarSchema>;

export type DateInfo = {
  /** "Frostday, 14th of Harvestmoon, 1423 AR" */
  long: string;
  /** "14 Harvestmoon" */
  short: string;
  weekday: string;
  month: string;
  date: number;
  year: number;
  season?: string;
  moon?: string;
};

/** The stored calendar, or null if none has been set (or it is not valid). */
export function parseCalendar(raw: unknown): Calendar | null {
  const parsed = calendarSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

function ordinal(n: number) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

const MOON_PHASES = ["new moon", "waxing crescent", "first quarter", "waxing gibbous", "full moon", "waning gibbous", "last quarter", "waning crescent"];

export function moonPhase(cal: Calendar, day: number): string | undefined {
  if (!cal.moon) return undefined;
  const position = mod(day - cal.moon.new_moon_day, cal.moon.cycle_days);
  return MOON_PHASES[Math.round((position / cal.moon.cycle_days) * 8) % 8];
}

/** Turn a campaign day number into a calendar date. Works for days before the anchor too. */
export function describeDay(cal: Calendar | null, day: number): DateInfo | null {
  if (!cal) return null;
  const yearLength = cal.months.reduce((sum, m) => sum + m.days, 0);
  const anchorMonthIndex = cal.months.findIndex((m) => m.name.toLowerCase() === cal.anchor.month.toLowerCase());
  const anchorDayOfYear = cal.months.slice(0, anchorMonthIndex).reduce((sum, m) => sum + m.days, 0) + cal.anchor.date - 1;

  const total = anchorDayOfYear + (day - cal.anchor.day);
  const year = cal.anchor.year + Math.floor(total / yearLength);
  let remaining = mod(total, yearLength);
  let month = cal.months[0]!;
  for (const m of cal.months) {
    if (remaining < m.days) {
      month = m;
      break;
    }
    remaining -= m.days;
  }
  const date = remaining + 1;

  const anchorWeekday = cal.weekdays.findIndex((w) => w.toLowerCase() === cal.anchor.weekday.toLowerCase());
  const weekday = cal.weekdays[mod(anchorWeekday + (day - cal.anchor.day), cal.weekdays.length)]!;

  return {
    long: `${weekday}, ${ordinal(date)} of ${month.name}, ${year}${cal.era ? ` ${cal.era}` : ""}`,
    short: `${date} ${month.name}`,
    weekday,
    month: month.name,
    date,
    year,
    ...(month.season && { season: month.season }),
    ...(cal.moon && { moon: moonPhase(cal, day) }),
  };
}
