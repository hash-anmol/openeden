import { Icon } from "@/components/ui";
import { getAuthPublicStatus } from "@/server/auth/public-config";
import { ForgotPasswordForm } from "./ForgotPasswordForm";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage() {
  const status = getAuthPublicStatus();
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
        <h1>Reset password</h1>
        <p className="auth-sub">
          Enter your account email and we&apos;ll send a secure link to choose a new password.
        </p>
        <ForgotPasswordForm
          mailDelivery={status.emailDelivery}
          devLog={status.emailDevLog}
        />
      </div>
    </div>
  );
}
