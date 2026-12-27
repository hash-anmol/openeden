import { NextResponse } from "next/server";
import { z } from "zod";
import { CreatorServiceError } from "./service";

export function creatorErrorResponse(error: unknown): NextResponse {
  if (error instanceof CreatorServiceError) {
    return NextResponse.json(
      {
        error: error.message,
        code: error.code,
        ...(error.existingHandle
          ? {
              existingHandle: error.existingHandle,
              profileHref: `/creators/${encodeURIComponent(error.existingHandle)}`,
            }
          : {}),
        ...(error.details ?? {}),
      },
      { status: error.status },
    );
  }
  console.error("[creators] unexpected error", error);
  return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
}

export function zodErrorResponse(error: z.ZodError): NextResponse {
  const issue = error.issues[0];
  const path = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
  const message = issue?.message
    ? `${path}${issue.message}`
    : "Invalid request body.";
  return NextResponse.json({ error: message, code: "VALIDATION_ERROR" }, { status: 400 });
}

export async function parseJsonBody(
  request: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  try {
    const data = (await request.json()) as unknown;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON body.", code: "INVALID_JSON" }, { status: 400 }),
    };
  }
}

export function unauthorizedResponse(): NextResponse {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}
