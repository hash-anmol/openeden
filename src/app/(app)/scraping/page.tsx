import { requireActiveContext } from "@/server/auth/helpers";
import { getScrapingSnapshot } from "@/server/scraping/snapshot";
import { ScrapingConsole } from "@/components/scraping/ScrapingConsole";

export const dynamic = "force-dynamic";

export default async function ScrapingPage({
  searchParams,
}: {
  searchParams: Promise<{ run?: string | string[] }>;
}) {
  const ctx = await requireActiveContext();
  const sp = await searchParams;
  const runParam = Array.isArray(sp.run) ? sp.run[0] : sp.run;
  const snapshot = await getScrapingSnapshot(ctx.workspace.id, ctx.workspace.name);

  return (
    <ScrapingConsole
      initialSnapshot={snapshot}
      initialRunId={runParam && runParam.trim() ? runParam.trim() : null}
    />
  );
}
