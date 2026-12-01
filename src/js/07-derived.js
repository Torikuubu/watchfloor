/* =========================================================
   Derived state
   ========================================================= */
const isOpen = i => i.status !== 'resolved' && i.status !== 'false_positive';
const slaDue = i => i.created + prefs.sla[i.severity] * MIN;
const slaBreached = i => isOpen(i) && now() > slaDue(i);
const openFor = id => incidents.filter(i => i.assignee === id && isOpen(i));
function analystState(a){
  if (!a) return 'empty';
  const open = openFor(a.id);
  if (open.some(i => i.help)) return 'help';
  if (open.some(i => (i.status !== 'contained' && (i.severity === 'critical' || i.severity === 'high')) || slaBreached(i))) return 'critical';
  if (a.presence === 'away') return 'away';
  if (open.length) return 'working';
  return 'available';
}
const deskState = d => analystState(analystAtDesk(d.id));
function startOfDay(){ const d = new Date(); d.setHours(0,0,0,0); return d.getTime(); }
function stateCounts(){
  const c = {critical:0, help:0, working:0, available:0, away:0, empty:0};
  DESKS.forEach(d => c[deskState(d)]++);
  return c;
}
function sevSortKey(i){ return SEV_ORDER[i.severity] * 1e13 - i.created / 1e3; }

