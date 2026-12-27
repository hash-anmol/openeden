import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import {
  getSettingsSnapshot,
  updateWorkspaceSettings,
} from "@/server/settings/service";
import {
  parseJsonBody,
  settingsErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";

export const dynamic = "force-dynamic";

const OutlierRulesPatch = z
  .object({
    breakoutX: z.number().finite().optional(),
    hiddenGemX: z.number().finite().optional(),
    hiddenFollowers: z.number().finite().optional(),
    viralDays: z.number().finite().optional(),
    viralX: z.number().finite().optional(),
    allTimePercentile: z.number().finite().optional(),
    minBaselinePosts: z.number().finite().optional(),
    minSamples: z.number().finite().optional(),
    includeReplies: z.boolean().optional(),
  })
  .strict();

const Body = z
  .object({
    workspaceName: z.string().optional(),
    dailyTime: z.string().optional(),
    timezone: z.string().optional(),
    maxPostsPerRun: z.number().finite().optional(),
    runFrequency: z.string().optional(),
    includeReplies: z.boolean().optional(),
    includeReposts: z.boolean().optional(),
    outlierRules: OutlierRulesPatch.optional(),
    creatorTypes: z.array(z.string()).optional(),
    demoMode: z.boolean().optional(),
    scrapeCaps: z.unknown().optional(),
    dailyBudgetCapUsd: z.number().finite().nullable().optional(),
    scrapingPaused: z.boolean().optional(),
    scrapingPauseReason: z.string().max(200).nullable().optional(),
    cacheDedupTtlHours: z.number().int().min(0).max(720).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one setting to update.",
  });

export async function GET() {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const snapshot = await getSettingsSnapshot({
      workspaceId: ctx.workspace.id,
      workspaceName: ctx.workspace.name,
      workspaceSlug: ctx.workspace.slug,
      onboardingComplete: ctx.workspace.onboardingComplete,
      user: { name: ctx.user.name, email: ctx.user.email, role: ctx.user.role },
    });
    return NextResponse.json({ ok: true, snapshot });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = Body.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  try {
    const result = await updateWorkspaceSettings({
      workspaceId: ctx.workspace.id,
      patch: {
        workspaceName: parsed.data.workspaceName,
        dailyTime: parsed.data.dailyTime,
        timezone: parsed.data.timezone,
        maxPostsPerRun: parsed.data.maxPostsPerRun,
        runFrequency: parsed.data.runFrequency,
        includeReplies: parsed.data.includeReplies,
        includeReposts: parsed.data.includeReposts,
        outlierRules: parsed.data.outlierRules,
        creatorTypes: parsed.data.creatorTypes,
        demoMode: parsed.data.demoMode,
        scrapeCaps: parsed.data.scrapeCaps,
        dailyBudgetCapUsd: parsed.data.dailyBudgetCapUsd,
        scrapingPaused: parsed.data.scrapingPaused,
        scrapingPauseReason: parsed.data.scrapingPauseReason,
        cacheDedupTtlHours: parsed.data.cacheDedupTtlHours,
      },
    });
    return NextResponse.json(result);
  } catch (error) {
    return settingsErrorResponse(error);
  }
}
