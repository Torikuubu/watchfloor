/* Relationship model: entity and link vocabulary, and graph operations. No app state.
   A graph is {nodes: Map(id -> node), edges: Map(id -> {id, a, b, rel, status, t, ...}), root?, capped}.
   Building the graph from incidents stays in src/js/34-relations.js for now. */
import {HR} from './format.js';
export const REL_TYPES = {incident:'Incident', alert:'Alert', user:'User or account', host:'Host', ip:'IP address', domain:'Domain or URL', hash:'File or hash', other:'Other indicator'};
export const REL_STATUS = {confirmed:'Confirmed', inferred:'Inferred', suspected:'Suspected'};
export const REL_KIND = {contains:'contains alert', affects:'affects host', involves:'involves user', indicator:'has indicator', raisedOn:'raised on', source:'source address', primaryUser:'primary user',
  seenOn:'seen on', connected:'connected to', related:'related incident'};
export const REL_WINDOW = 72 * HR;              // suggestions only between incidents opened this close together
export const REL_STRONG = ['Malicious', 'Compromised', 'Compromised host'];
export const IOC_NODE = t => /^IP/i.test(t) ? 'ip' : /^(Domain|URL|Sender)/i.test(t) ? 'domain' : /SHA|MD5|^File/i.test(t) ? 'hash' : /^Account/i.test(t) ? 'user' : /^Host/i.test(t) ? 'host' : 'other';
export const isPrivateIp = v => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(v);
export const relKey = (type, v) => type + ':' + String(v).trim().toLowerCase();

// An empty graph
export const relGraph = () => ({nodes:new Map(), edges:new Map(), capped:[]});
// Copies the given edges (and their end nodes) from the index into g
export function relAdd(g, idx, edgeIds){ edgeIds.forEach(id => { const e = idx.edges.get(id); if (!e) return; g.edges.set(id, e); [e.a, e.b].forEach(n => { if (!g.nodes.has(n)) g.nodes.set(n, idx.nodes.get(n)); }); }); }
// Keeps the nodes and edges that pass the filters {types, sev, since, status, rel}; the root always stays
export function relFilter(g, f){
  const out = relGraph(); out.root = g.root; out.capped = g.capped;
  const okNode = n => f.types.includes(n.type) && (n.type !== 'incident' || f.sev === 'all' || n.sev === f.sev || n.id === g.root) && (!n.t || n.type !== 'incident' || n.t >= f.since || n.id === g.root);
  g.nodes.forEach((n, id) => { if (okNode(n)) out.nodes.set(id, n); });
  g.edges.forEach((e, id) => { if (out.nodes.has(e.a) && out.nodes.has(e.b) && f.status.includes(e.status) && (f.rel === 'all' || e.rel === f.rel) && (e.t >= f.since || e.rel === 'primaryUser')) out.edges.set(id, e); });
  // drop nodes left without any connection, except the incident being investigated
  const linked = new Set(); out.edges.forEach(e => { linked.add(e.a); linked.add(e.b); });
  out.nodes.forEach((n, id) => { if (!linked.has(id) && id !== g.root && n.type !== 'incident') out.nodes.delete(id); });
  return out;
}
// Shortest path (fewest links) between two nodes, ignoring direction: {nodes, edges} or null
export function relPath(g, from, to){
  if (!g.nodes.has(from) || !g.nodes.has(to)) return null;
  const adj = new Map(); g.edges.forEach(e => { [[e.a, e.b], [e.b, e.a]].forEach(([x, y]) => { if (!adj.has(x)) adj.set(x, []); adj.get(x).push([y, e.id]); }); });
  const prev = new Map([[from, null]]), q = [from];
  while (q.length){ const x = q.shift(); if (x === to) break; (adj.get(x) || []).forEach(([y, eid]) => { if (!prev.has(y)){ prev.set(y, [x, eid]); q.push(y); } }); }
  if (!prev.has(to)) return null;
  const nodes = [to], edgesOut = []; let c = to;
  while (prev.get(c)){ const [p, eid] = prev.get(c); edgesOut.unshift(eid); nodes.unshift(p); c = p; }
  return {nodes, edges:edgesOut};
}
