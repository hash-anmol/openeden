import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { creatorPlatformAccounts, creators } from "@/db/schema";
import { PlaceholderPage } from "@/components/PlaceholderPage";

export const dynamic = "force-dynamic";

export default async function CreatorProfilePage({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  const [creator] = await db.select().from(creators).where(eq(creators.handle, handle)).limit(1);
  const [account] = creator
    ? await db.select().from(creatorPlatformAccounts).where(eq(creatorPlatformAccounts.creatorId, creator.id)).limit(1)
    : [];

  return (
    <PlaceholderPage
      title={creator ? creator.name : `@${handle}`}
      description={
        creator
          ? `Profile route for @${creator.handle} · ${creator.type}. LUK-34 fills in posts, lists and tracking settings.`
          : "Creator not found in the seeded instance."
      }
      ticket="LUK-34"
      stats={
        creator
          ? [
              { label: "Followers", value: (account?.followers ?? 0).toLocaleString("en-US") },
              { label: "Median views", value: (account?.medianViews ?? 0).toLocaleString("en-US") },
              { label: "Tracking", value: account?.enabled ? "On" : "Off" },
            ]
          : undefined
      }
    />
  );
}
