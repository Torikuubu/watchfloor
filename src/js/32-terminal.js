/* =========================================================
   SOC analyst terminal (simulated)
   A controlled command interpreter over Watchfloor's sample data.
   It never runs operating-system commands, makes no network calls,
   and every command is checked against the signed-in role.

   Layers, so a server-side, isolated executor can replace the local one later:
     termParse(line)        text -> {name, args, flags}          (pure)
     TERM_COMMANDS          registry: permission, help, run()     (run returns data, never DOM)
     termExecute(line, s)   permission check + audit + run        (the trust boundary)
     termRender(blocks)     data -> DOM using textContent only    (32b-terminal-ui.js)
   A future backend would expose termExecute as an API call: the
   browser sends {name, args, flags}, the server checks permissions,
   runs it in a sandbox and returns the same block format.
   ========================================================= */

/* ---------- Parsing */
// Splits on spaces, keeps "quoted strings" together, and reads --flag value / --flag=value / -f
function termParse(line){
  const toks = [], re = /"([^"]*)"|'([^']*)'|(\S+)/g; let m;
  const src = cleanText(line, 500);
  while ((m = re.exec(src))) toks.push(m[1] ?? m[2] ?? m[3]);
  const name = (toks.shift() || '').toLowerCase(), args = [], flags = {};
  for (let k = 0; k < toks.length; k++){
    const t = toks[k];
    const lf = t.match(/^--([a-z][\w-]*)(?:=(.*))?$/i), sf = t.match(/^-([a-z])$/i);
    if (lf){
      const key = lf[1].toLowerCase();
      if (lf[2] !== undefined) flags[key] = lf[2];
      else if (k + 1 < toks.length && !/^--?[a-z]/i.test(toks[k + 1])) flags[key] = toks[++k];
      else flags[key] = true;
    } else if (sf) flags[sf[1].toLowerCase()] = true;
    else args.push(t);
  }
  return {name, args, flags};
}
const termDur = s => { const m = String(s || '').match(/^(\d{1,4})(m|h|d)$/i); return m ? +m[1] * {m:MIN, h:HR, d:24 * HR}[m[2].toLowerCase()] : null; };
const termAgo = t => t ? fmtDur(now() - t).trim() + ' ago' : '—';
const termTime = t => t ? new Date(t).toLocaleString([], {month:'short', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:!prefs.h24}) : '—';
const termLimit = (f, d) => clampInt(f.limit ?? f.n, 1, 200, d);

/* ---------- Output blocks (plain data) */
const T = {
  text:(s, tone) => ({k:'text', s:String(s), tone}),
  ok:s => ({k:'text', s, tone:'ok'}), warn:s => ({k:'text', s, tone:'warn'}), err:s => ({k:'text', s, tone:'err'}), dim:s => ({k:'text', s, tone:'dim'}),
  head:s => ({k:'text', s, tone:'head'}),
  kv:rows => ({k:'kv', rows:rows.filter(r => r && r[1] !== undefined && r[1] !== null && r[1] !== '')}),
  table:(head, rows, opts) => ({k:'table', head, rows, more:opts && opts.more}),
  links:items => ({k:'links', items}),
};
// A link opens a Watchfloor page: {label, to:{view|case|incident|intel|hunt|analyst|agent}}
const L = (label, to) => ({label, to});

/* ---------- Lookups shared by commands */
const incById = id => incidents.find(i => i.id.toLowerCase() === String(id || '').toLowerCase()) || (/^\d+$/.test(id) ? incidents.find(i => i.id === 'INC-' + id) : null);
function findAnalyst(q){
  q = String(q || '').toLowerCase(); if (!q) return null;
  if (q === 'me'){ const a = me().analyst; return a ? analystById[a] : null; }
  const exact = ANALYSTS.find(a => a.id === q || a.name.toLowerCase() === q);
  if (exact) return exact;
  const pre = ANALYSTS.filter(a => a.name.toLowerCase().split(' ').some(p => p.startsWith(q)) || a.name.toLowerCase().startsWith(q));
  return pre.length === 1 ? pre[0] : pre.length > 1 ? {ambiguous:pre} : null;
}
const findHost = q => { q = String(q || '').toLowerCase(); return HOSTS.find(h => h === q) || (AGENTS.find(a => a.name === q) || {}).name || HOSTS.find(h => h.startsWith(q)) || null; };
const findPerson = q => { q = String(q || '').toLowerCase(); if (PEOPLE[q]) return q; return Object.keys(PEOPLE).find(k => PEOPLE[k].name.toLowerCase() === q || PEOPLE[k].name.toLowerCase().split(' ').includes(q)) || null; };
const sevTone = s => s === 'critical' ? 'err' : s === 'high' ? 'warn' : undefined;
const incRow = i => [i.id, SEV_LABEL[i.severity], i.priority || priorityOf(i.severity, i.host), STATUS[i.status], i.assignee ? analystById[i.assignee].name : 'Unassigned', i.host, termAgo(i.created), i.title];
const INC_HEAD = ['ID', 'Severity', 'Prio', 'Status', 'Owner', 'Host', 'Opened', 'Title'];
function suggestFrom(word, list){
  const d = (a, b) => { const m = Array.from({length:a.length + 1}, (_, i) => [i]); for (let j = 1; j <= b.length; j++) m[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return m[a.length][b.length]; };
  return list.map(x => [x, d(word, x)]).filter(([x, n]) => n <= Math.max(1, Math.floor(x.length / 3)) || x.startsWith(word)).sort((a, b) => a[1] - b[1]).slice(0, 3).map(x => x[0]);
}

/* ---------- Commands
   perm:       permission needed to run it at all (checked in termExecute)
   changes:    true when it changes data; needs --yes, and is written to the incident's activity log
   complete:   what Tab completes for the first argument */
const TERM_COMMANDS = {
  help:{group:'Terminal', usage:'help [command]', summary:'List commands, or show help for one command', complete:'command',
    run({args}){
      if (args[0]){
        const c = TERM_COMMANDS[termAlias(args[0])];
        if (!c) return [T.err(`No command called "${args[0]}". Type help to list commands.`)];
        return [T.head(c.usage), T.text(c.summary), c.detail ? T.dim(c.detail) : null, c.examples ? T.kv(c.examples.map(e => ['example', e])) : null,
          T.dim(`Needs: ${c.perm ? PERMS.find(p => p.id === c.perm).label : 'any signed-in role'}${c.changes ? ' · changes data, confirm with --yes' : ''}${can(c.perm || 'terminal.use') ? '' : ' · not available to your role'}`)].filter(Boolean);
      }
      const out = [T.head('Watchfloor terminal · simulated · runs against sample data only')];
      for (const g of ['Investigate', 'Respond', 'Team', 'Terminal']){
        const rows = Object.entries(TERM_COMMANDS).filter(([, c]) => c.group === g).map(([n, c]) => [c.usage, c.summary + (can(c.perm || 'terminal.use') ? '' : '  (not for your role)')]);
        out.push(T.text(g, 'sec'), T.table(['Command', 'What it does'], rows));
      }
      out.push(T.dim('Tab completes commands and names · ↑ ↓ history · Ctrl+L clears · help <command> for details'));
      return out;
    }},
  clear:{group:'Terminal', usage:'clear', summary:'Clear the screen', run:() => [{k:'clear'}]},
  history:{group:'Terminal', usage:'history', summary:'Commands you ran in this browser',
    run:({session}) => termHistory.length ? [T.table(['#', 'Command'], termHistory.slice(-30).map((h, k, a) => [String(termHistory.length - a.length + k + 1), h]))] : [T.dim('No history yet.')]},
  whoami:{group:'Terminal', usage:'whoami', summary:'Your account, role and what it allows',
    run(){ const u = me(), r = roleOf(u); return [T.kv([['user', dispName(u)], ['username', uname(u)], ['role', r.name], ['permissions', r.perms.length + ' of ' + PERMS.length], ['analyst profile', u.analyst ? analystById[u.analyst].name : 'none']]),
      T.dim('Roles are enforced in this browser only. A real deployment checks every command on the server.')]; }},
  date:{group:'Terminal', usage:'date', summary:'Current time and shift',
    run:() => [T.kv([['local', new Date().toString()], ['utc', new Date().toISOString()], ['shift', `${prefs.shiftName} · ${shiftWindow('B')}`]])]},

  incidents:{opts:['status', 'sev', 'owner', 'limit', 'n'], group:'Investigate', perm:'incidents.view', usage:'incidents [--status open|closed|all|<status>] [--sev <level>] [--owner <name|me|none>] [--limit n]', summary:'List incidents',
    examples:['incidents', 'incidents --sev critical', 'incidents --owner none', 'incidents --status all --limit 50'],
    run({flags}){
      const st = String(flags.status || 'open').toLowerCase(), sev = flags.sev ? String(flags.sev).toLowerCase() : null;
      if (sev && !SEV_LABEL[sev]) return [T.err(`Unknown severity "${flags.sev}". Use ${Object.keys(SEV_LABEL).join(', ')}.`)];
      const statusKey = Object.keys(STATUS).find(k => k === st || STATUS[k].toLowerCase() === st.replace(/_/g, ' '));
      if (!['open', 'closed', 'all'].includes(st) && !statusKey) return [T.err(`Unknown status "${flags.status}". Use open, closed, all or ${Object.keys(STATUS).join(', ')}.`)];
      let owner = null;
      if (flags.owner && flags.owner !== true){ if (String(flags.owner).toLowerCase() === 'none') owner = 'none'; else { owner = findAnalyst(flags.owner); if (!owner || owner.ambiguous) return [termWho(flags.owner, owner)]; } }
      const l = incidents.filter(i => (st === 'all' || (st === 'open' ? isOpen(i) : st === 'closed' ? !isOpen(i) : i.status === statusKey)) && (!sev || i.severity === sev) && (!owner || (owner === 'none' ? !i.assignee : i.assignee === owner.id)))
        .sort((a, b) => sevSortKey(a) - sevSortKey(b));
      const n = termLimit(flags, 25);
      if (!l.length) return [T.dim('No incidents match.')];
      return [T.table(INC_HEAD, l.slice(0, n).map(incRow), {more:l.length > n ? `${l.length - n} more · add --limit ${Math.min(200, l.length)}` : ''}),
        T.dim(`${l.length} incident${l.length === 1 ? '' : 's'} · ${l.filter(slaBreached).length} past target`), T.links([L('Open incident list', {view:'incidents'})])];
    }},
  incident:{ctx:true, group:'Investigate', perm:'incidents.view', usage:'incident <ID>', summary:'Details, alerts, indicators and actions for one incident', complete:'incident', examples:['incident INC-4121', 'incident 4121'],
    run({args}){
      const i = incById(args[0]); if (!args[0]) return [T.err('Which incident? For example: incident INC-4121')]; if (!i) return [termNoInc(args[0])];
      const a = i.assignee && analystById[i.assignee];
      return [T.head(`${i.id} · ${i.title}`),
        T.kv([['severity', SEV_LABEL[i.severity]], ['priority', i.priority || priorityOf(i.severity, i.host)], ['status', STATUS[i.status]], ['owner', a ? a.name : 'Unassigned'], ['host', `${i.host} (${ASSET_LABEL(i.host)})`], ['source ip', i.ip],
          ['users', (i.users || []).join(', ')], ['opened', termTime(i.created)], ['target', isOpen(i) ? (slaBreached(i) ? `breached ${fmtDur(now() - slaDue(i)).trim()} ago` : `due in ${fmtDur(slaDue(i) - now()).trim()}`) : 'closed'], ['tactic', i.tactic]]),
        i.story ? T.dim(i.story) : null,
        (i.chain || []).length ? T.table(['Time', 'Level', 'Rule', 'Alert'], i.chain.slice(0, 12).map(c => [fmtClockS(c.t), String(c.level), String(c.rule), c.desc + (c.n > 1 ? ` (×${c.n})` : '')])) : null,
        (i.iocs || []).length ? T.table(['Indicator', 'Type', 'Verdict'], i.iocs.map(o => [o.value, o.type, o.verdict || ''])) : null,
        (i.actions || []).length ? T.table(['#', 'Action', 'State', 'Automation'], i.actions.map((x, k) => [String(k + 1), x.text, ACTION_STATE[x.state], (autoFor(x) || {}).label || ''])) : null,
        T.links([L('Open investigation', {case:i.id}), L('Quick look', {incident:i.id}), L(`Search logs for ${i.host}`, {hunt:`host:${i.host}`})])].filter(Boolean);
    }},
  open:{group:'Investigate', usage:'open <ID | page>', summary:'Open an incident workspace or a Watchfloor page', complete:'open', examples:['open INC-4121', 'open hunt', 'open floor'],
    run({args}){
      const t = String(args[0] || '').toLowerCase();
      if (!t) return [T.err(`Open what? An incident ID or one of: ${Object.keys(VIEWS).filter(v => v !== 'case').join(', ')}`)];
      const i = incById(t);
      if (i){ if (!can('incidents.view')) return [termDenied('incidents.view')]; return [T.ok(`Opening ${i.id}`), {k:'go', to:{case:i.id}}]; }
      if (VIEWS[t] && t !== 'case'){ if (!viewAllowed(t)) return [termDenied(VIEWS[t].perm)]; return [T.ok(`Opening ${VIEWS[t].title}`), {k:'go', to:{view:t}}]; }
      return [T.err(`"${args[0]}" is not an incident ID or a page.`)];
    }},
  alerts:{opts:['level', 'host', 'ip', 'since', 'limit', 'n'], group:'Investigate', perm:'incidents.view', usage:'alerts [text] [--level n] [--host h] [--ip x] [--since 30m|2h|1d] [--limit n]', summary:'Search the alert stream', complete:'host',
    examples:['alerts --level 10', 'alerts ssh --since 2h', 'alerts --ip 203.0.113.45'],
    run({args, flags}){
      const q = args.join(' ').toLowerCase(), lvl = flags.level !== undefined ? clampInt(flags.level, 0, 15, null) : 0, since = flags.since ? termDur(flags.since) : 24 * HR;
      if (lvl === null) return [T.err('--level needs a number from 0 to 15.')];
      if (!since) return [T.err('--since needs a duration like 30m, 2h or 1d.')];
      const host = flags.host ? findHost(flags.host) : null; if (flags.host && !host) return [T.err(`Unknown host "${flags.host}".`)];
      const l = alerts.filter(a => a.t >= now() - since && a.level >= lvl && (!host || a.agent === host) && (!flags.ip || a.ip === flags.ip) && (!q || [a.desc, a.rule, a.agent, a.ip, a.tactic].join(' ').toLowerCase().includes(q)));
      const n = termLimit(flags, 25);
      if (!l.length) return [T.dim('No alerts match.')];
      return [T.table(['Time', 'Level', 'Rule', 'Agent', 'Source', 'Description'], l.slice(0, n).map(a => [fmtClockS(a.t), String(a.level), String(a.rule), a.agent, a.ip, a.desc]), {more:l.length > n ? `${l.length - n} more · add --limit` : ''}),
        T.dim(`${l.length} alert${l.length === 1 ? '' : 's'} · ${l.filter(a => a.level >= 10).length} at level 10+`), T.links([L('Open alert stream', {view:'alerts'})])];
    }},
  host:{group:'Investigate', perm:'incidents.view', usage:'host <name>', summary:'Asset, owner, agent status, incidents and activity for a host', complete:'host', examples:['host wks-fin-12', 'host dc-01'],
    run({args}){
      const h = findHost(args[0]); if (!args[0]) return [T.err('Which host? For example: host wks-fin-12')]; if (!h) return [T.err(`Unknown host "${args[0]}".`), termDid(args[0], HOSTS)].filter(Boolean);
      const ag = AGENTS.find(a => a.name === h), owner = HOST_USER[h], inc = incidents.filter(i => i.host === h), ev = EVENTS.filter(e => e.host === h && e.t >= now() - 24 * HR);
      const types = {}; ev.forEach(e => { types[e.type] = (types[e.type] || 0) + 1; });
      return [T.head(h),
        T.kv([['asset', ASSET_LABEL(h)], ['criticality', ASSET_TIER(h)], ['primary user', owner ? `${PEOPLE[owner].name} (${owner})` : ''],
          ['agent', ag ? (can('agents.view') ? `${ag.id} · ${AGENT_STATE[agentState(ag)].label} · ${ag.os} · ${ag.ip} · v${ag.version} · last event ${termAgo(ag.lastEvent)}` : 'hidden for your role') : 'no Wazuh agent'],
          ['alerts 24h', String(alerts.filter(a => a.agent === h && a.t >= now() - 24 * HR).length)], ['events 24h', `${ev.length}${ev.length ? ' · ' + Object.entries(types).map(([k, n]) => `${k} ${n}`).join(', ') : ''}`]]),
        inc.length ? T.table(INC_HEAD, inc.map(incRow)) : T.dim('No incidents on this host.'),
        T.links([L(`Search logs for ${h}`, {hunt:`host:${h}`}), ag && can('agents.view') ? L('Agent details', {agent:ag.id}) : null].filter(Boolean))];
    }},
  user:{group:'Investigate', perm:'incidents.view', usage:'user <username | name>', summary:'Person, devices, incidents and sign-in activity', complete:'user', examples:['user a.osei', 'user Kezia'],
    run({args}){
      const k = findPerson(args.join(' ')); if (!args[0]) return [T.err('Which user? For example: user a.osei')]; if (!k) return [T.err(`Unknown user "${args.join(' ')}".`), termDid(args[0], Object.keys(PEOPLE))].filter(Boolean);
      const p = PEOPLE[k], hosts = Object.keys(HOST_USER).filter(h => HOST_USER[h] === k), inc = incidents.filter(i => (i.users || []).some(u => u === k || u === p.name));
      const auth = EVENTS.filter(e => e.user === k && e.type === 'auth' && e.t >= now() - 24 * HR), fail = auth.filter(e => e.action === 'login_failure');
      return [T.head(`${p.name} (${k})`),
        T.kv([['department', p.dept], ['role', p.role], ['account type', p.service ? 'service account' : 'person'], ['devices', hosts.join(', ')],
          ['sign-ins 24h', `${auth.length - fail.length} succeeded · ${fail.length} failed`], ['last sign-in', auth.length ? `${termAgo(auth[0].t)} on ${auth[0].host}` : '']]),
        fail.length >= 5 ? T.warn(`${fail.length} failed sign-ins in 24 hours.`) : null,
        inc.length ? T.table(INC_HEAD, inc.map(incRow)) : T.dim('Not named in any incident.'),
        T.links([L('Search sign-ins', {hunt:`user:${k} type:auth`})])].filter(Boolean);
    }},
  lookup:{group:'Investigate', perm:'incidents.view', usage:'lookup <ip | domain | hash>', summary:'Threat-intelligence lookup for an IP address, domain or file hash', complete:'ioc',
    examples:['lookup 203.0.113.45', 'lookup docs-cdn-sync.example', 'lookup 5e0a1c7f9d24b8e63a17c0f4d92b6e85a3c1f07d64e9b2a8c5f13e70d9a46b21'],
    run({args}){
      const v = String(args[0] || '').trim(); if (!v) return [T.err('Look up what? An IP address, domain or file hash.')];
      const kind = /^\d{1,3}(\.\d{1,3}){3}$/.test(v) ? 'IP address' : /^[a-f0-9]{64}$/i.test(v) ? 'SHA-256' : /^[a-f0-9]{40}$/i.test(v) ? 'SHA-1' : /^[a-f0-9]{32}$/i.test(v) ? 'MD5' : /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(v) ? 'Domain' : null;
      if (!kind) return [T.err(`"${v}" is not an IP address, domain or MD5/SHA-1/SHA-256 hash.`)];
      const x = buildIndicators().find(y => y.value.toLowerCase() === v.toLowerCase());
      const internal = /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(v);
      if (!x){
        const s = intelSightings(v);
        return [T.text(`${kind} ${v}: no record in the sample intelligence feed.`, internal ? 'dim' : undefined), internal ? T.dim('This is a private (internal) address.') : null,
          s.length ? T.warn(`Seen ${s.length} time${s.length === 1 ? '' : 's'} in alerts and logs, most recently ${termAgo(s[0].t)} on ${s[0].host}.`) : T.dim('Not seen in alerts or logs.'),
          T.links([L('Search logs', {hunt:`"${v}"`})])].filter(Boolean);
      }
      return [T.head(`${x.type} ${x.value}`), T.text(`${x.verdict} · confidence ${x.confidence}/100 · ${SEV_LABEL[x.severity]} severity`, x.verdict === 'Malicious' ? 'err' : x.verdict === 'Suspicious' ? 'warn' : 'ok'),
        T.kv([['source', INTEL_SOURCES[x.source] || x.source], ['status', x.status.replace('_', ' ')], ['first seen', termTime(x.firstSeen)], ['last seen', termTime(x.lastSeen)], ['tags', x.tags.join(', ')], ['incidents', x.incidents.join(', ')], ['sightings', String(x.sightings.length)]]),
        x.sightings.length ? T.table(['Time', 'Host', 'Where', 'What'], x.sightings.slice(0, 8).map(s => [termTime(s.t), s.host, s.kind, s.what])) : null,
        T.links([L('Open in threat intelligence', {intel:x.key}), L('Search logs', {hunt:`"${x.value}"`}), ...x.incidents.slice(0, 3).map(id => L(id, {case:id}))])].filter(Boolean);
    }},
  logs:{opts:['range', 'limit', 'n'], group:'Investigate', perm:'incidents.view', usage:'logs <query> [--range 1|4|24] [--limit n]', summary:'Search sample host logs (same syntax as Threat hunting)',
    detail:`Fields: ${HUNT_FIELDS.map(f => f + ':').join(' ')} · prefix a term with - to exclude · "quotes" for phrases`,
    examples:['logs process:powershell', 'logs host:vpn-gw-01 type:auth action:login_failure', 'logs type:dns -github --range 4'],
    run({args, flags}){
      const q = args.map(a => /\s/.test(a) ? `"${a}"` : a).join(' '), range = flags.range !== undefined ? clampInt(flags.range, 1, 24, null) : 24;
      if (range === null) return [T.err('--range is a number of hours from 1 to 24.')];
      const res = runHunt(q, range), n = termLimit(flags, 30);
      if (!res.length) return [T.dim(`No events match "${q || '(everything)'}" in the last ${range} hour${range === 1 ? '' : 's'}.`)];
      return [T.table(['Time', 'Host', 'User', 'Type', 'Details', 'Incident'], res.slice(0, n).map(e => [fmtClockS(e.t), e.host, e.user || '', e.type, e.detail, e.inc || '']), {more:res.length > n ? `${res.length - n} more · add --limit or more terms` : ''}),
        T.dim(`${res.length} event${res.length === 1 ? '' : 's'} · ${res.filter(e => e.inc).length} linked to incidents`), T.links([L('Open in Threat hunting', {hunt:q})])];
    }},

  analysts:{opts:['state'], group:'Team', perm:'team.view', usage:'analysts [--state help|critical|working|available|away]', summary:'Who is on shift, their state and workload',
    run({flags}){
      const st = flags.state ? String(flags.state).toLowerCase() : null; if (st && !STATE[st]) return [T.err(`Unknown state "${flags.state}". Use ${Object.keys(STATE).filter(s => s !== 'empty').join(', ')}.`)];
      const l = ANALYSTS.map(a => ({a, s:analystState(a), o:openFor(a.id)})).filter(x => !st || x.s === st).sort((p, q) => q.o.length - p.o.length);
      if (!l.length) return [T.dim('Nobody in that state.')];
      return [T.table(['Analyst', 'Tier', 'Desk', 'State', 'Open', 'Load'], l.map(({a, s, o}) => [a.name, a.tier, a.desk, STATE[s].label, String(o.length), o.length > prefs.capacity ? 'over capacity' : `${o.length}/${prefs.capacity}`])),
        T.dim(`${l.filter(x => x.o.length > prefs.capacity).length} over capacity · ${incidents.filter(i => isOpen(i) && !i.assignee).length} open incidents unassigned`), T.links([L('Open Team & shift', {view:'team'})])];
    }},
  analyst:{group:'Team', perm:'team.view', usage:'analyst <name>', summary:'One analyst: state, desk, workload and incidents', complete:'analyst', examples:['analyst tomas', 'analyst "Ama Owusu"'],
    run({args}){
      const a = findAnalyst(args.join(' ')); if (!args[0]) return [T.err('Which analyst? For example: analyst ama')]; if (!a || a.ambiguous) return [termWho(args.join(' '), a)];
      const o = openFor(a.id);
      return [T.head(`${a.name} · ${a.role}`), T.kv([['tier', a.tier], ['desk', a.desk], ['state', STATE[analystState(a)].label], ['presence', a.presence], ['open incidents', `${o.length} of ${prefs.capacity}`], ['past target', String(o.filter(slaBreached).length)]]),
        o.length ? T.table(INC_HEAD, o.map(incRow)) : T.dim('No open incidents.'), T.links([L('Analyst profile', {analyst:a.id})])];
    }},
  agents:{opts:['all'], group:'Team', perm:'agents.view', usage:'agents [--all]', summary:'Wazuh agents that are down, silent or out of date',
    run({flags}){
      const l = AGENTS.filter(a => flags.all || agentDown(a) || agentState(a) === 'outdated');
      return [T.table(['ID', 'Agent', 'State', 'OS', 'IP', 'Version', 'Last event'], l.map(a => [a.id, a.name, AGENT_STATE[agentState(a)].label, a.os, a.ip, a.version, termAgo(a.lastEvent)])),
        T.dim(`${AGENTS.filter(agentDown).length} of ${AGENTS.length} agents need attention`), T.links([L('Open Agent health', {view:'agents'})])];
    }},
  playbooks:{group:'Respond', perm:'incidents.view', usage:'playbooks [id]', summary:'List playbooks, or show the steps of one', complete:'playbook',
    run({args}){
      if (args[0]){
        const pb = PLAYBOOKS.find(p => p.id === args[0].toLowerCase() || p.name.toLowerCase().includes(args.join(' ').toLowerCase()));
        if (!pb) return [T.err(`No playbook "${args.join(' ')}".`), termDid(args[0], PLAYBOOKS.map(p => p.id))].filter(Boolean);
        return [T.head(pb.name), T.dim(pb.desc), T.table(['#', 'Phase', 'Step'], pb.steps.map((s, k) => [String(k + 1), s.phase, s.text])), T.links([L('Open playbook', {view:'playbooks', pb:pb.id})])];
      }
      return [T.table(['ID', 'Playbook', 'Steps', 'Open incidents'], PLAYBOOKS.map(p => [p.id, p.name, String(p.steps.length), String(incidents.filter(i => isOpen(i) && TPL_PB[i.tpl] === p.id).length)])), T.dim('playbooks <id> shows the steps.')];
    }},
  actions:{ctx:true, group:'Respond', perm:'incidents.view', usage:'actions <ID>', summary:'Response actions on an incident, and which can run as simulated automation', complete:'incident',
    run({args}){
      const i = incById(args[0]); if (!args[0]) return [T.err('Which incident? For example: actions INC-4121')]; if (!i) return [termNoInc(args[0])];
      const rows = i.actions.map((x, k) => { const a = autoFor(x), r = RUNS.find(y => y.act === x.id && (y.state === 'pending' || y.state === 'running'));
        return [String(k + 1), x.kind, x.text, ACTION_STATE[x.state], a ? `${a.label}${a.approval ? ' (needs approval)' : ''}` : '', r ? `${r.id} ${RUN_STATE[r.state].toLowerCase()}` : '']; });
      return [T.table(['#', 'Type', 'Action', 'State', 'Automation', 'Run'], rows), T.dim(`run ${i.id} <#> --yes requests a simulated automation run.`)];
    }},
  run:{ctx:true, group:'Respond', perm:'incidents.update', changes:true, usage:'run <ID> <action #> --yes', summary:'Request a simulated automation run for a response action (restricted)', complete:'incident',
    detail:'Nothing outside Watchfloor changes. Actions that affect people or hosts wait for a second person to approve them under Playbooks & automation.',
    examples:['actions INC-4121', 'run INC-4121 2 --yes'],
    run({args, flags}){
      const i = incById(args[0]); if (!i) return [args[0] ? termNoInc(args[0]) : T.err('Usage: run <ID> <action #> --yes')];
      if (!isOpen(i)) return [T.err(`${i.id} is closed.`)];
      const k = clampInt(args[1], 1, 999, null), x = k && i.actions[k - 1];
      if (!x) return [T.err(`${i.id} has no action #${args[1] || '?'}. Use: actions ${i.id}`)];
      const a = autoFor(x);
      if (!a) return [T.err(`"${x.text}" has no automation. Record it by hand in the investigation.`)];
      if (x.state === 'done') return [T.warn('That action is already done.')];
      if (RUNS.some(r => r.act === x.id && (r.state === 'pending' || r.state === 'running'))) return [T.warn('A run for that action is already waiting or running.')];
      if (flags.yes !== true) return [T.warn(`Restricted operation: ${a.label} via ${a.system} (simulated).`), T.text(`  ${x.text}`), T.dim(a.approval ? 'A second person must approve it before it runs.' : 'It runs straight away.'), T.text(`Confirm with: run ${i.id} ${k} --yes`, 'cmd')];
      requestRun(i, x);
      const r = RUNS.find(y => y.act === x.id);
      return [T.ok(`${r.id} requested (simulated): ${x.text}`), T.dim(a.approval ? 'Waiting for approval under Playbooks & automation.' : 'Running now; the result appears in the incident activity log.'), T.links([L('Automation runs', {view:'playbooks', tab:'runs'}), L(i.id, {case:i.id})])];
    }},
  assign:{ctx:true, group:'Respond', perm:'incidents.assign', changes:true, usage:'assign <ID> <analyst|me|none> --yes', summary:'Assign or unassign an incident', complete:'incident', examples:['assign INC-4121 lina --yes'],
    run({args, flags}){
      const i = incById(args[0]); if (!i) return [args[0] ? termNoInc(args[0]) : T.err('Usage: assign <ID> <analyst|me|none> --yes')];
      if (!isOpen(i)) return [T.err(`${i.id} is closed.`)];
      const q = args.slice(1).join(' '); if (!q) return [T.err('Assign to whom? A name, me or none.')];
      const a = q.toLowerCase() === 'none' ? null : findAnalyst(q); if (a === null && q.toLowerCase() !== 'none') return [termWho(q, a)]; if (a && a.ambiguous) return [termWho(q, a)];
      const who = a ? a.name : 'nobody';
      if (flags.yes !== true) return [T.warn(`This reassigns ${i.id} from ${i.assignee ? analystById[i.assignee].name : 'nobody'} to ${who}.`), T.text(`Confirm with: assign ${i.id} ${q} --yes`, 'cmd')];
      assign(i, a ? a.id : null, meName());
      return [T.ok(`${i.id} assigned to ${who}.`), a && openFor(a.id).length > prefs.capacity ? T.warn(`${a.name} now has ${openFor(a.id).length} open incidents (capacity ${prefs.capacity}).`) : null, T.links([L(i.id, {case:i.id})])].filter(Boolean);
    }},
  note:{ctx:true, group:'Respond', perm:'incidents.update', changes:true, usage:'note <ID> <text> --yes', summary:'Add a note to an incident', complete:'incident', examples:['note INC-4121 "Checked proxy logs, no other hosts affected" --yes'],
    run({args, flags}){
      const i = incById(args[0]); if (!i) return [args[0] ? termNoInc(args[0]) : T.err('Usage: note <ID> <text> --yes')];
      const text = cleanText(args.slice(1).join(' '), 2000); if (!text) return [T.err('The note is empty.')];
      if (flags.yes !== true) return [T.warn(`This adds a note to ${i.id}:`), T.text(`  ${text}`), T.text(`Confirm by adding --yes`, 'cmd')];
      i.notes.push({t:now(), text, by:meName()}); i.updated = now(); logActivity(i, 'Note added from the terminal', 'var(--accent)');
      return [T.ok(`Note added to ${i.id}.`), T.links([L(i.id, {case:i.id})])];
    }},
};
Object.assign(TERM_COMMANDS, {
  map:{ctx:true, group:'Investigate', perm:'incidents.view', usage:'map [ID]', summary:'Open the relationship map for an incident, or the global map', complete:'incident',
    run({args}){ const i = args[0] ? incById(args[0]) : null; if (args[0] && !i) return [termNoInc(args[0])]; return [T.ok(i ? `Opening the relationship map for ${i.id}` : 'Opening the global relationship map'), {k:'go', to:{map:i ? i.id : null}}]; }},
  context:{group:'Terminal', usage:'context [ID | clear]', summary:'Work inside one incident: commands that take an incident ID use it when you leave it out', complete:'incident',
    run({args, session}){
      if (!session) return [T.err('No session.')];
      const a = String(args[0] || '').toLowerCase();
      if (!a) return [session.ctx ? T.text(`Context: ${session.ctx}. Commands such as incident, actions, note, assign and run use it. "context clear" leaves it.`) : T.dim('No incident context. Set one with: context INC-4121')];
      if (a === 'clear' || a === 'none'){ session.ctx = null; return [T.ok('Context cleared.'), {k:'prompt'}]; }
      const i = incById(a); if (!i) return [termNoInc(args[0])];
      if (!can('incidents.view')) return [termDenied('incidents.view')];
      session.ctx = i.id;
      return [T.ok(`Context set to ${i.id}: ${i.title}`), T.dim('Try: incident · actions · note "text" --yes · host · logs host:' + i.host), {k:'prompt'}];
    }},
  snippets:{group:'Terminal', usage:'snippets [run|save|delete] [name] ["cmd1; cmd2"]', summary:'Saved command sequences: list, run, save or delete',
    examples:['snippets', 'snippets run triage', 'snippets save my-check "incidents --owner none; agents"', 'snippets delete my-check'],
    run({args, session}){
      const sub = String(args[0] || 'list').toLowerCase(), name = String(args[1] || '').toLowerCase();
      const all = termAllSnippets();
      if (sub === 'list') return [T.table(['Name', 'Commands', ''], all.map(s => [s.name, s.cmds.join('; '), s.builtin ? 'built in' : 'yours'])), T.dim('Run one with: snippets run <name>')];
      if (sub === 'save'){
        if (!/^[a-z0-9][\w-]{0,29}$/.test(name)) return [T.err('Give the snippet a short name: letters, numbers, - and _ (up to 30).')];
        if (all.some(s => s.builtin && s.name === name)) return [T.err(`"${name}" is a built-in snippet. Choose another name.`)];
        const cmds = args.slice(2).join(' ').split(';').map(c => cleanText(c, 300)).filter(Boolean);
        if (!cmds.length) return [T.err('Which commands? For example: snippets save my-check "incidents --owner none; agents"')];
        if (cmds.length > 10) return [T.err('A snippet can hold up to 10 commands.')];
        const bad = cmds.find(c => { const nm = termAlias(termParse(c).name); return !TERM_COMMANDS[nm] || nm === 'snippets'; });
        if (bad) return [T.err(`"${bad}" is not a terminal command (snippets cannot run other snippets).`)];
        termSnippets = termSnippets.filter(s => s.name !== name).concat([{name, cmds}]).slice(-30); store.set('termSnippets', termSnippets);
        return [T.ok(`Saved "${name}" (${cmds.length} command${cmds.length === 1 ? '' : 's'}).`)];
      }
      if (sub === 'delete'){
        if (!termSnippets.some(s => s.name === name)) return [T.err(`You have no snippet called "${name}".`)];
        termSnippets = termSnippets.filter(s => s.name !== name); store.set('termSnippets', termSnippets);
        return [T.ok(`Deleted "${name}".`)];
      }
      if (sub === 'run'){
        const s = all.find(x => x.name === name); if (!s) return [T.err(`No snippet called "${name}". List them with: snippets`)];
        const out = [T.dim(`Running "${s.name}": ${s.cmds.length} command${s.cmds.length === 1 ? '' : 's'}, each checked against your role`)];
        for (const c of s.cmds){ out.push({k:'cmd', s:c, prompt:'  ›', t:now()}); out.push(...termExecute(c, session).filter(b => b.k !== 'go' && b.k !== 'clear')); }
        return out;
      }
      return [T.err(`Unknown snippets action "${args[0]}". Use list, run, save or delete.`)];
    }},
});
const TERM_SNIPPETS_BUILTIN = [
  {name:'triage', cmds:['incidents --owner none', 'incidents --sev critical'], builtin:true},
  {name:'shift-check', cmds:['analysts --state help', 'incidents --status open --limit 10', 'agents'], builtin:true},
  {name:'c2-sweep', cmds:['logs type:network dst:198.51.100', 'lookup 198.51.100.77'], builtin:true},
];
let termSnippets = (v => Array.isArray(v) ? v.filter(s => isObj(s) && typeof s.name === 'string' && /^[a-z0-9][\w-]{0,29}$/.test(s.name) && Array.isArray(s.cmds)).slice(0, 30).map(s => ({name:s.name, cmds:s.cmds.filter(c => typeof c === 'string').slice(0, 10).map(c => cleanText(c, 300)).filter(Boolean)})).filter(s => s.cmds.length) : [])(store.get('termSnippets', []));
const termAllSnippets = () => TERM_SNIPPETS_BUILTIN.concat(termSnippets.filter(s => !TERM_SNIPPETS_BUILTIN.some(b => b.name === s.name)));
const TERM_ALIASES = {inc:'incident', show:'incident', incs:'incidents', ls:'incidents', cls:'clear', '?':'help', man:'help', intel:'lookup', ioc:'lookup', whois:'lookup', nslookup:'lookup', dig:'lookup',
  grep:'logs', search:'logs', hunt:'logs', ctx:'context', cd:'context', snippet:'snippets', macro:'snippets', macros:'snippets', team:'analysts', who:'analysts', pb:'playbooks', playbook:'playbooks', act:'actions'};
const termAlias = n => TERM_ALIASES[n] || n;
// Words that look like operating-system or response commands get a clear answer instead of "not found"
const TERM_SHELL = /^(pwd|cat|less|more|head|tail|rm|rmdir|mv|cp|chmod|chown|sudo|su|ssh|scp|curl|wget|bash|sh|zsh|powershell|pwsh|cmd|python|python3|node|perl|nc|ncat|netcat|telnet|ping|traceroute|tracert|ps|kill|pkill|top|netstat|ss|ifconfig|ipconfig|systemctl|service|apt|yum|pip|npm|vi|vim|nano|echo|env|export|set|eval|exec|shutdown|reboot|format|del|mkfs|dd)$/;
const TERM_RESPONSE = /^(isolate|block|unblock|quarantine|contain|disable|lock|reset|revoke|purge|wipe|reimage|kill-process)$/;

/* ---------- Errors with guidance */
function termDenied(perm){ const p = PERMS.find(x => x.id === perm); return T.err(`Permission denied: your role (${roleOf(me()).name}) does not include "${p ? p.label : perm}".`); }
function termNoInc(id){ const s = suggestFrom(String(id).toUpperCase(), incidents.map(i => i.id)); return T.err(`No incident "${id}".${s.length ? ' Did you mean ' + s.join(', ') + '?' : ' List them with: incidents'}`); }
function termWho(q, r){ return r && r.ambiguous ? T.err(`"${q}" matches ${r.ambiguous.map(a => a.name).join(', ')}. Be more specific.`) : T.err(`No analyst "${q}". List them with: analysts`); }
function termDid(word, list){ const s = suggestFrom(String(word).toLowerCase(), list); return s.length ? T.dim(`Did you mean ${s.join(', ')}?`) : null; }

/* ---------- Execution: the trust boundary */
let termHistory = (v => Array.isArray(v) ? v.filter(x => typeof x === 'string').map(x => cleanText(x, 500)).filter(Boolean).slice(-100) : [])(store.get('termHistory', []));
// Anything that looks like a secret is masked before it is stored or audited
const termRedact = s => s.replace(/((?:password|passwd|pwd|secret|token|api[-_]?key|key)\s*[=:]\s*)\S+/gi, '$1***').replace(/\b(?:eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+|[A-Za-z0-9+/]{40,}={0,2})\b/g, '***');
function termExecute(line, session){
  const raw = cleanText(line, 500); if (!raw) return [];
  const safe = termRedact(raw);
  if (termHistory[termHistory.length - 1] !== safe){ termHistory.push(safe); termHistory = termHistory.slice(-100); store.set('termHistory', termHistory); }
  if (!can('terminal.use')){ logAudit(`Terminal command denied: ${safe}`, null, 'terminal'); return [termDenied('terminal.use')]; }
  let p; try { p = termParse(raw); } catch(e){ return [T.err('Could not read that command.')]; }
  const name = termAlias(p.name), cmd = TERM_COMMANDS[name];
  if (!cmd){
    if (TERM_SHELL.test(p.name)) return [T.err(`"${p.name}" is an operating-system command. This terminal only runs Watchfloor commands against sample data; it has no shell.`), T.dim('Type help to see what it can do.')];
    if (TERM_RESPONSE.test(p.name)) return [T.warn(`"${p.name}" is a response action and is restricted. Run it from an incident so it is recorded and approved:`), T.text('  actions <ID>      list the incident\'s response actions', 'cmd'), T.text('  run <ID> <#> --yes  request a simulated automation run', 'cmd')];
    const s = suggestFrom(p.name, Object.keys(TERM_COMMANDS).concat(Object.keys(TERM_ALIASES)).map(termAlias).filter((x, k, a) => a.indexOf(x) === k));
    return [T.err(`Command not found: ${p.name}`), T.dim(s.length ? `Did you mean: ${s.join(', ')}?` : 'Type help to list commands.')];
  }
  if (cmd.perm && !can(cmd.perm)){ logAudit(`Terminal command denied: ${safe}`, null, 'terminal'); return [termDenied(cmd.perm)]; }
  if (p.flags.help || p.flags.h) return TERM_COMMANDS.help.run({args:[name]});
  const allowed = new Set([...(cmd.opts || []), 'help', 'h', ...(cmd.changes ? ['yes'] : [])]), unknown = Object.keys(p.flags).filter(f => !allowed.has(f));
  if (unknown.length){
    const list = [...allowed].filter(f => f !== 'h' && f !== 'help' && f !== 'n');
    return [T.err(`Unknown option ${unknown.map(f => (f.length === 1 ? '-' : '--') + f).join(', ')} for ${name}.`), T.dim(list.length ? `Options: ${list.map(f => '--' + f).join(' ')}` : 'This command takes no options.'), T.text('Usage: ' + cmd.usage, 'cmd')];
  }
  // Inside an incident context, commands that take an incident ID use it when none is given
  if (session && session.ctx){
    if (cmd.ctx && !(p.args[0] && incById(p.args[0]))) p.args.unshift(session.ctx);
    if (name === 'host' && !p.args.length){ const ci = incById(session.ctx); if (ci) p.args.push(ci.host); }
  }
  let out;
  try { out = cmd.run({args:p.args, flags:p.flags, session}) || []; }
  catch(e){ console.error('Watchfloor terminal:', name, e); out = [T.err('That command failed. Check the syntax with: help ' + name)]; }
  // Read-only commands are audited as run; commands that change data are audited only when confirmed
  if (!cmd.changes || p.flags.yes === true) logAudit(`Terminal: ${safe}`, null, 'terminal');
  return out;
}
