/** Monthly usage window (UTC calendar month) used for budget holds and cap checks. */
export function budgetWindow(now: Date = new Date()): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end };
}

export function roundUsd(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round((Number.isFinite(value) ? value : 0) * factor) / factor;
}

export function withinBudget(usedUsd: number, requestedUsd: number, capUsd: number): boolean {
  const eps = 1e-9;
  return usedUsd + requestedUsd <= capUsd + eps;
}

export function budgetCapErrorMessage(usedUsd: number, capUsd: number, requestedUsd: number): string {
  return (
    `Budget cap reached: $${usedUsd.toFixed(2)} of $${capUsd.toFixed(2)} used this month` +
    (requestedUsd > 0 ? `, and this run needs $${requestedUsd.toFixed(2)} reserved.` : ".") +
    " Raise the monthly cap in Scraping or wait for next month."
  );
}
