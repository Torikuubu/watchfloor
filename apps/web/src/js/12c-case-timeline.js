/* =========================================================
   Investigation workspace: timeline and evidence
   The timeline merges what is recorded on the incident (correlated
   alerts, indicators, activity, notes, evidence, automation runs) into
   one chronological list. Evidence records are metadata only: Watchfloor
   does not upload, store or hash files.
   ========================================================= */
const TL_KIND = {signal:['First suspicious activity', 'var(--crit)'], alert:['Alerts', 'var(--med)'], created:['Incident', 'var(--accent)'], assignment:['Assignment', 'var(--accent)'],
  note:['Notes and findings', 'var(--fg)'], evidence:['Evidence', 'var(--series-1)'], escalation:['Escalation', 'var(--st-help)'], response:['Response actions', 'var(--high)'],
  containment:['Containment', 'var(--st-working)'], closure:['Resolution', 'var(--st-available)'], status:['Status', 'var(--muted)']};
let caseTlKind = 'all';
function caseTimeline(i){
  const ev = [], add = (t, kind, text, by, link) => { if (Number.isFinite(t)) ev.push({t, kind, text, by:by || '', link:link || null}); };
  const groups = groupChain(i.chain.slice().sort((a, b) => a.t - b.t));
  groups.forEach((g, k) => add(g.t, k === 0 ? 'signal' : 'alert', `${g.desc}${g.n > 1 ? ` (×${g.n})` : ''} on ${g.agent}${g.ip ? ' from ' + g.ip : ''} · rule ${g.rule}`, 'Wazuh (sample)', {alert:g.id}));
  const firstIoc = (i.iocs || []).filter(o => o.firstSeen).sort((a, b) => a.firstSeen - b.firstSeen)[0];
  if (firstIoc && (!groups[0] || firstIoc.firstSeen < groups[0].t)) add(firstIoc.firstSeen, 'signal', `Indicator first seen: ${firstIoc.type} ${firstIoc.value}`, '', {node:relKey(IOC_NODE(firstIoc.type), firstIoc.value)});
  add(i.created, 'created', `Incident ${i.id} opened · ${SEV_LABEL[i.severity]} · ${i.priority || priorityOf(i.severity, i.host)}`, 'Correlation engine', null);
  let contained = false;
  (i.timeline || []).forEach(e => {
    const x = e.text;
    if (/^First correlated alert|^Opened by correlation|^Incident opened/.test(x) || /^Evidence recorded/.test(x)) return; // shown above as alerts, creation and evidence
    const kind = /^Assigned to|^Unassigned|uto-assign/.test(x) ? 'assignment' : /^Escalat|^Help requested|^Help request cleared|^Severity raised/.test(x) ? 'escalation'
      : /^Status changed to Contained/.test(x) ? 'containment' : /^Status changed to (Resolved|False positive)|^Closed:|resolved and closed/i.test(x) ? 'closure'
      : /action|automation|^Simulated/i.test(x) ? 'response' : /^Indicator added|^Linked to|link to .* dismissed|^Note/i.test(x) ? 'note' : 'status';
    if (kind === 'containment') contained = true;
    add(e.t, kind, x, e.by, null);
  });
  (i.notes || []).forEach(n => add(n.t, 'note', n.text, n.by, null));
  (i.evidence || []).forEach(e => add(e.collectedAt || e.t, 'evidence', `${e.kind}: ${e.name}${e.collectedAt && e.t && Math.abs(e.t - e.collectedAt) > MIN ? ` (recorded ${whenTxt(e.t)})` : ''}`, e.by, {ev:e.id}));
  RUNS.filter(r => r.inc === i.id).forEach(r => r.log.forEach(l => add(l.t, 'response', `${r.id}: ${l.text}`, '', {runs:true})));
  if (i.respondAt && !contained && !ev.some(e => e.kind === 'response' && Math.abs(e.t - i.respondAt) < MIN)) add(i.respondAt, 'containment', 'First containment recorded', '', null);
  return ev.sort((a, b) => a.t - b.t);
}
function caseTimelineHtml(i){
  const all = caseTimeline(i), list = all.filter(e => caseTlKind === 'all' || e.kind === caseTlKind), counts = {};
  all.forEach(e => { counts[e.kind] = (counts[e.kind] || 0) + 1; });
  let day = '';
  return `<div class="act-filter" role="group" aria-label="Show">${[['all', 'All', all.length], ...Object.entries(TL_KIND).filter(([k]) => counts[k]).map(([k, v]) => [k, v[0], counts[k]])].map(([k, l, c]) => `<button class="chip" data-tlk="${k}" aria-pressed="${caseTlKind === k}">${esc(l)} · ${c}</button>`).join('')}</div>
    <ul class="activity case-tl">${list.map(e => {
      const d = new Date(e.t).toLocaleDateString([], {weekday:'short', day:'numeric', month:'short'}), head = d !== day ? (day = d, `<li class="tl-day">${esc(d)}</li>`) : '';
      const link = !e.link ? '' : e.link.alert ? ` <button class="link-btn" ${J('alerts', {q:'#' + e.link.alert})}>alert</button>` : e.link.ev ? ` <button class="link-btn" data-ev-jump="${esc(e.link.ev)}">evidence</button>` : e.link.runs ? ' <button class="link-btn" data-tl-runs>run</button>' : e.link.node ? ` <button class="link-btn" data-tl-node="${esc(e.link.node)}">on map</button>` : '';
      return head + `<li class="${e.kind === 'note' ? 'note' : ''}" style="--c:${TL_KIND[e.kind][1]}"><span class="t mono">${fmtClock(e.t)}</span><span class="m"></span><div><span class="tl-k">${TL_KIND[e.kind][0]}</span> ${esc(e.text)}${link}${e.by ? `<div class="by">${esc(e.by)}</div>` : ''}</div></li>`;
    }).join('') || '<li class="muted" style="list-style:none">Nothing of this type yet.</li>'}</ul>`;
}

/* ---------- Evidence */
const EVIDENCE_KINDS = ['Log export', 'File sample', 'Memory image', 'Disk image', 'Screenshot', 'Email', 'PCAP', 'Report', 'Other'];
function caseEntities(i){
  const out = [];
  (i.systems && i.systems.length ? i.systems : [i.host]).forEach(h => out.push({type:'host', key:h, label:`Host ${h}`}));
  (i.users || []).forEach(u => out.push({type:'user', key:u, label:`User ${PEOPLE[u] ? PEOPLE[u].name : u}`}));
  (i.iocs || []).forEach(o => out.push({type:IOC_NODE(o.type), key:o.value, label:`${o.type} ${o.value.length > 40 ? o.value.slice(0, 38) + '…' : o.value}`}));
  groupChain(i.chain).forEach(g => out.push({type:'alert', key:String(g.id), label:`Alert: rule ${g.rule} ${g.desc.length > 36 ? g.desc.slice(0, 34) + '…' : g.desc}`}));
  return out;
}
// Validates the evidence form; returns {ok, rec} or {ok:false, error}
function makeEvidence(i, f){
  const name = cleanText(f.name, 160); if (!name) return {ok:false, error:'Say what was collected.'};
  const kind = EVIDENCE_KINDS.includes(f.kind) ? f.kind : 'Other';
  let collectedAt = now();
  if (f.when){ const t = Date.parse(f.when); if (!Number.isFinite(t)) return {ok:false, error:'The collection time is not a valid date and time.'};
    if (t > now() + 5 * MIN) return {ok:false, error:'The collection time is in the future.'};
    if (t < i.created - 30 * 24 * HR) return {ok:false, error:'The collection time is more than 30 days before the incident.'};
    collectedAt = t; }
  const hash = cleanText(f.hash, 70).toLowerCase();
  if (hash && !/^([a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) return {ok:false, error:'The hash must be an MD5, SHA-1 or SHA-256 value in hexadecimal.'};
  const entity = f.entity ? caseEntities(i).find(x => `${x.type}|${x.key}` === f.entity) || null : null;
  if (f.entity && !entity) return {ok:false, error:'Choose the related item from the list.'};
  return {ok:true, rec:{id:'ev-' + now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), name, kind, desc:cleanText(f.desc, 1000, true), collectedAt, t:now(), source:cleanText(f.source, 200), entity, hash:hash || undefined, by:meName()}};
}
function caseEvidenceHtml(i, cU){
  const ents = caseEntities(i), list = i.evidence.slice().sort((a, b) => (b.collectedAt || b.t) - (a.collectedAt || a.t));
  return `<div class="card" id="caseEvidence"><div class="card-h"><h2>Evidence</h2><span class="muted">${i.evidence.length}</span></div><div class="card-b">
    ${list.length ? `<div class="ev-list">${list.map(e => `<div class="ev-item" id="${esc(e.id || '')}"><div class="ev-h"><span class="chip">${esc(e.kind)}</span><b>${esc(e.name)}</b></div>
      ${e.desc || e.detail ? `<p class="ev-d">${esc(e.desc || e.detail)}</p>` : ''}
      <div class="ev-m">Collected ${whenTxt(e.collectedAt || e.t)} · ${esc(e.by || 'unknown')}${e.collectedAt && e.t && Math.abs(e.t - e.collectedAt) > MIN ? ` · recorded ${whenTxt(e.t)}` : ''}</div>
      ${e.source ? `<div class="ev-m">Kept at <span class="mono">${esc(e.source)}</span></div>` : ''}
      ${e.entity ? `<div class="ev-m">Relates to <button class="link-btn" data-ev-map="${esc(e.entity.type)}|${esc(e.entity.key)}" data-tip="Show on the relationship map">${esc(e.entity.label)}</button></div>` : ''}
      ${e.hash ? `<div class="ev-m mono ev-hash">${esc(e.hash)}</div>` : ''}${evidenceFileHtml(i, e, cU)}</div>`).join('')}</div>` : '<div class="muted" style="font-size:12.5px">No evidence recorded yet. Record what you collected and where the original is kept.</div>'}
    ${cU ? `<details class="ev-add"${list.length ? '' : ' open'}><summary>Record evidence</summary><form id="evForm" class="ev-form" novalidate>
      <div class="field"><label for="evName">What was collected</label><input class="input" id="evName" maxlength="160" autocomplete="off" required></div>
      <div class="ev-row"><div class="field"><label for="evKind">Type</label><select class="select" id="evKind">${EVIDENCE_KINDS.map(t => `<option>${t}</option>`).join('')}</select></div>
        <div class="field"><label for="evWhen">Collected at</label><input class="input" id="evWhen" type="datetime-local"></div></div>
      <div class="field"><label for="evDesc">Description</label><textarea class="input" id="evDesc" maxlength="1000" placeholder="What it shows and why it matters"></textarea></div>
      <div class="field"><label for="evSource">Where the original is kept</label><input class="input" id="evSource" maxlength="200" placeholder="For example: evidence share \\\\IR\\\\${esc(i.id)}\\\\ or ticket reference" autocomplete="off"></div>
      <div class="ev-row"><div class="field"><label for="evEntity">Relates to</label><select class="select" id="evEntity"><option value="">The incident as a whole</option>${ents.map(x => `<option value="${esc(x.type + '|' + x.key)}">${esc(x.label)}</option>`).join('')}</select></div>
        <div class="field"><label for="evHash">Hash (optional)</label><input class="input mono" id="evHash" maxlength="70" placeholder="MD5, SHA-1 or SHA-256" autocomplete="off" spellcheck="false"></div></div>
      <p class="ev-err" id="evErr" role="alert" hidden></p>
      <div class="actions-row"><button class="btn sm primary" type="submit">${ICON.plus}Record evidence</button></div>
    </form></details>` : ''}
    <p class="muted" style="margin:10px 0 0;font-size:12px">${EVIDENCE_FILES
      ? "Files attached here are kept in Watchfloor's evidence store with their size, SHA-256 and who attached them, and cannot be replaced. Larger originals (disk and memory images) stay in your evidence store: record where."
      : 'Metadata only. Watchfloor does not upload, store or verify files, and this list is not a chain-of-custody record. Keep originals in your evidence store.'}</p>
  </div></div>`;
}
function bindCaseTimelineEvidence(i, root){
  $$('[data-tlk]', root).forEach(b => b.addEventListener('click', () => { caseTlKind = b.dataset.tlk; renderCase(); }));
  $$('[data-ev-jump]', root).forEach(b => b.addEventListener('click', () => { const el = document.getElementById(b.dataset.evJump); if (el){ el.scrollIntoView({block:'center', behavior:'smooth'}); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); } }));
  $$('[data-tl-node]', root).forEach(b => b.addEventListener('click', () => openRelMap({inc:i.id, node:b.dataset.tlNode})));
  $$('[data-tl-runs]', root).forEach(b => b.addEventListener('click', () => { pbTab = 'runs'; go('playbooks'); }));
  $$('[data-ev-map]', root).forEach(b => b.addEventListener('click', () => { const [type, key] = b.dataset.evMap.split('|'); openRelMap({inc:i.id, node:relKey(type, key)}); }));
  // Evidence files (ADR-0011)
  $$('[data-ev-attach]', root).forEach(b => b.addEventListener('click', () => { const inp = $$('[data-ev-file]', root).find(x => x.dataset.evFile === b.dataset.evAttach); if (inp) inp.click(); }));
  $$('[data-ev-file]', root).forEach(inp => inp.addEventListener('change', () => { const file = inp.files && inp.files[0]; if (file) attachEvidenceFile(i, inp.dataset.evFile, file); }));
  $$('[data-ev-download]', root).forEach(b => b.addEventListener('click', () => downloadEvidenceFile(i, i.evidence.find(e => e.id === b.dataset.evDownload))));
  const f = $('#evForm', root); if (!f) return;
  f.addEventListener('submit', e => {
    e.preventDefault();
    if (!can('incidents.update')) return;
    const r = makeEvidence(i, {name:$('#evName').value, kind:$('#evKind').value, desc:$('#evDesc').value, when:$('#evWhen').value, source:$('#evSource').value, entity:$('#evEntity').value, hash:$('#evHash').value});
    const err = $('#evErr');
    if (!r.ok){ err.textContent = r.error; err.hidden = false; return; }
    addEvidence(i, r.rec);
    toast('Evidence recorded', r.rec.name, 'var(--st-available)'); renderCase();
  });
}
