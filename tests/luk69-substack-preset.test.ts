import { describe, expect, it } from "vitest";
import {
  getQuickActionsForContext,
  isAgentContextType,
  resolveAgentContextType,
} from "@/lib/agents/presets";

describe("Substack long-piece agent preset", () => {
  it("resolves Substack posts and URLs to the long_piece preset", () => {
    expect(isAgentContextType("long_piece")).toBe(true);
    expect(resolveAgentContextType({ platform: "substack", kind: "post" })).toBe("long_piece");
    expect(
      resolveAgentContextType({ url: "https://example.substack.com/p/essay" }),
    ).toBe("long_piece");
    expect(resolveAgentContextType({ type: "long_piece" })).toBe("long_piece");
  });

  it("exposes long-form quick actions", () => {
    expect(getQuickActionsForContext("long_piece").map((action) => action.label)).toEqual([
      "Write my version",
      "Reverse engineer it",
      "Give me headline ideas",
      "Break it into posts",
      "Just save it",
    ]);
  });
});
