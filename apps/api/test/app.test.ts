/* Route behaviour against an in-memory store: no database needed. */
import {describe, expect, it} from 'vitest';
import {DEFAULT_SHIFTS, DEFAULT_TARGETS, type IncidentDetail} from '@watchfloor/contracts';
import type {InjectOptions} from 'fastify';
import {buildApp, SESSION_COOKIE} from '../src/app.ts';
import type {DataStore} from '../src/data.ts';
import {fakeAuth} from './fake-auth.ts';

const T = '2026-12-01T10:00:00.000Z';
const incident: IncidentDetail = {
  id: 'INC-4121', title: 'SSH brute force', severity: 'high', status: 'triage', priority: 'P2', assignee: 'Ama Owusu',
  host: 'srv-web-01', tactic: 'Credential Access', help: false, alertCount: 12, created: T, updated: T, resolvedAt: null, source: 'sample', version: 1,
  description: 'd', story: '', ip: '203.0.113.9', users: [], systems: [], escalation: null,
  incidentType: 'SSH brute force followed by successful login', rule: 40112, level: 12, ruleGroups: 'sshd', technique: 'T1110', techniqueName: 'Brute Force',
  ackAt: T, respondAt: null, escalatedAt: null, escalatedBy: null, closure: null, completedSteps: [],
  notes: [], timeline: [], indicators: [], actions: [], evidence: [], links: [], correlatedAlerts: [],
};

function memoryStore(over: Partial<DataStore> = {}): DataStore {
  return {
    ping: async () => true,
    listIncidents: async () => ({items: [incident], nextCursor: null}),
    getIncident: async id => (id === incident.id ? incident : null),
    listAlerts: async () => ({items: [], nextCursor: null}),
    dataSources: async () => [{name: 'Sample data', kind: 'sample', connected: true, description: 'Generated demo data'}],
    workspace: async () => ({generatedAt: T, incidents: [incident], alerts: [], runs: [], handovers: [], settings: {targets: DEFAULT_TARGETS, shifts: DEFAULT_SHIFTS, updatedAt: null, updatedBy: null}, people: [], agents: [], alertHours: [], features: {evidenceFiles: false}, sources: [{name: 'Sample data', kind: 'sample', connected: true, description: 'd'}]}),
    ...over,
  };
}
// These tests are about route behaviour, so every request is signed in as an administrator.
// Sign-in and permissions are tested in auth.test.ts.
const app = (over?: Partial<DataStore>) => {
  const a = buildApp({store: memoryStore(over), auth: fakeAuth(), version: 'test', appOrigin: 'http://127.0.0.1:5173', logLevel: 'silent'});
  return {inject: (o: string | InjectOptions) => a.inject({...(typeof o === 'string' ? {url: o} : o), cookies: {[SESSION_COOKIE]: 'admin'}})};
};

describe('health', () => {
  it('reports ok when the database answers', async () => {
    const r = await app().inject('/api/v1/health');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({status: 'ok', database: 'up', version: 'test'});
  });
  it('reports 503 when the database is down or throws', async () => {
    expect((await app({ping: async () => false}).inject('/api/v1/health')).statusCode).toBe(503);
    const r = await app({ping: async () => { throw new Error('connection refused'); }}).inject('/api/v1/health');
    expect(r.statusCode).toBe(503);
    expect(r.json().database).toBe('down');
  });
});

describe('incidents', () => {
  it('lists incidents', async () => {
    const r = await app().inject('/api/v1/incidents?severity=high,critical&limit=5');
    expect(r.statusCode).toBe(200);
    expect(r.json().items[0].id).toBe('INC-4121');
  });
  it('passes parsed filters to the store', async () => {
    let seen: unknown;
    await app({listIncidents: async q => { seen = q; return {items: [], nextCursor: null}; }}).inject('/api/v1/incidents?open=true&status=new,triage');
    expect(seen).toEqual({open: true, status: ['new', 'triage'], limit: 50});
  });
  it('rejects bad filters with 400 and a readable reason', async () => {
    const r = await app().inject('/api/v1/incidents?severity=urgent');
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe('bad_request');
    expect(r.json().error.message).toBe('severity: must be one of critical, high, medium, low');
  });
  it('never repeats the value that was sent in an error', async () => {
    for (const url of ['/api/v1/incidents?severity=%3Cscript%3E', '/api/v1/incidents?limit=%3Cb%3E', '/api/v1/incidents?evil%3Cx%3E=1', '/api/v1/incidents/%3Cimg%3E']) {
      const r = await app().inject(url);
      expect(r.statusCode).toBe(400);
      expect(r.body).not.toMatch(/<|script|evil|img/);
    }
  });
  it('rejects malformed IDs before touching the store', async () => {
    let called = false;
    const r = await app({getIncident: async () => { called = true; return null; }}).inject("/api/v1/incidents/INC-1'%20OR%201=1");
    expect(r.statusCode).toBe(400);
    expect(called).toBe(false);
  });
  it('returns 404 for an unknown incident', async () => {
    const r = await app().inject('/api/v1/incidents/INC-9999');
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({error: {code: 'not_found', message: 'INC-9999 does not exist.'}});
  });
  it('never sends a record that breaks the contract', async () => {
    const broken = {...incident, severity: 'apocalyptic', secretField: 'x'} as unknown as IncidentDetail;
    const r = await app({getIncident: async () => broken}).inject('/api/v1/incidents/INC-4121');
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain('apocalyptic');
  });
  it('strips fields the contract does not define', async () => {
    const extra = {...incident, internalNote: 'do not leak'} as IncidentDetail;
    const r = await app({getIncident: async () => extra}).inject('/api/v1/incidents/INC-4121');
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain('do not leak');
  });
});

describe('workspace', () => {
  it('returns incidents, alerts and data sources in one response', async () => {
    const r = await app().inject('/api/v1/workspace');
    expect(r.statusCode).toBe(200);
    expect(r.json().incidents[0].id).toBe('INC-4121');
    expect(r.json().sources[0].kind).toBe('sample');
  });
  it('refuses to send more than the contract limit', async () => {
    const many = Array.from({length: 401}, (_, k) => ({id: k, t: T, level: 3, rule: 1, description: 'x', agent: 'a', ip: '', tactic: '', incident: null, source: 'sample' as const}));
    const r = await app({workspace: async () => ({generatedAt: T, incidents: [], alerts: many, runs: [], handovers: [], settings: {targets: DEFAULT_TARGETS, shifts: DEFAULT_SHIFTS, updatedAt: null, updatedBy: null}, people: [], agents: [], alertHours: [], features: {evidenceFiles: false}, sources: []})}).inject('/api/v1/workspace');
    expect(r.statusCode).toBe(500);
  });
});

describe('errors and headers', () => {
  it('unknown routes answer with the error contract', async () => {
    const r = await app().inject('/api/v1/nope');
    expect(r.statusCode).toBe(404);
    expect(r.json().error.code).toBe('not_found');
  });
  it('internal errors do not leak details', async () => {
    const r = await app({listAlerts: async () => { throw new Error('password=hunter2 at db'); }}).inject('/api/v1/alerts');
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain('hunter2');
  });
  it('sets security headers on every response', async () => {
    const r = await app().inject('/api/v1/health');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
  });
  it('is read-only: writes are not routed', async () => {
    const r = await app().inject({method: 'POST', url: '/api/v1/incidents', payload: {}});
    expect(r.statusCode).toBe(404);
  });
});
