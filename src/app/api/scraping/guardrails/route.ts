import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import { PLATFORM_ORDER, type Platform } from "@/lib/adapters/registry";
import { getScrapingGuardrails } from "@/server/scraping/guardrails";
import { resetPlatformCircuit } from "@/server/scraping/circuit-breaker";
import { updateWorkspaceSettings } from "@/server/settings/service";
import { SettingsValidationError } from "@/server/settings/rules";
import { apiError, badRequest, unauthorized } from "@/server/scraping/http";

export const dynamic = "force-dynamic";

const PatchBody = z
  .object({
    dailyBudgetCapUsd: z.number().finite().nullable().optional(),
    scrapingPaused: z.boolean().optional(),
    scrapingPauseReason: z.string().max(200).nullable().optional(),
    cacheDedupTtlHours: z.number().int().min(0).max(720).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one guardrail setting to update.",
  });

const PostBody = z
  .object({
    action: z.literal("reset_circuit"),
    platform: z.enum(["x", "linkedin", "instagram", "youtube", "substack"]),
  })
  .strict();

export async function GET() {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();
  try {
    const guardrails = await getScrapingGuardrails(ctx.workspace.id);
    return NextResponse.json({ guardrails });
  } catch (err) {
    return apiError(err);
  }
}

export async function PATCH(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return badRequest("Invalid JSON body.");
  }
  const parsed = PatchBody.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return badRequest(issue?.message ?? "Invalid request body.");
  }
  try {
    await updateWorkspaceSettings({
      workspaceId: ctx.workspace.id,
      patch: {
        dailyBudgetCapUsd: parsed.data.dailyBudgetCapUsd,
        scrapingPaused: parsed.data.scrapingPaused,
        scrapingPauseReason: parsed.data.scrapingPauseReason,
        cacheDedupTtlHours: parsed.data.cacheDedupTtlHours,
      },
    });
    const guardrails = await getScrapingGuardrails(ctx.workspace.id);
    return NextResponse.json({ ok: true, guardrails });
  } catch (err) {
    if (err instanceof SettingsValidationError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 400 });
    }
    return apiError(err);
  }
}

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return badRequest("Invalid JSON body.");
  }
  const parsed = PostBody.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return badRequest(issue?.message ?? "Invalid request body.");
  }
  try {
    if (!PLATFORM_ORDER.includes(parsed.data.platform as Platform)) {
      return badRequest("Unknown platform.");
    }
    await resetPlatformCircuit(ctx.workspace.id, parsed.data.platform as Platform);
    const guardrails = await getScrapingGuardrails(ctx.workspace.id);
    return NextResponse.json({ ok: true, guardrails });
  } catch (err) {
    return apiError(err);
  }
}
