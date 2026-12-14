import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { currentKeyOwner } from "@/lib/key-scope";
import { db } from "@/db";
import { account, calendarEventCompletion } from "@/db/schema";
import { auth, calendarScope, googleConfigured } from "@/lib/auth";
import { getDayBlocks } from "@/lib/data";
import { blocksOn, isoWeekday, toMinutes } from "@/lib/day-structure";
import { dayRangeIn, localDateTimeIn } from "@/lib/timezone";
import type {
  CalendarAgenda,
  CalendarEvent,
  CalendarStatus,
  CalendarWeek,
  WeekEvent,
} from "@/lib/types";

type GoogleEvent = {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
};

async function findGoogleAccount(userId: string) {
  const [row] = await db
    .select({ id: account.id, scope: account.scope })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "google")))
    .limit(1);

  return row ?? null;
}

export async function getCalendarStatus(
  userId: string,
): Promise<CalendarStatus> {
  if (!googleConfigured) {
    return { configured: false, connected: false, hasCalendarAccess: false };
  }

  const row = await findGoogleAccount(userId);

  return {
    configured: true,
    connected: row !== null,
    hasCalendarAccess: row?.scope?.includes(calendarScope) ?? false,
  };
}

type GoogleFetch =
  | { connected: false; failed: false; items: [] }
  | { connected: true; failed: boolean; items: GoogleEvent[] };

async function fetchGoogleEvents(
  userId: string,
  timeMin: Date,
  timeMax: Date,
  timeZone: string,
  maxResults: number,
): Promise<GoogleFetch> {
  if (!googleConfigured) {
    return { connected: false, failed: false, items: [] };
  }

  const row = await findGoogleAccount(userId);

  if (!row || !row.scope?.includes(calendarScope)) {
    return { connected: false, failed: false, items: [] };
  }

  let accessToken: string;

  try {
    const token = await auth.api.getAccessToken({
      body: { accountId: row.id, userId },
      // An API key request has no session; Better Auth then trusts `userId`.
      headers: currentKeyOwner() ? undefined : await headers(),
    });
    accessToken = token.accessToken;
  } catch {
    return { connected: true, failed: true, items: [] };
  }

  const items: GoogleEvent[] = [];
  let pageToken: string | undefined;

  try {
    do {
      const url = new URL(
        "https://www.googleapis.com/calendar/v3/calendars/primary/events",
      );
      url.searchParams.set("timeMin", timeMin.toISOString());
      url.searchParams.set("timeMax", timeMax.toISOString());
      url.searchParams.set("singleEvents", "true");
      url.searchParams.set("orderBy", "startTime");
      url.searchParams.set("maxResults", String(maxResults));
      url.searchParams.set("timeZone", timeZone);
      if (pageToken) url.searchParams.set("pageToken", pageToken);

      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });

      if (!response.ok) {
        return { connected: true, failed: true, items: [] };
      }

      const payload = (await response.json()) as {
        items?: GoogleEvent[];
        nextPageToken?: string;
      };
      items.push(...(payload.items ?? []));
      pageToken = payload.nextPageToken;
    } while (pageToken);
  } catch {
    return { connected: true, failed: true, items: [] };
  }

  return {
    connected: true,
    failed: false,
    items: items.filter((item) => item.status !== "cancelled"),
  };
}

/** Events from the user's primary Google calendar and opted-in Day Structure blocks for a single local day. */
export async function getCalendarAgenda(
  userId: string,
  date: string,
  timeZone: string,
): Promise<CalendarAgenda> {
  const { start, end } = dayRangeIn(date, timeZone);
  const [result, completionRows, allBlocks] = await Promise.all([
    fetchGoogleEvents(userId, start, end, timeZone, 50),
    db
      .select({ eventId: calendarEventCompletion.eventId })
      .from(calendarEventCompletion)
      .where(
        and(
          eq(calendarEventCompletion.userId, userId),
          eq(calendarEventCompletion.date, date),
        ),
      ),
    getDayBlocks(userId),
  ]);

  const ticked = new Set(completionRows.map((row) => row.eventId));

  const googleEvents: CalendarEvent[] =
    result.connected && !result.failed
      ? result.items
          .filter((item) => !ticked.has(item.id))
          .map((item) => ({
            id: item.id,
            title: item.summary ?? "Untitled event",
            start: item.start?.dateTime ?? null,
            end: item.end?.dateTime ?? null,
            allDay: !item.start?.dateTime,
            location: item.location ?? null,
            url: item.htmlLink ?? null,
          }))
      : [];

  const blockEvents: CalendarEvent[] = blocksOn(
    allBlocks,
    isoWeekday(date),
    date,
  )
    .filter((block) => block.showInMyDay && !ticked.has(`block:${block.id}`))
    .map((block) => ({
      id: `block:${block.id}`,
      title:
        [block.emoji, block.label].filter(Boolean).join(" ") ||
        "Untitled block",
      start: localDateTimeIn(date, block.start, timeZone),
      end: localDateTimeIn(
        toMinutes(block.end) <= toMinutes(block.start)
          ? shiftDate(date, 1)
          : date,
        block.end,
        timeZone,
      ),
      allDay: false,
      location: null,
      url: null,
    }));

  const events = [...googleEvents, ...blockEvents].sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    if (!a.start || !b.start) return 0;
    return Date.parse(a.start) - Date.parse(b.start);
  });

  return {
    connected: result.connected,
    failed: result.failed,
    events,
  };
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Local `YYYY-MM-DD` and minutes since midnight of an instant in `timeZone`. */
function localParts(
  iso: string,
  timeZone: string,
): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(iso));
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "00";

  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    minutes: (Number(value("hour")) % 24) * 60 + Number(value("minute")),
  };
}

/**
 * Google events for the 7 consecutive days starting `startDate`.
 * `dates` is in chronological order (`startDate` … `startDate + 6`).
 */
export async function getCalendarWeek(
  userId: string,
  startDate: string,
  timeZone: string,
): Promise<CalendarWeek> {
  const dates = Array.from({ length: 7 }, (_, index) =>
    shiftDate(startDate, index),
  );
  const weekdayOf = new Map(dates.map((date) => [date, isoWeekday(date)]));

  const result = await fetchGoogleEvents(
    userId,
    dayRangeIn(startDate, timeZone).start,
    dayRangeIn(shiftDate(startDate, 6), timeZone).end,
    timeZone,
    250,
  );

  const events: WeekEvent[] = [];

  for (const item of result.items) {
    const title = item.summary ?? "Untitled event";
    const url = item.htmlLink ?? null;

    if (item.start?.dateTime && item.end?.dateTime) {
      const from = localParts(item.start.dateTime, timeZone);
      const to = localParts(item.end.dateTime, timeZone);

      for (const date of dates) {
        if (date < from.date || date > to.date) continue;
        const start = date === from.date ? from.minutes : 0;
        let end = date === to.date ? to.minutes : 1440;
        if (end <= start && from.date === to.date) {
          // Clocks fell back during the event, so its end reads earlier than its start.
          const minutes =
            (Date.parse(item.end.dateTime) - Date.parse(item.start.dateTime)) /
            60_000;
          end = Math.min(1440, start + minutes);
        }
        if (end <= start) continue;
        events.push({
          key: `${item.id}-${date}`,
          title,
          url,
          weekday: weekdayOf.get(date)!,
          allDay: false,
          from: start,
          length: end - start,
        });
      }
    } else if (item.start?.date) {
      const last = item.end?.date ?? shiftDate(item.start.date, 1);
      for (const date of dates) {
        if (date < item.start.date || date >= last) continue;
        events.push({
          key: `${item.id}-${date}`,
          title,
          url,
          weekday: weekdayOf.get(date)!,
          allDay: true,
          from: 0,
          length: 0,
        });
      }
    }
  }

  return {
    connected: result.connected,
    failed: result.failed,
    dates,
    events,
  };
}
