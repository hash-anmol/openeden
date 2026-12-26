import { NextResponse } from "next/server";
import { getAuthPublicStatus } from "@/server/auth/public-config";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getAuthPublicStatus(), {
    headers: { "Cache-Control": "no-store" },
  });
}
