/* =========================================================
   Shift calendar, crews and teams (sample)
   Three 8-hour shifts on a grid anchored on the shift start in Preferences.
   B is the shift running now, C follows it, A precedes it.
   The analysts on the floor are shift B's crew; crews A and C exist
   only in analytics and handover records.
   ========================================================= */
const SHIFT_KEYS = ['A', 'B', 'C'];
const shiftLabel = k => k === 'B' ? prefs.shiftName : 'Shift ' + k;
const shiftAnchor = () => { const [h, m] = (isTime(prefs.shiftStart) ? prefs.shiftStart : '14:00').split(':').map(Number); return h * 60 + m; };
// Start time of the shift that contains t
function shiftStartOf(t){
  const d = new Date(t), mins = d.getHours() * 60 + d.getMinutes(), a = shiftAnchor();
  const into = ((mins - a) % 480 + 480) % 480;
  return t - into * MIN - d.getSeconds() * 1000 - d.getMilliseconds();
}
// B is always the shift running now (the crew on the floor); C comes next, A came before.
// Each crew keeps the same time of day, because three 8-hour shifts make a day.
function shiftOf(t){ const k = Math.round((shiftStartOf(t) - shiftStartOf(T0)) / (8 * HR)); return ['B', 'C', 'A'][((k % 3) + 3) % 3]; }
function shiftWindow(k){
  const s = shiftStartOf(T0) + ({B:0, C:8, A:-8})[k] * HR, f = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  return f(s) + '–' + f(s + 8 * HR);
}

const TEAMS = {lead:'Shift leads', triage:'Triage (L1)', invest:'Investigation (L2)', respond:'Response (L3)', hunt:'Hunt & detection'};
const teamOf = tier => ({Lead:'lead', L1:'triage', L2:'invest', L3:'respond', Hunt:'hunt', DE:'hunt'})[tier] || 'triage';
const OFF_CREWS = {
  A:[['xa1', 'Adwoa Boakye', 'Lead'], ['xa2', 'Samuel Ofori', 'L3'], ['xa3', 'Hana Kobayashi', 'L2'], ['xa4', 'Nana Yeboah', 'L2'], ['xa5', 'Lukas Weber', 'L1'], ['xa6', 'Aisha Bello', 'L1'], ['xa7', 'Rui Costa', 'L1']],
  C:[['xc1', 'Femi Adeyemi', 'Lead'], ['xc2', 'Zara Ahmed', 'L3'], ['xc3', 'Kwesi Ansah', 'L2'], ['xc4', 'Elena Petrova', 'L2'], ['xc5', 'Tunde Bakare', 'L1'], ['xc6', 'Mei Lin', 'L1'], ['xc7', 'Yusuf Kamara', 'L1']],
};
const ROSTER = [
  ...ANALYSTS.map(a => ({id:a.id, name:a.name, tier:a.tier, shift:'B', team:teamOf(a.tier), onFloor:true})),
  ...Object.entries(OFF_CREWS).flatMap(([s, l]) => l.map(([id, name, tier]) => ({id, name, tier, shift:s, team:teamOf(tier), onFloor:false}))),
];
const rosterById = Object.fromEntries(ROSTER.map(p => [p.id, p]));
const crewOf = s => ROSTER.filter(p => p.shift === s);
const crewLead = s => crewOf(s).find(p => p.tier === 'Lead');
