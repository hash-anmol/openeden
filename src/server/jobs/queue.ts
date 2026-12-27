import { PgBoss, type SendOptions } from "pg-boss";
import { env } from "@/lib/env";

export const QUEUE = {
  SCRAPE_RUN: "openeden.scrape.run",
  SCHEDULER: "openeden.scheduler",
  LIBRARY_SYNC: "openeden.library.sync",
  LIBRARY_OUTBOX: "openeden.library.outbox",
  RAW_RETENTION: "openeden.raw.retention",
  SCORE_RECOMPUTE: "openeden.score.recompute",
} as const;

export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];

let boss: PgBoss | null = null;

export async function getBoss(): Promise<PgBoss> {
  if (!boss) {
    boss = new PgBoss({
      connectionString: env.DATABASE_URL,
      schema: "pgboss",
      max: 4,
    });
    boss.on("error", (err: unknown) => console.error("[pg-boss]", err));
    await boss.start();
  }
  return boss;
}

export type EnqueueOptions = SendOptions & { upsert?: boolean };

export async function enqueue<T extends object>(
  name: QueueName,
  data: T,
  options?: EnqueueOptions,
): Promise<string | null> {
  const b = await getBoss();
  await b.createQueue(name);
  const shouldUpsert = Boolean(
    options?.singletonKey &&
      (options.upsert || (options.singletonKey.startsWith("ws:") && options.startAfter !== undefined)),
  );
  if (shouldUpsert && options?.singletonKey) {
    const { upsert: _upsert, ...sendOptions } = options;
    void _upsert;
    const result = await b.upsert(name, data, sendOptions);
    return result.jobs[0] ?? null;
  }
  return b.send(name, data, options);
}

/**
 * Insert a queued job or update the existing queued job with the same singletonKey.
 * Used for debounced per-workspace/platform micro-batch jobs so repeated adds
 * coalesce into one job carrying the full target list.
 */
export async function upsertEnqueue<T extends object>(
  name: QueueName,
  data: T,
  options: SendOptions & { singletonKey: string },
): Promise<string | null> {
  const b = await getBoss();
  await b.createQueue(name);
  const result = await b.upsert(name, data, options);
  return result.jobs[0] ?? null;
}

export async function closeBoss(): Promise<void> {
  if (boss) {
    await boss.stop();
    boss = null;
  }
}
