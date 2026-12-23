import { timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { auth } from "@/server/auth/config";
import {
  DEFAULT_CREATOR_TYPES,
  DEFAULT_OUTLIER_RULES,
  instanceSettings,
  providerConnections,
  workspaceMembers,
  workspaceSettings,
  workspaces,
} from "@/db/schema";

export function validateSetupToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const expected = Buffer.from(env.SETUP_TOKEN, "utf8");
  const actual = Buffer.from(token, "utf8");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function getSetupState() {
  const [instance] = await db.select().from(instanceSettings).limit(1);
  return {
    locked: instance?.setupLocked ?? false,
    demoMode: instance?.demoMode ?? env.OPENEDEN_DEMO_MODE === "1",
  };
}

export async function getWorkspaceSettings(workspaceId: string) {
  const [settings] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId))
    .limit(1);
  return settings;
}

export async function ensureWorkspaceSettings(workspaceId: string, demoMode = false) {
  await db
    .insert(workspaceSettings)
    .values({ workspaceId, demoMode })
    .onConflictDoNothing();
  return getWorkspaceSettings(workspaceId);
}

export interface BootstrapInput {
  token: string;
  name: string;
  email: string;
  password: string;
  workspaceName: string;
  role?: string;
  goal?: string;
  headers: Headers;
}

export async function bootstrapFirstAdmin(input: BootstrapInput) {
  const { locked } = await getSetupState();
  if (locked) throw new Error("Setup is already locked");
  if (!validateSetupToken(input.token)) throw new Error("Invalid setup token");

  const signedUp = await auth.api.signUpEmail({
    body: {
      name: input.name || "Workspace Admin",
      email: input.email,
      password: input.password,
    },
    headers: input.headers,
  });

  const userId = signedUp.user.id;
  const slug = (input.workspaceName || "OpenEden Workspace")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "openeden-workspace";

  const workspaceId = `ws-${userId.slice(0, 12)}`;
  await db.transaction(async (tx) => {
    await tx.insert(workspaces).values({
      id: workspaceId,
      name: input.workspaceName || "OpenEden Workspace",
      slug,
      ownerId: userId,
      role: input.role ?? null,
      goal: input.goal ?? null,
      onboardingComplete: false,
    });
    await tx.insert(workspaceMembers).values({
      id: `mem-${userId.slice(0, 12)}`,
      workspaceId,
      userId,
      role: "owner",
    });
    await tx.insert(workspaceSettings).values({
      workspaceId,
      demoMode: env.OPENEDEN_DEMO_MODE === "1",
      outlierRules: DEFAULT_OUTLIER_RULES,
      creatorTypes: DEFAULT_CREATOR_TYPES,
    });
    await tx.insert(providerConnections).values({
      id: `conn-${workspaceId}`,
      workspaceId,
      provider: "apify",
      label: "Apify",
      status: env.OPENEDEN_DEMO_MODE === "1" ? "demo" : "invalid",
      last4: null,
    });
    await tx
      .insert(instanceSettings)
      .values({
        id: "singleton",
        instanceId: env.OPENEDEN_INSTANCE_ID,
        setupLocked: true,
        adminUserId: userId,
        defaultWorkspaceId: workspaceId,
        demoMode: env.OPENEDEN_DEMO_MODE === "1",
      })
      .onConflictDoUpdate({
        target: instanceSettings.id,
        set: {
          setupLocked: true,
          adminUserId: userId,
          defaultWorkspaceId: workspaceId,
          updatedAt: new Date(),
        },
      });
  });

  return { userId, workspaceId, slug };
}
