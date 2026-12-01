import { Badge } from "@/components/ui/badge";
import { formatMoney, formatShortDate } from "@/lib/money";
import type { EntryItem } from "@/lib/types";
import { cn } from "@/lib/utils";

function total(entries: EntryItem[]): number {
  return entries
    .filter((entry) => !entry.expected)
    .reduce((sum, entry) => sum + entry.amountCents, 0);
}

/** Money put into savings (Saving outcome) next to money taken out (From Saving income). */
export function SavingFlows({
  saved,
  taken,
}: {
  saved: EntryItem[];
  taken: EntryItem[];
}) {
  const balance = total(saved) - total(taken);
  const columns = [
    { title: "Saved", entries: saved, category: "Saving" },
    { title: "Taken from saving", entries: taken, category: "From Saving" },
  ];

  return (
    <section className="space-y-4">
      <p className="text-sm">
        <span
          className={cn(
            "font-heading text-2xl tabular-nums",
            balance < 0 && "text-destructive",
          )}
        >
          {formatMoney(balance)}
        </span>{" "}
        <span className="text-muted-foreground">in savings</span>
      </p>
      <div className="grid gap-8 md:grid-cols-2">
        {columns.map((column) => (
          <div key={column.title} className="space-y-3">
            <h2 className="font-heading flex items-baseline justify-between gap-3 text-xl">
              {column.title}
              <span className="font-sans text-base tabular-nums">
                {formatMoney(total(column.entries))}
              </span>
            </h2>
            {column.entries.length ? (
              <ul className="marker:text-muted-foreground list-disc space-y-1 pl-5">
                {column.entries.map((entry) => (
                  <li key={entry.id} className="py-1">
                    <div className="flex items-center gap-3 text-sm">
                      <span className="text-muted-foreground w-14 shrink-0 tabular-nums">
                        {formatShortDate(entry.date)}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {entry.note || column.category}
                      </span>
                      {entry.expected ? (
                        <Badge variant="outline" className="font-normal">
                          Expected
                        </Badge>
                      ) : null}
                      <span
                        className={cn(
                          "shrink-0 tabular-nums",
                          entry.expected && "text-muted-foreground",
                        )}
                      >
                        {formatMoney(entry.amountCents)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">
                Nothing yet. Add an entry in the {column.category} category in
                Income and Outcomes.
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
