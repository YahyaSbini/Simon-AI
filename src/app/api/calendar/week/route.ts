import { NextResponse } from "next/server";
import { getCalendarWeek } from "@/lib/calendar";
import { requireUserId } from "@/lib/session";
import { getTimeZone, todayIn } from "@/lib/timezone";

const dateKeyPattern = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateKey(value: string): boolean {
  if (!dateKeyPattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export async function GET(request: Request) {
  const userId = await requireUserId();

  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const timeZone = await getTimeZone();
  const { searchParams } = new URL(request.url);
  const startParam = searchParams.get("start");
  const start = startParam ?? todayIn(timeZone);

  if (!isValidDateKey(start)) {
    return NextResponse.json({ error: "Invalid start date" }, { status: 400 });
  }

  const week = await getCalendarWeek(userId, start, timeZone);
  return NextResponse.json(week);
}
