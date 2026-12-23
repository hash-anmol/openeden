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

export async function enqueue<T extends object>(
  name: QueueName,
  data: T,
  options?: SendOptions,
): Promise<string | null> {
  const b = await getBoss();
  await b.createQueue(name);
  return b.send(name, data, options);
}

export async function closeBoss(): Promise<void> {
  if (boss) {
    await boss.stop();
    boss = null;
  }
}
