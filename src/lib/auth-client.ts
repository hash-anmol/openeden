import { createAuthClient } from "better-auth/client";
import { passkeyClient } from "@better-auth/passkey/client";

function createPasskeyAuthClient() {
  return createAuthClient({
    basePath: "/api/auth",
    plugins: [passkeyClient()],
  });
}

let cached: ReturnType<typeof createPasskeyAuthClient> | null = null;

export function getPasskeyAuthClient() {
  if (!cached) cached = createPasskeyAuthClient();
  return cached;
}

export async function signInWithPasskeyRequest() {
  const client = getPasskeyAuthClient();
  return client.signIn.passkey();
}

export async function addPasskeyRequest(name?: string) {
  const client = getPasskeyAuthClient();
  return client.passkey.addPasskey({ name });
}

export async function signInWithGoogleRequest() {
  const response = await fetch("/api/auth/sign-in/social", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "google",
      callbackURL: "/",
      errorCallbackURL: "/login",
    }),
  });
  const data = (await response.json().catch(() => ({}))) as {
    url?: string;
    redirect?: boolean;
    message?: string;
    code?: string;
  };
  if (!response.ok || !data.url) {
    return { ok: false as const, message: data.message ?? "Google sign-in is not available." };
  }
  window.location.href = data.url;
  return { ok: true as const };
}
