import { redirect } from "next/navigation";
import { getSetupState } from "@/server/setup";
import { getActiveContext } from "@/server/auth/helpers";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const ctx = await getActiveContext();
  if (!ctx) {
    const { locked } = await getSetupState();
    if (!locked) redirect("/setup");
    redirect("/login");
  }
  if (!ctx.workspace.onboardingComplete) redirect("/onboarding");
  redirect("/discover");
}
