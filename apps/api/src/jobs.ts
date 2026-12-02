/* The job runner (ADR-0007): pg-boss inside the API process. Jobs live in PostgreSQL
   (schema "pgboss"), so they survive restarts and run once across several API instances.
   The work itself is in deadlines.ts and chat.ts; this file only says when it runs. */
import {PgBoss} from 'pg-boss';
import {RETRY_LIMIT, type Chat} from './chat.ts';
import type {DeadlineResult} from './deadlines.ts';

export const QUEUES = {deadlines: 'deadline-check', chat: 'chat-deliver'} as const;

export interface JobRunner {
  // Queues one Teams/Slack delivery
  enqueueDelivery(id: number): Promise<unknown>;
  stop(): Promise<void>;
}

export async function startJobs(connectionString: string, work: {checkDeadlines: () => Promise<DeadlineResult>; chat: () => Chat},
  log: (msg: string) => void = console.log): Promise<JobRunner> {
  const boss = new PgBoss({connectionString, schema: 'pgboss', application_name: 'watchfloor-jobs'});
  boss.on('error', e => log(`Job runner error: ${e.message}`));
  await boss.start();
  await boss.createQueue(QUEUES.deadlines, {expireInSeconds: 120, retryLimit: 0});
  await boss.createQueue(QUEUES.chat, {retryLimit: RETRY_LIMIT, retryDelay: 30, retryBackoff: true, retryDelayMax: 1800, deleteAfterSeconds: 7 * 24 * 3600});
  // Every minute; one run per minute however many API instances are running
  await boss.schedule(QUEUES.deadlines, '* * * * *', null, {singletonKey: 'deadlines'});

  await boss.work(QUEUES.deadlines, async () => {
    const r = await work.checkDeadlines();
    if (r.announced.length || r.quiet.length) log(`Deadline check: ${r.announced.length} announced, ${r.quiet.length} recorded quietly (missed more than an hour ago).`);
  });
  await boss.work<{id: number}>(QUEUES.chat, async jobs => {
    for (const j of jobs) await work.chat().deliver(j.data.id, j.retryCount >= RETRY_LIMIT);
  });

  return {
    enqueueDelivery: id => boss.send(QUEUES.chat, {id}),
    stop: () => boss.stop({graceful: true, timeout: 10_000}),
  };
}
