// Shift and day arithmetic in the team's time zone (ADR-0007, part 2)
import {describe, expect, it} from 'vitest';
import {TeamShifts} from '@watchfloor/contracts';
import {clockIn, dayIn, nextDay, shiftStartIn, zonedTime} from '../src/zoned.ts';

describe('time zones', () => {
  it('days and clock times follow the zone, not the server', () => {
    const t = new Date('2026-12-02T23:30:00Z');
    expect(dayIn(t, 'UTC')).toBe('2026-12-02');
    expect(dayIn(t, 'Europe/Berlin')).toBe('2026-12-03');
    expect(clockIn(t, 'Asia/Kolkata')).toBe('05:00');
  });
  it('midnight in a zone, including across a daylight-saving change', () => {
    expect(zonedTime('2026-12-03', '00:00', 'Europe/Berlin').toISOString()).toBe('2026-12-02T23:00:00.000Z');
    expect(zonedTime('2026-07-01', '00:00', 'Europe/Berlin').toISOString()).toBe('2026-06-30T22:00:00.000Z');
    // the day the clocks go forward in Berlin is 23 hours long
    const a = zonedTime('2026-03-29', '00:00', 'Europe/Berlin'), b = zonedTime(nextDay('2026-03-29'), '00:00', 'Europe/Berlin');
    expect((b.getTime() - a.getTime()) / 3600_000).toBe(23);
  });
  it('shifts change at the start time and every 8 hours after it', () => {
    const at = (iso: string) => shiftStartIn(new Date(iso), '14:00', 'UTC').toISOString();
    expect(at('2026-12-02T15:10:30Z')).toBe('2026-12-02T14:00:00.000Z');
    expect(at('2026-12-02T22:00:00Z')).toBe('2026-12-02T22:00:00.000Z');
    expect(at('2026-12-03T05:59:00Z')).toBe('2026-12-02T22:00:00.000Z');
    expect(at('2026-12-03T06:01:00Z')).toBe('2026-12-03T06:00:00.000Z');
    // 14:00 in Accra (UTC+0) vs Berlin (UTC+1 in winter)
    expect(shiftStartIn(new Date('2026-12-02T15:00:00Z'), '14:00', 'Europe/Berlin').toISOString()).toBe('2026-12-02T13:00:00.000Z');
  });
  it('shift settings take a real time zone and a 24-hour time', () => {
    expect(TeamShifts.safeParse({start: '06:00', timeZone: 'Africa/Accra'}).success).toBe(true);
    for (const bad of [{start: '6:00', timeZone: 'UTC'}, {start: '24:00', timeZone: 'UTC'}, {start: '14:00', timeZone: 'Mars/Olympus'}, {start: '14:00', timeZone: 'UTC', x: 1}])
      expect(TeamShifts.safeParse(bad).success).toBe(false);
  });
});
