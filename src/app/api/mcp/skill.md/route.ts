import { buildSkillMarkdown } from "@/server/mcp/tools";

export const dynamic = "force-static";

export async function GET() {
  return new Response(buildSkillMarkdown(), {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": 'inline; filename="SKILL.md"',
      "Cache-Control": "no-store",
    },
  });
}
