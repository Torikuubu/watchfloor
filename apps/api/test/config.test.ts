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

  it('Teams/Slack: unset means no channels', () => {
    expect(loadConfig({...OIDC, DATABASE_URL: DB}).CHAT_WEBHOOKS).toEqual([]);
    expect(loadConfig({...OIDC, DATABASE_URL: DB, CHAT_WEBHOOKS: ' '}).CHAT_WEBHOOKS).toEqual([]);
  });
  it("Teams/Slack: webhooks only on the providers' own https hosts", () => {
    const ok = [{name: 'a', provider: 'slack', url: 'https://hooks.slack.com/services/T0/B0/xyz', events: ['breach']},
      {name: 'b', provider: 'teams', url: 'https://contoso.webhook.office.com/webhookb2/abc', events: ['critical']},
      {name: 'c', provider: 'teams', url: 'https://prod-01.westeurope.logic.azure.com:443/workflows/abc', events: ['help']}];
    expect(loadConfig({...OIDC, DATABASE_URL: DB, CHAT_WEBHOOKS: JSON.stringify(ok)}).CHAT_WEBHOOKS.map(c => c.name)).toEqual(['a', 'b', 'c']);
    for (const url of ['http://hooks.slack.com/services/x', 'https://hooks.slack.com.evil.test/x', 'https://127.0.0.1/hook', 'https://intranet.local/hook',
      'https://user:pw@hooks.slack.com/x', 'https://hooks.slack.com:8443/x']) {
      const bad = JSON.stringify([{name: 'a', provider: 'slack', url, events: ['breach']}]);
      expect(() => loadConfig({...OIDC, DATABASE_URL: DB, CHAT_WEBHOOKS: bad}), url).toThrow(/CHAT_WEBHOOKS/);
    }
    // a Slack address is not accepted for a Teams channel
    expect(() => loadConfig({...OIDC, DATABASE_URL: DB, CHAT_WEBHOOKS: JSON.stringify([{...ok[0], provider: 'teams'}])})).toThrow(/CHAT_WEBHOOKS/);
  });
  it('Teams/Slack: bad settings are named without showing the address', () => {
    for (const v of ['not json', JSON.stringify([{name: 'a', provider: 'slack', url: 'https://hooks.slack.com/services/SECRET123', events: []}]),
      JSON.stringify([{name: 'a', provider: 'slack', url: 'http://hooks.slack.com/SECRET123', events: ['test']}]),
      JSON.stringify([{name: 'a', provider: 'slack', url: 'https://hooks.slack.com/a', events: ['test']}, {name: 'a', provider: 'slack', url: 'https://hooks.slack.com/SECRET123', events: ['test']}])]) {
      let msg = '';
      try { loadConfig({...OIDC, DATABASE_URL: DB, CHAT_WEBHOOKS: v}); } catch (e) { msg = String(e); }
      expect(msg).toMatch(/CHAT_WEBHOOKS/);
      expect(msg).not.toContain('SECRET123');
    }
  });
});
