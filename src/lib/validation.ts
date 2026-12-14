import { z } from "zod";
import { isMonthKey, maxCents } from "@/lib/money";

export const dateKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const year = Number(value.slice(0, 4));
    return year >= 1900 && year <= 2999;
  });

export const timestamp = z.coerce
  .date()
  .refine(
    (value) => value.getFullYear() >= 1900 && value.getFullYear() <= 2999,
  );

export const minutes = z.number().int().min(1).max(1440);
export const taskType = z.enum(["dependent", "independent", "hybrid"]);

export const routineInput = z.object({
  title: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(2000).nullish(),
  priority: z.enum(["none", "low", "medium", "high"]).optional(),
  important: z.boolean().optional(),
  estimatedMinutes: minutes,
  type: taskType,
  parentRoutineId: z.string().uuid().nullish(),
  activityId: z.string().uuid().nullish(),
  frequency: z.enum(["daily", "weekly", "monthly"]),
  interval: z.number().int().min(1).max(365).default(1),
  byWeekday: z.array(z.number().int().min(1).max(7)).nullish(),
  byMonthDay: z.number().int().min(1).max(31).nullish(),
  byLastWeekday: z.number().int().min(0).max(7).nullish(),
  timeOfDay: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullish(),
  startDate: dateKey.optional(),
  endDate: dateKey.nullish(),
  carryOver: z.boolean().optional(),
  countInTime: z.boolean().optional(),
  active: z.boolean().optional(),
});

/** Partial routine update; unlike `routineInput.partial()`, a missing interval stays unchanged. */
export const routineUpdate = routineInput
  .extend({ interval: z.number().int().min(1).max(365) })
  .partial();

/** Inclusive range check shared by create and (merged) update. */
export const calendarCompletionInput = z.object({
  eventId: z.string().min(1).max(1024),
  date: dateKey,
});

export function validDateRange(range: {
  startDate: string;
  endDate?: string | null;
}): boolean {
  return !range.endDate || range.endDate >= range.startDate;
}

export const dayBlockColors = [
  "azure",
  "sky",
  "teal",
  "emerald",
  "sage",
  "lime",
  "amber",
  "orange",
  "clay",
  "red",
  "rose",
  "pink",
  "violet",
  "indigo",
  "wood",
  "slate",
] as const;

const dayBlockFields = z.object({
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  weekStart: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  excludedDates: z
    .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .optional(),
  showInMyDay: z.boolean().optional(),
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/),
  activityId: z.string().uuid(),
});

export const dayBlockInput = dayBlockFields;

export const dayBlockUpdate = dayBlockFields.partial();

export const activityInput = z.object({
  name: z.string().trim().min(1).max(80),
  emoji: z.string().trim().max(16).nullish(),
  color: z.enum(dayBlockColors),
});

export const activityUpdate = activityInput.partial();

export const timeSectionInput = z.object({
  title: z.string().trim().min(1).max(80),
});

export const timeSectionUpdate = z
  .object({
    title: z.string().trim().min(1).max(80),
    collapsed: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0);

const groupName = z.string().trim().min(1).max(80);
const groupEmoji = z.string().trim().max(16).nullish();

export const activityGroupInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("investment"), activityId: z.string().uuid() }),
  z.object({ kind: z.literal("hobby"), name: groupName, emoji: groupEmoji }),
]);

export const activityGroupUpdate = z
  .object({ name: groupName, emoji: groupEmoji })
  .partial();

export const activityGroupReorder = z.object({
  kind: z.enum(["investment", "hobby"]),
  ids: z.array(z.string().uuid()).min(1).max(500),
});

export const groupMemberInput = z.object({ activityId: z.string().uuid() });

export const timeSectionItemInput = z.object({
  text: z.string().trim().min(1).max(500),
});

export const reorderInput = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
});

const cents = z.number().int().min(1).max(maxCents);
const entryKind = z.enum(["income", "expense"]);

export const entryInput = z.object({
  kind: entryKind,
  amountCents: cents,
  categoryId: z.string().uuid().nullish(),
  date: dateKey,
  note: z.string().trim().max(200).nullish(),
  expected: z.boolean().optional(),
});

export const categoryInput = z.object({
  kind: entryKind,
  name: z.string().trim().min(1).max(40),
});

export const budgetItemInput = z.object({
  month: z.string().refine(isMonthKey),
  kind: entryKind,
  name: z.string().trim().min(1).max(80),
  amountCents: cents,
  categoryId: z.string().uuid().nullish(),
});

/** Copies Expected In/Out items into a month's budget. */
export const budgetPickInput = z.object({
  month: z.string().refine(isMonthKey),
  moneyItemIds: z.array(z.string().uuid()).min(1).max(200),
});

export const budgetItemUpdate = budgetItemInput
  .pick({ name: true, amountCents: true, categoryId: true })
  .partial();

export const moneyItemInput = z.object({
  kind: entryKind,
  name: z.string().trim().min(1).max(80),
  amountCents: cents,
  categoryId: z.string().uuid().nullish(),
  startDate: dateKey,
  repeats: z.boolean(),
  unit: z.enum(["day", "week", "month", "year"]).optional(),
  interval: z.number().int().min(1).max(99).optional(),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
  /** Day of month for monthly items (31 = last day); defaults to the start date's day. */
  day: z.number().int().min(1).max(31).optional(),
  endsOn: dateKey.nullish(),
  endsAfter: z.number().int().min(1).max(999).nullish(),
  expected: z.boolean().optional(),
  paused: z.boolean().optional(),
});

export const moneyItemUpdate = moneyItemInput.partial();

export const savingsGoalInput = z.object({
  name: z.string().trim().min(1).max(80),
  targetCents: cents,
  savedCents: z.number().int().min(0).max(maxCents).optional(),
  targetDate: dateKey.nullish(),
});
