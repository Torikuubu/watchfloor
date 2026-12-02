/* Handover reminder (ADR-0007, part 2), checked every 5 minutes. In the last 30 minutes of a
   shift, if nobody has signed a handover since the shift started, the channels that take
   "reminder" messages are told once. ShiftReminder makes it once per shift across instances. */
import {Prisma, type PrismaClient} from '@prisma/client';
import {OPEN_STATUSES} from '@watchfloor/contracts';
import type {AuditLog} from './audit.ts';
import type {Notify} from './chat.ts';
import {readSettings} from './settings.ts';
import {clockIn, shiftStartIn} from './zoned.ts';

export const REMIND_BEFORE_END_MS = 30 * 60_000;
const SHIFT_MS = 8 * 3600_000;

export function handoverReminder(db: PrismaClient, audit: AuditLog, notify: Notify) {
  return async function check(now: Date = new Date()): Promise<'sent' | 'not_due' | 'signed' | 'already_sent'> {
    const {shifts} = await readSettings(db);
    const start = shiftStartIn(now, shifts.start, shifts.timeZone), end = new Date(start.getTime() + SHIFT_MS);
    if (end.getTime() - now.getTime() > REMIND_BEFORE_END_MS) return 'not_due';
    if (await db.handover.count({where: {t: {gte: start}}})) return 'signed';
    const open = await db.incident.count({where: {status: {in: [...OPEN_STATUSES]}}});
    try { await db.shiftReminder.create({data: {shiftStart: start, sentAt: now, openCount: open}}); }
    catch (e) { if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return 'already_sent'; throw e; }
    const ends = `${clockIn(end, shifts.timeZone)} (${shifts.timeZone})`;
    await audit({actorId: null, actorName: 'Watchfloor', action: 'handover.reminder', target: start.toISOString(), details: {open}});
    await notify('reminder', 'Shift handover not signed yet', `The shift ends at ${ends}. ${open} open incident${open === 1 ? '' : 's'} to hand over.`);
    return 'sent';
  };
}
