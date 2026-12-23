import Link from "next/link";
import { requireActiveContext } from "@/server/auth/helpers";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const ctx = await requireActiveContext();
  return (
    <div className="auth-page">
      <div className="auth-card" style={{ maxWidth: 560 }}>
        <div className="auth-brand">
          <span className="sb-brand-mark">OE</span>
          <span className="sb-brand-name">OpenEden</span>
          <span className="sb-brand-oss">OSS</span>
        </div>
        <h1>Welcome, {ctx.user.name}</h1>
        <p className="auth-sub">
          Onboarding for {ctx.workspace.name} is prepared here. LUK-39 builds the 4-step wizard;
          the seeded demo workspace has onboarding already complete.
        </p>
        <Link href="/discover" className="btn btn-primary">Open Discover</Link>
      </div>
    </div>
  );
}
