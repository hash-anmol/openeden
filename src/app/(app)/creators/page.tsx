import { CreatorsDirectory } from "@/components/creators/CreatorsDirectory";
import { requireActiveContext } from "@/server/auth/helpers";
import { isDemoMode } from "@/lib/env";
import { getCreatorsDirectoryData } from "@/server/creators/service";

export const dynamic = "force-dynamic";

export default async function CreatorsPage() {
  const ctx = await requireActiveContext();
  const settings = ctx.workspace.settings;
  const data = await getCreatorsDirectoryData(ctx.workspace.id, {
    outlierRules: settings.outlierRules,
    creatorTypes: settings.creatorTypes,
    defaultIncludeReplies: settings.defaultIncludeReplies,
    defaultIncludeReposts: settings.defaultIncludeReposts,
    demoMode: Boolean(settings.demoMode) || isDemoMode(),
  });
  return <CreatorsDirectory {...data} />;
}
