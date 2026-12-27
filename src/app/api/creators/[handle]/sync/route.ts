import { NextResponse, type NextRequest } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import { syncCreatorMetadata } from "@/server/creators/service";
import { creatorErrorResponse, unauthorizedResponse } from "@/server/creators/http";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ handle: string }>;
}

export async function POST(_request: NextRequest, { params }: RouteContext) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();
  try {
    const { handle } = await params;
    const result = await syncCreatorMetadata(handle);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return creatorErrorResponse(error);
  }
}
