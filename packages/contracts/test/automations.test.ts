/* The web app still defines its own automation list (apps/web/src/js/21b-automation.js).
   This fails if it ever differs from the shared catalogue. */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {AUTOMATIONS, automationFor, RunDecision, RunRequest} from '../src/index.ts';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/src/js/21b-automation.js');

function webCatalogue() {
  const src = fs.readFileSync(WEB, 'utf8');
  const part = src.slice(src.indexOf('const AUTO_ACTIONS'), src.indexOf('const RUN_STATE'));
  const ctx: {out?: {id: string; label: string; system: string; re: RegExp; approval: boolean}[]} = {};
  vm.runInNewContext(`${part}\nout = AUTO_ACTIONS;`, ctx);
  return ctx.out!;
}

describe('automation catalogue', () => {
  it('is identical to the web app\'s', () => {
    const web = webCatalogue();
    expect(web.map(a => a.id)).toEqual(AUTOMATIONS.map(a => a.id));
    for (const a of AUTOMATIONS) {
      const w = web.find(x => x.id === a.id)!;
      expect({label: w.label, system: w.system, approval: w.approval, pattern: w.re.source, flags: w.re.flags}, a.id)
        .toEqual({label: a.label, system: a.system, approval: a.approval, pattern: a.pattern, flags: 'i'});
    }
  });
  it('matches action text the same way', () => {
    expect(automationFor('Isolate wks-fin-12 from the network')?.id).toBe('isolate');
    expect(automationFor('block 203.0.113.9 at the firewall')?.id).toBe('block');
    expect(automationFor('Disable the svc-deploy account')?.id).toBe('disable');
    expect(automationFor('Disable the task')).toBeNull();
    expect(automationFor('Write the report')).toBeNull();
  });
  it('requests and decisions are strict', () => {
    expect(RunRequest.safeParse({action: 'INC-1-a0'}).success).toBe(true);
    expect(RunRequest.safeParse({action: 'x', approve: true}).success).toBe(false);
    expect(RunDecision.safeParse({approve: 'yes'}).success).toBe(false);
  });
});
