/* Times in the team's time zone (ADR-0007, part 2). The server may run in any zone;
   shifts and days follow the team's, which is a setting. Uses only Intl. */
const MIN = 60_000;
const SHIFT_MINUTES = 8 * 60;

// Wall-clock parts of instant t in zone tz
function partsIn(t: Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'}).formatToParts(t).filter(x => x.type !== 'literal').map(x => [x.type, Number(x.value)]));
  return {y: p.year!, mo: p.month!, d: p.day!, h: p.hour!, mi: p.minute!, s: p.second!};
}
// How far zone tz is ahead of UTC at instant t, in milliseconds
function offsetAt(t: Date, tz: string) {
  const p = partsIn(t, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(t.getTime() / 1000) * 1000;
}

// "YYYY-MM-DD" of instant t in zone tz
export function dayIn(t: Date, tz: string) {
  const p = partsIn(t, tz);
  return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}
// The instant a wall-clock time happens in zone tz (the earlier one in a daylight-saving overlap)
export function zonedTime(day: string, hhmm: string, tz: string): Date {
  const [y, mo, d] = day.split('-').map(Number), [h, mi] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y!, mo! - 1, d!, h!, mi!);
  let t = guess - offsetAt(new Date(guess), tz);
  t = guess - offsetAt(new Date(t), tz); // once more, in case the offset changes in between
  return new Date(t);
}
// The day after "YYYY-MM-DD"
export const nextDay = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) + 24 * 3600_000).toISOString().slice(0, 10);

// When the shift that contains instant t started: shifts change at `start` and every 8 hours after it
export function shiftStartIn(t: Date, start: string, tz: string): Date {
  const p = partsIn(t, tz), [h, mi] = start.split(':').map(Number);
  const into = (((p.h * 60 + p.mi) - (h! * 60 + mi!)) % SHIFT_MINUTES + SHIFT_MINUTES) % SHIFT_MINUTES;
  return new Date(Math.floor(t.getTime() / 1000) * 1000 - into * MIN - p.s * 1000);
}
// "HH:MM" of instant t in zone tz
export function clockIn(t: Date, tz: string) {
  const p = partsIn(t, tz);
  return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`;
}
