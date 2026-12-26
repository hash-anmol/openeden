import { NextResponse } from "next/server";
import { getActiveContext } from "@/server/auth/helpers";
import {
  createCreatorForWorkspace,
  CreatorServiceError,
  findDuplicateCreator,
} from "@/server/creators/service";
import {
  creatorErrorResponse,
  parseJsonBody,
  unauthorizedResponse,
  zodErrorResponse,
} from "@/server/creators/http";
import { bulkImportSchema } from "@/server/creators/validation";
import {
  BULK_STATUS_LABELS,
  parseBulkCreatorInput,
  type BulkLineResult,
} from "@/lib/creators/bulk-parse";
import { addListItem, listWorkspaceListsForApi } from "@/server/lists/service";
import { replaceCreatorTags } from "@/server/tags/service";

export const dynamic = "force-dynamic";

interface BulkRowResult extends BulkLineResult {
  outcome: "created" | "skipped" | "failed" | "ready";
  result: "created" | "skipped" | "failed" | "ready";
  creatorId?: string;
  warning?: string | null;
}

function flagEnabled(value: string | null | undefined): boolean {
  if (!value) return false;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function buildCounts(rows: BulkRowResult[]) {
  const created = rows.filter((row) => row.outcome === "created").length;
  const skipped = rows.filter((row) => row.outcome === "skipped").length;
  const failed = rows.filter((row) => row.outcome === "failed").length;
  const ready = rows.filter((row) => row.status === "ready").length;
  const alreadyTracked = rows.filter((row) => row.status === "already-tracked").length;
  const duplicate = rows.filter((row) => row.status === "duplicate").length;
  const invalid = rows.filter((row) => row.status === "invalid").length;
  return {
    total: rows.length,
    created,
    skipped,
    failed,
    ready,
    alreadyTracked,
    duplicate,
    invalid,
  };
}

export async function POST(request: Request) {
  const ctx = await getActiveContext();
  if (!ctx) return unauthorizedResponse();

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = bulkImportSchema.safeParse(body.data);
  if (!parsed.success) return zodErrorResponse(parsed.error);

  const url = new URL(request.url);
  const dryRun =
    parsed.data.dryRun === true ||
    flagEnabled(url.searchParams.get("dryRun") ?? url.searchParams.get("dry_run"));
  const listInput = parsed.data.lines ?? parsed.data.urls;
  const rawText =
    parsed.data.text ??
    parsed.data.input ??
    parsed.data.raw ??
    (Array.isArray(listInput) ? listInput.join("\n") : typeof listInput === "string" ? listInput : "");
  const defaultPlatform = parsed.data.defaultPlatform ?? parsed.data.platform ?? "x";
  const targetListId = parsed.data.listId ?? parsed.data.list ?? null;
  const tagInput = {
    tagIds: parsed.data.tagIds,
    tagNames: parsed.data.tagNames,
    tags: parsed.data.tags,
  };
  const hasTags = Boolean(
    (parsed.data.tagIds && parsed.data.tagIds.length > 0) ||
      (parsed.data.tagNames && parsed.data.tagNames.length > 0) ||
      (parsed.data.tags && parsed.data.tags.length > 0),
  );

  try {
    if (targetListId) {
      const workspaceLists = await listWorkspaceListsForApi(ctx.workspace.id);
      const targetList = workspaceLists.find((list) => list.id === targetListId);
      if (!targetList) {
        return NextResponse.json({ error: "List not found." }, { status: 400 });
      }
      if (targetList.kind !== "creators") {
        return NextResponse.json(
          { error: "Bulk import can only add creators to a creators list." },
          { status: 400 },
        );
      }
    }

    const base = parseBulkCreatorInput(rawText, { defaultPlatform });
    if (base.tooMany || base.total === 0) {
      return NextResponse.json(
        { error: base.error ?? "Paste between 1 and 50 creator lines." },
        { status: 400 },
      );
    }

    const checkedRows: BulkLineResult[] = [];
    for (const row of base.rows) {
      if (
        row.status === "ready" &&
        row.platform &&
        row.handle
      ) {
        const existing = await findDuplicateCreator(row.platform, row.handle);
        if (existing) {
          checkedRows.push({
            ...row,
            status: "already-tracked",
            statusLabel: BULK_STATUS_LABELS["already-tracked"],
            error: `@${row.handle} is already tracked on ${row.platformLabel}.`,
          });
          continue;
        }
      }
      checkedRows.push(row);
    }

    if (dryRun) {
      const rows: BulkRowResult[] = checkedRows.map((row) => {
        const outcome =
          row.status === "ready"
            ? "ready"
            : row.status === "invalid"
              ? "failed"
              : "skipped";
        return { ...row, outcome, result: outcome };
      });
      const counts = buildCounts(rows);
      // A dry run previews ready rows as ready, not created.
      return NextResponse.json({
        ok: true,
        dryRun: true,
        rows,
        entries: rows,
        results: rows,
        counts: {
          ...counts,
          created: 0,
          skipped: counts.alreadyTracked + counts.duplicate,
          failed: counts.invalid,
          ready: counts.ready,
        },
        readyCount: counts.ready,
        alreadyTrackedCount: counts.alreadyTracked,
        duplicateCount: counts.duplicate,
        invalidCount: counts.invalid,
        total: rows.length,
      });
    }

    const rows: BulkRowResult[] = [];
    for (const row of checkedRows) {
      if (row.status === "invalid") {
        rows.push({ ...row, outcome: "failed", result: "failed" });
        continue;
      }
      if (row.status === "already-tracked" || row.status === "duplicate") {
        rows.push({ ...row, outcome: "skipped", result: "skipped" });
        continue;
      }
      if (!row.platform || !row.handle) {
        rows.push({
          ...row,
          status: "invalid",
          statusLabel: BULK_STATUS_LABELS.invalid,
          error: "Could not determine a creator handle.",
          outcome: "failed",
          result: "failed",
        });
        continue;
      }

      try {
        const created = await createCreatorForWorkspace({
          workspaceId: ctx.workspace.id,
          platform: row.platform,
          handle: row.handle,
          profileUrl: row.profileUrl ?? undefined,
          type: "",
          track: parsed.data.track ?? true,
          includeReplies: parsed.data.includeReplies,
          includeReposts: parsed.data.includeReposts,
          creatorTypes: ctx.workspace.settings.creatorTypes,
          defaultIncludeReplies: ctx.workspace.settings.defaultIncludeReplies,
          defaultIncludeReposts: ctx.workspace.settings.defaultIncludeReposts,
          autoScrape: parsed.data.autoScrape ?? false,
          syncMetadata: parsed.data.syncMetadata ?? false,
          requestedBy: ctx.user.id,
        });
        let warning: string | null = null;
        if (hasTags) {
          try {
            await replaceCreatorTags(ctx.workspace.id, created.creator.handle, tagInput);
          } catch (tagError) {
            warning =
              tagError instanceof Error
                ? `Creator added, but tags failed: ${tagError.message}`
                : "Creator added, but tags failed.";
          }
        }
        if (targetListId) {
          try {
            await addListItem(ctx.workspace.id, targetListId, {
              creatorId: created.creator.id,
            });
          } catch (listError) {
            const listMessage =
              listError instanceof Error ? listError.message : "Could not add to list.";
            warning = warning ? `${warning} ${listMessage}` : listMessage;
          }
        }
        rows.push({
          ...row,
          status: "ready",
          statusLabel: BULK_STATUS_LABELS.ready,
          error: null,
          outcome: "created",
          result: "created",
          creatorId: created.creator.id,
          warning,
        });
      } catch (error) {
        if (error instanceof CreatorServiceError && error.code === "DUPLICATE") {
          rows.push({
            ...row,
            status: "already-tracked",
            statusLabel: BULK_STATUS_LABELS["already-tracked"],
            error: error.message,
            outcome: "skipped",
            result: "skipped",
          });
          continue;
        }
        const message =
          error instanceof CreatorServiceError || error instanceof Error
            ? error.message
            : "Could not add creator.";
        rows.push({
          ...row,
          status: "invalid",
          statusLabel: BULK_STATUS_LABELS.invalid,
          error: message,
          outcome: "failed",
          result: "failed",
        });
      }
    }

    const counts = buildCounts(rows);
    return NextResponse.json({
      ok: true,
      dryRun: false,
      rows,
      entries: rows,
      results: rows,
      counts,
      summary: counts,
      created: counts.created,
      skipped: counts.skipped,
      failed: counts.failed,
      createdCount: counts.created,
      skippedCount: counts.skipped,
      failedCount: counts.failed,
      total: rows.length,
    });
  } catch (error) {
    return creatorErrorResponse(error);
  }
}
