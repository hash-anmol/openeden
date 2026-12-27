import { redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { creatorPlatformAccounts, lists, posts } from "@/db/schema";
import { requireActiveContext } from "@/server/auth/helpers";
import { AppShell } from "@/components/AppShell";
import { isDemoMode } from "@/lib/env";
import { PasskeyPromptBanner } from "@/components/PasskeyPromptBanner";

export const dynamic = "force-dynamic";

export default async function AppGroupLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireActiveContext();
  if (!ctx.workspace.onboardingComplete) redirect("/onboarding");
  const [postCount] = await db.select({ n: sql<number>`count(*)::int` }).from(posts);
  const [creatorCount] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(creatorPlatformAccounts)
    .where(eq(creatorPlatformAccounts.enabled, true));
  const [listCount] = await db.select({ n: sql<number>`count(*)::int` }).from(lists);

  return (
    <AppShell
      userName={ctx.user.name}
      userEmail={ctx.user.email}
      workspaceName={ctx.workspace.name}
      demoMode={ctx.workspace.settings.demoMode || isDemoMode()}
      counts={{
        posts: postCount?.n ?? 0,
        creators: creatorCount?.n ?? 0,
        lists: listCount?.n ?? 0,
      }}
    >
      <PasskeyPromptBanner userEmail={ctx.user.email} />
      {children}
    </AppShell>
  );
}
