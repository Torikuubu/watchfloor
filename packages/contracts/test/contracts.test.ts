import {describe, expect, it} from 'vitest';
import {IncidentListQuery, IncidentId, IncidentSummary, AlertListQuery, ErrorBody} from '../src/index.ts';

describe('incident list query', () => {
  it('applies defaults', () => {
    expect(IncidentListQuery.parse({})).toEqual({limit: 50});
  });
  it('reads comma-separated filters', () => {
    expect(IncidentListQuery.parse({severity: 'critical, high', status: 'new', open: 'true', limit: '10'}))
      .toEqual({severity: ['critical', 'high'], status: ['new'], open: true, limit: 10});
  });
  it('rejects unknown values, unknown parameters and out-of-range limits', () => {
    expect(IncidentListQuery.safeParse({severity: 'urgent'}).success).toBe(false);
    expect(IncidentListQuery.safeParse({sort: 'id'}).success).toBe(false);
    expect(IncidentListQuery.safeParse({limit: '0'}).success).toBe(false);
    expect(IncidentListQuery.safeParse({limit: '201'}).success).toBe(false);
    expect(IncidentListQuery.safeParse({severity: ''}).success).toBe(false);
  });
});

describe('identifiers and records', () => {
  it('accepts only INC-<digits> incident IDs', () => {
    expect(IncidentId.safeParse('INC-4121').success).toBe(true);
    for (const bad of ['inc-1', 'INC-', 'INC-12a', "INC-1' OR 1=1"]) expect(IncidentId.safeParse(bad).success).toBe(false);
  });
  it('requires a source on every incident', () => {
    const base = {id: 'INC-1', title: 't', severity: 'high', status: 'new', priority: 'P2', assignee: null, host: 'h', tactic: '', help: false,
      alertCount: 1, created: '2026-12-01T10:00:00.000Z', updated: '2026-12-01T10:00:00.000Z', resolvedAt: null, version: 1};
    expect(IncidentSummary.safeParse(base).success).toBe(false);
    expect(IncidentSummary.safeParse({...base, source: 'sample'}).success).toBe(true);
  });
  it('alert query clamps nothing silently', () => {
    expect(AlertListQuery.safeParse({minLevel: '16'}).success).toBe(false);
    expect(AlertListQuery.parse({minLevel: '7'})).toEqual({minLevel: 7, limit: 100});
  });
  it('error bodies use a fixed set of codes', () => {
    expect(ErrorBody.safeParse({error: {code: 'not_found', message: 'x'}}).success).toBe(true);
    expect(ErrorBody.safeParse({error: {code: 'oops', message: 'x'}}).success).toBe(false);
  });
});
