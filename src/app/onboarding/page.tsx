import { redirect } from "next/navigation";
import { requireActiveContext } from "@/server/auth/helpers";
import { getOnboardingBootstrap } from "@/server/onboarding/service";
import { OnboardingWizard } from "@/components/onboarding/OnboardingWizard";

export const dynamic = "force-dynamic";

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ replay?: string | string[] }>;
}) {
  const ctx = await requireActiveContext();
  const sp = await searchParams;
  const replayRaw = Array.isArray(sp.replay) ? sp.replay[0] : sp.replay;
  const replay = replayRaw === "1" || replayRaw === "true";

  if (ctx.workspace.onboardingComplete && !replay) {
    redirect("/discover");
  }

  const bootstrap = await getOnboardingBootstrap(ctx, { replay });
  return <OnboardingWizard initial={bootstrap} replay={replay} />;
}
