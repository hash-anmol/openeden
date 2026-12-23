import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { testApifyToken } from "@/server/onboarding/apify";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let raw: unknown;
  try {
    const text = await request.text();
    raw = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return NextResponse.json({ ok: false, error: "Invalid request body" }, { status: 400 });
  }
  const token = (raw as Record<string, unknown>).token;
  if (typeof token !== "string") {
    return NextResponse.json(
      { ok: false, error: "Apify API token is required." },
      { status: 400 },
    );
  }
  if (token.length > 500) {
    return NextResponse.json(
      { ok: false, error: "Apify token is too long." },
      { status: 400 },
    );
  }

  const result = await testApifyToken({
    token,
    workspaceDemo: ctx.workspace.settings.demoMode,
  });
  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
