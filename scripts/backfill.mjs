// Fills values that new NOT NULL columns require, so `drizzle-kit push` can apply them.
import { existsSync } from "node:fs";
import postgres from "postgres";

if (!process.env.DATABASE_URL && existsSync(".env"))
  process.loadEnvFile(".env");

const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });

try {
  for (const table of ["task", "routine"]) {
    await sql`update ${sql(table)} set estimated_minutes = 15 where estimated_minutes is null`.catch(
      (error) => {
        if (error.code !== "42P01") throw error;
      },
    );
  }

  // One-time migration when week_start is first added: pin existing blocks to the current week
  // so future weeks start clean (only Google Calendar events) unless marked Repeat weekly.
  const [{ exists: hasDayBlock }] = await sql`
    select exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = 'day_block'
    ) as exists
  `;
  if (hasDayBlock) {
    const [{ exists: hasWeekStart }] = await sql`
      select exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'day_block' and column_name = 'week_start'
      ) as exists
    `;
    if (!hasWeekStart) {
      await sql.begin(async (tx) => {
        await tx`alter table day_block add column week_start text`;
        await tx`update day_block set week_start = '2026-12-07'`;
      });
    }
  }
} finally {
  await sql.end();
}
