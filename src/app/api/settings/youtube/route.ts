import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveContext } from "@/server/auth/helpers";
import {
  getPublicYouTubeSettings,
  saveYouTubeSettings,
} from "@/server/youtube/settings";
import {
  parseJsonBody,
  settingsErrorResponse,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/settings/http";

export const dynamic = "force-dynamic";

const PatchBody = z
  .object({
    apiKey: z.string().max(300).nullable().optional(),
    strategy: z.enum(["auto", "rss_api", "rss_apify", "apify_only"]).optional(),
    transcriptActor: z.string().max(120).nullable().optional(),
    transcriptCostCapUsd: z.number().finite().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one YouTube setting to update.",
  });

export async function GET() {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const youtube = await getPublicYouTubeSettings(ctx.workspace.id);
    return NextResponse.json({ ok: true, youtube });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = PatchBody.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  try {
    const youtube = await saveYouTubeSettings({
      workspaceId: ctx.workspace.id,
      apiKey: parsed.data.apiKey,
      strategy: parsed.data.strategy,
      transcriptActor: parsed.data.transcriptActor,
      transcriptCostCapUsd: parsed.data.transcriptCostCapUsd,
    });
    return NextResponse.json({ ok: true, youtube });
  } catch (error) {
    return settingsErrorResponse(error);
  }
}
