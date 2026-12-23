"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input } from "@/components/ui";

export function SetupForm({ token }: { token: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("My GTM Lab");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/setup/bootstrap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, name, email, password, workspaceName }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Setup failed");
      router.push("/onboarding");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed");
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Create admin account</h1>
      <p className="auth-sub">First-run setup locks once complete.</p>
      <form onSubmit={submit} className="auth-form">
        <label className="field"><span>Your name</span><Input required value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span>Email</span><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="field"><span>Password (8+ chars)</span><Input type="password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <label className="field"><span>Workspace name</span><Input required value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} /></label>
        {error ? <div className="auth-error">{error}</div> : null}
        <Button type="submit" disabled={busy}>{busy ? "Creating…" : "Create workspace"}</Button>
      </form>
    </>
  );
}
