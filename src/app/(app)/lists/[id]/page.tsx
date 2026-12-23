import Link from "next/link";
import { requireActiveContext } from "@/server/auth/helpers";
import { getListDetail, listCreatorOptions } from "@/server/lists/service";
import { ListDetailScreen } from "@/components/lists/ListDetailScreen";
import { LIcon } from "@/components/lists/icons";

export const dynamic = "force-dynamic";

export default async function ListDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const ctx = await requireActiveContext();
  const list = await getListDetail(ctx.workspace.id, id);

  if (!list) {
    return (
      <div>
        <Link
          href="/lists"
          className="back-link"
          style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none" }}
        >
          <LIcon name="arrowLeft" size={15} /> All lists
        </Link>
        <div className="empty-state">
          <h3>List not found</h3>
          <p>This list does not exist in your workspace, or it was deleted.</p>
          <div style={{ marginTop: 14 }}>
            <Link href="/lists" className="btn" style={{ textDecoration: "none" }}>
              Back to Lists
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const allCreators = list.kind === "creators" ? await listCreatorOptions() : [];
  return <ListDetailScreen list={list} allCreators={allCreators} />;
}
