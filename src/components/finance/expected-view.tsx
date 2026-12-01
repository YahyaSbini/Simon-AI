"use client";

import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  CollapseBody,
  CollapseToggle,
  useClosedSections,
} from "@/components/collapsible";
import { sendJson } from "@/components/finance/finance-bits";
import { selectClass } from "@/components/task-detail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  addMonths,
  formatMoney,
  formatMonth,
  formatShortDate,
  ordinal,
  parseAmount,
  toAmountInput,
} from "@/lib/money";
import {
  describeSchedule,
  nextDates,
  type RepeatUnit,
  type Schedule,
  unitLabel,
  weekdayOf,
  weekdayShort,
  weekOrder,
} from "@/lib/recurrence";
import type { EntryKind } from "@/db/schema";
import type { CategoryItem, MoneyItemRow } from "@/lib/types";
import { cn } from "@/lib/utils";

type Draft = {
  kind: EntryKind;
  name: string;
  amount: string;
  categoryId: string;
  repeat: "once" | RepeatUnit;
  interval: string;
  weekdays: number[];
  day: string;
  startDate: string;
  ends: "never" | "on" | "after";
  endsOn: string;
  endsAfter: string;
  expected: boolean;
  paused: boolean;
};

function draftOf(item: MoneyItemRow): Draft {
  return {
    kind: item.kind,
    name: item.name,
    amount: toAmountInput(item.amountCents),
    categoryId: item.categoryId ?? "",
    repeat: item.repeats ? item.unit : "once",
    interval: String(item.interval),
    weekdays: item.weekdays,
    day: String(item.day),
    startDate: item.startDate,
    ends: item.endsOn ? "on" : item.endsAfter ? "after" : "never",
    endsOn: item.endsOn ?? "",
    endsAfter: item.endsAfter ? String(item.endsAfter) : "",
    expected: item.expected,
    paused: item.paused,
  };
}

function emptyDraft(kind: EntryKind, today: string): Draft {
  return {
    kind,
    name: "",
    amount: "",
    categoryId: "",
    repeat: "month",
    interval: "1",
    weekdays: [],
    day: String(Number(today.slice(8, 10))),
    startDate: today,
    ends: "never",
    endsOn: "",
    endsAfter: "",
    expected: false,
    paused: false,
  };
}

/** The schedule a draft describes, or a message saying what to fix. */
function scheduleOfDraft(draft: Draft): Schedule | string {
  const interval = Number(draft.interval);
  const day = Number(draft.day);
  const endsAfter = Number(draft.endsAfter);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.startDate)) {
    return "Pick the date it starts on.";
  }
  if (!(Number.isInteger(interval) && interval >= 1 && interval <= 99)) {
    return "Repeat every 1 to 99.";
  }
  if (!(Number.isInteger(day) && day >= 1 && day <= 31)) {
    return "Pick a day of the month.";
  }
  if (draft.repeat !== "once" && draft.ends === "on") {
    if (!draft.endsOn) return "Pick the date it ends on.";
    if (draft.endsOn < draft.startDate)
      return "The end date is before the start.";
  }
  if (
    draft.repeat !== "once" &&
    draft.ends === "after" &&
    !(Number.isInteger(endsAfter) && endsAfter >= 1 && endsAfter <= 999)
  ) {
    return "End after 1 to 999 times.";
  }
  const repeats = draft.repeat !== "once";
  return {
    repeats,
    unit: repeats ? (draft.repeat as RepeatUnit) : "month",
    interval: repeats ? interval : 1,
    weekdays: draft.repeat === "week" ? draft.weekdays : [],
    day: draft.repeat === "month" ? day : Number(draft.startDate.slice(8, 10)),
    startDate: draft.startDate,
    endsOn: repeats && draft.ends === "on" ? draft.endsOn : null,
    endsAfter: repeats && draft.ends === "after" ? endsAfter : null,
  };
}

const sections: { kind: EntryKind; title: string; placeholder: string }[] = [
  { kind: "income", title: "Income", placeholder: "e.g. Salary" },
  { kind: "expense", title: "Outcome", placeholder: "e.g. Rent" },
];

export function ExpectedView({
  today,
  currentMonth,
  categories,
  initialItems,
}: {
  today: string;
  currentMonth: string;
  categories: CategoryItem[];
  initialItems: MoneyItemRow[];
}) {
  const [items, setItems] = useState(initialItems);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addingKind, setAddingKind] = useState<EntryKind | null>(null);
  const [saving, setSaving] = useState(false);
  const { closed, setOpen } = useClosedSections("finance-expected-closed");
  const categoryName = useMemo(
    () => new Map(categories.map((item) => [item.id, item.name])),
    [categories],
  );

  function toPayload(draft: Draft) {
    const name = draft.name.trim();
    const amountCents = parseAmount(draft.amount);
    if (!name) {
      toast.error("Give the item a name.");
      return null;
    }
    if (!amountCents) {
      toast.error("Enter an amount above zero.");
      return null;
    }
    const schedule = scheduleOfDraft(draft);
    if (typeof schedule === "string") {
      toast.error(schedule);
      return null;
    }
    return {
      kind: draft.kind,
      name,
      amountCents,
      categoryId: draft.categoryId || null,
      ...schedule,
      expected: draft.expected,
      paused: draft.paused,
    };
  }

  async function createItem(draft: Draft) {
    const payload = toPayload(draft);
    if (!payload) return false;
    setSaving(true);
    const result = await sendJson<{ item: MoneyItemRow }>(
      "/api/finance/items",
      "POST",
      payload,
    );
    setSaving(false);
    if (!result) {
      toast.error("Couldn't add that item.");
      return false;
    }
    setItems((current) => [...current, result.item]);
    setAddingKind(null);
    return true;
  }

  async function updateItem(item: MoneyItemRow, draft: Draft) {
    const payload = toPayload(draft);
    if (!payload) return false;
    const result = await sendJson<{ item: MoneyItemRow }>(
      `/api/finance/items/${item.id}`,
      "PATCH",
      payload,
    );
    if (!result) {
      toast.error("Couldn't save that item.");
      return false;
    }
    setItems((current) =>
      current.map((row) => (row.id === item.id ? result.item : row)),
    );
    setEditingId(null);
    return true;
  }

  async function removeItem(item: MoneyItemRow) {
    const previous = items;
    setItems((current) => current.filter((row) => row.id !== item.id));
    const result = await sendJson(`/api/finance/items/${item.id}`, "DELETE");
    if (!result) {
      toast.error("Couldn't remove that item.");
      setItems(previous);
    }
  }

  function renderItem(item: MoneyItemRow) {
    if (editingId === item.id) {
      return (
        <li key={item.id} className="list-none py-1">
          <ItemForm
            initial={draftOf(item)}
            today={today}
            placeholder={item.name}
            categories={categories}
            amountNote={`A new amount applies from ${formatMonth(addMonths(currentMonth, 1))}; schedule changes apply after today.`}
            onSubmit={(draft) => updateItem(item, draft)}
            editing
            onCancel={() => setEditingId(null)}
          />
        </li>
      );
    }

    const category = item.categoryId
      ? categoryName.get(item.categoryId)
      : undefined;
    const [next] = item.paused ? [] : nextDates(item, today, 1);

    return (
      <li key={item.id} className="group/row py-1.5">
        <div className="flex items-center gap-3">
          <Tooltip>
            <TooltipTrigger className="flex min-w-0 flex-1 cursor-default items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
              <span className="truncate text-sm font-medium">{item.name}</span>
              {category ? (
                <Badge variant="secondary" className="font-normal">
                  {category}
                </Badge>
              ) : null}
              {item.expected ? (
                <Badge variant="outline" className="font-normal">
                  Expected
                </Badge>
              ) : null}
              {item.paused ? (
                <Badge
                  variant="outline"
                  className="text-muted-foreground font-normal"
                >
                  Paused
                </Badge>
              ) : null}
            </TooltipTrigger>
            <TooltipContent side="top" align="start">
              {describeSchedule(item)}
              {next ? ` · next ${formatShortDate(next)}` : ""}
            </TooltipContent>
          </Tooltip>
          <span
            className={cn(
              "shrink-0 text-sm tabular-nums",
              item.kind === "income" && "font-medium",
            )}
          >
            {formatMoney(
              item.kind === "income" ? item.amountCents : -item.amountCents,
              { sign: true },
            )}
          </span>
          <span className="flex shrink-0 items-center opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 max-md:opacity-100">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${item.name}`}
              onClick={() => setEditingId(item.id)}
            >
              <Pencil />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="hover:text-destructive"
              aria-label={`Remove ${item.name}`}
              onClick={() => removeItem(item)}
            >
              <Trash2 />
            </Button>
          </span>
        </div>
      </li>
    );
  }

  return (
    <div className="space-y-8">
      {sections.map((section) => {
        const open = !closed.has(section.kind);
        const rows = items.filter((item) => item.kind === section.kind);
        return (
          <section key={section.kind} className="space-y-3">
            <h2 className="font-heading flex items-center gap-1 text-xl">
              <CollapseToggle
                open={open}
                controls={`items-${section.kind}`}
                count={rows.length}
                onToggle={() => setOpen([section.kind], !open)}
                className="w-auto"
              >
                {section.title}
              </CollapseToggle>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label={`Add ${section.title.toLowerCase()}`}
                onClick={() => {
                  setOpen([section.kind], true);
                  setAddingKind(section.kind);
                }}
              >
                <Plus />
              </Button>
            </h2>
            <CollapseBody
              id={`items-${section.kind}`}
              open={open}
              className="space-y-3"
            >
              {rows.length ? (
                <ul className="list-disc space-y-1 pl-5 marker:text-muted-foreground">
                  {rows.map(renderItem)}
                </ul>
              ) : null}
              {addingKind === section.kind ? (
                <ItemForm
                  initial={emptyDraft(section.kind, today)}
                  today={today}
                  placeholder={section.placeholder}
                  categories={categories}
                  saving={saving}
                  onSubmit={createItem}
                  onCancel={() => setAddingKind(null)}
                />
              ) : null}
            </CollapseBody>
          </section>
        );
      })}
    </div>
  );
}

const repeatOptions: { value: Draft["repeat"]; label: string }[] = [
  { value: "once", label: "Once" },
  { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
  { value: "year", label: "Yearly" },
];

const fieldLabel = "text-muted-foreground flex items-center gap-1.5 text-sm";

function ItemForm({
  initial,
  today,
  placeholder,
  categories,
  amountNote,
  editing = false,
  saving = false,
  onSubmit,
  onCancel,
}: {
  initial: Draft;
  today: string;
  placeholder: string;
  categories: CategoryItem[];
  amountNote?: string;
  editing?: boolean;
  saving?: boolean;
  onSubmit: (draft: Draft) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const kindCategories = categories.filter((item) => item.kind === draft.kind);
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const repeats = draft.repeat !== "once";
  const schedule = scheduleOfDraft(draft);
  const upcoming =
    typeof schedule === "string"
      ? null
      : nextDates(schedule, later(today, schedule.startDate), 3);
  const shownWeekdays = draft.weekdays.length
    ? draft.weekdays
    : /^\d{4}-\d{2}-\d{2}$/.test(draft.startDate)
      ? [weekdayOf(draft.startDate)]
      : [];

  function toggleWeekday(day: number) {
    const next = shownWeekdays.includes(day)
      ? shownWeekdays.filter((item) => item !== day)
      : [...shownWeekdays, day];
    if (next.length) set({ weekdays: next });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ok = await onSubmit(draft);
    if (ok && !editing) setDraft({ ...draft, name: "", amount: "" });
  }

  return (
    <form
      onSubmit={submit}
      className="bg-muted/50 -mx-2 space-y-2 rounded-md p-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={draft.name}
          onChange={(event) => set({ name: event.target.value })}
          placeholder={placeholder}
          aria-label="Name"
          maxLength={80}
          autoFocus
          className="min-w-36 flex-1"
        />
        <Input
          value={draft.amount}
          onChange={(event) => set({ amount: event.target.value })}
          inputMode="decimal"
          placeholder="0.00"
          aria-label="Amount"
          className="w-28 tabular-nums"
        />
        <select
          value={draft.categoryId}
          onChange={(event) => set({ categoryId: event.target.value })}
          aria-label="Category"
          className={cn(selectClass, "w-36")}
        >
          <option value="">No category</option>
          {kindCategories.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className={fieldLabel}>
          Repeat
          <select
            value={draft.repeat}
            onChange={(event) =>
              set({ repeat: event.target.value as Draft["repeat"] })
            }
            aria-label="Repeat"
            className={cn(selectClass, "w-28")}
          >
            {repeatOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {repeats ? (
          <label className={fieldLabel}>
            every
            <Input
              type="number"
              min={1}
              max={99}
              value={draft.interval}
              onChange={(event) => set({ interval: event.target.value })}
              aria-label="Repeat every"
              className="w-16 tabular-nums"
            />
            {unitLabel(draft.repeat as RepeatUnit, Number(draft.interval) || 1)}
          </label>
        ) : null}
        {draft.repeat === "month" ? (
          <label className={fieldLabel}>
            on
            <select
              value={draft.day}
              onChange={(event) => set({ day: event.target.value })}
              aria-label="Day of month"
              className={cn(selectClass, "w-24")}
            >
              {Array.from({ length: 30 }, (_, index) => index + 1).map(
                (day) => (
                  <option key={day} value={day}>
                    {ordinal(day)}
                  </option>
                ),
              )}
              <option value={31}>Last day</option>
            </select>
          </label>
        ) : null}
        <label className={fieldLabel}>
          {repeats ? "Starts" : "On"}
          <Input
            type="date"
            value={draft.startDate}
            onChange={(event) => set({ startDate: event.target.value })}
            aria-label="Start date"
            className="w-40"
          />
        </label>
        {repeats ? (
          <label className={fieldLabel}>
            Ends
            <select
              value={draft.ends}
              onChange={(event) =>
                set({ ends: event.target.value as Draft["ends"] })
              }
              aria-label="Ends"
              className={cn(selectClass, "w-28")}
            >
              <option value="never">Never</option>
              <option value="on">On date</option>
              <option value="after">After</option>
            </select>
          </label>
        ) : null}
        {repeats && draft.ends === "on" ? (
          <Input
            type="date"
            value={draft.endsOn}
            min={draft.startDate}
            onChange={(event) => set({ endsOn: event.target.value })}
            aria-label="End date"
            className="w-40"
          />
        ) : null}
        {repeats && draft.ends === "after" ? (
          <label className={fieldLabel}>
            <Input
              type="number"
              min={1}
              max={999}
              value={draft.endsAfter}
              onChange={(event) => set({ endsAfter: event.target.value })}
              aria-label="Number of times"
              className="w-16 tabular-nums"
            />
            times
          </label>
        ) : null}
      </div>
      {draft.repeat === "week" ? (
        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          aria-label="Weekdays"
        >
          {weekOrder.map((day) => {
            const on = shownWeekdays.includes(day);
            return (
              <Button
                key={day}
                type="button"
                size="sm"
                variant={on ? "default" : "outline"}
                aria-pressed={on}
                onClick={() => toggleWeekday(day)}
                className="w-12"
              >
                {weekdayShort[day]}
              </Button>
            );
          })}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-muted-foreground flex min-h-9 cursor-pointer items-center gap-2 px-1 text-sm select-none">
          <Checkbox
            checked={draft.expected}
            onCheckedChange={(checked) => set({ expected: checked })}
          />
          Add as expected
        </label>
        {editing ? (
          <label className="text-muted-foreground flex min-h-9 cursor-pointer items-center gap-2 px-1 text-sm select-none">
            <Checkbox
              checked={draft.paused}
              onCheckedChange={(checked) => set({ paused: checked })}
            />
            Paused
          </label>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          {onCancel ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Cancel"
              onClick={onCancel}
            >
              <X />
            </Button>
          ) : null}
          <Button
            type="submit"
            size={editing ? "icon" : "default"}
            disabled={saving}
            aria-label={editing ? "Save" : undefined}
          >
            {editing ? (
              <Check />
            ) : (
              <>
                <Plus data-icon="inline-start" />
                Add
              </>
            )}
          </Button>
        </div>
      </div>
      <p className="text-muted-foreground text-sm">
        {typeof schedule === "string"
          ? schedule
          : draft.paused
            ? "Paused: nothing new is added until you resume it."
            : upcoming?.length
              ? `Next: ${upcoming.map(formatShortDate).join(", ")}`
              : "No upcoming dates."}
      </p>
      {amountNote ? (
        <p className="text-muted-foreground text-sm">{amountNote}</p>
      ) : null}
    </form>
  );
}

function later(a: string, b: string): string {
  return a > b ? a : b;
}
