import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { postScores, posts } from "@/db/schema";
import { PlaceholderPage } from "@/components/PlaceholderPage";

export const dynamic = "force-dynamic";

export default async function DiscoverPage() {
  const [totals] = await db
    .select({
      all: sql<number>`count(*)::int`,
      replies: sql<number>`count(*) filter (where ${posts.kind} = 'reply')::int`,
    })
    .from(posts);
  const [breakouts] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(postScores)
    .where(sql`${postScores.multiple}::numeric >= 5`);
  const top = await db
    .select({ id: posts.id, text: posts.text, creatorName: posts.creatorName, views: posts.views })
    .from(posts)
    .orderBy(sql`${posts.views} desc nulls last`)
    .limit(5);

  return (
    <PlaceholderPage
      title="Discover"
      description="Outlier feed and filters. Foundation shell is live on top of the seeded X snapshot; LUK-33 builds the full 4-column masonry feed here."
      ticket="LUK-33"
      stats={[
        { label: "Seeded posts", value: (totals?.all ?? 0).toLocaleString("en-US") },
        { label: "Replies (hidden by default)", value: (totals?.replies ?? 0).toLocaleString("en-US") },
        { label: "Breakouts (≥5×)", value: (breakouts?.n ?? 0).toLocaleString("en-US") },
      ]}
      sample={top.map((p) => ({
        title: `${p.creatorName}: ${(p.text || "").slice(0, 72)}…`,
        href: `/discover?post=${p.id}`,
        meta: `${(p.views ?? 0).toLocaleString("en-US")} views`,
      }))}
    />
  );
}
