/* =========================================================
   3. Detection coverage (MITRE ATT&CK), illustrative
   Rule counts per technique are sample mappings, not your Wazuh rules.
   Status: covered (2+ rules), partial (1 rule), uncovered (0 rules).
   Every percentage is computed over the techniques the filters show.
   ========================================================= */
let covSel = null, covFilter = 'all', covQ = '', covTactic = 'all', covWindow = 'all', covView = 'matrix';
const COV_STATUS = {
  covered:{label:'Covered', c:'var(--st-available)', desc:'Two or more enabled rules map to it'},
  partial:{label:'Partial', c:'var(--med)', desc:'Only one rule, so one data-source gap hides it'},
  uncovered:{label:'Uncovered', c:'var(--crit)', desc:'No enabled rule maps to it'},
};
const covStatus = n => n >= 2 ? 'covered' : n === 1 ? 'partial' : 'uncovered';
const COV_WINDOWS = {all:'Any time', '24h':'Triggered in the last 24 hours', '7d':'Triggered in the last 7 days', '30d':'Triggered in the last 30 days'};
const techIncidents = id => incidents.filter(i => isOpen(i) && (i.tech === id || i.tech.startsWith(id + '.')));
const techAllIncidents = id => incidents.filter(i => i.tech === id || i.tech.startsWith(id + '.'));
const techHash = id => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
// Last time a technique fired: from sample incidents when they exist, otherwise a labelled sample date.
function lastTriggered(id, rules){
  const inc = techAllIncidents(id);
  if (inc.length) return {t:Math.max(...inc.map(i => i.created)), src:'incident', inc:inc.sort((p, q) => q.created - p.created)[0]};
  if (!rules) return null;
  const h = techHash(id);
  if (h % 5 === 0) return null; // a rule exists but has not fired in 30 days
  return {t:T0 - ((h % 27) + 1) * 24 * HR - (h % 19) * HR, src:'sample'};
}
function covRules(id, name, n){
  const out = [], t = TPL.find(x => x.tech === id || x.tech.startsWith(id + '.'));
  if (t && n) out.push({id:t.rule, level:t.level, desc:t.title});
  const SRC = ['Sysmon','Windows Security','auditd','Suricata','Office 365','File integrity'];
  for (let k = 0; out.length < n; k++){
    const h = id.charCodeAt(2) * 31 + id.charCodeAt(4) * 7 + k * 13;
    out.push({id:100700 + (h % 280) + k, level:6 + (h % 7), desc:`${SRC[(h + k) % SRC.length]}: ${name}${k ? ' (variant ' + (k + 1) + ')' : ''}`});
  }
  return out;
}
const COV_ROWS = ATTACK.flatMap(([t, techs]) => techs.map(x => ({key:t + '|' + x[0], tactic:t, id:x[0], name:x[1], rules:x[2], status:covStatus(x[2])})));
const agoDays = t => { const d = (now() - t) / (24 * HR); return d < 1 ? fmtDur(now() - t) + ' ago' : Math.round(d) + 'd ago'; };

function covRowsFiltered(){
  const win = {all:Infinity, '24h':24 * HR, '7d':7 * 24 * HR, '30d':30 * 24 * HR}[covWindow];
  return COV_ROWS.filter(r => {
    if (covTactic !== 'all' && r.tactic !== covTactic) return false;
    if (covQ && !(r.id + ' ' + r.name).toLowerCase().includes(covQ)) return false;
    if (covFilter === 'seen' && !techIncidents(r.id).length) return false;
    if (['covered', 'partial', 'uncovered'].includes(covFilter) && r.status !== covFilter) return false;
    if (win !== Infinity){ const lt = lastTriggered(r.id, r.rules); if (!lt || now() - lt.t > win) return false; }
    return true;
  });
}
function covPct(rows){
  const n = rows.length || 1, c = {covered:0, partial:0, uncovered:0};
  rows.forEach(r => c[r.status]++);
  return {n:rows.length, c, p:{covered:c.covered / n * 100, partial:c.partial / n * 100, uncovered:c.uncovered / n * 100}};
}
const stack3 = (c, total) => `<span class="stack3" aria-hidden="true">${['covered','partial','uncovered'].map(s => c[s] ? `<i style="flex:${c[s]};background:${COV_STATUS[s].c}"></i>` : '').join('')}</span>`;
// Gap priority: uncovered beats partial; techniques seen in incidents and high-impact tactics rise to the top.
const HIGH_IMPACT = ['Credential Access', 'Lateral Movement', 'Impact', 'Exfiltration', 'Defense Evasion'];
const gapScore = r => (r.status === 'uncovered' ? 3 : 1) + techAllIncidents(r.id).length * 4 + (HIGH_IMPACT.includes(r.tactic) ? 2 : 0);

function renderCoverage(){
  const rows = covRowsFiltered(), P = covPct(rows);
  const gaps = rows.filter(r => r.status !== 'covered').sort((a, b) => gapScore(b) - gapScore(a));
  const seenGaps = gaps.filter(r => techAllIncidents(r.id).length);
  const triggered = rows.filter(r => { const lt = lastTriggered(r.id, r.rules); return lt && now() - lt.t <= 7 * 24 * HR; }).length;
  const prevScroll = $('.cov-matrix') ? $('.cov-matrix').scrollLeft : 0;
  const hadFocus = document.activeElement && document.activeElement.id === 'covSearch';
  const active = covFilter !== 'all' || covQ || covTactic !== 'all' || covWindow !== 'all';
  const tactics = ATTACK.map(([t]) => t).filter(t => covTactic === 'all' || t === covTactic);

  let body = '';
  if (covView === 'matrix'){
    body = `<div class="cov-wrap"><div class="card cov-matrix"><div class="card-b" style="padding:12px"><div class="cov-grid" style="grid-template-columns:repeat(${tactics.length},minmax(128px,1fr));min-width:${tactics.length * 134}px">${tactics.map(t => {
      const all = COV_ROWS.filter(r => r.tactic === t), inView = rows.filter(r => r.tactic === t), tp = covPct(all);
      return `<div class="cov-col"><div class="cov-head">${esc(t)}<span class="muted" style="font-weight:500">${Math.round(tp.p.covered)}% covered</span>${stack3(tp.c)}</div>${all.map(r => {
        const lt = lastTriggered(r.id, r.rules), lv = r.status === 'covered' ? 'covered' : r.status === 'partial' ? 'thin' : 'gap';
        return `<button class="tcell lv-${lv} ${covSel === r.key ? 'sel' : ''} ${inView.includes(r) ? '' : 'faded'}" data-tech="${r.key}" data-tip="${esc(`${r.id} ${r.name}\n${COV_STATUS[r.status].label} · ${r.rules} rule${r.rules === 1 ? '' : 's'}\nLast triggered: ${lt ? agoDays(lt.t) + (lt.src === 'sample' ? ' (sample)' : '') : 'not in 30 days'}`)}"><span class="tid">${r.id}</span>${esc(r.name)}<span class="n">${COV_STATUS[r.status].label} · ${lt ? agoDays(lt.t) : 'not fired'}</span>${techIncidents(r.id).length ? '<i class="inc-dot"></i>' : ''}</button>`; }).join('')}</div>`; }).join('')}</div></div></div>
      <aside class="card" id="covPanel" style="position:sticky;top:0" aria-live="polite"></aside></div>`;
  } else if (covView === 'gaps'){
    body = `<div class="cov-wrap"><div class="card"><div class="card-h"><h2>Detection gaps</h2><span class="muted">uncovered and partial techniques in this view, most urgent first</span></div><div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Technique</th><th>Tactic</th><th>Status</th><th style="text-align:right">Rules</th><th>Last triggered</th><th>In incidents</th><th>Why it ranks here</th></tr></thead>
      <tbody>${gaps.map(r => { const lt = lastTriggered(r.id, r.rules), ni = techAllIncidents(r.id).length; return `<tr class="linkrow" data-tech="${r.key}"><td><span class="mono muted">${r.id}</span> ${esc(r.name)}</td><td class="muted">${esc(r.tactic)}</td><td><span class="st" style="--c:${COV_STATUS[r.status].c}">${COV_STATUS[r.status].label}</span></td><td class="mono" style="text-align:right">${r.rules}</td><td class="muted">${lt ? agoDays(lt.t) + (lt.src === 'sample' ? ' · sample' : '') : 'Not in 30 days'}</td><td>${ni ? `<b style="color:var(--crit)">${ni}</b>` : '<span class="muted">—</span>'}</td><td class="muted" style="font-size:12px">${[ni ? 'seen in incidents' : '', r.status === 'uncovered' ? 'no rule at all' : 'single rule', HIGH_IMPACT.includes(r.tactic) ? 'high-impact tactic' : ''].filter(Boolean).join(' · ')}</td></tr>`; }).join('') || '<tr><td colspan="7"><div class="empty">No gaps in this view.</div></td></tr>'}</tbody></table></div></div>
      <aside class="card" id="covPanel" style="position:sticky;top:0" aria-live="polite"></aside></div>`;
  } else {
    const by = tactics.map(t => ({t, P:covPct(rows.filter(r => r.tactic === t))})).filter(x => x.P.n);
    body = `<div class="card"><div class="card-h"><h2>Coverage by tactic</h2><span class="muted">techniques in this view</span><div class="right legend">${Object.entries(COV_STATUS).map(([k, s]) => `<span style="--c:${s.c}"><i></i>${s.label}</span>`).join('')}</div></div><div class="card-b"><div class="bars">${by.map(({t, P: tp}) => `<button class="bar-row tac-row" data-tac="${esc(t)}" data-tip="${esc(`${t}\n${tp.c.covered} covered · ${tp.c.partial} partial · ${tp.c.uncovered} uncovered\nClick to show only this tactic`)}"><span class="bl">${esc(t)}</span><span class="bt" style="background:none">${stack3(tp.c)}</span><span class="bv">${Math.round(tp.p.covered)}% · ${tp.n}</span></button>`).join('') || '<div class="empty">No techniques in this view.</div>'}</div></div></div>`;
  }

  $('#view-coverage').innerHTML = `
    <div class="perm-note">${ICON.lock}<span><b style="color:var(--fg)">Illustrative.</b> Rule counts and sample last-triggered dates are made up for demonstration. This is not a measurement of your Wazuh rules. Dates marked "incident" come from Watchfloor's sample incidents.</span></div>
    <div class="kpis">
      ${kpiBtn(covFilter === 'covered' ? 'on' : '', 'data-cov="covered"', 'Covered', Math.round(P.p.covered) + '%', `${P.c.covered} of ${P.n} techniques in view`, 'Show covered techniques')}
      ${kpiBtn((P.c.partial ? 'warn ' : '') + (covFilter === 'partial' ? 'on' : ''), 'data-cov="partial"', 'Partial', Math.round(P.p.partial) + '%', `${P.c.partial} with a single rule`, 'Show partial coverage')}
      ${kpiBtn((P.c.uncovered ? 'bad ' : '') + (covFilter === 'uncovered' ? 'on' : ''), 'data-cov="uncovered"', 'Uncovered', Math.round(P.p.uncovered) + '%', `${P.c.uncovered} with no rule`, 'Show uncovered techniques')}
      ${kpiBtn(seenGaps.length ? 'bad' : '', 'data-cov-view="gaps"', 'Gaps seen in incidents', seenGaps.length, 'uncovered or partial, yet attackers used them', 'Open the gaps list')}
      <div class="kpi"><span class="lbl">Fired in the last 7 days</span><span class="val">${triggered}</span><span class="sub">techniques in view</span></div>
    </div>
    <div class="toolbar">
      <div class="seg" role="tablist">${[['matrix','Matrix'],['gaps','Gaps'],['tactics','By tactic']].map(([k, l]) => `<button data-cov-view="${k}" aria-pressed="${covView === k}">${l}</button>`).join('')}</div>
      <label class="search" style="margin:0;max-width:240px;flex:1 1 170px;display:flex" for="covSearch"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input id="covSearch" value="${esc(covQ)}" placeholder="Technique or ID" autocomplete="off"></label>
      <select class="select" id="covTactic" aria-label="Tactic"><option value="all">All tactics</option>${ATTACK.map(([t]) => `<option ${covTactic === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <select class="select" id="covStatusSel" aria-label="Coverage status">${[['all','Any status'],['covered','Covered'],['partial','Partial'],['uncovered','Uncovered'],['seen','In open incidents']].map(([k, l]) => `<option value="${k}" ${covFilter === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select class="select" id="covWindowSel" aria-label="Last triggered">${Object.entries(COV_WINDOWS).map(([k, l]) => `<option value="${k}" ${covWindow === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div>
    <div class="fmeta">${fmeta(rows.length, COV_ROWS.length, 'technique cells', active, 'cov')} · percentages use only what is shown</div>
    ${body}`;

  const v = $('#view-coverage');
  if ($('.cov-matrix')) $('.cov-matrix').scrollLeft = prevScroll;
  $$('[data-cov]', v).forEach(b => b.addEventListener('click', () => { covFilter = covFilter === b.dataset.cov ? 'all' : b.dataset.cov; renderCoverage(); }));
  $$('[data-cov-view]', v).forEach(b => b.addEventListener('click', () => { covView = b.dataset.covView; renderCoverage(); }));
  $('#covSearch').addEventListener('input', e => { covQ = e.target.value.trim().toLowerCase(); renderCoverage(); });
  $('#covTactic').addEventListener('change', e => { covTactic = e.target.value; renderCoverage(); });
  $('#covStatusSel').addEventListener('change', e => { covFilter = e.target.value; renderCoverage(); });
  $('#covWindowSel').addEventListener('change', e => { covWindow = e.target.value; renderCoverage(); });
  $$('[data-tac]', v).forEach(b => b.addEventListener('click', () => { covTactic = b.dataset.tac; covView = 'matrix'; renderCoverage(); }));
  $$('[data-tech]', v).forEach(b => b.addEventListener('click', () => { $$('.sel', v).forEach(x => x.classList.remove('sel')); b.classList.add('sel'); covSel = b.dataset.tech; renderCovPanel(); }));
  if (hadFocus){ const s = $('#covSearch'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  renderCovPanel();
}
function renderCovPanel(){
  const p = $('#covPanel'); if (!p) return;
  const r = covSel && COV_ROWS.find(x => x.key === covSel);
  if (!r){
    const top = COV_ROWS.filter(x => x.status !== 'covered').sort((a, b) => gapScore(b) - gapScore(a)).slice(0, 6);
    p.innerHTML = `<div class="card-b" style="padding:16px;display:flex;flex-direction:column;gap:12px"><h2 style="font-size:15px">Pick a technique</h2><p class="muted" style="margin:0">Select any technique to see its rules, when it last fired, related incidents and how to improve detection.</p>
      <div><div class="sec-h">Close these first</div><div class="list">${top.map(g => `<button class="item" data-pick="${g.key}" style="padding:7px 0"><span class="mono muted" style="min-width:48px">${g.id}</span><span class="grow"><span class="title">${esc(g.name)}</span><span class="sub">${esc(g.tactic)} · ${COV_STATUS[g.status].label}</span></span></button>`).join('')}</div></div></div>`;
    $$('[data-pick]', p).forEach(b => b.addEventListener('click', () => { covSel = b.dataset.pick; renderCovPanel(); }));
    return;
  }
  const inc = techAllIncidents(r.id), rules = covRules(r.id, r.name, r.rules), lt = lastTriggered(r.id, r.rules);
  p.innerHTML = `<div class="card-b" style="padding:16px;display:flex;flex-direction:column;gap:14px">
    <div><span class="mono muted">${r.id} · ${esc(r.tactic)}</span><h2 style="font-size:16px;margin-top:4px">${esc(r.name)}</h2><div style="margin-top:8px"><span class="st" style="--c:${COV_STATUS[r.status].c}">${COV_STATUS[r.status].label}</span> <span class="muted" style="font-size:12px">${COV_STATUS[r.status].desc}</span></div></div>
    <div class="stats3"><div><b>${r.rules}</b><span>Rules</span></div><div><b>${lt ? agoDays(lt.t) : '—'}</b><span>Last fired${lt && lt.src === 'sample' ? ' (sample)' : ''}</span></div><div><b>${inc.length}</b><span>Incidents</span></div></div>
    ${rules.length ? `<div><div class="sec-h">Mapped sample rules</div><div class="alerts-mini">${rules.map(x => `<div><span>${x.id}</span><span class="muted">L${x.level}</span><span>${esc(x.desc)}</span></div>`).join('')}</div></div>` : ''}
    ${inc.length ? `<div><div class="sec-h">Incidents using this technique</div><div class="list">${inc.map(i => `<button class="item" data-inc="${i.id}"><span class="chip prio-${i.priority}">${i.priority}</span><span class="grow"><span class="title">${esc(i.title)}</span><span class="sub mono">${i.id} · ${STATUS[i.status]}</span></span></button>`).join('')}</div></div>` : ''}
    <div><div class="sec-h">${r.status === 'covered' ? 'How to strengthen it' : 'How to close the gap'}</div><p style="margin:0">${esc(COV_TIPS[r.tactic])}</p></div>
    <a class="link-btn" href="https://attack.mitre.org/techniques/${r.id}/" target="_blank" rel="noopener noreferrer">Read ${r.id} on MITRE ATT&amp;CK ↗</a>
  </div>`;
}
