/* Job failures are logged as one JSON line each, which the monitoring alerts count (ADR-0008). */
import {describe, expect, it} from 'vitest';
import {jobFailureLine, runLogged} from '../src/jobs.ts';

describe('job failure lines', () => {
  it('a failing job is logged as a JSON line and the failure is passed on', async () => {
    const lines: string[] = [];
    await expect(runLogged('deadline-check', async () => { throw new Error('database is down'); }, l => lines.push(l))).rejects.toThrow('database is down');
    expect(lines.map(l => JSON.parse(l))).toEqual([{stream: 'jobs', job: 'deadline-check', outcome: 'failed', error: 'database is down'}]);
  });
  it('a job that works logs nothing', async () => {
    const lines: string[] = [];
    await runLogged('daily-stats', async () => {}, l => lines.push(l));
    expect(lines).toEqual([]);
  });
  it('deliveries that will be retried say so; messages are cut short', () => {
    const l = JSON.parse(jobFailureLine('chat-deliver', 'retrying', new Error('x'.repeat(1000))));
    expect(l).toMatchObject({stream: 'jobs', job: 'chat-deliver', outcome: 'retrying'});
    expect(l.error.length).toBe(300);
  });
});
