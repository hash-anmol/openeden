import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { OnboardingError } from "@/server/onboarding/errors";
import { skipOnboardingToApp } from "@/server/onboarding/service";

export const dynamic = "force-dynamic";

export async function POST() {
  const ctx = await getActiveContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await skipOnboardingToApp(ctx);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof OnboardingError) {
      return NextResponse.json(
        { ok: false, error: err.message, code: err.code },
        { status: err.status },
      );
    }
    console.error(
      "[onboarding/skip] failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json(
      { ok: false, error: "Could not skip onboarding." },
      { status: 500 },
    );
  }
}
