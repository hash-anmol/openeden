import Link from "next/link";
import { Icon } from "@/components/ui";
import { getPasswordResetTokenState } from "@/server/auth/password-reset";
import { ResetPasswordForm } from "./ResetPasswordForm";

export const dynamic = "force-dynamic";

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[]; error?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = firstParam(params.token)?.trim() ?? "";
  let state: "valid" | "expired" | "invalid" = "invalid";
  if (token) {
    try {
      state = await getPasswordResetTokenState(token);
    } catch {
      state = "invalid";
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="sb-brand-mark">
            <Icon name="sparkle" size={16} />
          </span>
          <span className="sb-brand-name">OpenEden</span>
          <span className="sb-brand-oss">OSS</span>
        </div>
        {state === "valid" ? (
          <>
            <h1>Choose a new password</h1>
            <p className="auth-sub">Enter and confirm your new password to regain access.</p>
            <ResetPasswordForm token={token} />
          </>
        ) : state === "expired" ? (
          <>
            <h1>Reset link expired</h1>
            <p className="auth-sub">
              This password reset link has expired. Request a new one to continue.
            </p>
            <Link href="/forgot-password" className="btn btn-primary auth-wide-btn">
              Request a new reset link
            </Link>
            <div className="auth-links">
              <Link href="/login">Back to sign in</Link>
            </div>
          </>
        ) : (
          <>
            <h1>Invalid reset link</h1>
            <p className="auth-sub">
              This password reset link is invalid or has already been used. Request a new one.
            </p>
            <Link href="/forgot-password" className="btn btn-primary auth-wide-btn">
              Request a new reset link
            </Link>
            <div className="auth-links">
              <Link href="/login">Back to sign in</Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
