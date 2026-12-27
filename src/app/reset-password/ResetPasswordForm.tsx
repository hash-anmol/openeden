"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Input } from "@/components/ui";

type TerminalState = "expired" | "invalid" | null;

export function ResetPasswordForm({ token }: { token: string }) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [terminal, setTerminal] = useState<TerminalState>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function fetchTokenState(): Promise<"valid" | "expired" | "invalid" | null> {
    try {
      const res = await fetch(
        `/api/auth/reset-password-status?token=${encodeURIComponent(token)}`,
        { cache: "no-store" },
      );
      if (!res.ok) return null;
      const body = (await res.json().catch(() => ({}))) as { state?: string };
      if (body.state === "expired" || body.state === "invalid" || body.state === "valid") {
        return body.state;
      }
      return null;
    } catch {
      return null;
    }
  }

  async function classifyInvalidToken() {
    const state = await fetchTokenState();
    setTerminal(state === "expired" ? "expired" : "invalid");
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const precheck = await fetchTokenState();
      if (precheck === "expired" || precheck === "invalid") {
        setTerminal(precheck);
        return;
      }
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword }),
      });
      const body = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
      if (!res.ok) {
        const code = (body.code ?? "").toUpperCase();
        if (code === "INVALID_TOKEN" || /invalid token/i.test(body.message ?? "")) {
          await classifyInvalidToken();
          return;
        }
        setError(body.message?.trim() || "Could not update the password. Try again.");
        return;
      }
      setDone(true);
    } catch {
      setError("Could not reach the server to reset the password.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="auth-form-wrap">
        <h2 className="auth-step-title">Password updated</h2>
        <p className="auth-sub">
          Your password has been changed. You can now sign in with your new password.
        </p>
        <Link href="/login" className="btn btn-primary auth-wide-btn">
          Back to sign in
        </Link>
      </div>
    );
  }

  if (terminal === "expired") {
    return (
      <div className="auth-form-wrap">
        <h2 className="auth-step-title">Reset link expired</h2>
        <p className="auth-sub">
          This password reset link has expired. Request a new one to continue.
        </p>
        <Link href="/forgot-password" className="btn btn-primary auth-wide-btn">
          Request a new reset link
        </Link>
        <div className="auth-links">
          <Link href="/login">Back to sign in</Link>
        </div>
      </div>
    );
  }

  if (terminal === "invalid") {
    return (
      <div className="auth-form-wrap">
        <h2 className="auth-step-title">Invalid reset link</h2>
        <p className="auth-sub">
          This password reset link is invalid or has already been used. Request a new one.
        </p>
        <Link href="/forgot-password" className="btn btn-primary auth-wide-btn">
          Request a new reset link
        </Link>
        <div className="auth-links">
          <Link href="/login">Back to sign in</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-form-wrap">
      <form onSubmit={(event) => void handleSubmit(event)} className="auth-form">
        <label className="field">
          <span>New password (8+ characters)</span>
          <Input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            autoFocus
            value={newPassword}
            onChange={(event) => {
              setNewPassword(event.target.value);
              setError(null);
            }}
          />
        </label>
        <label className="field">
          <span>Confirm new password</span>
          <Input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => {
              setConfirmPassword(event.target.value);
              setError(null);
            }}
          />
        </label>
        {error ? (
          <div className="auth-error" role="alert">
            {error}
          </div>
        ) : null}
        <Button type="submit" disabled={busy}>
          {busy ? "Updating…" : "Update password"}
        </Button>
      </form>
      <div className="auth-links">
        <Link href="/login">Back to sign in</Link>
      </div>
    </div>
  );
}
