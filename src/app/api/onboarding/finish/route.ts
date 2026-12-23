import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { OnboardingError } from "@/server/onboarding/errors";
import { finishOnboarding } from "@/server/onboarding/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  let raw: unknown = {};
  try {
    const text = await request.text();
    raw = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }
  try {
    const result = await finishOnboarding(ctx, raw);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof OnboardingError) {
      return NextResponse.json(
        { ok: false, error: err.message, code: err.code },
        { status: err.status },
      );
    }
    console.error(
      "[onboarding/finish] failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json(
      { ok: false, error: "Could not finish onboarding." },
      { status: 500 },
    );
  }
}
