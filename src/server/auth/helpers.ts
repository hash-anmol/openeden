import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { auth } from "@/server/auth/config";
import { db } from "@/lib/db";
import { instanceSettings, workspaceMembers, workspaceSettings, workspaces } from "@/db/schema";

export async function getAuthSession(requestHeaders?: Headers) {
  const resolvedHeaders = requestHeaders ?? (await headers());
  return auth.api.getSession({ headers: resolvedHeaders });
}

export interface ActiveContext {
  user: { id: string; name: string; email: string; role: string };
  workspace: {
    id: string;
    name: string;
    slug: string;
    onboardingComplete: boolean;
    settings: typeof workspaceSettings.$inferSelect;
  };
  instance: typeof instanceSettings.$inferSelect;
}

export async function getActiveContextForHeaders(
  requestHeaders: Headers,
): Promise<ActiveContext | null> {
  const session = await getAuthSession(requestHeaders);
  if (!session?.user) return null;

  const [instance] = await db.select().from(instanceSettings).limit(1);
  const membership = await db
    .select({ workspace: workspaces })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(eq(workspaceMembers.userId, session.user.id))
    .limit(1);
  const workspace = membership[0]?.workspace;
  if (!workspace) return null;

  const [settings] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspace.id))
    .limit(1);
  if (!settings) return null;

  return {
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      role: session.user.role ?? "admin",
    },
    workspace: {
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
      onboardingComplete: workspace.onboardingComplete,
      settings,
    },
    instance: instance ?? {
      id: "singleton",
      instanceId: process.env.OPENEDEN_INSTANCE_ID ?? "oe-local-demo",
      setupLocked: true,
      adminUserId: session.user.id,
      defaultWorkspaceId: workspace.id,
      demoMode: settings.demoMode,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  };
}

export async function getActiveContext(): Promise<ActiveContext | null> {
  return getActiveContextForHeaders(await headers());
}

export async function requireActiveContext(): Promise<ActiveContext> {
  const ctx = await getActiveContext();
  if (!ctx) redirect("/login");
  return ctx;
}
