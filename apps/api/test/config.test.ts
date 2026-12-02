import {describe, expect, it} from 'vitest';
import {loadConfig} from '../src/config.ts';

const DB = 'postgresql://watchfloor:watchfloor@127.0.0.1:5432/watchfloor';
const OIDC = {OIDC_ISSUER: 'http://127.0.0.1:8080/realms/watchfloor', OIDC_CLIENT_ID: 'watchfloor', OIDC_CLIENT_SECRET: 'x', OIDC_REDIRECT_URI: 'http://127.0.0.1:5173/auth/callback'};

describe('configuration', () => {
  it('defaults to loopback and port 8787', () => {
    expect(loadConfig({...OIDC, DATABASE_URL: DB})).toMatchObject({API_HOST: '127.0.0.1', API_PORT: 8787, LOG_LEVEL: 'info'});
  });
  it("refuses to listen beyond this computer until deployment hardening", () => {
    for (const host of ['0.0.0.0', '::', '192.168.1.10']) {
      expect(() => loadConfig({...OIDC, DATABASE_URL: DB, API_HOST: host})).toThrow(/API_HOST: must be 127\.0\.0\.1/);
    }
  });
  it('requires a PostgreSQL URL and names the variable, not its value', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    try { loadConfig({...OIDC, DATABASE_URL: 'mysql://user:s3cret@x/db'}); } catch (e) {
      expect(String(e)).toMatch(/DATABASE_URL/);
      expect(String(e)).not.toContain('s3cret');
    }
  });
});
