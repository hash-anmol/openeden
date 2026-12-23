import type { PublicRun } from "@/lib/scraping/types";
import { ScrapingIcon } from "./icons";

export function isActiveRun(run: Pick<PublicRun, "status">): boolean {
  return run.status === "queued" || run.status === "running";
}

export function runProgressPercent(run: Pick<PublicRun, "status" | "steps">): number {
  if (run.status === "succeeded" || run.status === "partial") return 100;
  if (run.status === "queued") return 0;
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const total = Math.max(steps.length, 6);
  const done = steps.filter((s) => s && (s as { status?: string }).status === "done").length;
  const running = steps.filter((s) => s && (s as { status?: string }).status === "running").length;
  const pct = Math.round(((done + running * 0.5) / total) * 100);
  if (run.status === "failed") return Math.max(5, Math.min(100, pct || 100));
  return Math.max(5, Math.min(99, pct || 5));
}

export function RunStatusPill({ run }: { run: Pick<PublicRun, "status" | "steps"> }) {
  if (run.status === "running") {
    return (
      <span className="run-pill run">
        <span className="sp">
          <ScrapingIcon name="spinner" size={11} />
        </span>
        Running {runProgressPercent(run)}%
      </span>
    );
  }
  if (run.status === "queued") {
    return (
      <span className="run-pill queued">
        <ScrapingIcon name="clock" size={11} />
        Queued
      </span>
    );
  }
  if (run.status === "failed") {
    return (
      <span className="run-pill err">
        <ScrapingIcon name="alert" size={11} />
        Failed
      </span>
    );
  }
  if (run.status === "partial") {
    return (
      <span className="run-pill warn" title="partial">
        <ScrapingIcon name="alert" size={11} />
        Completed with notes
      </span>
    );
  }
  return (
    <span className="run-pill ok">
      <ScrapingIcon name="check" size={11} />
      Succeeded
    </span>
  );
}

export function triggerLabel(trigger: string): string {
  if (!trigger) return "Manual";
  return trigger.charAt(0).toUpperCase() + trigger.slice(1);
}

export function runSubLabel(run: Pick<PublicRun, "trigger">): string {
  if (run.trigger === "scheduled") return "Daily refresh";
  if (run.trigger === "onboarding") return "First run";
  if (run.trigger === "import") return "Snapshot import";
  return "Manual run";
}
