import { NextResponse } from "next/server";
import { MailConfigurationError } from "@/server/auth/email";
import {
  PasswordlessRequestError,
  requestPasswordlessSignIn,
} from "@/server/auth/passwordless";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let email = "";
  try {
    const body = (await request.json()) as { email?: unknown };
    if (typeof body?.email === "string") email = body.email;
  } catch {
    return NextResponse.json(
      { error: "Enter a valid email address.", code: "INVALID_EMAIL" },
      { status: 400 },
    );
  }

  try {
    const result = await requestPasswordlessSignIn({ email, headers: request.headers });
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof PasswordlessRequestError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (error instanceof MailConfigurationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status, headers: { "Cache-Control": "no-store" } },
      );
    }
    console.error(
      "[auth] passwordless sign-in request failed:",
      error instanceof Error ? error.name : "unknown error",
    );
    return NextResponse.json(
      {
        error: "Could not send the sign-in email. Please try again or contact the workspace admin.",
        code: "EMAIL_SEND_FAILED",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
