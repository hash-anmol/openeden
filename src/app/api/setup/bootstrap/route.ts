import { NextResponse } from "next/server";
import { z } from "zod";
import { bootstrapFirstAdmin } from "@/server/setup";

const Body = z.object({
  token: z.string().min(1),
  name: z.string().min(1).max(120),
  email: z.string().email(),
  password: z.string().min(8),
  workspaceName: z.string().min(1).max(120),
});

export async function POST(request: Request) {
  try {
    const parsed = Body.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid input", details: parsed.error.flatten() }, { status: 400 });
    }
    const result = await bootstrapFirstAdmin({ ...parsed.data, headers: request.headers });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Setup failed" },
      { status: 400 },
    );
  }
}
