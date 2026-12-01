import { and, asc, eq, gt, gte, isNull } from "drizzle-orm";
import { db } from "@/db";
import type { MoneyItem } from "@/db/schema";
import { financeEntry, moneyItem } from "@/db/schema";
import { addMonths, dueDateIn, monthBounds, monthOf } from "@/lib/money";
import { occurrences, type Schedule } from "@/lib/recurrence";
import type { MoneyItemRow } from "@/lib/types";
import type { moneyItemUpdate } from "@/lib/validation";
import type { z } from "zod";

/** Months a repeating item is copied into, counting the current one. */
const monthsAhead = 12;

type ItemUpdate = z.infer<typeof moneyItemUpdate>;

export function scheduleOf(item: MoneyItem): Schedule {
  return {
    repeats: item.repeats,
    unit: item.unit,
    interval: item.interval,
    weekdays: item.weekdays,
    day: item.day,
    startDate: item.startDate ?? dueDateIn(item.startMonth, item.day),
    endsOn: item.endsOn,
    endsAfter: item.endsAfter,
  };
}

export function serializeMoneyItem(row: MoneyItem): MoneyItemRow {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    categoryId: row.categoryId,
    amountCents: row.amountCents,
    expected: row.expected,
    paused: row.paused,
    ...scheduleOf(row),
  };
}

export async function getMoneyItems(userId: string): Promise<MoneyItemRow[]> {
  const rows = await db
    .select()
    .from(moneyItem)
    .where(eq(moneyItem.userId, userId))
    .orderBy(asc(moneyItem.createdAt));
  return rows.map(serializeMoneyItem);
}

function later(a: string, b: string): string {
  return a > b ? a : b;
}

/** Last day a repeating item is copied through: the end of the 12th month from now. */
function horizon(today: string): string {
  return monthBounds(addMonths(monthOf(today), monthsAhead - 1)).end;
}

/** Older items recorded the last month filled instead of the last date. */
function filledUntil(item: MoneyItem): string | null {
  if (item.filledUntil) return item.filledUntil;
  return item.filledThrough ? monthBounds(item.filledThrough).end : null;
}

/** Dates the item should be in but hasn't been copied into yet. */
function pendingDates(item: MoneyItem, today: string): string[] {
  if (item.paused) return [];
  const until = item.repeats ? horizon(today) : "2999-12-31";
  const after = filledUntil(item);
  return occurrences(scheduleOf(item), until).filter(
    (date) => !after || date > after,
  );
}

/**
 * Copies an item into its new dates. Each date is filled only once, so deleted copies stay deleted.
 * `currentMonthAmount` is used for copies in the current month, since a new amount starts next month.
 */
export async function fillItem(
  item: MoneyItem,
  today: string,
  currentMonthAmount = item.amountCents,
) {
  const pending = pendingDates(item, today);
  if (!pending.length) return;
  const kept = await db
    .select({ date: financeEntry.date })
    .from(financeEntry)
    .where(
      and(
        eq(financeEntry.moneyItemId, item.id),
        gte(financeEntry.date, pending[0]),
      ),
    );
  const taken = new Set(kept.map((row) => row.date));
  const monthEnd = monthBounds(monthOf(today)).end;
  const dates = pending.filter((date) => !taken.has(date));
  const last = item.repeats
    ? later(horizon(today), dates.at(-1)!)
    : dates.at(-1)!;

  await db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(moneyItem)
      .set({ filledUntil: last })
      .where(
        and(
          eq(moneyItem.id, item.id),
          item.filledUntil
            ? eq(moneyItem.filledUntil, item.filledUntil)
            : isNull(moneyItem.filledUntil),
        ),
      )
      .returning({ id: moneyItem.id });

    if (claimed && dates.length) {
      await tx.insert(financeEntry).values(
        dates.map((date) => ({
          userId: item.userId,
          kind: item.kind,
          amountCents:
            date <= monthEnd ? currentMonthAmount : item.amountCents,
          categoryId: item.categoryId,
          moneyItemId: item.id,
          date,
          note: item.name,
          expected: item.expected,
        })),
      );
    }
  });
}

export async function fillItemMonths(userId: string, today: string) {
  const items = await db
    .select()
    .from(moneyItem)
    .where(eq(moneyItem.userId, userId));
  for (const item of items) await fillItem(item, today);
}

/**
 * Saves an edit and passes it on to the item's copies:
 * name, type and category change every copy; a new amount only changes
 * months after the current one that weren't edited by hand; a new schedule,
 * expected setting or pause applies to copies after today.
 */
export async function updateMoneyItem(
  item: MoneyItem,
  patch: ItemUpdate,
  today: string,
): Promise<MoneyItem> {
  const thisMonth = monthOf(today);
  const linked = eq(financeEntry.moneyItemId, item.id);
  const future = and(linked, gt(financeEntry.date, today));
  /** Future copies to replace; ones already settled early are kept. */
  const replaceable = item.expected
    ? and(future, eq(financeEntry.expected, true))
    : future;

  const updated = await db.transaction(async (tx) => {
    let [row] = await tx
      .update(moneyItem)
      .set({
        ...patch,
        ...(patch.startDate ? { startMonth: monthOf(patch.startDate) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(moneyItem.id, item.id))
      .returning();

    if (
      row.name !== item.name ||
      row.kind !== item.kind ||
      row.categoryId !== item.categoryId
    ) {
      await tx
        .update(financeEntry)
        .set({
          note: row.name,
          kind: row.kind,
          categoryId: row.categoryId,
          updatedAt: new Date(),
        })
        .where(linked);
    }

    if (row.amountCents !== item.amountCents) {
      await tx
        .update(financeEntry)
        .set({ amountCents: row.amountCents, updatedAt: new Date() })
        .where(
          and(
            linked,
            gt(financeEntry.date, monthBounds(thisMonth).end),
            eq(financeEntry.amountCents, item.amountCents),
          ),
        );
    }

    if (row.expected !== item.expected) {
      await tx
        .update(financeEntry)
        .set({ expected: row.expected, updatedAt: new Date() })
        .where(future);
    }

    const before = scheduleOf(item);
    const after = scheduleOf(row);
    const rescheduled = JSON.stringify(before) !== JSON.stringify(after);
    let fillFrom: string | null | undefined;

    if (rescheduled && !before.repeats && !after.repeats && !row.paused) {
      await tx
        .update(financeEntry)
        .set({ date: after.startDate, updatedAt: new Date() })
        .where(linked);
      fillFrom = after.startDate;
    } else if (rescheduled || (row.paused && !item.paused)) {
      await tx.delete(financeEntry).where(replaceable);
      fillFrom = today;
    } else if (!row.paused && item.paused) {
      fillFrom = later(filledUntil(item) ?? today, today);
    }

    if (fillFrom !== undefined) {
      [row] = await tx
        .update(moneyItem)
        .set({ filledUntil: fillFrom })
        .where(eq(moneyItem.id, item.id))
        .returning();
    }

    return row;
  });

  await fillItem(updated, today, item.amountCents);
  return updated;
}

/** Deletes an item and its copies after the current month; earlier months stay as normal entries. */
export async function deleteMoneyItem(item: MoneyItem, today: string) {
  await db.transaction(async (tx) => {
    await tx
      .delete(financeEntry)
      .where(
        and(
          eq(financeEntry.moneyItemId, item.id),
          gt(financeEntry.date, monthBounds(monthOf(today)).end),
        ),
      );
    await tx.delete(moneyItem).where(eq(moneyItem.id, item.id));
  });
}
