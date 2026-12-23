import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { scrapeRuns, trackingConfigs } from "@/db/schema";
import { PlaceholderPage } from "@/components/PlaceholderPage";

export const dynamic = "force-dynamic";

export default async function ScrapingPage() {
  const [tracked] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(trackingConfigs)
    .where(eq(trackingConfigs.enabled, true));
  const runs = await db
    .select({
      id: scrapeRuns.id,
      status: scrapeRuns.status,
      costUsd: scrapeRuns.costUsd,
      postsNew: scrapeRuns.postsNew,
    })
    .from(scrapeRuns)
    .orderBy(sql`${scrapeRuns.startedAt} desc`)
    .limit(5);

  return (
    <PlaceholderPage
      title="Scraping"
      description="Integration cards, runs table and run drawer. LUK-41 wires Run now to the pg-boss worker here."
      ticket="LUK-41"
      stats={[
        { label: "Enabled tracking configs", value: String(tracked?.n ?? 0) },
        { label: "Seeded runs", value: String(runs.length) },
      ]}
      sample={runs.map((r) => ({
        title: r.id,
        href: `/scraping?run=${r.id}`,
        meta: `${r.status} · ${r.postsNew} new · $${r.costUsd}`,
      }))}
    />
  );
}
