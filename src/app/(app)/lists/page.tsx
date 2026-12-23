import { requireActiveContext } from "@/server/auth/helpers";
import { listWorkspaceLists } from "@/server/lists/service";
import { ListsScreen } from "@/components/lists/ListsScreen";

export const dynamic = "force-dynamic";

export default async function ListsPage() {
  const ctx = await requireActiveContext();
  const lists = await listWorkspaceLists(ctx.workspace.id);
  return <ListsScreen initialLists={lists} />;
}
