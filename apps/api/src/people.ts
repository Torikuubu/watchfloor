/* The roster and the agents (ADR-0010). People: who works which shift, their desk and whether
   they are away; floor.manage moves people between desks (whoever sits at the new desk takes the
   old one) and marks them away or back. Agents: read-only, sample data until Wazuh (phase 7). */
import {Prisma, type PrismaClient} from '@prisma/client';
import {DESK_IDS, type AgentRecord, type Person, type PersonChange} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Principal, RequestMeta} from './auth.ts';
import type {Publish} from './commands.ts';

export class PeopleError extends Error {
  constructor(readonly code: 'bad_request' | 'not_found' | 'conflict', message: string) { super(message); }
}

type AnalystRow = Prisma.AnalystGetPayload<object>;
export const personOut = (a: AnalystRow): Person => ({id: a.id, name: a.name, tier: a.tier, role: a.role,
  shift: (['A', 'B', 'C'].includes(a.shift) ? a.shift : 'B') as Person['shift'], onFloor: a.onFloor, desk: (DESK_IDS as readonly string[]).includes(a.desk ?? '') ? a.desk as Person['desk'] : null, presence: a.presence === 'away' ? 'away' : 'online'});
export const agentOut = (a: Prisma.AgentGetPayload<object>): AgentRecord => ({id: a.id, name: a.name, ip: a.ip, os: a.os, group: a.group, version: a.version,
  status: a.status as AgentRecord['status'], lastKeepAlive: a.lastKeepAlive?.toISOString() ?? null, lastEvent: a.lastEvent?.toISOString() ?? null,
  eps: a.eps, registered: a.registered.toISOString(), source: a.source});

export const listPeople = async (db: PrismaClient) =>
  (await db.analyst.findMany({where: {active: true}, orderBy: [{shift: 'asc'}, {id: 'asc'}]})).map(personOut);
export const listAgents = async (db: PrismaClient) => (await db.agent.findMany({orderBy: {id: 'asc'}})).map(agentOut);

// Alerts stored per hour over the last `hours` hours, oldest first, the last ending at `end`
export async function alertHours(db: PrismaClient, end: Date, hours = 14 * 24): Promise<number[]> {
  const from = new Date(end.getTime() - hours * 3600_000);
  const rows = await db.$queryRaw<{h: number; n: bigint}[]>`
    SELECT floor(extract(epoch FROM (${end}::timestamptz - "t")) / 3600)::int AS h, count(*) AS n
    FROM "Alert" WHERE "t" > ${from} AND "t" <= ${end} GROUP BY 1`;
  const out = new Array<number>(hours).fill(0);
  for (const r of rows) if (r.h >= 0 && r.h < hours) out[hours - 1 - r.h] = Number(r.n);
  return out;
}

export interface People {
  list(): Promise<Person[]>;
  change(id: string, c: PersonChange, actor: Principal, meta: RequestMeta): Promise<Person[]>;
}

export function people(db: PrismaClient, audit: AuditLog, publish: Publish): People {
  return {
    list: () => listPeople(db),
    async change(id, c, actor, meta) {
      const moved: {id: string; from: string | null; to: string}[] = [];
      let presence: {from: string; to: string} | null = null;
      await db.$transaction(async tx => {
        // One seating change at a time, so two moves cannot put two people at one desk
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7242010)`;
        const p = await tx.analyst.findUnique({where: {id}});
        if (!p || !p.active) throw new PeopleError('not_found', 'That person is not on the roster.');
        if (c.desk !== undefined && c.desk !== p.desk) {
          if (!p.onFloor) throw new PeopleError('bad_request', `${p.name} is not on the floor crew, so has no desk.`);
          const other = await tx.analyst.findUnique({where: {desk: c.desk}});
          // Free the desk, then swap: the other person takes the mover's old desk
          await tx.analyst.update({where: {id}, data: {desk: null}});
          if (other) { await tx.analyst.update({where: {id: other.id}, data: {desk: p.desk}}); moved.push({id: other.id, from: c.desk, to: p.desk ?? ''}); }
          await tx.analyst.update({where: {id}, data: {desk: c.desk}});
          moved.unshift({id, from: p.desk, to: c.desk});
        }
        if (c.presence !== undefined && c.presence !== p.presence) {
          await tx.analyst.update({where: {id}, data: {presence: c.presence}});
          presence = {from: p.presence, to: c.presence};
        }
      });
      for (const m of moved) await audit({actorId: actor.userId, actorName: actor.name, action: 'person.desk', target: m.id, ...meta, details: {from: m.from, to: m.to || null}});
      if (presence) await audit({actorId: actor.userId, actorName: actor.name, action: 'person.presence', target: id, ...meta, details: presence});
      for (const pid of new Set([...moved.map(m => m.id), ...(presence ? [id] : [])])) publish({type: 'people.changed', id: pid});
      return listPeople(db);
    },
  };
}
