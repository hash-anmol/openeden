import { env } from "@/lib/env";
import { getMailStatus, type MailDeliveryMode } from "./email";
export { describeAuthError } from "@/lib/auth-errors";

export const SESSION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 30;
export const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24;

const DEFAULT_DEV_ORIGINS = ["http://localhost:3000", "http://localhost:3200"];

function clean(value: string | undefined | null): string {
  return (value ?? "").trim();
}

function readEnvValue(
  runtimeEnv: NodeJS.ProcessEnv,
  key: string,
  fallback: string,
): string {
  const value = runtimeEnv[key];
  if (typeof value === "string") return value;
  if (runtimeEnv === process.env) {
    const known = (env as unknown as Record<string, string | undefined>)[key];
    if (known !== undefined) return known;
  }
  return fallback;
}

function boolValue(value: string): boolean {
  return /^(1|true|yes|on)$/i.test(value.trim());
}

export function normalizeOrigin(raw: string | null | undefined): string | null {
  const trimmed = clean(raw);
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed.replace(/\/+$/, "");
}

export function resolveTrustedOrigins(
  appUrl: string,
  rawTrustedOrigins: string,
  nodeEnv: string = process.env.NODE_ENV ?? "development",
): string[] {
  const origins: string[] = [];
  const add = (value: string | null | undefined) => {
    const normalized = normalizeOrigin(value);
    if (normalized && !origins.includes(normalized)) origins.push(normalized);
  };

  add(appUrl);
  if (nodeEnv !== "production") {
    for (const origin of DEFAULT_DEV_ORIGINS) add(origin);
  }
  for (const piece of clean(rawTrustedOrigins).split(/[,\s]+/)) {
    add(piece);
  }
  return origins;
}

export function getGoogleProviderConfig(
  runtimeEnv: NodeJS.ProcessEnv = process.env,
): { clientId: string; clientSecret: string } | null {
  const clientId = clean(readEnvValue(runtimeEnv, "GOOGLE_CLIENT_ID", ""));
  const clientSecret = clean(readEnvValue(runtimeEnv, "GOOGLE_CLIENT_SECRET", ""));
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function isGoogleOAuthEnabled(runtimeEnv: NodeJS.ProcessEnv = process.env): boolean {
  return getGoogleProviderConfig(runtimeEnv) !== null;
}

export function getCookieAttributes(appUrl: string): {
  sameSite: "lax";
  secure: boolean;
  httpOnly: boolean;
  path: string;
} {
  return {
    sameSite: "lax",
    secure: appUrl.trim().startsWith("https://"),
    httpOnly: true,
    path: "/",
  };
}

export interface AuthPublicStatus {
  emailDelivery: MailDeliveryMode;
  emailConfigured: boolean;
  emailDevLog: boolean;
  googleEnabled: boolean;
  passkeyEnabled: boolean;
  passwordResetEnabled: boolean;
  demoMode: boolean;
  demoHint: { email: string; password: string } | null;
}

export function getAuthPublicStatus(runtimeEnv: NodeJS.ProcessEnv = process.env): AuthPublicStatus {
  const mail = getMailStatus(runtimeEnv);
  const demoRaw = readEnvValue(runtimeEnv, "OPENEDEN_DEMO_MODE", "");
  const demoMode = boolValue(demoRaw);
  return {
    emailDelivery: mail.mode,
    emailConfigured: mail.configured,
    emailDevLog: mail.devLog,
    googleEnabled: isGoogleOAuthEnabled(runtimeEnv),
    passkeyEnabled: true,
    passwordResetEnabled: true,
    demoMode,
    demoHint: demoMode
      ? {
          email: clean(readEnvValue(runtimeEnv, "SEED_ADMIN_EMAIL", "admin@openeden.local")) || "admin@openeden.local",
          password:
            clean(readEnvValue(runtimeEnv, "SEED_ADMIN_PASSWORD", "openeden-demo")) || "openeden-demo",
        }
      : null,
  };
}
