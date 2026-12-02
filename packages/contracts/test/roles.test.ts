/* The web app still defines its own copy of the permissions and roles
   (apps/web/src/js/08-access-model.js). This fails if the two ever drift apart. */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {DEFAULT_ROLES, PERMISSIONS} from '../src/index.ts';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../apps/web/src/js/08-access-model.js');

function webAccessModel() {
  const src = fs.readFileSync(WEB, 'utf8');
  // Only the constant definitions: everything before the users list, which needs app state
  const head = src.slice(0, src.indexOf('const TIER_ROLE'));
  const ctx: {out?: {PERMS: {id: string}[]; DEFAULT_ROLES: {id: string; perms: string[]; locked?: boolean}[]}} = {};
  vm.runInNewContext(`${head}\nout = {PERMS, DEFAULT_ROLES};`, ctx);
  return ctx.out!;
}

describe('permissions and roles match the web app', () => {
  const web = webAccessModel();
  it('has the same permissions in the same order', () => {
    expect(web.PERMS.map(p => p.id)).toEqual([...PERMISSIONS]);
  });
  it('has the same roles with the same permissions', () => {
    expect(web.DEFAULT_ROLES.map(r => r.id)).toEqual(DEFAULT_ROLES.map(r => r.id));
    for (const r of DEFAULT_ROLES) {
      const w = web.DEFAULT_ROLES.find(x => x.id === r.id)!;
      expect([...w.perms].sort(), r.id).toEqual([...r.permissions].sort());
      expect(!!w.locked, r.id).toBe(r.locked);
    }
  });
  it('only the administrator can manage users', () => {
    expect(DEFAULT_ROLES.filter(r => (r.permissions as readonly string[]).includes('admin.users')).map(r => r.id)).toEqual(['admin']);
  });
});
