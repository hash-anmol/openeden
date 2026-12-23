import { NextResponse } from "next/server";
import { auth } from "@/server/auth/config";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const result = await auth.api.signOut({
      headers: request.headers,
      returnHeaders: true,
    });
    const response = NextResponse.json({ ok: true, success: result.response.success });
    const cookies = result.headers.getSetCookie?.() ?? [];
    for (const cookie of cookies) {
      response.headers.append("Set-Cookie", cookie);
    }
    return response;
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
