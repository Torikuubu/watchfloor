/* =========================================================
   Live simulation (sample events)
   ---------------------------------------------------------
   Two parts:
   1. Story engine: plays out short attack stories, one step per tick,
      mixed into the normal background noise.
   2. Correlator: rules that watch the alert stream and group related
      alerts into one incident, raising severity when the story gets worse.
   Everything here is simulated. Nothing reads real telemetry.
   ========================================================= */
let liveTimer = null;
function restartLive(){
  clearInterval(liveTimer);
  if (prefs.live) liveTimer = setInterval(simulate, Math.max(3, prefs.liveInterval) * 1000);
  renderShift();
}

/* ---------- 1. Story engine */
const pickOf = l => l[Math.floor(Math.random() * l.length)];
const LIVE_STORIES = [
  {key:'takeover', name:'Account takeover on a Linux server', hosts:['srv-app-05', 'k8s-node-07', 'db-pg-02'], external:true, steps:[
    {rule:5716, level:5, desc:'sshd: authentication failed', tactic:'Credential Access', count:5},
    {rule:5710, level:5, desc:'sshd: attempt to log in with a non-existent user', tactic:'Credential Access', count:3},
    {rule:5716, level:5, desc:'sshd: authentication failed', tactic:'Credential Access', count:5},
    {rule:5715, level:3, desc:'sshd: authentication success (svc-deploy)', tactic:'Initial Access', count:1, wait:2},
    {rule:5402, level:8, desc:'Successful sudo to ROOT executed (svc-deploy)', tactic:'Privilege Escalation', count:1},
  ]},
  {key:'phish', name:'Phishing leads to credential entry', hosts:['wks-fin-12', 'wks-fin-03', 'wks-eng-21', 'wks-ops-09'], steps:[
    {rule:100610, level:5, desc:'Mail gateway: message from payroll-update@hr-portal.example delivered', tactic:'Initial Access', count:1, agent:'mail-gw-01'},
    {rule:100620, level:10, desc:'Proxy: link to hr-portal-login.example opened', tactic:'Initial Access', count:1, wait:2},
    {rule:100621, level:10, desc:'Proxy: form POST to hr-portal-login.example', tactic:'Credential Access', count:1},
  ]},
  {key:'download', name:'Malicious download', hosts:['wks-fin-12', 'wks-hr-04', 'wks-eng-21'], steps:[
    {rule:100640, level:5, desc:'Proxy: download of Statement_0425.pdf.exe from bank-notice.example', tactic:'Initial Access', count:1},
    {rule:554, level:5, desc:'New file in Downloads: Statement_0425.pdf.exe', tactic:'Execution', count:1},
    {rule:87105, level:12, desc:'VirusTotal (simulated lookup): 41/70 engines detect Statement_0425.pdf.exe', tactic:'Execution', count:1},
  ]},
  {key:'beacon', name:'Command-and-control beaconing', hosts:['wks-hr-04', 'srv-app-05', 'wks-ops-09'], steps:[
    {rule:100318, level:6, desc:'DNS lookup: cdn-metrics.example → 198.51.100.91', tactic:'Command and Control', count:1},
    {rule:100320, level:12, desc:'Firewall: allowed connection to listed C2 address 198.51.100.91', tactic:'Command and Control', count:2},
    {rule:100320, level:12, desc:'Firewall: allowed connection to listed C2 address 198.51.100.91', tactic:'Command and Control', count:2},
  ]},
];
// Stories run in a fixed rotation (account takeover first) with a short pause between them,
// so every pattern shows up within a few minutes of watching.
let liveStory = null, storyIdx = 0, storyCooldown = 2;
function storyTick(){
  if (!liveStory){
    if (--storyCooldown > 0) return [];
    const def = LIVE_STORIES[storyIdx++ % LIVE_STORIES.length];
    const host = pickOf(def.hosts);
    liveStory = {def, host, user:HOST_USER[host] || null, ip:def.external ? pickOf(['203.0.113.77', '198.51.100.140', '192.0.2.201']) : (AGENTS.find(a => a.name === host) || {ip:'10.20.4.40'}).ip, step:0, wait:0};
  }
  if (liveStory.wait > 0){ liveStory.wait--; return []; }
  const s = liveStory.def.steps[liveStory.step];
  const out = [];
  for (let k = 0; k < s.count; k++){
    out.push({id:alertSeq++, t:now() - (s.count - k) * 900, level:s.level, rule:s.rule, desc:s.desc, tactic:s.tactic, agent:s.agent || liveStory.host, ip:liveStory.ip, user:liveStory.user, story:liveStory.def.key, target:liveStory.host, promoted:false});
  }
  liveStory.wait = s.wait || 0;
  if (++liveStory.step >= liveStory.def.steps.length){ liveStory = null; storyCooldown = 4 + Math.floor(Math.random() * 4); }
  return out;
}

/* ---------- 2. Correlator */
const CORR_WINDOW = 30 * MIN;
const recentAlerts = pred => alerts.filter(a => now() - a.t <= CORR_WINDOW && pred(a));
const chainItem = (a, why) => ({id:a.id, t:a.t, rule:a.rule, level:a.level, desc:a.desc, n:1, why, agent:a.agent, ip:a.ip});
const openByKey = key => incidents.find(i => isOpen(i) && i.corrKey === key);
const STORY_DETAIL = {
  takeover:(h, ip) => ({story:`${ip} tried passwords against SSH on ${h}, then logged in as svc-deploy. The correlator grouped the failures and the success into this incident.`, users:['svc-deploy'],
    iocs:[{type:'IP address', value:ip, verdict:'Malicious', note:'Source of the password attempts'}, {type:'Account', value:'svc-deploy', verdict:'Compromised'}],
    actions:[['Containment', `Block ${ip} at the perimeter firewall`], ['Containment', 'Disable svc-deploy and revoke its SSH keys'], ['Remediation', 'Allow key-only SSH logins']]}),
  phish:(h, ip, u) => ({story:`${PEOPLE[u] ? PEOPLE[u].name : 'A user'} received a fake payroll message and opened its link to hr-portal-login.example on ${h}.`, users:[u].filter(Boolean),
    iocs:[{type:'Domain', value:'hr-portal-login.example', verdict:'Malicious'}, {type:'Sender', value:'payroll-update@hr-portal.example', verdict:'Malicious'}],
    actions:[['Containment', 'Remove the message from all mailboxes'], ['Containment', 'Block hr-portal-login.example'], ['Remediation', 'Check whether credentials were entered']]}),
  download:(h, ip, u) => ({story:`${PEOPLE[u] ? PEOPLE[u].name : 'A user'} downloaded Statement_0425.pdf.exe on ${h}. A simulated VirusTotal lookup flags it as malicious. The download and the new file were grouped with the detection.`, users:[u].filter(Boolean),
    iocs:[{type:'Domain', value:'bank-notice.example', verdict:'Malicious'}, {type:'File name', value:'Statement_0425.pdf.exe', verdict:'Malicious'}],
    actions:[['Containment', `Isolate ${h}`], ['Containment', 'Block bank-notice.example'], ['Remediation', 'Search other agents for the same file']]}),
  beacon:(h) => ({story:`${h} looked up cdn-metrics.example and then repeatedly connected to 198.51.100.91, an address on the sample C2 list. Repeated connections look like beaconing.`, users:[],
    iocs:[{type:'IP address', value:'198.51.100.91', verdict:'Malicious'}, {type:'Domain', value:'cdn-metrics.example', verdict:'Malicious'}],
    actions:[['Containment', 'Block 198.51.100.91 and cdn-metrics.example'], ['Containment', `Isolate ${h} if confirmed`], ['Remediation', 'Find the process making the connections']]}),
};
function createCorrelated(tpl, sev, a, key, items, rule){
  const chain = items.map(([x, why]) => chainItem(x, why)).sort((p, q) => p.t - q.t);
  const host = a.target || a.agent;
  const inc = makeIncident(tpl, sev, 'new', null, now(), host, a.ip, {liveChain:chain});
  inc.corrKey = key;
  const d = STORY_DETAIL[a.story] && STORY_DETAIL[a.story](host, a.ip, a.user);
  if (d){
    Object.assign(inc, {story:d.story, users:d.users, iocs:d.iocs.map(o => Object.assign({firstSeen:chain[0].t}, o)),
      actions:d.actions.map(([kind, text], k) => ({id:inc.id + '-a' + k, kind, text, state:'planned', by:null})), evidence:[]});
  }
  items.forEach(([x]) => { x.promoted = inc.id; });
  const opened = inc.timeline.find(e => e.text === 'Incident opened by correlation');
  if (opened) opened.text = `Opened by correlation rule: ${rule}`;
  incidents.unshift(inc);
  if (prefs.notifyCritical && (sev === 'critical' || sev === 'high')) notify(`New ${SEV_LABEL[sev].toLowerCase()} incident`, `${inc.id} · ${inc.title} on ${inc.host}`, sevColor(sev), inc.id);
  chatNotify(sev === 'critical' || sev === 'high' ? sev : null, `New ${SEV_LABEL[sev].toLowerCase()} incident: ${inc.title}`, `${inc.id} on ${inc.host} · ${chain.length} correlated alerts`, inc.id);
  return inc;
}
function attachAlerts(inc, items){
  items.forEach(([x, why]) => { if (x.promoted) return; x.promoted = inc.id; inc.chain.push(chainItem(x, why)); });
  inc.chain.sort((p, q) => p.t - q.t);
  inc.alertCount = inc.chain.reduce((s, c) => s + c.n, 0);
  inc.updated = now();
}
function raiseSeverity(inc, sev, why){
  if (SEV_ORDER[sev] >= SEV_ORDER[inc.severity]) return;
  inc.severity = sev; inc.priority = priorityOf(sev, inc.host);
  inc.timeline.push({t:now(), text:`Severity raised to ${SEV_LABEL[sev]}: ${why}`, c:'var(--crit)', by:'Correlation engine'});
  notify(`${inc.id} raised to ${SEV_LABEL[sev].toLowerCase()}`, why, sevColor(sev), inc.id);
  if (sev === 'critical') chatNotify('critical', `${inc.id} raised to critical`, `${inc.title} · ${why}`, inc.id);
}
function correlate(batch){
  batch.forEach(a => {
    // Rule 1: 8+ failed logins then a success from the same IP to the same host -> one account-compromise incident
    if (a.rule === 5715){
      const fails = recentAlerts(x => (x.rule === 5716 || x.rule === 5710) && x.agent === a.agent && x.ip === a.ip && !x.promoted);
      const key = `acct:${a.agent}:${a.ip}`;
      if (fails.length >= 8 && !openByKey(key)) createCorrelated(0, 'high', a, key, [...fails.map(f => [f, 'Same source IP, same target host']), [a, 'Success from the IP that was brute-forcing']], `${fails.length} failed logins followed by a success from ${a.ip}`);
    }
    // ...and privilege use on that host within 30 minutes joins the same incident and makes it critical
    if (a.rule === 5402){
      const inc = incidents.find(i => isOpen(i) && i.corrKey && i.corrKey.startsWith(`acct:${a.agent}:`));
      if (inc){
        attachAlerts(inc, [[a, 'Privilege use on the same host within 30 minutes of the suspicious login']]);
        if (!/sudo/.test(inc.story)) inc.story += ' Minutes later the same account used sudo to become root, so the incident was raised to critical.';
        raiseSeverity(inc, 'critical', 'Privilege escalation after a brute-forced login');
      }
    }
    // Rule 2: phishing link opened after the message was delivered to the same user
    if (a.rule === 100620 && a.user){
      const key = `phish:${a.user}`;
      if (!openByKey(key)){
        const mail = recentAlerts(x => x.rule === 100610 && x.user === a.user && !x.promoted);
        createCorrelated(16, 'medium', a, key, [...mail.map(m => [m, 'Message delivered to the same user']), [a, 'Link from that message opened']], 'Phishing link opened after delivery');
      }
    }
    if (a.rule === 100621 && a.user){
      const inc = openByKey(`phish:${a.user}`);
      if (inc){
        attachAlerts(inc, [[a, 'Form submitted on the phishing site by the same user']]);
        if (!/form/.test(inc.story)) inc.story += ' They then submitted the site\'s login form, so credentials were probably entered and the incident was raised to high.';
        raiseSeverity(inc, 'high', 'Credentials were probably submitted');
      }
    }
    // Rule 3: malware detection pulls in the download and file creation on the same host
    if (a.rule === 87105 && a.story){
      const key = `mal:${a.agent}`;
      if (!openByKey(key)){
        const prior = recentAlerts(x => (x.rule === 100640 || x.rule === 554) && x.agent === a.agent && !x.promoted);
        createCorrelated(8, 'critical', a, key, [...prior.map(p => [p, 'Same host, minutes before the detection']), [a, 'Hash lookup of the new file']], 'Malware detection with its download trail');
      }
    }
    // Rule 4: 3+ connections to the same C2 address from one host -> beaconing incident
    if (a.rule === 100320 && a.story){
      const key = `c2:${a.agent}`, conns = recentAlerts(x => x.rule === 100320 && x.agent === a.agent);
      const inc = openByKey(key);
      if (inc) attachAlerts(inc, [[a, 'Another connection to the same C2 address']]);
      else if (conns.length >= 3){
        const dns = recentAlerts(x => x.rule === 100318 && x.agent === a.agent && !x.promoted);
        createCorrelated(4, 'high', a, key, [...dns.map(d => [d, 'Name that resolves to the C2 address']), ...conns.map(c => [c, 'Repeated connection to the same C2 address'])], `${conns.length} connections to a listed C2 address`);
      }
    }
  });
}

/* ---------- tick */
function simulate(){
  const n = 1 + Math.floor(Math.random() * 3);
  const batch = [];
  for (let k = 0; k < n; k++) batch.push(makeAlert(now()));
  batch.push(...storyTick());
  batch.forEach(al => { alerts.unshift(al); hourly[23]++; if (al.level >= 10) hourlyHigh[23]++; });
  alerts.sort((a, b) => b.t - a.t);
  if (alerts.length > 500) alerts.length = 500;
  correlate(batch);

  const r = Math.random();
  const open = incidents.filter(isOpen);
  if (r < .2){
    // Never move an incident someone is working on in this browser, or has open on screen
    const mine = i => i.userTouched || i.id === caseId || i.id === drawerInc;
    const cand = open.filter(i => i.assignee && !mine(i));
    if (cand.length){
      const i = cand[Math.floor(Math.random() * cand.length)];
      const next = {new:'triage', triage:'in_progress', in_progress:Math.random() < .5 ? 'contained' : 'resolved', contained:'resolved'}[i.status];
      if (i.help && Math.random() < .5) setHelp(i, false);
      else if (next) setStatus(i, next, analystById[i.assignee].name);
    }
  } else if (r < .34){
    const un = open.filter(i => !i.assignee && !i.userTouched).sort((p, q) => sevSortKey(p) - sevSortKey(q))[0];
    if (un){ const b = bestAvailable(un); if (b) assign(un, b.id, 'Auto-assignment (simulated)'); }
  } else if (r < .38){
    const cand = open.filter(i => i.assignee && !i.help && !i.userTouched && (i.severity === 'high' || i.severity === 'critical'));
    if (cand.length) setHelp(cand[Math.floor(Math.random() * cand.length)], true);
  } else if (r < .42){
    const a = ANALYSTS[1 + Math.floor(Math.random() * (ANALYSTS.length - 1))];
    if (a.presence === 'away' || Math.random() < .3){ a.presence = a.presence === 'away' ? 'online' : 'away'; }
  }
  if (Math.random() < .07){
    const up = AGENTS.filter(a => a.status === 'active' && !a.silent && a.group === 'workstations');
    const down = AGENTS.filter(a => a.status === 'disconnected' && a.group === 'workstations');
    if (down.length && Math.random() < .5){ const a = down[Math.floor(Math.random() * down.length)]; a.status = 'active'; a.lastKA = now(); a.lastEvent = now(); a.eps = 2 + Math.floor(Math.random() * 5); }
    else if (up.length){ const a = up[Math.floor(Math.random() * up.length)]; a.status = 'disconnected'; a.lastKA = now(); a.eps = 0; chatNotify('agent', `Agent disconnected: ${a.name}`, `${a.os} · ${a.ip} · group ${a.group}`); }
  }
  AGENTS.forEach(a => { if (a.status === 'active'){ a.lastKA = now() - Math.random() * 30000; if (!a.silent) a.lastEvent = now() - Math.random() * 60000; } });
  refresh();
}
