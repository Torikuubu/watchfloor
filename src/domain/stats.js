/* Small statistics and number formatting used by analytics. No app state. */
import {fmtDur, MIN} from './format.js';
// true when t falls in [a, b)
export const inWin = (t, a, b) => t != null && t >= a && t < b;
export const mean = l => l.length ? l.reduce((s, x) => s + x, 0) / l.length : NaN;
export const median = l => { if (!l.length) return NaN; const s = l.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// Records still open at time t: created by then and not yet resolved
export const backlogAt = (recs, t) => recs.filter(r => r.created <= t && (!r.resolvedAt || r.resolvedAt > t));
// Minutes as "1h 5m", or a dash when there is no value
export const fmtMin = m => isFinite(m) ? fmtDur(m * MIN).trim() : '—';
export const pctTxt = v => isFinite(v) ? Math.round(v) + '%' : '—';
