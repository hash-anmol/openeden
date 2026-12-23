import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { creatorPlatformAccounts, creators } from "@/db/schema";
import { PlaceholderPage } from "@/components/PlaceholderPage";

export const dynamic = "force-dynamic";

export default async function CreatorsPage() {
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(creatorPlatformAccounts)
    .where(eq(creatorPlatformAccounts.enabled, true));
  const sample = await db
    .select({ handle: creators.handle, name: creators.name, followers: creatorPlatformAccounts.followers })
    .from(creators)
    .innerJoin(creatorPlatformAccounts, eq(creatorPlatformAccounts.creatorId, creators.id))
    .orderBy(sql`${creatorPlatformAccounts.followers} desc`)
    .limit(5);

  return (
    <PlaceholderPage
      title="Creators"
      description="Creator directory and profiles. LUK-34 replaces this placeholder with the row table, add-creator modal and tracking controls."
      ticket="LUK-34"
      stats={[{ label: "Tracked creators", value: String(count?.n ?? 0) }]}
      sample={sample.map((c) => ({
        title: `${c.name} (@${c.handle})`,
        href: `/creators/${c.handle}`,
        meta: `${(c.followers ?? 0).toLocaleString("en-US")} followers`,
      }))}
    />
  );
}
