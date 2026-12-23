import Link from "next/link";
import { CreatorIcon } from "@/components/creators/icons";
import { CreatorProfile } from "@/components/creators/CreatorProfile";
import { requireActiveContext } from "@/server/auth/helpers";
import { getCreatorProfile } from "@/server/creators/service";

export const dynamic = "force-dynamic";

export default async function CreatorProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ handle: string }>;
  searchParams: Promise<{ added?: string | string[] }>;
}) {
  const ctx = await requireActiveContext();
  const { handle } = await params;
  const sp = await searchParams;
  const settings = ctx.workspace.settings;
  const profile = await getCreatorProfile(handle, ctx.workspace.id, {
    outlierRules: settings.outlierRules,
    creatorTypes: settings.creatorTypes,
    defaultIncludeReplies: settings.defaultIncludeReplies,
    defaultIncludeReposts: settings.defaultIncludeReposts,
  });

  if (!profile) {
    let decoded = handle;
    try {
      decoded = decodeURIComponent(handle);
    } catch {
      decoded = handle;
    }
    return (
      <main className="page" id="page-creator-not-found">
        <Link href="/creators" className="back-link" id="back-creators">
          <CreatorIcon name="arrowLeft" size={15} /> All creators
        </Link>
        <div className="empty-state">
          <CreatorIcon name="users" size={30} />
          <h3>Creator not found</h3>
          <p>
            No creator matches @{decoded.replace(/^@+/, "")} in this workspace.{" "}
            <Link href="/creators">Browse creators</Link>
          </p>
        </div>
      </main>
    );
  }

  const added = typeof sp.added === "string" ? sp.added : null;
  const initialToast = added
    ? `@${profile.creator.handle} added · first scrape pending`
    : null;
  const breakoutX = settings.outlierRules?.breakoutX ?? 5;

  return (
    <CreatorProfile profile={profile} breakoutX={breakoutX} initialToast={initialToast} />
  );
}
