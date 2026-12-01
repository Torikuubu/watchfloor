/* =========================================================
   Shift calendar, crews and teams (sample)
   Three 8-hour shifts on a grid anchored on the shift start in Preferences.
   B is the shift running now, C follows it, A precedes it.
   The analysts on the floor are shift B's crew; crews A and C exist
   only in analytics and handover records.
   ========================================================= */
const shiftLabel = k => k === 'B' ? prefs.shiftName : 'Shift ' + k;
// Shift arithmetic lives in src/domain/shifts.js; these use the shift start from Preferences and the app's start time
const shiftAnchor = () => shiftAnchorOf(prefs.shiftStart);
const shiftStartOf = t => shiftStartAt(t, shiftAnchor());
const shiftOf = t => shiftKeyAt(t, T0, shiftAnchor());
const shiftWindow = k => shiftWindowAt(k, T0, shiftAnchor());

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
