import { isDemoMode } from "@/lib/env";
import { DEMO_APIFY_TOKEN_PREFIX } from "@/lib/onboarding/constants";
import type { TestApifyResult } from "@/lib/onboarding/types";

export interface TestApifyTokenOptions {
  token: string;
  workspaceDemo?: boolean;
  envDemo?: boolean;
  fetchImpl?: typeof fetch;
}

const APIFY_ME_URL = "https://api.apify.com/v2/users/me";
const LIVE_TIMEOUT_MS = 8000;

export function validateApifyTokenFormat(
  rawToken: string,
  opts?: { demo?: boolean },
): string | null {
  const token = (rawToken || "").trim();
  if (!token) return "Paste an Apify API token first.";
  if (token.length < 6) {
    return "Paste an Apify API token first (demo: any 6+ characters works).";
  }
  if (opts?.demo) return null;
  if (!token.startsWith("apify_api_")) {
    return "Apify token must start with apify_api_.";
  }
  if (token.length < 15) {
    return "Apify token looks too short (expected apify_api_…).";
  }
  return null;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return "Could not reach Apify (request timed out). Check your network and try again.";
    }
    return `Could not reach Apify: ${err.message}`;
  }
  return "Could not reach Apify. Check your network and try again.";
}

/**
 * Test an Apify token without logging or returning it. Demo workspaces and
 * demo-prefixed tokens never touch the network.
 */
export async function testApifyToken(options: TestApifyTokenOptions): Promise<TestApifyResult> {
  const token = (options.token || "").trim();
  const envDemo = options.envDemo ?? isDemoMode();
  const demo = envDemo || Boolean(options.workspaceDemo) || token.startsWith(DEMO_APIFY_TOKEN_PREFIX);
  const mode: TestApifyResult["mode"] = demo ? "demo" : "live";
  const last4 = token.length >= 4 ? token.slice(-4) : token.slice(-4);

  if (!token) {
    return { ok: false, mode, last4: "", error: "Paste an Apify API token first." };
  }
  if (token.length < 6) {
    return {
      ok: false,
      mode,
      last4,
      error: "Paste an Apify API token first (demo: any 6+ characters works).",
    };
  }

  if (demo) {
    return {
      ok: true,
      mode: "demo",
      last4,
      accountLabel: "demo account",
      plan: "Apify Free plan",
    };
  }

  const formatError = validateApifyTokenFormat(token, { demo: false });
  if (formatError) {
    return { ok: false, mode: "live", last4, error: formatError };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(APIFY_ME_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          mode: "live",
          last4,
          error: "Apify rejected the token. Check that it is a valid personal API token.",
        };
      }
      return {
        ok: false,
        mode: "live",
        last4,
        error: `Apify rejected the token (HTTP ${response.status}).`,
      };
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return {
        ok: false,
        mode: "live",
        last4,
        error: "Unexpected response from Apify while verifying the token.",
      };
    }
    const root =
      payload && typeof payload === "object" && "data" in payload
        ? (payload as { data?: unknown }).data
        : payload;
    const record =
      root && typeof root === "object" ? (root as Record<string, unknown>) : {};
    const username =
      typeof record.username === "string" && record.username.trim()
        ? record.username.trim()
        : undefined;
    const planRecord =
      record.plan && typeof record.plan === "object"
        ? (record.plan as Record<string, unknown>)
        : null;
    const plan =
      planRecord && typeof planRecord.name === "string" && planRecord.name.trim()
        ? planRecord.name.trim()
        : undefined;
    return {
      ok: true,
      mode: "live",
      last4,
      accountLabel: username ?? "Apify account",
      plan: plan ? (plan.toLowerCase().includes("plan") ? plan : `${plan} plan`) : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      mode: "live",
      last4,
      error: errorMessage(err),
    };
  }
}
