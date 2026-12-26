"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Input } from "@/components/ui";
import type { MailDeliveryMode } from "@/server/auth/email";

export function ForgotPasswordForm({
  mailDelivery,
  devLog,
}: {
  mailDelivery: MailDeliveryMode;
  devLog: boolean;
}) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unconfigured = mailDelivery === "unconfigured";

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (unconfigured) {
      setError(
        "Password reset email isn't configured on this server yet. Set RESEND_API_KEY + AUTH_EMAIL_FROM or SMTP_HOST + AUTH_EMAIL_FROM.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/request-password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase(), redirectTo: "/reset-password" }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
        setError(
          body.code === "EMAIL_NOT_CONFIGURED"
            ? "Password reset email isn't configured on this server yet."
            : body.message?.trim() || "Could not send the reset email right now. Try again shortly.",
        );
        return;
      }
      setSent(true);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="auth-form-wrap">
        <h2 className="auth-step-title">Check your email</h2>
        <p className="auth-sub">
          If an account exists for <b>{email.trim().toLowerCase()}</b>, we sent a password reset
          link. It expires in 1 hour and can only be used once.
        </p>
        {devLog ? (
          <div className="auth-notice info" role="status">
            Development mail mode: the reset link was printed to the server console instead of
            being emailed.
          </div>
        ) : null}
        <div className="auth-links">
          <button
            type="button"
            className="auth-link-btn"
            onClick={() => {
              setSent(false);
              setError(null);
            }}
          >
            Use a different email
          </button>
          <Link href="/login">Back to sign in</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-form-wrap">
      {unconfigured ? (
        <div className="auth-notice warn" role="status">
          Password reset email isn&apos;t configured on this server yet. Set{" "}
          <code>RESEND_API_KEY</code> + <code>AUTH_EMAIL_FROM</code> or <code>SMTP_HOST</code> +{" "}
          <code>AUTH_EMAIL_FROM</code> to enable reset emails.
        </div>
      ) : null}
      {devLog ? (
        <div className="auth-notice info" role="status">
          Development mail mode: reset links are printed to the server console instead of being
          emailed.
        </div>
      ) : null}
      <form onSubmit={(event) => void handleSubmit(event)} className="auth-form">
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
        {error ? (
          <div className="auth-error" role="alert">
            {error}
          </div>
        ) : null}
        <Button type="submit" disabled={busy || unconfigured}>
          {busy ? "Sending…" : "Send reset link"}
        </Button>
      </form>
      <div className="auth-links">
        <Link href="/login">Back to sign in</Link>
      </div>
    </div>
  );
}
