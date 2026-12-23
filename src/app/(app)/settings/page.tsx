import { requireActiveContext } from "@/server/auth/helpers";
import { getSettingsSnapshot } from "@/server/settings/service";
import { SettingsView } from "@/components/settings/SettingsView";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const ctx = await requireActiveContext();
  const snapshot = await getSettingsSnapshot({
    workspaceId: ctx.workspace.id,
    workspaceName: ctx.workspace.name,
    workspaceSlug: ctx.workspace.slug,
    onboardingComplete: ctx.workspace.onboardingComplete,
    user: { name: ctx.user.name, email: ctx.user.email, role: ctx.user.role },
  });
  return <SettingsView initialSnapshot={snapshot} />;
}
