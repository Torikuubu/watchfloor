const HOSTS = ['srv-web-01','srv-web-02','dc-01','wks-fin-12','wks-hr-04','wks-eng-21','db-pg-02','vpn-gw-01','mail-gw-01','k8s-node-07','wks-ops-09','fs-01','wks-fin-03','srv-app-05'];
const EXT_IPS = ['203.0.113.45','198.51.100.23','192.0.2.77','203.0.113.190','198.51.100.164'];
const SEV_ORDER = {critical:0, high:1, medium:2, low:3};
const SEV_LABEL = {critical:'Critical', high:'High', medium:'Medium', low:'Low'};
const STATUS = {new:'New', triage:'Triage', in_progress:'In progress', contained:'Contained', resolved:'Resolved', false_positive:'False positive'};
const STATUS_COLOR = {new:'var(--accent)', triage:'var(--med)', in_progress:'var(--st-working)', contained:'var(--low)', resolved:'var(--st-available)', false_positive:'var(--faint)'};
const STATE = {
  critical:{label:'Critical open', color:'var(--st-critical)', hex:'#FF4D5E', desc:'Has an unresolved critical or high incident, or a breached SLA'},
  help:{label:'Needs help', color:'var(--st-help)', hex:'#C084FC', desc:'Asked for help on an incident'},
  working:{label:'Working', color:'var(--st-working)', hex:'#F5B03C', desc:'Working on medium or low incidents'},
  available:{label:'Available', color:'var(--st-available)', hex:'#34D399', desc:'At desk with no open incidents'},
  away:{label:'Away', color:'var(--st-away)', hex:'#7C879C', desc:'On shift but away from desk'},
  empty:{label:'Empty desk', color:'var(--st-empty)', hex:'#3A4458', desc:'No one assigned to this desk'},
};
const STATE_ORDER = ['critical','help','working','available','away','empty'];

let scenariosReady = false; // set by 04c-data-scenarios.js; after that, new incidents get a full story
let incSeq = 4120;
const incidents = [];
const SEED_INC = [
  // template, severity, status, assignee, minutes ago, host, src ip, extras
  [2,'critical','in_progress','a1',38,'fs-01','10.20.8.31'],
  [8,'critical','triage','a9',22,'wks-fin-12','10.20.4.15'],
  [0,'high','in_progress','a4',310,'vpn-gw-01','203.0.113.45'],
  [12,'high','in_progress','a6',95,'dc-01','10.20.1.10',{help:true}],
  [1,'medium','in_progress','a2',70,'wks-hr-04','10.20.5.22'],
  [10,'medium','triage','a4',44,'wks-eng-21','10.20.6.40'],
  [6,'medium','in_progress','a4',130,'srv-web-02','10.20.2.12'],
  [15,'low','triage','a4',55,'wks-ops-09','10.20.7.9'],
  [16,'medium','in_progress','a4',160,'mail-gw-01','198.51.100.23'],
  [14,'high','contained','a12',200,'srv-web-01','10.20.2.11'],
  [3,'high','new',null,9,'wks-hr-04','10.20.5.22'],
  [4,'high','new',null,4,'k8s-node-07','10.20.9.7'],
  [13,'medium','new',null,16,'db-pg-02','10.20.3.5'],
  [7,'low','new',null,27,'vpn-gw-01','192.0.2.77'],
  [11,'medium','triage','a15',80,'wks-fin-03','10.20.4.3'],
  [17,'low','in_progress','a0',50,'k8s-node-07','10.20.9.7'],
  [9,'medium','resolved','a8',400,'wks-fin-03','198.51.100.164',{res:330}],
  [5,'high','resolved','a11',600,'srv-web-02','203.0.113.190',{res:480}],
  [1,'medium','false_positive','a13',300,'wks-eng-21','10.20.6.12',{res:270}],
  [10,'low','resolved','a14',520,'wks-ops-09','10.20.7.9',{res:500}],
  [0,'medium','resolved','a3',700,'srv-app-05','203.0.113.45',{res:610}],
  [8,'high','resolved','a9',820,'wks-hr-04','10.20.5.31',{res:700}],
  [16,'medium','resolved','a7',260,'mail-gw-01','198.51.100.23',{res:215}],
];
function relatedAlerts(t, host, ip, created, n){
  const out = [];
  for (let k = 0; k < n; k++) out.push({t: created - (n - k) * (20000 + rnd()*60000), rule:t.rule, level:t.level, agent:host, ip, text:t.title});
  return out;
}
function makeIncident(tplIdx, sev, status, assignee, createdAt, host, ip, extra){
  const t = TPL[tplIdx];
  const inc = {
    id:'INC-' + (incSeq++), tpl:tplIdx, title:t.title, severity:sev, status, assignee,
    created:createdAt, updated:createdAt, host, ip, rule:t.rule, level:t.level, groups:t.groups,
    tactic:t.tactic, tech:t.tech, techName:t.techName, desc:t.desc, help:!!(extra && extra.help),
    alertCount: 1 + Math.floor(rnd()*28), ackAt:null, resolvedAt:null, notes:[], timeline:[], done:[],
    liveChain:(extra && extra.liveChain) || null // alerts grouped by the live correlator, if it created this incident
  };
  inc.alerts = relatedAlerts(t, host, ip, createdAt, Math.min(inc.alertCount, 5));
  inc.timeline.push({t:createdAt, text:`Wazuh rule ${t.rule} (level ${t.level}) fired on ${host}`, c:'var(--faint)'});
  inc.timeline.push({t:createdAt + 20000, text:'Incident opened by correlation', c:'var(--accent)'});
  if (assignee){
    const at = createdAt + (2 + rnd()*10) * MIN;
    inc.ackAt = at;
    inc.timeline.push({t:at, text:`Assigned to ${analystById[assignee].name}`, c:'var(--accent)'});
    if (status !== 'new' && status !== 'triage'){ inc.timeline.push({t:at + 6*MIN, text:'Status changed to In progress', c:'var(--st-working)'}); }
    if (status === 'contained'){ inc.timeline.push({t:at + 40*MIN, text:`Host ${host} isolated from network`, c:'var(--low)'}); }
  }
  if (inc.help) inc.timeline.push({t:createdAt + 60*MIN, text:'Help requested from L3', c:'var(--st-help)'});
  if (extra && extra.res){
    inc.resolvedAt = now() - extra.res * MIN;
    inc.timeline.push({t:inc.resolvedAt, text: status === 'false_positive' ? 'Closed as false positive' : 'Resolved and closed', c:'var(--st-available)'});
  }
  inc.updated = inc.timeline[inc.timeline.length - 1].t;
  if (scenariosReady){ enrichIncident(inc); linkChainAlerts(inc); }
  return inc;
}
SEED_INC.forEach(r => incidents.push(makeIncident(r[0], r[1], r[2], r[3], T0 - r[4]*MIN, r[5], r[6], r[7])));
incidents.forEach(i => {
  const pb = playbookFor(i); if (!pb) return;
  const closed = i.status === 'resolved' || i.status === 'false_positive';
  const n = closed ? pb.steps.length : i.status === 'contained' ? pb.steps.length - 2 : i.status === 'in_progress' ? 2 : i.status === 'triage' ? 1 : 0;
  i.done = pb.steps.slice(0, Math.max(0, n)).map(s => s.id);
});

const NOISE = [
  [3,5501,'PAM: Login session opened','',30],
  [3,60106,'Windows logon success','',26],
  [5,5716,'sshd: authentication failed','Credential Access',14],
  [7,550,'Integrity checksum changed','',8],
  [3,502,'Wazuh agent started','',4],
  [5,31101,'Web server 400 error code','',9],
  [6,31151,'Multiple web server 400 error codes from same source','Discovery',4],
  [10,60204,'Multiple Windows logon failures','Credential Access',3],
  [8,92154,'Scheduled task created','Persistence',2],
  [4,2902,'New dpkg package installed','',3],
  [5,60122,'Windows logon failure','Credential Access',8],
  [12,87105,'VirusTotal: malicious file detected','Execution',1],
  [11,100510,'DNS query with high-entropy subdomain','Exfiltration',1],
];
const NOISE_W = NOISE.reduce((s,n) => s + n[4], 0);
let alertSeq = 900120;
function makeAlert(t, rand){
  rand = rand || Math.random;
  let x = rand() * NOISE_W, n = NOISE[0];
  for (const row of NOISE){ x -= row[4]; if (x <= 0){ n = row; break; } }
  const internal = '10.20.' + Math.floor(rand()*9+1) + '.' + Math.floor(rand()*200+5);
  return {id: alertSeq++, t, level:n[0], rule:n[1], desc:n[2], tactic:n[3], agent: HOSTS[Math.floor(rand()*HOSTS.length)], ip: rand() < .3 ? EXT_IPS[Math.floor(rand()*EXT_IPS.length)] : internal, promoted:false};
}
const alerts = [];
for (let k = 0; k < 140; k++) alerts.push(makeAlert(T0 - k * (40000 + rnd()*70000), rnd));

// Hourly alert volume, oldest -> current hour. Sample curve with a mid-day peak and two spikes.
const hourly = [], hourlyHigh = [];
for (let k = 23; k >= 0; k--){
  const hr = new Date(T0 - k*HR).getHours();
  const base = 240 + 150*Math.sin((hr - 8) / 24 * Math.PI * 2) + rnd()*60;
  const spike = (k === 5 ? 210 : 0) + (k === 15 ? 120 : 0);
  hourly.push(Math.round(base + spike));
  hourlyHigh.push(Math.round((base * .035) + spike * .22 + rnd()*4));
}

const NOISY_RULES = [
  [5501,'PAM: Login session opened',3,1842,'Suppress for service accounts'],
  [60106,'Windows logon success',3,1427,'Lower to level 0 for workstations'],
  [5716,'sshd: authentication failed',5,611,'Correlate instead of alerting each'],
  [550,'Integrity checksum changed',7,288,'Exclude log and cache paths'],
  [31101,'Web server 400 error code',5,240,'Raise frequency threshold'],
  [60204,'Multiple Windows logon failures',10,74,''],
];

