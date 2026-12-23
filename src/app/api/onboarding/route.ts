import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { OnboardingError } from "@/server/onboarding/errors";
import {
  getOnboardingBootstrap,
  saveOnboardingDraft,
} from "@/server/onboarding/service";

export const dynamic = "force-dynamic";

function errorResponse(err: unknown) {
  if (err instanceof OnboardingError) {
    return NextResponse.json(
      { ok: false, error: err.message, code: err.code },
      { status: err.status },
    );
  }
  console.error(
    "[onboarding] request failed:",
    err instanceof Error ? err.message : "unknown error",
  );
  return NextResponse.json(
    { ok: false, error: "Could not load onboarding state." },
    { status: 500 },
  );
}

export async function GET(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(request.url);
  const replayParam = url.searchParams.get("replay");
  const replay = replayParam === "1" || replayParam === "true";
  try {
    const bootstrap = await getOnboardingBootstrap(ctx, { replay });
    return NextResponse.json(
      { ok: true, ...bootstrap },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }
  try {
    const result = await saveOnboardingDraft(ctx, raw);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
