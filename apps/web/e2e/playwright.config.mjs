// Browser tests (ADR-0013): Chromium against the real API, Keycloak, PostgreSQL and Azurite.
// Needs `docker compose up -d` (from the repository root). Uses its own ports (page 5174, API 8788)
// and its own database (watchfloor_e2e, reset on every run), so a running dev setup is not touched.
//   pnpm --filter @watchfloor/web test:e2e
// E2E_CHANNEL=msedge (or chrome) uses an installed browser instead of Playwright's Chromium.
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineConfig} from '@playwright/test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = 'http://127.0.0.1:5174', API_PORT = '8788';
// Development-only values: the local containers in compose.yaml and the synthetic realm in infra/keycloak
const API_ENV = {
  DATABASE_URL: process.env.E2E_DATABASE_URL || 'postgresql://watchfloor:watchfloor-dev-only@127.0.0.1:54329/watchfloor_e2e?schema=public',
  API_HOST: '127.0.0.1', API_PORT, APP_ORIGIN: WEB, LOG_LEVEL: 'warn',
  OIDC_ISSUER: 'http://127.0.0.1:8080/realms/watchfloor', OIDC_CLIENT_ID: 'watchfloor', OIDC_CLIENT_SECRET: 'dev-only-client-secret',
  OIDC_REDIRECT_URI: `${WEB}/auth/callback`, BOOTSTRAP_ADMIN_USERNAME: 'admin.dev',
  EVIDENCE_STORAGE_CONNECTION_STRING: 'UseDevelopmentStorage=true', EVIDENCE_CONTAINER: 'evidence-e2e',
};

export default defineConfig({
  testDir: HERE,
  outputDir: path.join(HERE, '../test-results'),
  // One shared database and accounts: the flows run in order, one at a time
  workers: 1, fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 60_000,
  expect: {timeout: 10_000},
  reporter: process.env.CI ? [['list'], ['html', {open: 'never', outputFolder: path.join(HERE, '../playwright-report')}]] : 'list',
  use: {
    baseURL: WEB,
    channel: process.env.E2E_CHANNEL || undefined,
    trace: 'retain-on-failure', screenshot: 'only-on-failure',
    acceptDownloads: true,
  },
  webServer: [
    {command: 'node e2e/start-api.mjs', cwd: path.join(HERE, '..'), env: {...process.env, ...API_ENV},
      url: `http://127.0.0.1:${API_PORT}/api/v1/health`, timeout: 180_000, reuseExistingServer: false, stdout: 'pipe'},
    {command: 'node scripts/dev.mjs --api', cwd: path.join(HERE, '..'), env: {...process.env, PORT: '5174', API_PORT, DIST_NAME: 'e2e'},
      url: `${WEB}/index.html`, timeout: 60_000, reuseExistingServer: false},
  ],
});
