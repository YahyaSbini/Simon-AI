import { redirect } from "next/navigation";
import { ExpectedView } from "@/components/finance/expected-view";
import { FinanceHeader } from "@/components/finance/finance-bits";
import { ensureFinanceSetup, getCategories } from "@/lib/finance";
import { monthOf } from "@/lib/money";
import { fillItemMonths, getMoneyItems } from "@/lib/money-items";
import { getSession } from "@/lib/session";
import { getTimeZone, todayIn } from "@/lib/timezone";

export default async function ExpectedPage() {
  const session = await getSession();

  if (!session) {
    redirect("/sign-in");
  }

  const userId = session.user.id;
  const today = todayIn(await getTimeZone());
  await ensureFinanceSetup(userId);
  await fillItemMonths(userId, today);
  const [categories, items] = await Promise.all([
    getCategories(userId),
    getMoneyItems(userId),
  ]);

  return (
    <div className="space-y-6">
      <FinanceHeader title="Expected In/Out" />
      <ExpectedView
        today={today}
        currentMonth={monthOf(today)}
        categories={categories}
        initialItems={items}
      />
    </div>
  );
}
