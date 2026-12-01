/* Input validation primitives: no DOM, storage or app-state dependencies.
   Everything a person types, and everything read back from storage, goes through
   these before it is used. The app-specific cleaners stay in src/js/01b-validate.js. */
// Control characters, zero-width characters and bidirectional overrides (used to disguise text)
export const UNSAFE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g;
export function cleanText(v, max = 200, multiline = false){
  let s = typeof v === 'string' ? v : v == null ? '' : typeof v === 'number' ? String(v) : '';
  s = s.replace(UNSAFE_CHARS, '');
  s = multiline ? s.replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n') : s.replace(/\s+/g, ' ');
  return s.trim().slice(0, max);
}
export const isTime = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export function clampInt(v, min, max, d){
  if (v === '' || v === null || typeof v === 'boolean') return d;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
}
export const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const oneOf = (v, list, d) => list.includes(v) ? v : d;
export const bool = (v, d) => typeof v === 'boolean' ? v : d;
// A URL is only accepted with an explicit http(s) scheme, so "javascript:" and friends never get through
export function httpUrl(v){
  if (typeof v !== 'string' || v.length > 300) return null;
  try { const u = new URL(v.trim()); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href.replace(/\/$/, '') : null; } catch(e){ return null; }
}
export const SAFE_ID = /^[\w-]{1,60}$/;
export const cleanList = (v, max, fn) => Array.isArray(v) ? v.slice(0, max).map(x => { try { return isObj(x) ? fn(x) : null; } catch(e){ return null; } }).filter(Boolean) : null;
