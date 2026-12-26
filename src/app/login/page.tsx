import { describeAuthError, getAuthPublicStatus } from "@/server/auth/public-config";
import { Icon } from "@/components/ui";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[]; error_description?: string | string[] }>;
}) {
  const params = await searchParams;
  const errorCode = firstParam(params.error);
  const errorDescription = firstParam(params.error_description);
  const status = getAuthPublicStatus();
  const initialError = describeAuthError(errorCode, errorDescription);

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
        <h1>Sign in</h1>
        <p className="auth-sub">
          Passwordless email link/code, passkey, or password — self-hosted creator discovery.
        </p>
        <LoginForm status={status} initialError={initialError} />
      </div>
    </div>
  );
}
