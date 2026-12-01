
/* =========================================================
   Floor model: zones, workstation states, facility sample data
   Shared by the 3D room, the 2D plan and the floor panel.
   ========================================================= */
// rect: [x1, z1, x2, z2] in metres. cam: where the camera looks from, relative to the zone centre.
const ZONES = [
  {id:'ops', name:'Operations floor', rect:[-9, -8.4, 9, 3.2], purpose:'Tiered analyst rows facing the video wall. Triage and investigation happen here.', seats:18, cam:[0, 9, 11]},
  {id:'wall', name:'Video wall', rect:[-8, -10, 8, -8.4], purpose:'Shared situational view: queue, severity, alert volume and latest incidents.', seats:0, cam:[0, 3.5, 9]},
  {id:'command', name:'Command desk', rect:[-3, 4.4, 3, 7.4], purpose:'Raised shift-lead position with a view of the whole floor. Escalations land here.', seats:1, cam:[0, 5, 7]},
  {id:'intel', name:'Threat intelligence pod', rect:[-15, -10, -9.6, -3.2], purpose:'Threat hunting and detection engineering, away from the main floor\'s noise.', seats:2, cam:[3, 7, 7]},
  {id:'ir', name:'Incident response room', rect:[9.6, -10, 15, -3.2], purpose:'Glass room for major-incident bridges and war-room work.', seats:6, cam:[-3, 7, 7]},
  {id:'brief', name:'Briefing room', rect:[-15, 3.6, -9.6, 10], purpose:'Shift handovers, briefings and post-incident reviews.', seats:10, cam:[3, 7, -6]},
  {id:'infra', name:'Equipment room', rect:[9.6, 3.6, 15, 10], purpose:'Network and SOC infrastructure racks. Restricted access.', seats:0, cam:[-3, 6, -6]},
];
const zoneById = Object.fromEntries(ZONES.map(z => [z.id, z]));
const zoneCenter = z => [(z.rect[0] + z.rect[2]) / 2, (z.rect[1] + z.rect[3]) / 2];

// Workstation (machine) state, separate from the analyst's work state.
const WS = {
  active:{label:'Active', hex:'#3987e5', color:'var(--series-1)', desc:'Someone is at the desk and working'},
  idle:{label:'Idle', hex:'#8C97AC', color:'var(--muted)', desc:'Signed in, no activity for 20 minutes'},
  locked:{label:'Locked', hex:'#9085e9', color:'var(--st-help)', desc:'Screen locked while the analyst is away'},
  disconnected:{label:'Disconnected', hex:'#FF4D5E', color:'var(--crit)', desc:'Workstation offline or faulty'},
  unassigned:{label:'Unassigned', hex:'#3A4458', color:'var(--st-empty)', desc:'No analyst assigned to this desk'},
};
const WS_ORDER = ['active','idle','locked','disconnected','unassigned'];
// Last time each analyst did something recorded in Watchfloor (or a sample starting value)
ANALYSTS.forEach((a, k) => { a.lastSeen = T0 - ((k * 13) % 55 + 3) * MIN; });
function lastActivity(a){
  let t = a.lastSeen || 0;
  incidents.forEach(i => {
    i.timeline.forEach(e => { if (e.by === a.name && e.t > t) t = e.t; });
    i.notes.forEach(n => { if (n.by === a.name && n.t > t) t = n.t; });
  });
  return t;
}
function wsState(d){
  if (d.fault) return 'disconnected';
  const a = analystAtDesk(d.id);
  if (!a) return 'unassigned';
  if (a.presence === 'away') return 'locked';
  return openFor(a.id).length || now() - lastActivity(a) < 20 * MIN ? 'active' : 'idle';
}
function wsCounts(){ const c = {}; WS_ORDER.forEach(k => c[k] = 0); DESKS.forEach(d => c[wsState(d)]++); return c; }

// Facility sample data. This is NOT monitored: Watchfloor has no connection to these devices.
const RACKS = [
  {id:'R1', name:'Core network', units:['Core switch pair', 'Out-of-band management'], status:'Healthy'},
  {id:'R2', name:'Perimeter', units:['Firewall cluster', 'VPN concentrator'], status:'Healthy'},
  {id:'R3', name:'Log collection', units:['Log collectors (2)', 'Syslog relay'], status:'Warning', note:'Fan speed high on collector 2 (sample)'},
  {id:'R4', name:'Security analytics', units:['SIEM indexer nodes (3)', 'Search head'], status:'Healthy'},
  {id:'R5', name:'Storage and backup', units:['Evidence storage', 'Backup appliance'], status:'Healthy'},
];

// Which open incident would plausibly use the incident response room right now (simulated booking)
function irRoomUse(){
  return incidents.filter(i => isOpen(i) && i.priority === 'P1' && (i.status === 'in_progress' || i.status === 'contained')).sort((p, q) => p.created - q.created)[0] || null;
}
