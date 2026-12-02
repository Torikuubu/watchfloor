/* The job runner (ADR-0007): pg-boss inside the API process. Jobs live in PostgreSQL
   (schema "pgboss"), so they survive restarts and run once across several API instances.
   The work itself is in deadlines.ts, chat.ts, reminders.ts, stats.ts and retention.ts;
   this file only says when it runs. Schedules are in UTC. */
import {PgBoss} from 'pg-boss';
import {RETRY_LIMIT, type Chat} from './chat.ts';
import type {DeadlineResult} from './deadlines.ts';

export const QUEUES = {deadlines: 'deadline-check', chat: 'chat-deliver', reminder: 'handover-reminder', stats: 'daily-stats', retention: 'data-retention'} as const;

/* Every failure is logged as one JSON line ("stream":"jobs"), which the monitoring alerts count
   (infra/azure/main.bicep). The message is the error's own, cut short; it never holds secrets
   (webhook addresses are not part of any error message). */
export const jobFailureLine = (job: string, outcome: 'failed' | 'retrying', e: unknown) =>
  JSON.stringify({stream: 'jobs', job, outcome, error: String((e as Error)?.message ?? e).slice(0, 300)});
// Runs one job; a failure is logged and passed on, so pg-boss records it (and retries, where it should)
export async function runLogged(job: string, run: () => Promise<void>, log: (msg: string) => void, outcome: 'failed' | 'retrying' = 'failed') {
  try { await run(); } catch (e) { log(jobFailureLine(job, outcome, e)); throw e; }
}

export interface JobWork {
  checkDeadlines: () => Promise<DeadlineResult>;
  chat: () => Chat;
  remindHandover?: () => Promise<string>;
  dailyStats?: () => Promise<string[]>;
  retention?: () => Promise<Record<string, number>>;
}
export interface JobRunner {
  // Queues one Teams/Slack delivery
  enqueueDelivery(id: number): Promise<unknown>;
  stop(): Promise<void>;
}

export async function startJobs(connectionString: string, work: JobWork, log: (msg: string) => void = console.log): Promise<JobRunner> {
  const boss = new PgBoss({connectionString, schema: 'pgboss', application_name: 'watchfloor-jobs'});
  boss.on('error', e => log(jobFailureLine('job-runner', 'failed', e)));
  await boss.start();
  await boss.createQueue(QUEUES.chat, {retryLimit: RETRY_LIMIT, retryDelay: 30, retryBackoff: true, retryDelayMax: 1800, deleteAfterSeconds: 7 * 24 * 3600});

  // A scheduled job: one run per occurrence however many API instances are running; a failure waits for the next one
  const every = async (name: string, cron: string, run: () => Promise<void>) => {
    await boss.createQueue(name, {expireInSeconds: 600, retryLimit: 0});
    await boss.schedule(name, cron, null, {singletonKey: name});
    await boss.work(name, async () => runLogged(name, run, log));
  };
  await every(QUEUES.deadlines, '* * * * *', async () => {
    const r = await work.checkDeadlines();
    if (r.announced.length || r.quiet.length) log(`Deadline check: ${r.announced.length} announced, ${r.quiet.length} recorded quietly (missed more than an hour ago).`);
  });
  if (work.remindHandover) await every(QUEUES.reminder, '*/5 * * * *', async () => {
    if ((await work.remindHandover!()) === 'sent') log('Handover reminder sent: no handover signed in the last 30 minutes of the shift.');
  });
  if (work.dailyStats) await every(QUEUES.stats, '7 * * * *', async () => {
    const days = await work.dailyStats!();
    if (days.length) log(`Daily statistics stored for ${days.join(', ')}.`);
  });
  if (work.retention) await every(QUEUES.retention, '17 3 * * *', async () => {
    const r = await work.retention!();
    const deleted = Object.entries(r).filter(([, n]) => n > 0);
    log(deleted.length ? `Clean-up deleted ${deleted.map(([k, n]) => `${n} ${k}`).join(', ')}.` : 'Clean-up: no retention periods set or nothing old enough; nothing deleted.');
  });

  await boss.work<{id: number}>(QUEUES.chat, async jobs => {
    for (const j of jobs) await runLogged(QUEUES.chat, () => work.chat().deliver(j.data.id, j.retryCount >= RETRY_LIMIT), log, 'retrying');
  });

  return {
    enqueueDelivery: id => boss.send(QUEUES.chat, {id}),
    stop: () => boss.stop({graceful: true, timeout: 10_000}),
  };
}
