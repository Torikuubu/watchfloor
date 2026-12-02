/* Users and roles (permission admin.users). Accounts are created when someone first
   signs in (auth.ts); here an administrator assigns roles, switches accounts on or
   off, and edits the permissions of roles other than Administrator.
   Rules, enforced in one transaction each:
     - nobody changes their own role or switches off their own account,
     - at least one active administrator always remains,
     - switching an account off ends its sessions at once,
     - an account is linked to at most one analyst on the roster, and an analyst to at most
       one account (ADR-0012); administrators may link their own account.
   Every change is audited with its before and after values. */
import type {Prisma, PrismaClient} from '@prisma/client';
import {PERMISSIONS, type Permission, type RoleChange, type RoleRecord, type UserChange, type UserRecord} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Principal, RequestMeta} from './auth.ts';

export class AdminError extends Error {
  constructor(readonly code: 'bad_request' | 'not_found' | 'forbidden', message: string) { super(message); }
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const withLinks = {role: true, analyst: true} as const;
type UserRow = Prisma.UserGetPayload<{include: typeof withLinks}>;
const userOut = (u: UserRow): UserRecord => ({id: u.id, username: u.username, name: u.name, email: u.email,
  role: u.role ? {id: u.role.id, name: u.role.name} : null, active: u.active, createdAt: u.createdAt.toISOString(), lastSeenAt: iso(u.lastSeenAt),
  analyst: u.analyst ? {id: u.analyst.id, name: u.analyst.name} : null});
const known = new Set<string>(PERMISSIONS);

export interface Admin {
  users(): Promise<UserRecord[]>;
  roles(): Promise<RoleRecord[]>;
  changeUser(id: string, change: UserChange, actor: Principal, meta: RequestMeta): Promise<UserRecord>;
  changeRole(id: string, change: RoleChange, actor: Principal, meta: RequestMeta): Promise<RoleRecord>;
}

export function admin(db: PrismaClient, audit: AuditLog): Admin {
  // Active administrators other than `exceptId`
  const otherAdmins = (tx: Prisma.TransactionClient, exceptId: string) =>
    tx.user.count({where: {roleId: 'admin', active: true, id: {not: exceptId}}});

  async function roleOut(id: string): Promise<RoleRecord> {
    const r = await db.role.findUniqueOrThrow({where: {id}, include: {_count: {select: {users: true}}}});
    return {id: r.id, name: r.name, description: r.description, permissions: r.permissions.filter((p): p is Permission => known.has(p)),
      locked: r.locked, users: r._count.users};
  }

  return {
    async users() {
      const rows = await db.user.findMany({include: withLinks, orderBy: [{active: 'desc'}, {name: 'asc'}]});
      return rows.map(userOut);
    },

    async roles() {
      const rows = await db.role.findMany({orderBy: {name: 'asc'}, select: {id: true}});
      // Administrator first, then the rest by name, as in the web app
      const ordered = rows.map(r => r.id).sort((a, b) => (a === 'admin' ? -1 : b === 'admin' ? 1 : 0));
      return Promise.all(ordered.map(roleOut));
    },

    async changeUser(id, change, actor, meta) {
      if (id === actor.userId && change.type !== 'setAnalyst') {
        throw new AdminError('bad_request', change.type === 'setActive' ? 'You cannot switch off your own account. Ask another administrator.'
          : 'You cannot change your own role. Ask another administrator.');
      }
      type Event = {action: string; details: Record<string, string | null>};
      const event = await db.$transaction(async (tx): Promise<Event | null> => {
        // One administrator change at a time, so two admins cannot remove each other at once
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7242003)`;
        const u = await tx.user.findUnique({where: {id}});
        if (!u) throw new AdminError('not_found', 'That account does not exist.');
        if (change.type === 'setRole') {
          if (u.roleId === change.role) return null;
          if (change.role !== null && !(await tx.role.findUnique({where: {id: change.role}}))) throw new AdminError('bad_request', 'Unknown role.');
          if (u.roleId === 'admin' && u.active && (await otherAdmins(tx, id)) === 0) throw new AdminError('bad_request', 'At least one active administrator must remain.');
          await tx.user.update({where: {id}, data: {roleId: change.role}});
          return {action: change.role ? 'role.granted' : 'role.revoked', details: {from: u.roleId, to: change.role}};
        }
        if (change.type === 'setAnalyst') {
          if (u.analystId === change.analyst) return null;
          if (change.analyst !== null) {
            const a = await tx.analyst.findUnique({where: {id: change.analyst}, include: {account: {select: {id: true, name: true}}}});
            if (!a || !a.active) throw new AdminError('bad_request', 'That analyst is not on the roster.');
            if (a.account && a.account.id !== id) throw new AdminError('bad_request', `${a.name} is already linked to the account of ${a.account.name}. Unlink that one first.`);
          }
          await tx.user.update({where: {id}, data: {analystId: change.analyst}});
          return {action: 'user.analyst', details: {from: u.analystId, to: change.analyst}};
        }
        if (u.active === change.active) return null;
        if (!change.active && u.roleId === 'admin' && (await otherAdmins(tx, id)) === 0) throw new AdminError('bad_request', 'At least one active administrator must remain.');
        await tx.user.update({where: {id}, data: {active: change.active}});
        // Switching an account off ends its sessions at once
        if (!change.active) await tx.session.deleteMany({where: {userId: id}});
        return {action: change.active ? 'user.enabled' : 'user.disabled', details: {}};
      });
      if (event) await audit({actorId: actor.userId, actorName: actor.name, action: event.action, target: id, ...meta, details: event.details});
      return userOut(await db.user.findUniqueOrThrow({where: {id}, include: withLinks}));
    },

    async changeRole(id, change, actor, meta) {
      const r = await db.role.findUnique({where: {id}});
      if (!r) throw new AdminError('not_found', 'That role does not exist.');
      if (r.locked) throw new AdminError('bad_request', 'The Administrator role always has every permission.');
      const next: string[] = [...new Set(change.permissions)].sort(), before = r.permissions.filter(p => known.has(p)).sort();
      const added = next.filter(p => !before.includes(p)), removed = before.filter(p => !next.includes(p));
      if (added.length || removed.length) {
        await db.role.update({where: {id}, data: {permissions: next}});
        await audit({actorId: actor.userId, actorName: actor.name, action: 'role.permissions', target: id, ...meta,
          details: {added: added.join(',') || null, removed: removed.join(',') || null}});
      }
      return roleOut(id);
    },
  };
}
