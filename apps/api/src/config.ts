/* Configuration from environment variables, validated at start-up.
   The names are a shared contract: document every one in .env.example.
   Error messages name the variable and the rule, never the value (it may be a secret). */
import {z} from 'zod';

// Still loopback only: sign-in exists, but deployment hardening is phase 6.
const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];
const isLoopbackUrl = (u: string) => { try { return LOOPBACK.includes(new URL(u).hostname); } catch { return false; } };

const Env = z.object({
  DATABASE_URL: z.string().url().refine(u => u.startsWith('postgresql://') || u.startsWith('postgres://'), 'must be a postgresql:// URL'),
  API_HOST: z.string().default('127.0.0.1').refine(h => LOOPBACK.includes(h),
    'must be 127.0.0.1, ::1 or localhost until deployment hardening (phase 6)'),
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
