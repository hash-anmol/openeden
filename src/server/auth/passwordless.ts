import { auth } from "./config";
import { getMailStatus, sendSignInEmail, withCapturedMagicLink } from "./email";
import { isEmailAllowedForPasswordlessSignIn } from "./signup";

const SIGN_IN_EXPIRES_IN_MINUTES = 10;

export class PasswordlessRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "PasswordlessRequestError";
    this.status = status;
    this.code = code;
  }
}

export interface PasswordlessRequestInput {
  email: string;
  headers: Headers;
}

export interface PasswordlessRequestResult {
  ok: true;
  delivery: "resend" | "smtp" | "dev-log";
  devLog: boolean;
  expiresInMinutes: number;
}

export function normalizeEmailInput(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function requestPasswordlessSignIn(
  input: PasswordlessRequestInput,
): Promise<PasswordlessRequestResult> {
  const email = normalizeEmailInput(input.email);
  if (!isValidEmailFormat(email)) {
    throw new PasswordlessRequestError(400, "INVALID_EMAIL", "Enter a valid email address.");
  }

  const mail = getMailStatus();
  if (mail.mode === "unconfigured") {
    throw new PasswordlessRequestError(
      503,
      "EMAIL_NOT_CONFIGURED",
      "Email sign-in isn't configured on this server yet. Set RESEND_API_KEY + AUTH_EMAIL_FROM or SMTP_HOST + AUTH_EMAIL_FROM.",
    );
  }

  if (!(await isEmailAllowedForPasswordlessSignIn(email))) {
    throw new PasswordlessRequestError(
      403,
      "ACCOUNT_NOT_ALLOWED",
      "No OpenEden account is allowed for this email address. Ask the workspace admin for an invite.",
    );
  }

  const otp = await auth.api.createVerificationOTP({
    body: { email, type: "sign-in" },
  });

  const { url } = await withCapturedMagicLink(() =>
    auth.api.signInMagicLink({
      body: {
        email,
        callbackURL: "/",
        errorCallbackURL: "/login",
      },
      headers: input.headers,
    }),
  );
  if (!url) {
    throw new Error("Could not create a sign-in link.");
  }

  const delivery = await sendSignInEmail({
    to: email,
    url,
    otp,
    expiresInMinutes: SIGN_IN_EXPIRES_IN_MINUTES,
  });

  return {
    ok: true,
    delivery: delivery.mode,
    devLog: delivery.mode === "dev-log",
    expiresInMinutes: SIGN_IN_EXPIRES_IN_MINUTES,
  };
}
