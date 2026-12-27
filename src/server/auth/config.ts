import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins/magic-link";
import { emailOTP } from "better-auth/plugins/email-otp";
import { passkey } from "@better-auth/passkey";
import { db } from "@/lib/db";
import { accounts, passkeys, sessions, users, verifications } from "@/db/schema";
import { env } from "@/lib/env";
import {
  getMailStatus,
  sendMagicLinkEmail,
  sendOtpEmail,
  sendOtpPasswordResetEmail,
  sendPasswordResetEmail,
} from "./email";
import {
  getCookieAttributes,
  getGoogleProviderConfig,
  resolveTrustedOrigins,
  SESSION_EXPIRES_IN_SECONDS,
  SESSION_UPDATE_AGE_SECONDS,
} from "./public-config";
import {
  isEmailAllowedForPasswordlessSignIn,
  isPublicSignUpAllowed,
  validateProvisionedUser,
} from "./signup";

const MAGIC_LINK_EXPIRES_IN_SECONDS = 60 * 10;
const OTP_EXPIRES_IN_SECONDS = 60 * 10;

function runtimeString(
  runtimeEnv: NodeJS.ProcessEnv,
  key: string,
  fallback: string,
): string {
  const value = runtimeEnv[key];
  if (typeof value === "string" && value.trim()) return value.trim();
  if (runtimeEnv === process.env) {
    const known = (env as unknown as Record<string, string | undefined>)[key];
    if (known !== undefined && known.trim()) return known.trim();
  }
  return fallback;
}

function bodyRecord(body: unknown): Record<string, unknown> {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    return body as Record<string, unknown>;
  }
  return {};
}

function passwordlessNotAllowedError(): APIError {
  return APIError.from("FORBIDDEN", {
    code: "ACCOUNT_NOT_ALLOWED",
    message:
      "No OpenEden account is allowed for this email address. Ask the workspace admin for an invite.",
  });
}

function emailNotConfiguredError(): APIError {
  return APIError.from("SERVICE_UNAVAILABLE", {
    code: "EMAIL_NOT_CONFIGURED",
    message:
      "Email delivery is not configured. Set RESEND_API_KEY + AUTH_EMAIL_FROM or SMTP_HOST + AUTH_EMAIL_FROM.",
  });
}

function resetPasswordUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/+$/, "")}/reset-password?token=${encodeURIComponent(token)}`;
}

export function buildAuthOptions(runtimeEnv: NodeJS.ProcessEnv = process.env) {
  const appUrl = runtimeString(runtimeEnv, "APP_URL", "http://localhost:3000");
  const secret = runtimeString(
    runtimeEnv,
    "BETTER_AUTH_SECRET",
    "local-dev-only-better-auth-secret-change-me",
  );
  const trustedOrigins = resolveTrustedOrigins(
    appUrl,
    runtimeString(runtimeEnv, "AUTH_TRUSTED_ORIGINS", ""),
    runtimeString(runtimeEnv, "NODE_ENV", process.env.NODE_ENV ?? "development"),
  );
  const google = getGoogleProviderConfig(runtimeEnv);
  const socialProviders = google ? { google } : undefined;

  return {
    appName: "OpenEden",
    baseURL: appUrl,
    secret,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        passkey: passkeys,
      },
    }),
    user: {
      additionalFields: {
        role: { type: "string", defaultValue: "admin", input: false },
      },
      validateUserInfo: async ({
        user,
        source,
      }: {
        user: { email?: string | null };
        source: { action: string; method: string };
      }) => validateProvisionedUser({ user, source }),
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: 8,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({
        user,
        url,
        token,
      }: {
        user: { email: string; name?: string | null };
        url: string;
        token: string;
      }) => {
        const link = token ? resetPasswordUrl(appUrl, token) : url;
        await sendPasswordResetEmail({ to: user.email, url: link, name: user.name ?? undefined });
      },
    },
    session: {
      expiresIn: SESSION_EXPIRES_IN_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      cookieCache: { enabled: false },
    },
    trustedOrigins,
    advanced: {
      defaultCookieAttributes: getCookieAttributes(appUrl),
    },
    socialProviders,
    plugins: [
      magicLink({
        expiresIn: MAGIC_LINK_EXPIRES_IN_SECONDS,
        storeToken: "hashed",
        disableSignUp: false,
        sendMagicLink: async ({ email, url }) => {
          await sendMagicLinkEmail({
            to: email,
            url,
            expiresInMinutes: MAGIC_LINK_EXPIRES_IN_SECONDS / 60,
          });
        },
      }),
      emailOTP({
        otpLength: 6,
        expiresIn: OTP_EXPIRES_IN_SECONDS,
        storeOTP: "hashed",
        disableSignUp: false,
        allowedAttempts: 3,
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type === "forget-password") {
            await sendOtpPasswordResetEmail({
              to: email,
              otp,
              expiresInMinutes: OTP_EXPIRES_IN_SECONDS / 60,
            });
            return;
          }
          await sendOtpEmail({
            to: email,
            otp,
            type,
            expiresInMinutes: OTP_EXPIRES_IN_SECONDS / 60,
          });
        },
      }),
      passkey({
        rpName: "OpenEden",
      }),
    ],
    onAPIError: {
      errorURL: `${appUrl.replace(/\/+$/, "")}/login`,
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const path = ctx.path ?? "";
        if (path.startsWith("/sign-up")) {
          if (await isPublicSignUpAllowed(ctx.request, ctx.body)) return;
          throw APIError.from("FORBIDDEN", {
            code: "SIGN_UP_DISABLED",
            message: "Public sign-up is disabled.",
          });
        }

        if (path === "/sign-in/magic-link") {
          const body = bodyRecord(ctx.body);
          const email = typeof body.email === "string" ? body.email.trim() : "";
          if (!email) return;
          if (!(await isEmailAllowedForPasswordlessSignIn(email))) {
            throw passwordlessNotAllowedError();
          }
          if (getMailStatus().mode === "unconfigured") throw emailNotConfiguredError();
          return;
        }

        if (path === "/email-otp/send-verification-otp") {
          const body = bodyRecord(ctx.body);
          if (body.type !== "sign-in") return;
          const email = typeof body.email === "string" ? body.email.trim() : "";
          if (!email) return;
          if (!(await isEmailAllowedForPasswordlessSignIn(email))) {
            throw passwordlessNotAllowedError();
          }
          if (getMailStatus().mode === "unconfigured") throw emailNotConfiguredError();
        }
      }),
    },
  } satisfies BetterAuthOptions;
}

export const auth = betterAuth(buildAuthOptions());

export type Auth = typeof auth;
