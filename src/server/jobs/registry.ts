import type { Job, WorkOptions } from "pg-boss";
import { QUEUE, type QueueName } from "./queue";
import { scrapeRunHandler, type ScrapeRunJob } from "./scrape-processor";
import { schedulerHandler, type SchedulerJob } from "./scheduler";
import { librarySyncHandler, type LibrarySyncJob } from "./library-sync";
import { libraryOutboxHandler, type LibraryOutboxJob } from "./library-outbox";
import { rawRetentionHandler, type RawRetentionJob } from "./raw-retention";
import { scoreRecomputeHandler, type ScoreRecomputeJob } from "./score-recompute";

function single<T extends object>(
  fn: (job: Job<T>) => Promise<void>,
): (jobs: Job<object>[]) => Promise<void> {
  return async (jobs) => {
    for (const job of jobs) await fn(job as Job<T>);
  };
}

export interface JobRegistration {
  name: QueueName;
  options: WorkOptions;
  handler: (jobs: Job<object>[]) => Promise<void>;
}

export const JOB_HANDLERS: JobRegistration[] = [
  { name: QUEUE.SCRAPE_RUN, options: { localConcurrency: 1 }, handler: single<ScrapeRunJob>(scrapeRunHandler) },
  { name: QUEUE.SCHEDULER, options: { localConcurrency: 1 }, handler: single<SchedulerJob>(schedulerHandler) },
  { name: QUEUE.LIBRARY_SYNC, options: { localConcurrency: 1 }, handler: single<LibrarySyncJob>(librarySyncHandler) },
  { name: QUEUE.LIBRARY_OUTBOX, options: { localConcurrency: 1 }, handler: single<LibraryOutboxJob>(libraryOutboxHandler) },
  { name: QUEUE.RAW_RETENTION, options: { localConcurrency: 1 }, handler: single<RawRetentionJob>(rawRetentionHandler) },
  { name: QUEUE.SCORE_RECOMPUTE, options: { localConcurrency: 1 }, handler: single<ScoreRecomputeJob>(scoreRecomputeHandler) },
];
