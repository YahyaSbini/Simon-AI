/** Schedules for Expected In/Out items, shared by server and client. Dates are `YYYY-MM-DD`. */
import {
  addMonths,
  dueDateIn,
  formatShortDate,
  monthOf,
  ordinal,
} from "@/lib/money";

export type RepeatUnit = "day" | "week" | "month" | "year";

export type Schedule = {
  repeats: boolean;
  unit: RepeatUnit;
  interval: number;
  /** ISO weekdays (1 = Monday) for weekly items; empty = the start date's weekday. */
  weekdays: number[];
  /** Day of month for monthly items; 31 = last day. */
  day: number;
  startDate: string;
  endsOn: string | null;
  endsAfter: number | null;
};

/** Saturday-first, matching the user's week. */
export const weekOrder = [6, 7, 1, 2, 3, 4, 5];
export const weekdayShort: Record<number, string> = {
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
  7: "Sun",
};
const dayMs = 86_400_000;
/** Stops runaway loops on odd input; ~10 years of daily copies. */
const maxSteps = 4000;

function toDays(key: string): number {
  const [year, month, day] = key.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / dayMs;
}

function fromDays(days: number): string {
  return new Date(days * dayMs).toISOString().slice(0, 10);
}

export function weekdayOf(key: string): number {
  return ((new Date(toDays(key) * dayMs).getUTCDay() + 6) % 7) + 1;
}

function* candidates(schedule: Schedule): Generator<string> {
  const { startDate, interval } = schedule;
  const step = Math.max(1, interval);
  if (!schedule.repeats) {
    yield startDate;
    return;
  }
  const start = toDays(startDate);

  if (schedule.unit === "day") {
    for (let n = start; ; n += step) yield fromDays(n);
  }

  if (schedule.unit === "week") {
    const sinceSaturday = (weekdayOf(startDate) + 1) % 7;
    const saturday = start - sinceSaturday;
    const days = schedule.weekdays.length
      ? schedule.weekdays
      : [weekdayOf(startDate)];
    const offsets = [...new Set(days.map((day) => (day + 1) % 7))].sort(
      (a, b) => a - b,
    );
    for (let week = 0; ; week += step) {
      for (const offset of offsets) {
        const n = saturday + week * 7 + offset;
        if (n >= start) yield fromDays(n);
      }
    }
  }

  if (schedule.unit === "month") {
    const first = monthOf(startDate);
    for (let k = 0; ; k += step) {
      const date = dueDateIn(addMonths(first, k), schedule.day);
      if (date >= startDate) yield date;
    }
  }

  const [year, month, day] = startDate.split("-").map(Number);
  for (let k = 0; ; k += step) {
    const key = `${year + k}-${String(month).padStart(2, "0")}`;
    yield dueDateIn(key, day);
  }
}

/** Dates the schedule falls on, in order, up to and including `until`. */
export function occurrences(schedule: Schedule, until: string): string[] {
  const dates: string[] = [];
  let steps = 0;
  for (const date of candidates(schedule)) {
    if (++steps > maxSteps) break;
    if (date > until) break;
    if (schedule.endsOn && date > schedule.endsOn) break;
    if (schedule.endsAfter && dates.length >= schedule.endsAfter) break;
    dates.push(date);
  }
  return dates;
}

/** The next `count` dates on or after `from`. */
export function nextDates(
  schedule: Schedule,
  from: string,
  count: number,
): string[] {
  const dates: string[] = [];
  let seen = 0;
  let steps = 0;
  for (const date of candidates(schedule)) {
    if (++steps > maxSteps || dates.length >= count) break;
    if (schedule.endsOn && date > schedule.endsOn) break;
    if (schedule.endsAfter && seen >= schedule.endsAfter) break;
    seen += 1;
    if (date >= from) dates.push(date);
  }
  return dates;
}

const unitNames: Record<RepeatUnit, [string, string]> = {
  day: ["day", "days"],
  week: ["week", "weeks"],
  month: ["month", "months"],
  year: ["year", "years"],
};

export function unitLabel(unit: RepeatUnit, interval: number): string {
  return unitNames[unit][interval === 1 ? 0 : 1];
}

function longDate(key: string): string {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(
    undefined,
    { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" },
  );
}

/** "Every 2 weeks on Sat, Mon, from 1 Dec 2026, 6 times" */
export function describeSchedule(schedule: Schedule): string {
  if (!schedule.repeats) return `Once, on ${longDate(schedule.startDate)}`;
  const { unit, interval } = schedule;
  const every =
    interval === 1
      ? `Every ${unitLabel(unit, 1)}`
      : `Every ${interval} ${unitLabel(unit, interval)}`;
  const on =
    unit === "week"
      ? ` on ${weekOrder
          .filter((day) =>
            (schedule.weekdays.length
              ? schedule.weekdays
              : [weekdayOf(schedule.startDate)]
            ).includes(day),
          )
          .map((day) => weekdayShort[day])
          .join(", ")}`
      : unit === "month"
        ? schedule.day === 31
          ? " on the last day"
          : ` on the ${ordinal(schedule.day)}`
        : unit === "year"
          ? ` on ${formatShortDate(schedule.startDate)}`
          : "";
  const end = schedule.endsOn
    ? `, until ${longDate(schedule.endsOn)}`
    : schedule.endsAfter
      ? `, ${schedule.endsAfter} ${schedule.endsAfter === 1 ? "time" : "times"}`
      : "";
  return `${every}${on}, from ${longDate(schedule.startDate)}${end}`;
}
