import { requireActiveContext } from "@/server/auth/helpers";
import { getDiscoverPageData } from "@/server/discover/query";
import { DiscoverView } from "@/components/discover/DiscoverView";

export const dynamic = "force-dynamic";

export default async function DiscoverPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireActiveContext();
  const resolvedParams = (await searchParams) ?? {};
  const data = await getDiscoverPageData(
    ctx.workspace.id,
    ctx.workspace.settings,
    resolvedParams,
  );
  return <DiscoverView data={data} />;
}
