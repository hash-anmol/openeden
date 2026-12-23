import { requireActiveContext } from "@/server/auth/helpers";
import { PlaceholderPage } from "@/components/PlaceholderPage";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const ctx = await requireActiveContext();
  const s = ctx.workspace.settings;

  return (
    <PlaceholderPage
      title="Settings"
      description="Schedule, outlier rules, platforms, Apify connection, shared library and account. LUK-43 replaces this with the full settings panels."
      ticket="LUK-43"
      stats={[
        { label: "Daily time", value: s.dailyTime },
        { label: "Max posts / run", value: String(s.maxPostsPerRun) },
        { label: "Budget cap", value: `$${s.budgetCapUsd}` },
        { label: "Demo mode", value: s.demoMode ? "On" : "Off" },
      ]}
    />
  );
}
