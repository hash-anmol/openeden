import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { lists, listCreators, listPosts } from "@/db/schema";
import { PlaceholderPage } from "@/components/PlaceholderPage";

export const dynamic = "force-dynamic";

export default async function ListsPage() {
  const rows = await db
    .select({
      id: lists.id,
      name: lists.name,
      description: lists.description,
      creatorCount: sql<number>`(select count(*)::int from list_creators where list_id = ${lists.id})`,
      postCount: sql<number>`(select count(*)::int from list_posts where list_id = ${lists.id})`,
    })
    .from(lists)
    .orderBy(lists.name);
  const [counts] = await db
    .select({
      lists: sql<number>`count(*)::int`,
      listCreators: sql<number>`(select count(*)::int from ${listCreators})`,
      listPosts: sql<number>`(select count(*)::int from ${listPosts})`,
    })
    .from(lists);

  return (
    <PlaceholderPage
      title="Lists"
      description="Curated lists and saved posts. LUK-35 builds the list grid, detail view and save-to-list picker here."
      ticket="LUK-35"
      stats={[
        { label: "Lists", value: String(counts?.lists ?? 0) },
        { label: "Creator entries", value: String(counts?.listCreators ?? 0) },
        { label: "Post entries", value: String(counts?.listPosts ?? 0) },
      ]}
      sample={rows.map((l) => ({
        title: l.name,
        href: `/lists/${l.id}`,
        meta: `${l.creatorCount} creators · ${l.postCount} posts`,
      }))}
    />
  );
}
