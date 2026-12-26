import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { getSetupState, validateSetupToken } from "@/server/setup";
import { SetupForm } from "./SetupForm";

export const dynamic = "force-dynamic";

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  const { locked } = await getSetupState();
  const validToken = validateSetupToken(token);

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="sb-brand-mark"><BrandMark size={16} /></span>
          <span className="sb-brand-name">OpenEden</span>
          <span className="sb-brand-oss">OSS</span>
        </div>
        {locked ? (
          <>
            <h1>Setup is locked</h1>
            <p className="auth-sub">This instance already has an admin account.</p>
            <Link href="/login" className="btn btn-primary">Go to sign in</Link>
          </>
        ) : validToken ? (
          <SetupForm token={token!} />
        ) : (
          <>
            <h1>First-run setup</h1>
            <p className="auth-sub">Open <code>SETUP_TOKEN</code> from your server&apos;s <code>.env</code> in the URL: <code>/setup?token=…</code></p>
            <Link href="/login" className="btn btn-secondary">Go to sign in</Link>
          </>
        )}
      </div>
    </div>
  );
}
