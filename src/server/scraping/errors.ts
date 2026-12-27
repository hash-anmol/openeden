import { budgetCapErrorMessage, dailyBudgetCapErrorMessage } from "@/lib/scraping/budget-math";
import { MAX_WORKSPACE_CONCURRENT_RUNS } from "@/lib/scraping/constants";
import type { PublicRun } from "@/lib/scraping/types";

export class BudgetCapError extends Error {
  code: string = "BUDGET_CAP";
  readonly usedUsd: number;
  readonly capUsd: number;
  readonly requestedUsd: number;

  constructor(usedUsd: number, capUsd: number, requestedUsd: number, message?: string) {
    super(message ?? budgetCapErrorMessage(usedUsd, capUsd, requestedUsd));
    this.name = "BudgetCapError";
    this.usedUsd = usedUsd;
    this.capUsd = capUsd;
    this.requestedUsd = requestedUsd;
  }
}

export class AccountBudgetCapError extends BudgetCapError {
  readonly accountId: string | null;
  readonly accountLabel: string | null;

  constructor(
    usedUsd: number,
    capUsd: number,
    requestedUsd: number,
    accountLabel?: string | null,
    accountId?: string | null,
    message?: string,
  ) {
    super(
      usedUsd,
      capUsd,
      requestedUsd,
      message ??
        `Budget cap reached for Apify account${accountLabel ? ` “${accountLabel}”` : ""}: $${usedUsd.toFixed(2)} of $${capUsd.toFixed(2)} used this month` +
          (requestedUsd > 0 ? `, and this run needs $${requestedUsd.toFixed(2)} reserved.` : ".") +
          " Rotate to another account or raise the account cap in Settings → Scraping.",
    );
    this.name = "AccountBudgetCapError";
    this.code = "ACCOUNT_BUDGET_CAP";
    this.accountId = accountId ?? null;
    this.accountLabel = accountLabel ?? null;
  }
}

export class DailyBudgetCapError extends BudgetCapError {
  constructor(usedUsd: number, capUsd: number, requestedUsd: number) {
    super(usedUsd, capUsd, requestedUsd, dailyBudgetCapErrorMessage(usedUsd, capUsd, requestedUsd));
    this.name = "DailyBudgetCapError";
    this.code = "DAILY_BUDGET_CAP";
  }
}

export class ScrapingPausedError extends Error {
  readonly code = "SCRAPING_PAUSED";
  readonly reason: string | null;

  constructor(reason?: string | null) {
    super(
      reason
        ? `All scraping is paused: ${reason}. Resume scraping in Settings → Scraping.`
        : "All scraping is paused. Resume scraping in Settings → Scraping.",
    );
    this.name = "ScrapingPausedError";
    this.reason = reason ?? null;
  }
}

export class ActiveRunError extends Error {
  readonly code = "ACTIVE_RUN";
  readonly run: PublicRun;

  constructor(run: PublicRun) {
    super("A scrape run is already queued or running for this workspace.");
    this.name = "ActiveRunError";
    this.run = run;
  }
}

export class WorkspaceConcurrencyError extends Error {
  readonly code = "CONCURRENCY_LIMIT";
  readonly limit: number;

  constructor(limit = MAX_WORKSPACE_CONCURRENT_RUNS) {
    super(`Workspace concurrency limit reached (${limit} active runs). Wait for a run to finish.`);
    this.name = "WorkspaceConcurrencyError";
    this.limit = limit;
  }
}

export class ValidationError extends Error {
  readonly code = "VALIDATION";
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class NotFoundError extends Error {
  readonly code = "NOT_FOUND";
  constructor(message = "Not found") {
    super(message);
    this.name = "NotFoundError";
  }
}
