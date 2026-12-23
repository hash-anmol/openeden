import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { OnboardingError } from "@/server/onboarding/errors";
import { listOnboardingLibrary } from "@/server/onboarding/library";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(request.url);
  try {
    const result = await listOnboardingLibrary({
      q: url.searchParams.get("q") ?? "",
      platform: url.searchParams.get("platform") ?? "",
    });
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    if (err instanceof OnboardingError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      );
    }
    console.error(
      "[onboarding/library] failed:",
      err instanceof Error ? err.message : "unknown error",
    );
    return NextResponse.json(
      { error: "Failed to load OpenEden Library creators" },
      { status: 500 },
    );
  }
}
