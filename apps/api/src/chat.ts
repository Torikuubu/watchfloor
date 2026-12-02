/* Teams/Slack delivery (ADR-0007). Real webhooks, off until channels are configured
   (CHAT_WEBHOOKS). Each message to each channel is a ChatDelivery row plus a job; the job
   posts it and pg-boss retries it with back-off when the provider fails.
   Webhook addresses stay in this file's closure: never stored, logged, audited or returned. */
import type {DeliveryState, PrismaClient} from '@prisma/client';
import type {ChatDelivery, ChatEvent, ChatOverview} from '@watchfloor/contracts';
import type {ChatChannelConfig} from './config.ts';

export type Post = (url: string, body: unknown) => Promise<{status: number}>;
// No redirects (a redirect could lead anywhere), a 10-second limit, nothing read back but the status
export const httpPost: Post = async (url, body) => {
  const r = await fetch(url, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10_000)});
  await r.body?.cancel();
  return {status: r.status};
};
export type Notify = (event: ChatEvent, title: string, body: string, incidentId?: string | null) => Promise<void>;
export const RETRY_LIMIT = 4;

const slackEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const LABEL: Record<ChatEvent, string> = {critical: 'New critical incident', high: 'New high incident', help: 'Help requested', breach: 'Response target missed',
  handover: 'Handover signed', reminder: 'Handover reminder', test: 'Test message'};

export function message(provider: 'teams' | 'slack', d: {event: ChatEvent; title: string; body: string; incidentId: string | null}, appOrigin: string) {
  const link = `${appOrigin}/#incidents`;
  if (provider === 'slack') {
    return {text: `*${slackEscape(d.title)}*\n${slackEscape(d.body)}${d.incidentId ? `\n<${link}|Open Watchfloor> (${d.incidentId})` : ''}\n_${LABEL[d.event]} · Watchfloor_`};
  }
  // A Teams workflow ("Post to a channel when a webhook request is received") takes an Adaptive Card
  return {type: 'message', attachments: [{contentType: 'application/vnd.microsoft.card.adaptive', content: {
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
    body: [{type: 'TextBlock', text: LABEL[d.event], size: 'Small', isSubtle: true}, {type: 'TextBlock', text: d.title, weight: 'Bolder', wrap: true},
      {type: 'TextBlock', text: d.body, wrap: true}],
    ...(d.incidentId ? {actions: [{type: 'Action.OpenUrl', title: `Open ${d.incidentId} in Watchfloor`, url: link}]} : {}),
  }}]};
}

export interface Chat {
  notify: Notify;
  // Sends one delivery. `final`: no retry follows, so a failure is recorded as final.
  deliver(id: number, final: boolean): Promise<void>;
  overview(): Promise<ChatOverview>;
}

export function chatDelivery(db: PrismaClient, channels: ChatChannelConfig[], enqueue: (id: number) => Promise<unknown>, appOrigin: string,
  post: Post = httpPost, now: () => Date = () => new Date()): Chat {
  const byName = new Map(channels.map(c => [c.name, c]));
  const out = (r: Awaited<ReturnType<typeof db.chatDelivery.findFirstOrThrow>>): ChatDelivery => ({id: r.id, t: r.t.toISOString(), channel: r.channel,
    provider: r.provider as 'teams' | 'slack', event: r.event as ChatEvent, title: r.title, body: r.body, incident: r.incidentId, state: r.state,
    status: r.status, sentAt: r.sentAt?.toISOString() ?? null});
  return {
    async notify(event, title, body, incidentId = null) {
      const to = channels.filter(c => c.events.includes(event));
      for (const c of to) {
        try {
          const row = await db.chatDelivery.create({data: {t: now(), channel: c.name, provider: c.provider, event, title: title.slice(0, 300), body: body.slice(0, 1500), incidentId}});
          await enqueue(row.id);
        } catch (e) {
          // A message that cannot be queued must never undo the change that caused it
          console.error(`Could not queue a ${event} message for channel "${c.name}": ${(e as Error).message}`);
        }
      }
    },

    async deliver(id, final) {
      const row = await db.chatDelivery.findUnique({where: {id}});
      if (!row || row.state === 'sent') return;
      const ch = byName.get(row.channel);
      const set = (state: DeliveryState, status: number | null) =>
        db.chatDelivery.update({where: {id}, data: {state, status, attempts: {increment: 1}, ...(state === 'sent' ? {sentAt: now()} : {})}});
      // The channel was removed from the configuration since this was queued
      if (!ch) { await set('failed', null); return; }
      let status: number | null = null;
      try { status = (await post(ch.url, message(ch.provider, {event: row.event as ChatEvent, title: row.title, body: row.body, incidentId: row.incidentId}, appOrigin))).status; }
      catch { status = null; }
      if (status !== null && status >= 200 && status < 300) { await set('sent', status); return; }
      // 4xx other than 429 will not get better by trying again (wrong or revoked webhook)
      const permanent = status !== null && status >= 400 && status < 500 && status !== 429;
      await set(final || permanent ? 'failed' : 'queued', status);
      if (!final && !permanent) throw new Error(`The ${ch.provider} webhook for "${ch.name}" answered ${status ?? 'with a network error'}; trying again later.`);
    },

    async overview() {
      const rows = await db.chatDelivery.findMany({orderBy: [{t: 'desc'}, {id: 'desc'}], take: 50});
      return {channels: channels.map(c => ({name: c.name, provider: c.provider, events: c.events})), deliveries: rows.map(out)};
    },
  };
}
