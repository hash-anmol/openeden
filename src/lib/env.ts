import { z } from "zod";

try {
  if (typeof process.loadEnvFile === "function") process.loadEnvFile(".env");
} catch {
  // .env is optional (Docker/production injects env vars directly)
}

const envSchema = z.object({
  DATABASE_URL: z.string().default("postgres://openeden:openeden@localhost:5432/openeden"),
  OPENEDEN_MASTER_KEY: z.string().default("local-dev-only-master-key-change-me"),
  BETTER_AUTH_SECRET: z.string().default("local-dev-only-better-auth-secret-change-me"),
  SETUP_TOKEN: z.string().default("local-dev-setup-token"),
  APP_URL: z.string().default("http://localhost:3000"),
  AUTH_TRUSTED_ORIGINS: z.string().optional().default(""),
  OPENEDEN_INSTANCE_ID: z.string().default("oe-local-demo"),
  LIBRARY_BASE_URL: z.string().optional().default(""),
  LIBRARY_REGISTER_TOKEN: z.string().optional().default(""),
  LIBRARY_OPEN_REGISTRATION: z.string().optional().default(""),
  ALLOW_OPEN_SIGNUP: z.string().optional().default(""),
  AUTH_EMAIL_FROM: z.string().optional().default(""),
  RESEND_API_KEY: z.string().optional().default(""),
  SMTP_HOST: z.string().optional().default(""),
  SMTP_PORT: z.string().optional().default("587"),
  SMTP_USER: z.string().optional().default(""),
  SMTP_PASS: z.string().optional().default(""),
  OPENEDEN_DEV_MAIL_LOG: z.string().optional().default(""),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  OPENEDEN_DEMO_MODE: z.string().optional().default("1"),
  SEED_DEMO: z.string().optional().default("0"),
  SEED_ADMIN_EMAIL: z.string().optional().default("admin@openeden.local"),
  SEED_ADMIN_PASSWORD: z.string().optional().default("openeden-demo"),
});

export const env = envSchema.parse(process.env);

export const isDemoMode = () =>
  env.OPENEDEN_DEMO_MODE === "1" || env.OPENEDEN_DEMO_MODE === "true";
