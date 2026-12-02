import {describe, expect, it} from 'vitest';
import {COMMAND_PERMISSION, CommandRequest, CreateIncident, IncidentCommand, PERMISSIONS, SafeText} from '../src/index.ts';

describe('incident commands', () => {
  it('accepts each command shape', () => {
    const ok = [
      {type: 'assign', assignee: 'Ama Owusu'}, {type: 'assign', assignee: null}, {type: 'setStatus', status: 'in_progress'},
      {type: 'close', reason: 'tp_contained', lessons: 'Patch the VPN gateway'}, {type: 'reopen'}, {type: 'setHelp', on: true},
      {type: 'escalate', owner: null}, {type: 'addNote', text: 'Checked the proxy logs'},
      {type: 'setPlaybookStep', step: 's-1', stepText: 'Isolate the host', done: true},
      {type: 'addAction', kind: 'Containment', text: 'Block 203.0.113.9'}, {type: 'setActionState', action: 'INC-1-a0', state: 'done'},
      {type: 'addIndicator', indicatorType: 'IP address', value: '203.0.113.9'},
      {type: 'addEvidence', name: 'Proxy log export', kind: 'Log export', description: '', collectedAt: null, source: '', entity: null, hash: null},
      {type: 'reviewLink', other: 'INC-2', status: 'dismissed', reason: ''},
    ];
    for (const c of ok) expect(IncidentCommand.safeParse(c).success, JSON.stringify(c)).toBe(true);
  });
  it('rejects closing through setStatus, empty lessons, unknown reasons and extra fields', () => {
    expect(IncidentCommand.safeParse({type: 'setStatus', status: 'resolved'}).success).toBe(false);
    expect(IncidentCommand.safeParse({type: 'close', reason: 'tp_contained', lessons: '   '}).success).toBe(false);
    expect(IncidentCommand.safeParse({type: 'close', reason: 'because', lessons: 'x'}).success).toBe(false);
    expect(IncidentCommand.safeParse({type: 'reopen', status: 'new'}).success).toBe(false);
    expect(IncidentCommand.safeParse({type: 'deleteEverything'}).success).toBe(false);
  });
  it('cleans text the same way as the web app', () => {
    const r = IncidentCommand.parse({type: 'addNote', text: '  Checked‮ the​ logs\n\n\n\n\nnext  '});
    expect(r).toEqual({type: 'addNote', text: 'Checked the logs\n\n\nnext'});
    expect(SafeText(10).safeParse('x'.repeat(11)).success).toBe(false);
    expect(SafeText(10).safeParse('​​').success).toBe(false);
  });
  it('validates evidence hashes', () => {
    const base = {type: 'addEvidence', name: 'x', kind: 'Other', description: '', collectedAt: null, source: '', entity: null};
    expect(IncidentCommand.safeParse({...base, hash: 'D41D8CD98F00B204E9800998ECF8427E'}).success).toBe(true);
    expect(IncidentCommand.safeParse({...base, hash: 'not-a-hash'}).success).toBe(false);
  });
  it('every command has a known permission', () => {
    for (const p of Object.values(COMMAND_PERMISSION)) expect(PERMISSIONS).toContain(p);
    expect(Object.keys(COMMAND_PERMISSION).sort()).toEqual(IncidentCommand.options.map(o => o.shape.type.value).sort());
  });
  it('a request needs the version it was based on', () => {
    expect(CommandRequest.safeParse({command: {type: 'reopen'}}).success).toBe(false);
    expect(CommandRequest.safeParse({expectedVersion: 0, command: {type: 'reopen'}}).success).toBe(false);
    expect(CommandRequest.safeParse({expectedVersion: 3, command: {type: 'reopen'}}).success).toBe(true);
  });
  it('creating an incident needs a type, severity and host', () => {
    expect(CreateIncident.safeParse({incidentType: 'Phishing', severity: 'high', host: 'wks-1', ip: '', assignee: null}).success).toBe(true);
    expect(CreateIncident.safeParse({incidentType: '', severity: 'high', host: 'wks-1', ip: '', assignee: null}).success).toBe(false);
  });
});
