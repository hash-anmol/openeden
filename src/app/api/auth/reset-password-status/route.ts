import { NextResponse } from "next/server";
import { getPasswordResetTokenState } from "@/server/auth/password-reset";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  try {
    const state = await getPasswordResetTokenState(token);
    return NextResponse.json({ state }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      { error: "Could not check the reset link.", code: "RESET_STATUS_UNAVAILABLE" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
