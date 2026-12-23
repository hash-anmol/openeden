import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { lists, listPosts } from "@/db/schema";
import { PlaceholderPage } from "@/components/PlaceholderPage";

export const dynamic = "force-dynamic";

export default async function ListDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [list] = await db.select().from(lists).where(eq(lists.id, id)).limit(1);
  const [count] = list
    ? await db.select({ n: sql<number>`count(*)::int` }).from(listPosts).where(eq(listPosts.listId, id))
    : [];

  return (
    <PlaceholderPage
      title={list?.name ?? "List not found"}
      description={list?.description ?? "This list does not exist in the seeded workspace."}
      ticket="LUK-35"
      stats={list ? [{ label: "Posts in list", value: String(count?.n ?? 0) }] : undefined}
    />
  );
}
