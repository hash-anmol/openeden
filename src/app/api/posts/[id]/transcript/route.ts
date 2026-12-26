import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { BudgetCapError } from "@/server/scraping/errors";
import {
  TranscriptServiceError,
  fetchPostTranscript,
  readCachedPostTranscript,
} from "@/server/youtube/transcripts";

export const dynamic = "force-dynamic";

function unauthorized(): NextResponse {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

function transcriptErrorResponse(error: unknown): NextResponse {
  if (error instanceof BudgetCapError) {
    return NextResponse.json(
      {
        error: error.message,
        code: error.code,
        usedUsd: error.usedUsd,
        capUsd: error.capUsd,
        requestedUsd: error.requestedUsd,
      },
      { status: 402 },
    );
  }
  if (error instanceof TranscriptServiceError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  console.error(
    "[api/posts/transcript] unexpected error:",
    error instanceof Error ? error.message : "unknown",
  );
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();
  const { id } = await params;
  const postId = id?.trim();
  if (!postId) {
    return NextResponse.json({ error: "Post id is required.", code: "VALIDATION" }, { status: 400 });
  }
  try {
    const transcript = await readCachedPostTranscript({
      workspaceId: ctx.workspace.id,
      postId,
    });
    if (!transcript) {
      return NextResponse.json(
        { error: "No cached transcript for this post yet.", code: "TRANSCRIPT_NOT_FOUND" },
        { status: 404 },
      );
    }
    return NextResponse.json({ transcript, cached: true, demo: false });
  } catch (error) {
    return transcriptErrorResponse(error);
  }
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorized();
  const { id } = await params;
  const postId = id?.trim();
  if (!postId) {
    return NextResponse.json({ error: "Post id is required.", code: "VALIDATION" }, { status: 400 });
  }
  try {
    const result = await fetchPostTranscript({
      workspaceId: ctx.workspace.id,
      postId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return transcriptErrorResponse(error);
  }
}
