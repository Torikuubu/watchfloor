/* Formatting helpers with no DOM, storage or app-state dependencies. */
// Escapes a value for use in HTML text or a quoted attribute
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const MIN = 60000, HR = 3600000;
export const clone = o => JSON.parse(JSON.stringify(o));
export function fmtDur(ms){
  ms = Math.max(0, ms);
  const m = Math.round(ms / MIN);
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60), mm = m % 60;
  if (h < 24) return h + 'h ' + (mm ? mm + 'm' : '');
  const d = Math.floor(h / 24); return d + 'd ' + (h % 24) + 'h';
}
export const initials = n => n.split(/\s+/).map(p => p[0]).slice(0,2).join('').toUpperCase();
