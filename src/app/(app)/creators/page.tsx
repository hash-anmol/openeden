import { CreatorsDirectory } from "@/components/creators/CreatorsDirectory";
import { requireActiveContext } from "@/server/auth/helpers";
import { isDemoMode } from "@/lib/env";
import { getCreatorsDirectoryData } from "@/server/creators/service";
import { normalizeTagMatchMode, parseTagFilterTokens } from "@/lib/tags";

export const dynamic = "force-dynamic";

export default async function CreatorsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireActiveContext();
  const settings = ctx.workspace.settings;
  const sp = (await searchParams) ?? {};
  const data = await getCreatorsDirectoryData(ctx.workspace.id, {
    outlierRules: settings.outlierRules,
    creatorTypes: settings.creatorTypes,
    defaultIncludeReplies: settings.defaultIncludeReplies,
    defaultIncludeReposts: settings.defaultIncludeReposts,
    demoMode: Boolean(settings.demoMode) || isDemoMode(),
  });
  const initialTagFilters = {
    tags: parseTagFilterTokens(sp.tags),
    tagMode: normalizeTagMatchMode(
      typeof sp.tagMode === "string" ? sp.tagMode : Array.isArray(sp.tagMode) ? sp.tagMode[0] : undefined,
    ),
  };
  return <CreatorsDirectory {...data} initialTagFilters={initialTagFilters} />;
}
