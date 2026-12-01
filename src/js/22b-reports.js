/* =========================================================
   Reports
   Each report is built from the same sample data the rest of the
   app shows, for a chosen period, and can be exported as CSV or text.
   A report = {title, note, kpis:[[label, value]], tables:[{title, head, rows}]}.
   ========================================================= */
const REPORT_TYPES = {
  summary:{label:'Incident summary', desc:'Volume, response times and the incidents in the period.'},
  performance:{label:'Response performance', desc:'Time to acknowledge and resolve against your targets, by severity.'},
  workload:{label:'Analyst workload', desc:'Open, new and closed incidents per analyst.'},
  coverage:{label:'Detection coverage', desc:'ATT&CK techniques with and without rules (illustrative).'},
  shift:{label:'Shift activity', desc:'Who did what: case activity, automation runs and hunting findings.'},
};
let repType = 'summary', repPeriod = '24h', repDownloads = null;
try { if (window.claude && typeof window.claude.use === 'function') window.claude.use('downloads').then(d => { repDownloads = d; }, () => {}); } catch(e){}
const repDate = t => new Date(t).toLocaleDateString([], {day:'numeric', month:'short', year:'numeric'});
const pct = v => isNaN(v) ? '—' : Math.round(v) + '%';
const mins = m => m ? fmtDur(m * MIN).trim() : '—';
function repWindow(){
  const keep = {range:ovState.range, sev:ovState.sev};
  ovState.range = repPeriod; ovState.sev = 'all';
  const h = ovHours(), B = ovBuckets(), s = ovStat(B, HIST_N - h, HIST_N);
  Object.assign(ovState, keep);
  return {h, s, since:now() - h * HR};
}
function buildReport(){
  const {h, s, since} = repWindow(), inWin = t => t && t >= since;
  const r = {title:REPORT_TYPES[repType].label, period:OV_RANGES[repPeriod], hours:h, kpis:[], tables:[], note:''};
  const owner = i => i.assignee ? analystById[i.assignee].name : 'Unassigned';
  if (repType === 'summary'){
    r.kpis = [['Incidents opened', s.opened], ['Incidents closed', s.closed], ['Alerts', s.alerts.toLocaleString()], ['Mean time to acknowledge', mins(s.mtta)], ['Mean time to resolve', mins(s.mttr)], ['Resolved within target', pct(s.slaPct)]];
    r.tables.push({title:'Incidents by category', head:['Category', 'Opened'], rows:Object.entries(s.cats).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, n])});
    const open = incidents.filter(isOpen);
    r.tables.push({title:'Open right now, by severity', head:['Severity', 'Open', 'Past target', 'Unassigned'], rows:Object.keys(SEV_LABEL).map(v => { const l = open.filter(i => i.severity === v); return [SEV_LABEL[v], l.length, l.filter(slaBreached).length, l.filter(i => !i.assignee).length]; })});
    r.tables.push({title:'Incidents created in the period', head:['ID', 'Title', 'Severity', 'Status', 'Owner', 'Created'], rows:incidents.filter(i => inWin(i.created)).sort((a, b) => b.created - a.created).map(i => [i.id, i.title, SEV_LABEL[i.severity], STATUS[i.status], owner(i), repDate(i.created) + ' ' + fmtClock(i.created)])});
    r.note = 'Totals combine the sample history with the sample incidents on screen. The incident list only includes the sample incidents.';
  }
  if (repType === 'performance'){
    r.kpis = [['Acknowledged within target', pct(s.ackPct)], ['Resolved within target', pct(s.slaPct)], ['Mean time to acknowledge', mins(s.mtta)], ['Mean time to resolve', mins(s.mttr)]];
    r.tables.push({title:'By severity', head:['Severity', 'Ack target', 'Acknowledged', 'Mean to ack', 'Within ack target', 'Resolve target', 'Resolved', 'Mean to resolve', 'Within resolve target'], rows:Object.keys(SEV_LABEL).map(v => {
      const a = s.acks.filter(x => x.sev === v), z = s.ress.filter(x => x.sev === v), avg = l => l.length ? l.reduce((t, x) => t + x.m, 0) / l.length : 0;
      return [SEV_LABEL[v], mins(prefs.ack[v]), a.length, mins(avg(a)), pct(a.length ? a.filter(x => x.m <= prefs.ack[v]).length / a.length * 100 : NaN), mins(prefs.sla[v]), z.length, mins(avg(z)), pct(z.length ? z.filter(x => x.m <= prefs.sla[v]).length / z.length * 100 : NaN)];
    })});
    r.tables.push({title:'Open incidents past their target now', head:['ID', 'Title', 'Severity', 'Owner', 'Over by'], rows:incidents.filter(slaBreached).map(i => [i.id, i.title, SEV_LABEL[i.severity], owner(i), fmtDur(now() - slaDue(i)).trim()])});
    r.note = 'Targets come from Preferences → SLA targets.';
  }
  if (repType === 'workload'){
    const rows = ANALYSTS.map(a => [a.name, a.tier, openFor(a.id).length, incidents.filter(i => i.assignee === a.id && inWin(i.created)).length, incidents.filter(i => i.assignee === a.id && inWin(i.resolvedAt)).length, openFor(a.id).filter(slaBreached).length]);
    r.kpis = [['Analysts', ANALYSTS.length], ['Open incidents', incidents.filter(isOpen).length], ['Unassigned', incidents.filter(i => isOpen(i) && !i.assignee).length], ['Most open on one person', Math.max(0, ...rows.map(x => x[2]))]];
    r.tables.push({title:'Per analyst', head:['Analyst', 'Tier', 'Open now', 'New in period', 'Closed in period', 'Past target now'], rows:rows.sort((a, b) => b[2] - a[2])});
    r.note = `Capacity is set to ${prefs.capacity} open incidents per analyst in Preferences.`;
  }
  if (repType === 'coverage'){
    const c = k => COV_ROWS.filter(x => x.status === k).length;
    r.kpis = [['Techniques listed', COV_ROWS.length], ['Covered (2+ rules)', c('covered')], ['Partial (1 rule)', c('partial')], ['No rules', c('uncovered')]];
    r.tables.push({title:'By tactic', head:['Tactic', 'Techniques', 'Covered', 'Partial', 'No rules'], rows:ATTACK.map(([t]) => { const l = COV_ROWS.filter(x => x.tactic === t); return [t, l.length, l.filter(x => x.status === 'covered').length, l.filter(x => x.status === 'partial').length, l.filter(x => x.status === 'uncovered').length]; })});
    r.tables.push({title:'Techniques with no rules', head:['Technique', 'Name', 'Tactic'], rows:COV_ROWS.filter(x => x.status === 'uncovered').map(x => [x.id, x.name, x.tactic])});
    r.note = 'Illustrative only. Rule counts are sample values, not measured from real Wazuh detection rules. The period does not apply to this report.';
  }
  if (repType === 'shift'){
    const acts = incidents.flatMap(i => i.timeline.filter(e => inWin(e.t)).map(e => ({i, e})));
    const by = {}; acts.forEach(({e}) => { const k = e.by || 'Watchfloor'; by[k] = (by[k] || 0) + 1; });
    const runs = RUNS.filter(x => inWin(x.requestedAt)), finds = huntFindings.filter(f => inWin(f.t));
    r.kpis = [['Case updates', acts.length], ['Incidents touched', new Set(acts.map(x => x.i.id)).size], ['Automation runs (simulated)', runs.length], ['Hunting findings', finds.length]];
    r.tables.push({title:'Case activity by person', head:['Person', 'Updates'], rows:Object.entries(by).sort((a, b) => b[1] - a[1])});
    r.tables.push({title:'Automation runs (simulated)', head:['Run', 'Incident', 'Action', 'State', 'Requested by', 'Approved by'], rows:runs.map(x => [x.id, x.inc, x.text, RUN_STATE[x.state], x.requestedBy, x.approvedBy || '—'])});
    r.tables.push({title:'Hunting findings', head:['Finding', 'Severity', 'By', 'Query', 'Incident'], rows:finds.map(f => [f.title, SEV_LABEL[f.sev], f.by, f.q, f.inc || '—'])});
    r.note = 'Hunting findings are only those saved in this browser.';
  }
  return r;
}
const csvCell = v => { const t = String(v ?? ''); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
function reportCSV(r){
  const L = [[r.title], ['Period', r.period], ['Generated', new Date().toISOString()], ['Data', 'Simulated sample data. Not real telemetry.'], []];
  L.push(['Measure', 'Value'], ...r.kpis, []);
  r.tables.forEach(t => { L.push([t.title], t.head, ...t.rows, []); });
  // Guard against formula injection when the file is opened in a spreadsheet
  return L.map(row => row.map(v => csvCell(/^[=+\-@]/.test(String(v ?? '')) && isNaN(+v) ? "'" + v : v)).join(',')).join('\r\n');
}
function reportText(r){
  const out = [`${r.title} · ${r.period} · Watchfloor (simulated sample data)`, ''];
  r.kpis.forEach(([k, v]) => out.push(`${k}: ${v}`));
  r.tables.forEach(t => { out.push('', t.title); if (!t.rows.length) out.push('  None'); t.rows.forEach(row => out.push('  ' + row.map((v, k) => `${t.head[k]}: ${v}`).join(' · '))); });
  if (r.note) out.push('', r.note);
  return out.join('\n');
}
function copyText(t, what){
  const done = () => toast('Copied', what, 'var(--st-available)');
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, () => toast('Copy failed', 'Your browser blocked clipboard access.', 'var(--crit)'));
  else toast('Copy failed', 'Clipboard is not available here.', 'var(--crit)');
}
function renderReports(){
  const r = buildReport();
  $('#view-reports').innerHTML = `
    <div class="rep-wrap">
      <div class="pb-list" role="tablist" aria-label="Report type">${Object.entries(REPORT_TYPES).map(([k, t]) => `<button class="pb-item" data-rep="${k}" aria-pressed="${k === repType}"><b>${esc(t.label)}</b><span>${esc(t.desc)}</span></button>`).join('')}</div>
      <div class="rep-main">
        <div class="toolbar" style="margin-bottom:12px">
          <div class="seg" role="group" aria-label="Period">${Object.entries(OV_RANGES).map(([k, l]) => `<button data-rper="${k}" aria-pressed="${k === repPeriod}" ${repType === 'coverage' ? 'disabled' : ''}>${l}</button>`).join('')}</div>
          <div class="right" style="display:flex;gap:8px;flex-wrap:wrap;margin-left:auto">
            <button class="btn sm" id="repCsv" data-tip="Save the report as a CSV file">Download CSV</button>
            <button class="btn sm" id="repCopyCsv">Copy CSV</button>
            <button class="btn sm" id="repCopyTxt" data-tip="Plain text for an email or chat message">Copy as text</button>
          </div>
        </div>
        <article class="card report" aria-label="${esc(r.title)} preview">
          <header class="rep-h"><div><span class="muted" style="font-size:12px">Watchfloor report</span><h2>${esc(r.title)}</h2><span class="muted">${repType === 'coverage' ? 'Current state' : esc(r.period)} · generated ${repDate(now())} ${fmtClock(now())} · ${esc(meName())}</span></div><span class="chip">Simulated data</span></header>
          <div class="rep-kpis">${r.kpis.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(String(v))}</b></div>`).join('')}</div>
          ${r.tables.map(t => `<section><h3>${esc(t.title)}</h3>${t.rows.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr>${t.head.map(x => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(row => `<tr>${row.map(v => `<td>${esc(String(v))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">None in this period.</p>'}</section>`).join('')}
          <footer class="muted">${esc(r.note)} Every figure in this report comes from simulated sample data and does not describe a real environment.</footer>
        </article>
      </div>
    </div>`;
  const v = $('#view-reports');
  $$('[data-rep]', v).forEach(b => b.addEventListener('click', () => { repType = b.dataset.rep; renderReports(); }));
  $$('[data-rper]', v).forEach(b => b.addEventListener('click', () => { repPeriod = b.dataset.rper; renderReports(); }));
  $('#repCsv').addEventListener('click', () => {
    const filename = `watchfloor-${repType}-${repPeriod}-${new Date().toISOString().slice(0, 10)}.csv`;
    // Inside the claude.ai viewer, files go through its download prompt; elsewhere a normal link works
    if (repDownloads){
      repDownloads.save({filename, data:'﻿' + reportCSV(r)})
        .then(() => toast('CSV saved', filename, 'var(--st-available)'))
        .catch(e => { if (e && e.code !== 'declined') toast('Download unavailable', 'Use Copy CSV instead.', 'var(--crit)'); });
      return;
    }
    try {
      const url = URL.createObjectURL(new Blob(['﻿' + reportCSV(r)], {type:'text/csv;charset=utf-8'}));
      const a = document.createElement('a'); a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('CSV saved', 'If nothing downloaded, this page may block downloads. Use Copy CSV instead.', 'var(--st-available)');
    } catch(e){ toast('Download failed', 'Use Copy CSV instead.', 'var(--crit)'); }
  });
  $('#repCopyCsv').addEventListener('click', () => copyText(reportCSV(r), `${r.title} as CSV`));
  $('#repCopyTxt').addEventListener('click', () => copyText(reportText(r), `${r.title} as text`));
}
