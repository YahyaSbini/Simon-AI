import { redirect } from "next/navigation";
import { FinanceHeader } from "@/components/finance/finance-bits";
import { SavingFlows } from "@/components/finance/saving-flows";
import { SavingsView } from "@/components/finance/savings-view";
import {
  ensureFinanceSetup,
  getSavingFlows,
  getSavingsGoals,
} from "@/lib/finance";
import { getSession } from "@/lib/session";
import { getTimeZone, todayIn } from "@/lib/timezone";

export default async function SavingsPage() {
  const session = await getSession();

  if (!session) {
    redirect("/sign-in");
  }

  await ensureFinanceSetup(session.user.id);
  const today = todayIn(await getTimeZone());
  const [goals, flows] = await Promise.all([
    getSavingsGoals(session.user.id),
    getSavingFlows(session.user.id, today),
  ]);

  return (
    <div className="space-y-6">
      <FinanceHeader title="Savings" />
      <SavingFlows saved={flows.saved} taken={flows.taken} />
      <section className="space-y-4 pt-4">
        <h2 className="font-heading text-xl">Goals</h2>
        <SavingsView today={today} initialGoals={goals} />
      </section>
    </div>
  );
}
