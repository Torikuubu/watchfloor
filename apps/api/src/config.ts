/* Configuration from environment variables, validated at start-up.
   The names are a shared contract: document every one in .env.example.
   Error messages name the variable and the rule, never the value (it may be a secret). */
import {z} from 'zod';
import {CHAT_EVENTS} from '@watchfloor/contracts';

// DEPLOYMENT=local (the default) listens on this computer only. DEPLOYMENT=hosted (ADR-0008) may
// listen on every address, behind the platform's TLS ingress, and then requires https everywhere.
const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];
const isLoopbackUrl = (u: string) => { try { return LOOPBACK.includes(new URL(u).hostname); } catch { return false; } };

/* A webhook may only point at the provider's own hosts, over https, so a mistyped
   setting cannot make the server call an address inside the network. */
const WEBHOOK_HOSTS: Record<'teams' | 'slack', RegExp> = {
  slack: /^hooks\.slack\.com$/,
  teams: /^([a-z0-9-]+\.)*(webhook\.office\.com|logic\.azure\.com|powerplatform\.com)$/,
};
export const webhookAllowed = (provider: 'teams' | 'slack', url: string) => {
  try { const u = new URL(url); return u.protocol === 'https:' && !u.username && !u.password && (u.port === '' || u.port === '443') && WEBHOOK_HOSTS[provider].test(u.hostname); }
  catch { return false; }
};
const ChatChannelConfig = z.object({
  name: z.string().min(1).max(60),
  provider: z.enum(['teams', 'slack']),
  url: z.string().max(2000),
  events: z.array(z.enum(CHAT_EVENTS)).min(1),
}).strict().refine(c => webhookAllowed(c.provider, c.url), {message: 'the webhook must be an https address on the provider\'s own hosts', path: ['url']});
export type ChatChannelConfig = z.infer<typeof ChatChannelConfig>;

const RetentionDays = z.preprocess(v => (v === '' ? undefined : v), z.coerce.number().int().min(1).max(3650).optional());

const Env = z.object({
  DATABASE_URL: z.string().url().refine(u => u.startsWith('postgresql://') || u.startsWith('postgres://'), 'must be a postgresql:// URL'),
  DEPLOYMENT: z.enum(['local', 'hosted']).default('local'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // Where the web app runs: sign-in returns there, and state-changing requests must come from it
  APP_ORIGIN: z.string().url().default('http://127.0.0.1:5173').transform(u => new URL(u).origin),

  // OpenID Connect (ADR-0002). Plain http is accepted only for a provider on this computer.
  OIDC_ISSUER: z.string().url().refine(u => u.startsWith('https://') || isLoopbackUrl(u), 'must use https unless it is on this computer'),
  OIDC_CLIENT_ID: z.string().min(1),
  OIDC_CLIENT_SECRET: z.string().min(1),
  OIDC_REDIRECT_URI: z.string().url(),

  SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(30),
  SESSION_MAX_HOURS: z.coerce.number().int().min(1).max(72).default(12),
  // The provider username that becomes administrator at sign-in while no active administrator exists
  BOOTSTRAP_ADMIN_USERNAME: z.string().min(1).optional(),

  // The folder with the built web app (apps/web/dist/api-mode). Set: the API serves the page itself,
  // so page, API and sign-in share one origin. Unset: the web dev server serves it.
  WEB_DIR: z.string().min(1).optional(),

  // Evidence files (ADR-0011): Azure Blob Storage. In Azure, the account URL (the app signs in with
  // its managed identity, AZURE_CLIENT_ID picks which one); locally, a connection string
  // ("UseDevelopmentStorage=true" for Azurite). Neither: attaching files is switched off.
  EVIDENCE_STORAGE_URL: z.string().url().refine(u => /^https:\/\/[a-z0-9]{3,24}\.blob\.core\.windows\.net\/?$/.test(u), 'must be https://<account>.blob.core.windows.net').optional(),
  EVIDENCE_STORAGE_CONNECTION_STRING: z.string().min(1).optional(),
  EVIDENCE_CONTAINER: z.string().regex(/^[a-z0-9](?!.*--)[a-z0-9-]{1,61}[a-z0-9]$/, 'a container name: lower-case letters, digits and hyphens').default('evidence'),
  AZURE_CLIENT_ID: z.string().uuid().optional(),

  // Data retention (ADR-0007): days to keep each kind of data. Unset: kept, nothing is deleted.
  // Agree the periods with the data protection officer before setting them.
  RETENTION_SESSIONS_DAYS: RetentionDays,
  RETENTION_CLOSED_INCIDENTS_DAYS: RetentionDays,
  RETENTION_ALERTS_DAYS: RetentionDays,
  RETENTION_HANDOVERS_DAYS: RetentionDays,
  RETENTION_CHAT_DELIVERIES_DAYS: RetentionDays,

  // Teams/Slack channels (ADR-0007), as JSON. Unset: nothing is sent. Webhook addresses are secrets.
  CHAT_WEBHOOKS: z.string().optional().transform((s, ctx) => {
    if (!s || !s.trim()) return [];
    let v: unknown;
    try { v = JSON.parse(s); } catch { ctx.addIssue({code: 'custom', message: 'must be a JSON array of channels'}); return z.NEVER; }
    const r = z.array(ChatChannelConfig).max(20).safeParse(v);
    if (!r.success) { ctx.addIssue({code: 'custom', message: `invalid channel: ${r.error.issues[0]?.path.join('.')} ${r.error.issues[0]?.message}`}); return z.NEVER; }
    const names = r.data.map(c => c.name);
    if (new Set(names).size !== names.length) { ctx.addIssue({code: 'custom', message: 'channel names must be different'}); return z.NEVER; }
    return r.data;
  }),
}).superRefine((c, ctx) => {
  const bad = (path: string, message: string) => ctx.addIssue({code: 'custom', path: [path], message});
  if (c.DEPLOYMENT === 'local') {
    if (!LOOPBACK.includes(c.API_HOST)) bad('API_HOST', 'must be 127.0.0.1, ::1 or localhost unless DEPLOYMENT=hosted');
    return;
  }
  // Hosted: the browser reaches the app over https only, and sign-in comes back to the same origin
  if (!c.APP_ORIGIN.startsWith('https://')) bad('APP_ORIGIN', 'must use https when DEPLOYMENT=hosted');
  if (!c.OIDC_ISSUER.startsWith('https://')) bad('OIDC_ISSUER', 'must use https when DEPLOYMENT=hosted');
  if (c.OIDC_REDIRECT_URI !== `${c.APP_ORIGIN}/auth/callback`) bad('OIDC_REDIRECT_URI', 'must be APP_ORIGIN followed by /auth/callback when DEPLOYMENT=hosted');
});
export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = Env.safeParse(env);
  if (!r.success) {
    const lines = r.error.issues.map(i => `  ${i.path.join('.') || 'env'}: ${i.message.replace(/,? received .*$/i, '')}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  return r.data;
}

// The retention periods by category (undefined: keep everything)
export const retentionPeriods = (c: Config) => ({sessions: c.RETENTION_SESSIONS_DAYS, closedIncidents: c.RETENTION_CLOSED_INCIDENTS_DAYS,
  alerts: c.RETENTION_ALERTS_DAYS, handovers: c.RETENTION_HANDOVERS_DAYS, chatDeliveries: c.RETENTION_CHAT_DELIVERIES_DAYS});
