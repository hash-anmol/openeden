"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Icon, Input } from "@/components/ui";
import { describeAuthError } from "@/lib/auth-errors";
import { signInWithGoogleRequest, signInWithPasskeyRequest } from "@/lib/auth-client";
import type { AuthPublicStatus } from "@/server/auth/public-config";

type BusyAction = "email" | "otp" | "password" | "passkey" | "google" | null;

function passkeyErrorMessage(code: string | undefined, message: string | undefined): string {
  switch ((code ?? "").toUpperCase()) {
    case "AUTH_CANCELLED":
    case "REGISTRATION_CANCELLED":
      return "Passkey sign-in was cancelled.";
    case "PASSKEY_NOT_FOUND":
      return "No passkey is registered for this device. Sign in with email first, then add a passkey in Settings → Account.";
    default:
      return message?.trim() || "Passkey sign-in failed. Try email sign-in instead.";
  }
}

export function LoginForm({
  status,
  initialError,
}: {
  status: AuthPublicStatus;
  initialError: string | null;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [sentEmail, setSentEmail] = useState<string | null>(null);
  const [showPasswordLogin, setShowPasswordLogin] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyAction>(null);

  const normalizedEmail = email.trim().toLowerCase();

  async function requestSignInLink(targetEmail: string) {
    setError(null);
    setNotice(null);
    if (!targetEmail) {
      setError("Enter a valid email address.");
      return;
    }
    setBusy("email");
    try {
      const res = await fetch("/api/auth/passwordless", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        code?: string;
        delivery?: string;
        devLog?: boolean;
      };
      if (!res.ok || !body.ok) {
        setError(describeAuthError(body.code, body.error) ?? "Could not send the sign-in email.");
        return;
      }
      setSentEmail(targetEmail);
      setOtp("");
      if (body.devLog) {
        setNotice(
          "Development mail mode: the sign-in link and 6-digit code were printed to the server console instead of being emailed.",
        );
      } else {
        setNotice("Check your inbox for a sign-in link and 6-digit code.");
      }
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function handleEmailSubmit(event: React.FormEvent) {
    event.preventDefault();
    await requestSignInLink(normalizedEmail);
  }

  async function handleVerifyOtp(event: React.FormEvent) {
    event.preventDefault();
    if (!sentEmail) return;
    const code = otp.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code from your email.");
      return;
    }
    setBusy("otp");
    setError(null);
    try {
      const res = await fetch("/api/auth/sign-in/email-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: sentEmail, otp: code }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setError(describeAuthError(body.code, body.message ?? body.error));
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Could not reach the server to verify the code.");
    } finally {
      setBusy(null);
    }
  }

  async function handlePasswordSignIn(event: React.FormEvent) {
    event.preventDefault();
    if (!normalizedEmail) {
      setError("Enter your email address above first.");
      return;
    }
    setBusy("password");
    setError(null);
    try {
      const res = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail, password }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        message?: string;
      };
      if (!res.ok) {
        setError(describeAuthError(body.code, body.message) ?? "Invalid email or password.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Could not reach the server to sign in.");
    } finally {
      setBusy(null);
    }
  }

  async function handlePasskeySignIn() {
    setError(null);
    setNotice(null);
    if (typeof window !== "undefined" && !("PublicKeyCredential" in window)) {
      setError("This browser doesn't support passkeys. Use email sign-in instead.");
      return;
    }
    setBusy("passkey");
    try {
      const result = await signInWithPasskeyRequest();
      if (result.error) {
        const info = result.error as { code?: string; message?: string };
        setError(passkeyErrorMessage(info.code, info.message));
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Passkey sign-in failed. Try email sign-in instead.");
    } finally {
      setBusy(null);
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setNotice(null);
    setBusy("google");
    try {
      const result = await signInWithGoogleRequest();
      if (!result.ok) {
        setError(describeAuthError(undefined, result.message));
        setBusy(null);
      }
    } catch {
      setError("Could not reach the server for Google sign-in.");
      setBusy(null);
    }
  }

  function fillDemoCredentials() {
    if (!status.demoHint) return;
    setEmail(status.demoHint.email);
    setPassword(status.demoHint.password);
    setShowPasswordLogin(true);
    setError(null);
  }

  return (
    <>
      {error ? (
        <div className="auth-error" role="alert">
          {error}
        </div>
      ) : null}
      {sentEmail ? (
        <div className="auth-form-wrap">
          <h2 className="auth-step-title">Check your email</h2>
          <p className="auth-sub">
            We sent a sign-in link and 6-digit code to <b>{sentEmail}</b>. Click the link or enter
            the code below.
          </p>
          {notice ? (
            <div className="auth-notice info" role="status">
              {notice}
            </div>
          ) : null}
          <form onSubmit={(event) => void handleVerifyOtp(event)} className="auth-form">
            <label className="field">
              <span>6-digit code</span>
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                placeholder="123456"
                required
                value={otp}
                onChange={(event) => {
                  setOtp(event.target.value.replace(/[^0-9]/g, "").slice(0, 6));
                  setError(null);
                }}
              />
            </label>
            <Button type="submit" disabled={busy !== null}>
              {busy === "otp" ? "Verifying…" : "Verify code & sign in"}
            </Button>
          </form>
          <div className="auth-links">
            <button
              type="button"
              className="auth-link-btn"
              disabled={busy !== null}
              onClick={() => void requestSignInLink(sentEmail)}
            >
              {busy === "email" ? "Sending…" : "Send a new link / code"}
            </button>
            <button
              type="button"
              className="auth-link-btn"
              onClick={() => {
                setSentEmail(null);
                setOtp("");
                setError(null);
                setNotice(null);
              }}
            >
              Use a different email
            </button>
          </div>
        </div>
      ) : (
        <div className="auth-form-wrap">
          {status.emailDelivery === "unconfigured" ? (
            <div className="auth-notice warn" role="status">
              Email delivery isn&apos;t configured on this server yet. Set{" "}
              <code>RESEND_API_KEY</code> + <code>AUTH_EMAIL_FROM</code> or <code>SMTP_HOST</code> +{" "}
              <code>AUTH_EMAIL_FROM</code> to enable email links and codes.
            </div>
          ) : null}
          {status.emailDelivery === "dev-log" ? (
            <div className="auth-notice info" role="status">
              Development mail mode: sign-in links and codes are printed to the server console
              instead of being emailed.
            </div>
          ) : null}
          <form onSubmit={(event) => void handleEmailSubmit(event)} className="auth-form">
            <label className="field">
              <span>Email</span>
              <Input
                type="email"
                required
                autoComplete="email"
                autoFocus
                placeholder="you@example.com"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setError(null);
                }}
              />
            </label>
            <Button type="submit" disabled={busy !== null}>
              {busy === "email" ? "Sending…" : "Send sign-in link / code"}
            </Button>
          </form>

          <div className="auth-or" aria-hidden="true">
            <span>or</span>
          </div>

          <Button
            type="button"
            variant="secondary"
            className="auth-wide-btn"
            onClick={() => void handlePasskeySignIn()}
            disabled={busy !== null}
          >
            <Icon name="key" size={15} />
            {busy === "passkey" ? "Waiting for passkey…" : "Sign in with Passkey"}
          </Button>

          {status.googleEnabled ? (
            <Button
              type="button"
              variant="secondary"
              className="auth-wide-btn"
              onClick={() => void handleGoogleSignIn()}
              disabled={busy !== null}
            >
              {busy === "google" ? "Redirecting to Google…" : "Continue with Google"}
            </Button>
          ) : null}

          <div className="auth-divider" />

          <button
            type="button"
            className="auth-toggle"
            aria-expanded={showPasswordLogin}
            onClick={() => {
              setShowPasswordLogin((current) => !current);
              setError(null);
            }}
          >
            <Icon name="chevronDown" size={14} />
            {showPasswordLogin
              ? "Hide email & password sign-in"
              : "Sign in with email & password instead"}
          </button>

          {showPasswordLogin ? (
            <form
              onSubmit={(event) => void handlePasswordSignIn(event)}
              className="auth-form auth-password-form"
            >
              <label className="field">
                <span>Password</span>
                <Input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setError(null);
                  }}
                />
              </label>
              <Button type="submit" variant="secondary" disabled={busy !== null}>
                {busy === "password" ? "Signing in…" : "Sign in with password"}
              </Button>
              <div className="auth-links">
                <Link href="/forgot-password">Forgot password?</Link>
              </div>
            </form>
          ) : null}

          {status.demoHint ? (
            <div className="auth-demo-hint">
              <div>
                <b>Demo mode</b> · Seeded account: <code>{status.demoHint.email}</code> /{" "}
                <code>{status.demoHint.password}</code>
              </div>
              <button type="button" className="auth-link-btn" onClick={fillDemoCredentials}>
                Fill demo login
              </button>
            </div>
          ) : null}
        </div>
      )}
    </>
  );
}
