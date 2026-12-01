/* Shift arithmetic: three 8-hour shifts on a grid anchored on a daily start time.
   B is the shift running at the reference time ("now"), C comes next, A came before.
   Each shift keeps the same time of day, because three 8-hour shifts make a day.
   The caller passes the anchor (minutes after midnight) and the reference time,
   so this works the same in the browser and on a server. Times are local time. */
import {isTime} from './validate.js';
import {MIN, HR} from './format.js';

export const SHIFT_KEYS = ['A', 'B', 'C'];
export const SHIFT_LEN = 8 * HR;
export const DEFAULT_SHIFT_START = '14:00';
// "HH:MM" to minutes after midnight; an invalid value falls back to the default start
export const shiftAnchorOf = hhmm => { const [h, m] = (isTime(hhmm) ? hhmm : DEFAULT_SHIFT_START).split(':').map(Number); return h * 60 + m; };
// Start time of the shift that contains t
export function shiftStartAt(t, anchor){
  const d = new Date(t), mins = d.getHours() * 60 + d.getMinutes();
  const into = ((mins - anchor) % 480 + 480) % 480;
  return t - into * MIN - d.getSeconds() * 1000 - d.getMilliseconds();
}
// Which shift t falls in, relative to the shift running at `ref`
export function shiftKeyAt(t, ref, anchor){ const k = Math.round((shiftStartAt(t, anchor) - shiftStartAt(ref, anchor)) / SHIFT_LEN); return ['B', 'C', 'A'][((k % 3) + 3) % 3]; }
// "HH:MM–HH:MM" for shift k, relative to the shift running at `ref`
export function shiftWindowAt(k, ref, anchor){
  const s = shiftStartAt(ref, anchor) + ({B:0, C:8, A:-8})[k] * HR, f = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  return f(s) + '–' + f(s + SHIFT_LEN);
}
export const TEAMS = {lead:'Shift leads', triage:'Triage (L1)', invest:'Investigation (L2)', respond:'Response (L3)', hunt:'Hunt & detection'};
export const teamOf = tier => ({Lead:'lead', L1:'triage', L2:'invest', L3:'respond', Hunt:'hunt', DE:'hunt'})[tier] || 'triage';
