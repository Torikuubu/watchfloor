/* =========================================================
   Relationship model for the relationship map
   ---------------------------------------------------------
   Nodes and edges are built only from records that exist in Watchfloor's
   sample data. Every edge has: rel (what kind), status (confirmed /
   inferred / suspected), a reason in words, and evidence entries with
   times and links back to the incident or alert. See docs/relationship-map.md.
     confirmed  recorded on an incident or alert, or confirmed by an analyst
     inferred   derived from reference data or logs (asset inventory, sightings)
     suspected  suggested by Watchfloor between two incidents; needs review
   ========================================================= */
const REL_TYPES = {incident:'Incident', alert:'Alert', user:'User or account', host:'Host', ip:'IP address', domain:'Domain or URL', hash:'File or hash', other:'Other indicator'};
const REL_STATUS = {confirmed:'Confirmed', inferred:'Inferred', suspected:'Suspected'};
const REL_KIND = {contains:'contains alert', affects:'affects host', involves:'involves user', indicator:'has indicator', raisedOn:'raised on', source:'source address', primaryUser:'primary user',
  seenOn:'seen on', connected:'connected to', related:'related incident'};
const REL_WINDOW = 72 * HR;              // suggestions only between incidents opened this close together
const REL_STRONG = ['Malicious', 'Compromised', 'Compromised host'];
const IOC_NODE = t => /^IP/i.test(t) ? 'ip' : /^(Domain|URL|Sender)/i.test(t) ? 'domain' : /SHA|MD5|^File/i.test(t) ? 'hash' : /^Account/i.test(t) ? 'user' : /^Host/i.test(t) ? 'host' : 'other';
const isPrivateIp = v => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(v);
const relKey = (type, v) => type + ':' + String(v).trim().toLowerCase();

function relIndex(){
  const nodes = new Map(), edges = new Map();
  const node = (type, key, label, extra) => { const id = relKey(type, key); if (!nodes.has(id)) nodes.set(id, Object.assign({id, type, key:String(key), label:String(label)}, extra || {})); return id; };
  const edge = (a, b, rel, status, reason, evidence, extra) => {
    const id = [a, b].sort().join('|') + '|' + rel;
    const e = edges.get(id);
    if (e){ e.evidence.push(...evidence); e.t = Math.min(e.t, ...evidence.map(x => x.t)); return id; }
    edges.set(id, Object.assign({id, a, b, rel, status, reason, evidence, t:Math.min(...evidence.map(x => x.t))}, extra || {}));
    return id;
  };
  const userLabel = u => PEOPLE[u] && PEOPLE[u].name !== u ? `${PEOPLE[u].name} (${u})` : u;
  incidents.forEach(i => {
    const inc = node('incident', i.id, i.title, {sev:i.severity, t:i.created, status:i.status, inc:i.id});
    // Alerts, grouped like the workspace shows them
    groupChain(i.chain).forEach(g => {
      const al = node('alert', g.id, g.desc, {t:g.t, level:g.level, rule:g.rule, n:g.n, inc:i.id, agent:g.agent, ip:g.ip});
      edge(inc, al, 'contains', 'confirmed', `Correlated into ${i.id}: ${g.why}`, [{t:g.t, text:`Rule ${g.rule} (level ${g.level}): ${g.desc}${g.n > 1 ? ` ×${g.n}` : ''}`, inc:i.id, alert:g.id}]);
      if (g.agent){ const h = node('host', g.agent, g.agent); edge(al, h, 'raisedOn', 'confirmed', 'The Wazuh agent on this host produced the alert', [{t:g.t, text:`Alert from agent ${g.agent}`, alert:g.id, inc:i.id}]); }
      if (g.ip){ const ip = node('ip', g.ip, g.ip, {internal:isPrivateIp(g.ip)}); edge(al, ip, 'source', 'confirmed', 'Source address recorded in the alert', [{t:g.t, text:`Source ${g.ip} in rule ${g.rule}`, alert:g.id, inc:i.id}]); }
    });
    (i.systems && i.systems.length ? i.systems : [i.host]).forEach((h, k) => edge(inc, node('host', h, h), 'affects', 'confirmed', k === 0 ? 'Recorded as the affected host' : 'Recorded as a system in scope', [{t:i.created, text:`${i.id} lists ${h} ${k === 0 ? 'as the affected host' : 'in scope'}`, inc:i.id}]));
    (i.users || []).forEach(u => edge(inc, node('user', u, userLabel(u)), 'involves', 'confirmed', 'Recorded as an affected user or account', [{t:i.created, text:`${i.id} lists ${userLabel(u)}`, inc:i.id}]));
    (i.iocs || []).forEach(o => {
      const type = IOC_NODE(o.type), n = node(type, o.value, type === 'user' ? userLabel(o.value) : o.value, {iocType:o.type, internal:type === 'ip' && isPrivateIp(o.value)});
      edge(inc, n, 'indicator', 'confirmed', `Recorded as an indicator (${o.type}), verdict ${o.verdict || 'not set'}${o.note ? ': ' + o.note : ''}`, [{t:o.firstSeen || i.created, text:`${o.type} ${o.value} · ${o.verdict || 'no verdict'}${o.note ? ' · ' + o.note : ''}`, inc:i.id}], {verdict:o.verdict});
    });
  });
  // Inferred: asset inventory owner for every host on the map
  [...nodes.values()].filter(n => n.type === 'host').forEach(n => {
    const u = HOST_USER[n.key]; if (!u) return;
    edge(n.id, node('user', u, userLabel(u)), 'primaryUser', 'inferred', 'Asset inventory (sample) lists this person as the primary user of the device; that alone does not mean they were involved', [{t:T0 - 30 * 24 * HR, text:`Inventory: ${n.key} → ${userLabel(u)}`}]);
  });
  // Incident ↔ incident: confirmed or dismissed by an analyst, otherwise suggested only with strong, recent shared indicators
  const reviewed = new Map();
  incidents.forEach(i => (i.links || []).forEach(l => reviewed.set([i.id, l.inc].sort().join('|'), l)));
  reviewed.forEach((l, pair) => {
    if (l.status !== 'confirmed') return;
    const [x, y] = pair.split('|'); if (!incidents.some(i => i.id === x) || !incidents.some(i => i.id === y)) return;
    edge(relKey('incident', x), relKey('incident', y), 'related', 'confirmed', `Confirmed by ${l.by}: ${l.reason}`, [{t:l.t, text:`${l.by} linked ${x} and ${y}: ${l.reason}`, inc:x}], {review:l});
  });
  // Suggestions: incidents that record the same strong indicator are chained in time order (each to the nearest
  // earlier one within the window), so a campaign of n incidents gives n-1 suggestions, not every pair
  const strong = o => REL_STRONG.includes(o.verdict) && !(IOC_NODE(o.type) === 'ip' && isPrivateIp(o.value));
  const byValue = new Map();
  incidents.forEach(i => (i.iocs || []).filter(strong).forEach(o => { const v = o.value.toLowerCase(); if (!byValue.has(v)) byValue.set(v, new Map()); byValue.get(v).set(i.id, {i, o}); }));
  const pairs = new Map();
  byValue.forEach(m => { const l = [...m.values()].sort((a, b) => a.i.created - b.i.created);
    for (let k = 1; k < l.length; k++){ const A = l[k - 1].i, B = l[k].i; if (B.created - A.created > REL_WINDOW) continue;
      const pair = [A.id, B.id].sort().join('|'); if (reviewed.has(pair)) continue;
      if (!pairs.has(pair)) pairs.set(pair, {A, B, shared:[]}); pairs.get(pair).shared.push(l[k].o); } });
  pairs.forEach(({A, B, shared}) => {
    const gap = fmtDur(Math.abs(A.created - B.created)).trim();
    edge(relKey('incident', A.id), relKey('incident', B.id), 'related', 'suspected',
      `Suggested, not confirmed: both incidents record ${shared.map(o => o.value).join(', ')} as ${shared.map(o => o.verdict.toLowerCase()).filter((v, k, a) => a.indexOf(v) === k).join('/')}, and they were opened ${gap} apart. Review before treating them as one campaign.`,
      [...shared.map(o => ({t:Math.min(A.created, B.created), text:`Shared ${o.type}: ${o.value} (${o.verdict})`, inc:A.id})), {t:A.created, text:`${A.id} opened`, inc:A.id}, {t:B.created, text:`${B.id} opened`, inc:B.id}], {shared:shared.map(o => o.value)});
  });
  const adj = new Map(); nodes.forEach((_, id) => adj.set(id, []));
  edges.forEach(e => { adj.get(e.a).push(e.id); adj.get(e.b).push(e.id); });
  return {nodes, edges, adj};
}

/* ---------- Views (subgraphs) */
const relGraph = () => ({nodes:new Map(), edges:new Map(), capped:[]});
function relAdd(g, idx, edgeIds){ edgeIds.forEach(id => { const e = idx.edges.get(id); if (!e) return; g.edges.set(id, e); [e.a, e.b].forEach(n => { if (!g.nodes.has(n)) g.nodes.set(n, idx.nodes.get(n)); }); }); }
function relIncidentView(idx, incId){
  const g = relGraph(), root = relKey('incident', incId);
  if (!idx.nodes.has(root)) return g;
  g.nodes.set(root, idx.nodes.get(root));
  relAdd(g, idx, idx.adj.get(root));
  // the hosts and sources of THIS incident's alerts, and the recorded owner of its hosts.
  // Other incidents' alerts on the same host are not pulled in; Expand on the host shows them.
  [...g.nodes.values()].forEach(n => {
    if (n.type === 'alert' && n.inc === incId) relAdd(g, idx, idx.adj.get(n.id).filter(id => { const e = idx.edges.get(id); return e.rel === 'raisedOn' || e.rel === 'source'; }));
    if (n.type === 'host') relAdd(g, idx, idx.adj.get(n.id).filter(id => idx.edges.get(id).rel === 'primaryUser'));
  });
  g.root = root;
  return g;
}
function relGlobalView(idx, since){
  const g = relGraph();
  const incs = [...idx.nodes.values()].filter(n => n.type === 'incident' && n.t >= since);
  const incSet = new Set(incs.map(n => n.id));
  incs.forEach(n => g.nodes.set(n.id, n));
  // entities (not alerts) shared by two or more of these incidents, and the links between incidents
  idx.nodes.forEach(n => {
    if (n.type === 'incident' || n.type === 'alert') return;
    const via = idx.adj.get(n.id).map(id => idx.edges.get(id)).filter(e => e.status === 'confirmed' && incSet.has(e.a === n.id ? e.b : e.a));
    if (new Set(via.map(e => e.a === n.id ? e.b : e.a)).size >= 2) relAdd(g, idx, via.map(e => e.id));
  });
  idx.edges.forEach(e => { if (e.rel === 'related' && incSet.has(e.a) && incSet.has(e.b)) relAdd(g, idx, [e.id]); });
  return g;
}
// Adds a node's neighbours: everything in the index, plus logged connections and sightings worked out on demand
const REL_EXPAND_CAP = 25;
function relExpand(g, idx, id){
  const n = idx.nodes.get(id) || g.nodes.get(id); if (!n) return 0;
  const before = g.nodes.size;
  const known = (idx.adj.get(id) || []).filter(eid => !g.edges.has(eid));
  relAdd(g, idx, known.slice(0, REL_EXPAND_CAP));
  if (known.length > REL_EXPAND_CAP) g.capped.push(`${n.label}: showing ${REL_EXPAND_CAP} of ${known.length} connections`);
  const extra = relDerived(n);
  extra.nodes.forEach(x => { if (!g.nodes.has(x.id)) g.nodes.set(x.id, x); });
  extra.edges.forEach(e => { if (!g.edges.has(e.id)) g.edges.set(e.id, e); });
  return g.nodes.size - before;
}
// Inferred connections that come from logs and sightings (computed only when asked for)
function relDerived(n){
  const nodes = [], edges = [], cap = 10;
  if (n.type === 'host'){
    const by = new Map();
    EVENTS.filter(e => e.host === n.key && (e.type === 'network' || e.type === 'dns') && (e.domain || (e.dst && !isPrivateIp(e.dst)))).forEach(e => {
      const type = e.domain ? 'domain' : 'ip', v = e.domain || e.dst, k = relKey(type, v);
      if (!by.has(k)) by.set(k, {type, v, ev:[]}); by.get(k).ev.push(e);
    });
    [...by.values()].sort((a, b) => b.ev.length - a.ev.length).slice(0, cap).forEach(x => {
      const id = relKey(x.type, x.v); nodes.push({id, type:x.type, key:x.v, label:x.v});
      edges.push({id:[n.id, id].sort().join('|') + '|connected', a:n.id, b:id, rel:'connected', status:'inferred', reason:`Network or DNS activity from ${n.key} in the sample logs (${x.ev.length} event${x.ev.length === 1 ? '' : 's'})`,
        evidence:x.ev.slice(0, 6).map(e => ({t:e.t, text:e.detail, inc:e.inc || null})), t:Math.min(...x.ev.map(e => e.t))});
    });
  }
  if (n.type === 'ip' || n.type === 'domain' || n.type === 'hash'){
    const by = new Map();
    intelSightings(n.key).forEach(s => { if (!by.has(s.host)) by.set(s.host, []); by.get(s.host).push(s); });
    [...by.entries()].slice(0, cap).forEach(([h, l]) => {
      const id = relKey('host', h); nodes.push({id, type:'host', key:h, label:h});
      edges.push({id:[n.id, id].sort().join('|') + '|seenOn', a:n.id, b:id, rel:'seenOn', status:'inferred', reason:`The value appears in ${l.length} alert or log record${l.length === 1 ? '' : 's'} from ${h}`,
        evidence:l.slice(0, 6).map(s => ({t:s.t, text:`${s.kind}: ${s.what}`})), t:Math.min(...l.map(s => s.t))});
    });
  }
  return {nodes, edges};
}

/* ---------- Filtering and paths */
function relFilter(g, f){
  const out = relGraph(); out.root = g.root; out.capped = g.capped;
  const okNode = n => f.types.includes(n.type) && (n.type !== 'incident' || f.sev === 'all' || n.sev === f.sev || n.id === g.root) && (!n.t || n.type !== 'incident' || n.t >= f.since || n.id === g.root);
  g.nodes.forEach((n, id) => { if (okNode(n)) out.nodes.set(id, n); });
  g.edges.forEach((e, id) => { if (out.nodes.has(e.a) && out.nodes.has(e.b) && f.status.includes(e.status) && (f.rel === 'all' || e.rel === f.rel) && (e.t >= f.since || e.rel === 'primaryUser')) out.edges.set(id, e); });
  // drop nodes left without any connection, except the incident being investigated
  const linked = new Set(); out.edges.forEach(e => { linked.add(e.a); linked.add(e.b); });
  out.nodes.forEach((n, id) => { if (!linked.has(id) && id !== g.root && n.type !== 'incident') out.nodes.delete(id); });
  return out;
}
function relPath(g, from, to){
  if (!g.nodes.has(from) || !g.nodes.has(to)) return null;
  const adj = new Map(); g.edges.forEach(e => { [[e.a, e.b], [e.b, e.a]].forEach(([x, y]) => { if (!adj.has(x)) adj.set(x, []); adj.get(x).push([y, e.id]); }); });
  const prev = new Map([[from, null]]), q = [from];
  while (q.length){ const x = q.shift(); if (x === to) break; (adj.get(x) || []).forEach(([y, eid]) => { if (!prev.has(y)){ prev.set(y, [x, eid]); q.push(y); } }); }
  if (!prev.has(to)) return null;
  const nodes = [to], edgesOut = []; let c = to;
  while (prev.get(c)){ const [p, eid] = prev.get(c); edgesOut.unshift(eid); nodes.unshift(p); c = p; }
  return {nodes, edges:edgesOut};
}

/* ---------- Analyst review of incident links (stored on both incidents, logged on both) */
function relReview(aId, bId, status, reason){
  if (!can('incidents.update')) return {ok:false, error:'Your role cannot link incidents.'};
  const A = incidents.find(i => i.id === aId), B = incidents.find(i => i.id === bId);
  if (!A || !B || A === B) return {ok:false, error:'Choose two different incidents.'};
  const why = cleanText(reason, 300); if (status === 'confirmed' && !why) return {ok:false, error:'Say why they are related.'};
  if (!['confirmed', 'dismissed'].includes(status)) return {ok:false, error:'Unknown review.'};
  const rec = (other) => ({inc:other, status, reason:why || 'Not related', by:meName(), t:now()});
  A.links = (A.links || []).filter(l => l.inc !== B.id).concat([rec(B.id)]);
  B.links = (B.links || []).filter(l => l.inc !== A.id).concat([rec(A.id)]);
  const text = status === 'confirmed' ? `Linked to ${B.id} as related: ${why}` : `Suggested link to ${B.id} dismissed${why ? ': ' + why : ''}`;
  logActivity(A, text, status === 'confirmed' ? 'var(--accent)' : 'var(--faint)');
  logActivity(B, text.replace(B.id, A.id), status === 'confirmed' ? 'var(--accent)' : 'var(--faint)');
  return {ok:true};
}
