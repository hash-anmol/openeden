import { NextResponse } from "next/server";
import type { ZodError } from "zod";
import { SettingsValidationError } from "./rules";

export function unauthorizedResponse(): NextResponse {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export function badRequest(message: string): NextResponse {
  return NextResponse.json({ error: message, code: "VALIDATION_ERROR" }, { status: 400 });
}

export function zodErrorResponse(error: ZodError): NextResponse {
  const issue = error.issues[0];
  const path = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
  const message = issue?.message ? `${path}${issue.message}` : "Invalid request body.";
  return NextResponse.json({ error: message, code: "VALIDATION_ERROR" }, { status: 400 });
}

export async function parseJsonBody(
  request: Request,
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  try {
    const text = await request.text();
    const data = text ? (JSON.parse(text) as unknown) : {};
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Invalid JSON body.", code: "INVALID_JSON" },
        { status: 400 },
      ),
    };
  }
}

export function settingsErrorResponse(error: unknown): NextResponse {
  if (error instanceof SettingsValidationError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: 400 });
  }
  if (
    error &&
    typeof error === "object" &&
    (error as { code?: unknown }).code === "NOT_FOUND"
  ) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Not found", code: "NOT_FOUND" },
      { status: 404 },
    );
  }
  console.error(
    "[api/settings] unexpected error:",
    error instanceof Error ? error.message : "unknown",
  );
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}
