import { randomUUID, timingSafeEqual } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import {
  accounts,
  DEFAULT_CREATOR_TYPES,
  DEFAULT_OUTLIER_RULES,
  instanceSettings,
  providerConnections,
  users,
  workspaceMembers,
  workspaceSettings,
  workspaces,
} from "@/db/schema";

export class SetupError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "SetupError";
    this.status = status;
    this.code = code;
  }
}

export function validateSetupToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const expected = Buffer.from(env.SETUP_TOKEN, "utf8");
  const actual = Buffer.from(token, "utf8");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function getSetupState() {
  const [instance] = await db.select().from(instanceSettings).limit(1);
  const [userCount] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  const [workspaceCount] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(workspaces);
  const initialized =
    Boolean(instance?.setupLocked) ||
    Number(userCount?.n ?? 0) > 0 ||
    Number(workspaceCount?.n ?? 0) > 0;
  return {
    locked: initialized,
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
  if (!validateSetupToken(input.token)) {
    throw new SetupError("Invalid setup token", 403, "invalid_setup_token");
  }
  const initialState = await getSetupState();
  if (initialState.locked) {
    throw new SetupError("Setup is already locked", 409, "setup_already_initialized");
  }

  const passwordHash = await hashPassword(input.password);
  const suffix = randomUUID().replace(/-/g, "");
  const userId = `usr-${suffix}`;
  const accountId = `acc-${suffix}`;
  const workspaceId = `ws-${suffix.slice(0, 16)}`;
  const memberId = `mem-${suffix.slice(0, 16)}`;
  const slug =
    (input.workspaceName || "OpenEden Workspace")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "openeden-workspace";
  const demoMode = env.OPENEDEN_DEMO_MODE === "1";

  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('openeden:setup-bootstrap'))`);
    const [instance] = await tx.select().from(instanceSettings).limit(1);
    const [userCount] = await tx.select({ n: sql<number>`count(*)::int` }).from(users);
    const [workspaceCount] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(workspaces);
    if (
      instance?.setupLocked ||
      Number(userCount?.n ?? 0) > 0 ||
      Number(workspaceCount?.n ?? 0) > 0
    ) {
      throw new SetupError("Setup is already locked", 409, "setup_already_initialized");
    }

    await tx.insert(users).values({
      id: userId,
      name: input.name || "Workspace Admin",
      email: input.email.toLowerCase(),
      emailVerified: true,
      role: "admin",
    });
    await tx.insert(accounts).values({
      id: accountId,
      accountId: userId,
      providerId: "credential",
      userId,
      password: passwordHash,
    });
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
      id: memberId,
      workspaceId,
      userId,
      role: "owner",
    });
    await tx.insert(workspaceSettings).values({
      workspaceId,
      demoMode,
      outlierRules: DEFAULT_OUTLIER_RULES,
      creatorTypes: DEFAULT_CREATOR_TYPES,
    });
    await tx.insert(providerConnections).values({
      id: `conn-${workspaceId}`,
      workspaceId,
      provider: "apify",
      label: "Apify",
      status: demoMode ? "demo" : "invalid",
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
        demoMode,
      })
      .onConflictDoUpdate({
        target: instanceSettings.id,
        set: {
          setupLocked: true,
          adminUserId: userId,
          defaultWorkspaceId: workspaceId,
          demoMode,
          updatedAt: new Date(),
        },
      });
  });

  return { userId, workspaceId, slug };
}
