import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "@/lib/db";
import { accounts, sessions, users, verifications } from "@/db/schema";
import { env } from "@/lib/env";
import { isPublicSignUpAllowed } from "./signup";

export const auth = betterAuth({
  appName: "OpenEden",
  baseURL: env.APP_URL,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: users,
      session: sessions,
      account: accounts,
      verification: verifications,
    },
  }),
  user: {
    additionalFields: {
      role: { type: "string", defaultValue: "admin", input: false },
    },
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
    minPasswordLength: 8,
  },
  session: {
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
    cookieCache: { enabled: false },
  },
  trustedOrigins: [
    env.APP_URL,
    "http://localhost:3000",
    "http://localhost:3200",
    ...env.AUTH_TRUSTED_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean),
  ],
  advanced: {
    defaultCookieAttributes: {
      sameSite: "lax",
      secure: env.APP_URL.startsWith("https://"),
      httpOnly: true,
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (!ctx.path?.startsWith("/sign-up")) return;
      if (await isPublicSignUpAllowed(ctx.request, ctx.body)) return;
      throw APIError.from("FORBIDDEN", {
        code: "SIGN_UP_DISABLED",
        message: "Public sign-up is disabled.",
      });
    }),
  },
});

export type Auth = typeof auth;
