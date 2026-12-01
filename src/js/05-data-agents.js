/* ---------- Wazuh agents (sample) */
const MANAGER_VERSION = '4.9.2';
const AGENT_PROBLEMS = {
  'srv-backup-01':{status:'disconnected', ka:3*24*60}, 'wks-sales-12':{status:'disconnected', ka:5*60}, 'wks-exec-01':{status:'disconnected', ka:26*60},
  'srv-print-01':{status:'disconnected', ka:9*24*60, version:'4.7.5'}, 'srv-dev-07':{status:'never_connected'},
  'srv-log-01':{silent:180}, 'db-mssql-01':{silent:130, version:'4.8.1'},
  'fs-02':{version:'4.3.10'}, 'wks-legal-02':{version:'4.8.1'}, 'jump-01':{version:'4.8.1'}, 'wks-hr-11':{version:'4.7.5'},
};
const AGENT_NAMES = [...new Set([...HOSTS, 'wks-fin-01','wks-fin-07','wks-hr-11','wks-eng-02','wks-eng-14','wks-eng-30','wks-ops-03','wks-ops-15','wks-sales-05','wks-sales-12','wks-legal-02','wks-exec-01','wks-it-04','wks-it-09','srv-app-01','srv-app-02','srv-api-03','srv-ci-01','srv-log-01','srv-print-01','srv-backup-01','srv-dev-07','dc-02','k8s-node-01','k8s-node-02','k8s-node-03','db-pg-01','db-mssql-01','fs-02','jump-01'])];
const agentGroup = n => n.startsWith('wks') ? 'workstations' : n.startsWith('dc') ? 'domain-controllers' : n.startsWith('k8s') ? 'kubernetes' : n.startsWith('db') ? 'databases' : n.startsWith('fs') ? 'file-servers' : /^(mail|vpn|jump)/.test(n) ? 'dmz' : 'servers';
const OS_BY_GROUP = {
  workstations:['Windows 11 Pro 23H2','Windows 11 Enterprise 23H2','Windows 10 Enterprise 22H2','macOS 14 Sonoma'],
  servers:['Ubuntu 22.04 LTS','Red Hat Enterprise Linux 9.4','Debian 12','Windows Server 2022'],
  'domain-controllers':['Windows Server 2022'], kubernetes:['Ubuntu 22.04 LTS'], databases:['Red Hat Enterprise Linux 9.4','Windows Server 2022'],
  'file-servers':['Windows Server 2019','Windows Server 2022'], dmz:['Debian 12','Ubuntu 22.04 LTS'],
};
const EPS_BASE = {workstations:3, servers:25, 'domain-controllers':140, kubernetes:55, databases:30, 'file-servers':45, dmz:35};
const AGENTS = AGENT_NAMES.map((name, k) => {
  const p = AGENT_PROBLEMS[name] || {}, g = agentGroup(name), oses = OS_BY_GROUP[g];
  const status = p.status || 'active';
  const lastKA = status === 'active' ? T0 - rnd()*40000 : status === 'disconnected' ? T0 - p.ka*MIN : null;
  const lastEvent = status === 'never_connected' ? null : p.silent ? T0 - p.silent*MIN : status === 'disconnected' ? lastKA - 2*MIN : T0 - rnd()*90000;
  return {id:String(k + 1).padStart(3, '0'), name, ip:'10.20.' + (1 + Math.floor(rnd()*9)) + '.' + (10 + Math.floor(rnd()*230)),
    os:oses[Math.floor(rnd()*oses.length)], group:g, version:p.version || MANAGER_VERSION, status, lastKA, lastEvent, silent:!!p.silent,
    eps:status === 'active' && !p.silent ? Math.max(1, Math.round(EPS_BASE[g] * (0.6 + rnd()*0.9))) : 0, registered:T0 - (30 + Math.floor(rnd()*400)) * 24*HR};
});
const AGENT_STATE = {
  disconnected:{label:'Disconnected', c:'var(--crit)'}, never:{label:'Never connected', c:'var(--high)'},
  silent:{label:'Silent', c:'var(--med)'}, outdated:{label:'Outdated', c:'var(--low)'}, healthy:{label:'Healthy', c:'var(--st-available)'},
};
const AG_ORDER = ['disconnected','never','silent','outdated','healthy'];
function agentIssues(a){
  const out = [];
  if (a.status === 'disconnected') out.push('disconnected');
  if (a.status === 'never_connected') out.push('never');
  if (a.status === 'active' && a.lastEvent && now() - a.lastEvent > HR) out.push('silent');
  if (a.version !== MANAGER_VERSION && a.status !== 'never_connected') out.push('outdated');
  return out;
}
const agentState = a => agentIssues(a)[0] || 'healthy';
const agentDown = a => ['disconnected','never','silent'].includes(agentState(a));
const agoTxt = t => t == null ? 'Never' : now() - t < MIN ? 'Just now' : fmtDur(now() - t) + ' ago';

