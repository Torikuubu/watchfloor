/* =========================================================
   Terminal UI
   One terminal component, shown either as the full "Analyst terminal"
   page or as a panel docked under any other page (Ctrl+` toggles it).
   Several sessions can be open at once; each keeps its own output.
   All output is written with textContent, never as HTML.
   ========================================================= */
const TERM_MAX_SESSIONS = 6, TERM_MAX_BLOCKS = 600;
const termState = {sessions:[], active:null, seq:0, dockOpen:false, tall:false, histPos:-1, draft:''};
const termSession = () => termState.sessions.find(s => s.id === termState.active);
const termPrompt = () => { const s = termSession(); return `${uname(me())}@watchfloor:sim${s && s.ctx ? ` [${s.ctx}]` : ''}$`; };
function termNewSession(){
  if (termState.sessions.length >= TERM_MAX_SESSIONS){ toast('Too many sessions', `Close one first (limit ${TERM_MAX_SESSIONS}).`, 'var(--crit)'); return; }
  const s = {id:'s' + (++termState.seq), name:'Session ' + termState.seq, blocks:[]};
  s.blocks.push(T.head('Watchfloor analyst terminal'), T.text('SIMULATED · every command runs against sample data in this browser. There is no operating-system shell and nothing outside Watchfloor is touched.', 'sim'),
    T.dim(`Signed in as ${dispName(me())} (${roleOf(me()).name}). Type help to list commands, or try: incidents --sev critical`));
  termState.sessions.push(s); termState.active = s.id;
  termRenderAll();
}
function termCloseSession(id){
  termState.sessions = termState.sessions.filter(s => s.id !== id);
  if (!termState.sessions.length){ termNewSession(); return; }
  if (termState.active === id) termState.active = termState.sessions[termState.sessions.length - 1].id;
  termRenderAll();
}

/* ---------- DOM */
let termEl = null;
function termBuild(){
  if (termEl) return termEl;
  termEl = document.createElement('div');
  termEl.className = 'term';
  termEl.innerHTML = `
    <div class="term-bar">
      <div class="term-tabs" role="tablist" aria-label="Terminal sessions"></div>
      <button class="term-ic" data-t="new" aria-label="New session" title="New session">${ICON.plus}</button>
      <span class="term-sim" title="Commands run against simulated sample data">SIMULATED</span>
      <label class="term-find" title="Find in output (Ctrl+F)"><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input type="search" placeholder="Find" aria-label="Find in terminal output" autocomplete="off" spellcheck="false"><span class="term-find-n"></span></label>
      <button class="term-ic" data-t="export" aria-label="Save output as text" title="Save output as text">${ICON.copy}</button>
      <button class="term-ic" data-t="clear" aria-label="Clear screen" title="Clear screen (Ctrl+L)">${ICON.reset}</button>
      <button class="term-ic dock-only" data-t="tall" aria-label="Taller panel" title="Taller panel">${ICON.up}</button>
      <button class="term-ic dock-only" data-t="page" aria-label="Open as full page" title="Open as full page">${ICON.arrow}</button>
      <button class="term-ic dock-only" data-t="close" aria-label="Close terminal panel" title="Close panel (Ctrl+\`)">${ICON.x}</button>
    </div>
    <div class="term-out" role="log" aria-live="polite" aria-label="Terminal output" tabindex="0"></div>
    <div class="term-hint" aria-live="polite"></div>
    <form class="term-in" autocomplete="off"><label class="term-prompt" for="termInput"></label><input id="termInput" maxlength="500" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Terminal command" placeholder="type a command, or help"></form>`;
  const input = termEl.querySelector('#termInput'); // by id: the find box is also an input
  termEl.querySelector('.term-bar').addEventListener('click', e => {
    const tab = e.target.closest('[data-sess]'), x = e.target.closest('[data-sess-close]'), b = e.target.closest('[data-t]');
    if (x){ e.stopPropagation(); termCloseSession(x.dataset.sessClose); return; }
    if (tab){ termState.active = tab.dataset.sess; termRenderAll(); input.focus(); return; }
    if (!b) return;
    const t = b.dataset.t;
    if (t === 'new') termNewSession();
    else if (t === 'clear'){ termSession().blocks = []; termRenderAll(); }
    else if (t === 'export'){ termExport(); return; }
    else if (t === 'tall'){ termState.tall = !termState.tall; termMount(); }
    else if (t === 'page'){ termState.dockOpen = false; go('terminal'); }
    else if (t === 'close') termToggleDock(false);
    input.focus();
  });
  termEl.querySelector('.term-out').addEventListener('click', e => {
    const l = e.target.closest('[data-link]'); if (l){ termGo(JSON.parse(l.dataset.link)); return; }
    if (!window.getSelection().toString()) input.focus();
  });
  termEl.querySelector('form').addEventListener('submit', e => { e.preventDefault(); termRun(input.value); input.value = ''; termHint(''); });
  input.addEventListener('input', () => { termState.histPos = -1; termHint(input.value); });
  const find = termEl.querySelector('.term-find input');
  find.addEventListener('input', () => termFind(find.value, false));
  find.addEventListener('keydown', e => { if (e.key === 'Enter'){ e.preventDefault(); termFind(find.value, true); } if (e.key === 'Escape'){ find.value = ''; termFind('', false); input.focus(); } });
  termEl.addEventListener('keydown', e => { if (e.key === 'f' && (e.ctrlKey || e.metaKey)){ e.preventDefault(); find.focus(); find.select(); } });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown'){
      if (!termHistory.length) return;
      e.preventDefault();
      if (termState.histPos === -1){ if (e.key === 'ArrowDown') return; termState.draft = input.value; termState.histPos = termHistory.length; }
      termState.histPos += e.key === 'ArrowUp' ? -1 : 1;
      if (termState.histPos < 0) termState.histPos = 0;
      if (termState.histPos >= termHistory.length){ termState.histPos = -1; input.value = termState.draft; }
      else input.value = termHistory[termState.histPos];
      requestAnimationFrame(() => input.setSelectionRange(input.value.length, input.value.length));
    } else if (e.key === 'Tab'){ e.preventDefault(); termComplete(input); }
    else if (e.key === 'l' && e.ctrlKey){ e.preventDefault(); termSession().blocks = []; termRenderAll(); }
    // Ctrl+C with no selection cancels the line; with a selection it copies as usual
    else if (e.key === 'c' && e.ctrlKey && input.selectionStart === input.selectionEnd){ e.preventDefault(); termPush({k:'cmd', s:input.value + '^C', prompt:termPrompt(), t:now()}); input.value = ''; termHint(''); }
    else if (e.key === 'Escape' && termState.dockOpen && current !== 'terminal'){ e.stopPropagation(); termToggleDock(false); }
  });
  return termEl;
}
// Puts the terminal on the terminal page, in the dock, or nowhere
function termMount(){
  const el = termBuild(), dock = $('#termDock'), page = $('#view-terminal'), allowed = can('terminal.use');
  if (!termState.sessions.length) termNewSession();
  const onPage = current === 'terminal' && allowed;
  if (onPage){ if (el.parentNode !== page) page.replaceChildren(el); }
  else if (termState.dockOpen && allowed){ if (el.parentNode !== dock) dock.replaceChildren(el); }
  else if (el.parentNode) el.remove();
  dock.hidden = onPage || !termState.dockOpen || !allowed;
  dock.classList.toggle('tall', termState.tall);
  el.classList.toggle('in-dock', !onPage);
  const btn = $('#termBtn'); if (btn){ btn.hidden = !allowed; btn.setAttribute('aria-pressed', String(termState.dockOpen && !onPage)); }
  termRenderAll();
}
function termToggleDock(open){
  if (!can('terminal.use')) return;
  if (current === 'terminal'){ $('#termInput').focus(); return; }
  termState.dockOpen = open === undefined ? !termState.dockOpen : open;
  termMount();
  if (termState.dockOpen) setTimeout(() => { const i = $('#termInput'); if (i) i.focus(); }, 30);
}
function renderTerminalView(){ termMount(); setTimeout(() => { const i = $('#termInput'); if (i) i.focus(); }, 30); }
function termAfterShow(){ if (termEl) termMount(); }

/* ---------- Rendering blocks with textContent only */
function termNode(b){
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  if (b.k === 'cmd'){ const n = mk('div', 'tl tl-cmd'); n.append(mk('span', 'tp', b.prompt + ' '), mk('span', 'tc', b.s), mk('span', 'tt', fmtClockS(b.t))); return n; }
  if (b.k === 'text') return mk('div', 'tl' + (b.tone ? ' t-' + b.tone : ''), b.s);
  // Incident IDs anywhere in a value become links into the investigation
  const linkify = (cls, v) => { const el = mk('span', cls); String(v).split(/(INC-\d{1,8})/).forEach((part, k) => { if (k % 2){ const a = mk('button', 'tlink', part); a.type = 'button'; a.dataset.link = JSON.stringify({case:part}); el.append(a); } else if (part) el.append(document.createTextNode(part)); }); return el; };
  if (b.k === 'kv'){ const n = mk('div', 'tkv'); b.rows.forEach(([k, v]) => n.append(mk('span', 'tk', k), linkify('tv', v))); return n; }
  if (b.k === 'table'){
    const wrap = mk('div', 'ttw'), t = mk('table', 'tt-table'), tr = mk('tr');
    b.head.forEach(h => tr.append(mk('th', '', h))); t.append(mk('thead')); t.tHead.append(tr);
    const tb = mk('tbody'); b.rows.forEach(r => { const row = mk('tr'); r.forEach(c => { const v = String(c ?? ''), td = mk('td', v.length > 40 ? 'wrap' : ''); td.append(/INC-\d/.test(v) ? linkify('', v) : document.createTextNode(v)); row.append(td); }); tb.append(row); }); t.append(tb);
    wrap.append(t); if (b.more) wrap.append(mk('div', 'tl t-dim', '… ' + b.more)); return wrap;
  }
  if (b.k === 'links'){
    const n = mk('div', 'tlinks'); n.append(mk('span', 't-dim', '→ '));
    b.items.forEach(it => { const a = mk('button', 'tlink', it.label); a.type = 'button'; a.dataset.link = JSON.stringify(it.to); n.append(a); });
    return n;
  }
  return mk('div');
}
function termRenderAll(){
  if (!termEl) return;
  const tabs = termEl.querySelector('.term-tabs'); tabs.replaceChildren();
  termState.sessions.forEach(s => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'term-tab'; b.setAttribute('role', 'tab'); b.dataset.sess = s.id; b.setAttribute('aria-selected', String(s.id === termState.active));
    b.textContent = s.name;
    if (termState.sessions.length > 1){ const x = document.createElement('span'); x.className = 'term-x'; x.dataset.sessClose = s.id; x.setAttribute('role', 'button'); x.setAttribute('aria-label', 'Close ' + s.name); x.textContent = '×'; b.append(x); }
    tabs.append(b);
  });
  const out = termEl.querySelector('.term-out'), s = termSession();
  out.replaceChildren(...(s ? s.blocks.map(termNode) : []));
  out.scrollTop = out.scrollHeight;
  termEl.querySelector('.term-prompt').textContent = termPrompt();
}
function termPush(...blocks){
  const s = termSession(); if (!s) return;
  s.blocks.push(...blocks); if (s.blocks.length > TERM_MAX_BLOCKS) s.blocks.splice(0, s.blocks.length - TERM_MAX_BLOCKS);
  if (!termEl) return;
  const out = termEl.querySelector('.term-out'); blocks.forEach(b => out.append(termNode(b)));
  while (out.childElementCount > TERM_MAX_BLOCKS) out.firstElementChild.remove();
  out.scrollTop = out.scrollHeight;
}
function termRun(line){
  const s = termSession(); if (!s) return;
  const text = cleanText(line, 500);
  termPush({k:'cmd', s:termRedact(text), prompt:termPrompt(), t:now()});
  if (!text) return;
  termState.histPos = -1;
  const out = termExecute(text, s);
  if (out.some(b => b.k === 'clear')){ s.blocks = []; termRenderAll(); return; }
  if (out.some(b => b.k === 'prompt')) termEl.querySelector('.term-prompt').textContent = termPrompt();
  termPush(...out.filter(b => b.k !== 'go' && b.k !== 'prompt'));
  const g = out.find(b => b.k === 'go'); if (g) termGo(g.to);
}
// Links in the output open the matching Watchfloor page; from the full terminal page the panel opens so the session stays at hand
function termGo(to){
  if (current === 'terminal') termState.dockOpen = true;
  if (to.case) openCase(to.case);
  else if (to.incident) openDrawer(to.incident);
  else if (to.view){ if (to.pb) pbSel = to.pb; if (to.view === 'playbooks') pbTab = to.tab === 'runs' ? 'runs' : 'playbooks'; go(to.view); }
  else if (to.intel){ go('intel'); openIntel(to.intel); }
  else if (to.hunt !== undefined){ huntQuery = cleanText(to.hunt, 300); huntRange = 24; if (current === 'hunt') renderHunt(); else go('hunt'); }
  else if (to.analyst){ if (viewAllowed('team')) go('team'); openProfile(to.analyst); }
  else if (to.agent){ go('agents'); openAgentDrawer(to.agent); }
  else if ('map' in to){ if (to.map) openRelMap({inc:to.map}); else openRelMap({mode:'global'}); }
  termMount();
}

/* ---------- Hints and Tab completion */
function termCandidates(cmdName, argIndex){
  if (argIndex === 0) return Object.keys(TERM_COMMANDS).filter(n => !TERM_COMMANDS[n].perm || can(TERM_COMMANDS[n].perm));
  const c = TERM_COMMANDS[termAlias(cmdName)]; if (!c || argIndex !== 1) return [];
  switch (c.complete){
    case 'incident': return incidents.map(i => i.id);
    case 'open': return incidents.map(i => i.id).concat(Object.keys(VIEWS).filter(v => v !== 'case' && viewAllowed(v)));
    case 'host': return HOSTS.slice();
    case 'user': return Object.keys(PEOPLE);
    case 'analyst': return ANALYSTS.map(a => a.name.split(' ')[0].toLowerCase());
    case 'playbook': return PLAYBOOKS.map(p => p.id);
    case 'ioc': return INTEL_FEED.map(f => f.value);
    case 'command': return Object.keys(TERM_COMMANDS);
    default: return [];
  }
}
function termComplete(input){
  const v = input.value, parts = v.split(/\s+/), last = parts[parts.length - 1], idx = parts.length - 1;
  if (last.startsWith('-')) return;
  const list = termCandidates(parts[0].toLowerCase(), idx).filter(x => x.toLowerCase().startsWith(last.toLowerCase()));
  if (!list.length) return;
  let pre = list[0]; for (const x of list) while (!x.toLowerCase().startsWith(pre.toLowerCase())) pre = pre.slice(0, -1);
  parts[idx] = list.length === 1 ? list[0] + ' ' : (pre.length > last.length ? pre : last);
  input.value = parts.join(' ');
  termHint(input.value, list.length > 1 ? list : null);
}
function termHint(v, options){
  if (!termEl) return;
  const h = termEl.querySelector('.term-hint');
  if (options){ h.textContent = options.slice(0, 12).join('   ') + (options.length > 12 ? `   … ${options.length - 12} more` : ''); return; }
  const p = v.trim().split(/\s+/), name = (p[0] || '').toLowerCase();
  if (!name){ h.textContent = ''; return; }
  const c = TERM_COMMANDS[termAlias(name)];
  if (c) h.textContent = c.usage + (c.perm && !can(c.perm) ? '   · not available for your role' : '') + (c.changes ? '   · changes data' : '');
  else if (p.length === 1){ const m = Object.keys(TERM_COMMANDS).filter(n => n.startsWith(name)); h.textContent = m.length ? m.join('   ') : ''; }
  else h.textContent = '';
}

/* ---------- Opening it from anywhere */
if ($('#termBtn')) $('#termBtn').addEventListener('click', () => termToggleDock());
document.addEventListener('keydown', e => {
  if (e.ctrlKey && (e.key === '`' || e.code === 'Backquote') && !wallOn){ e.preventDefault(); termToggleDock(); }
});

/* ---------- Find, export, open with context */
let termFindIdx = -1;
function termFind(q, next){
  const out = termEl.querySelector('.term-out'), nodes = [...out.children], v = q.trim().toLowerCase();
  const hits = v ? nodes.filter(nd => nd.textContent.toLowerCase().includes(v)) : [];
  nodes.forEach(nd => { nd.classList.toggle('t-miss', !!v && !hits.includes(nd)); nd.classList.remove('t-cur'); });
  termEl.querySelector('.term-find-n').textContent = v ? `${hits.length}` : '';
  if (!hits.length) return;
  termFindIdx = next ? (termFindIdx + 1) % hits.length : hits.length - 1;
  hits[termFindIdx].classList.add('t-cur'); hits[termFindIdx].scrollIntoView({block:'nearest'});
}
function termBlockText(b){
  if (b.k === 'cmd') return `${b.prompt} ${b.s}`;
  if (b.k === 'text') return b.s;
  if (b.k === 'kv') return b.rows.map(([k, v]) => `  ${k.padEnd(16)} ${v}`).join('\n');
  if (b.k === 'table'){ const w = b.head.map((h, k) => Math.min(48, Math.max(h.length, ...b.rows.map(r => String(r[k] ?? '').length)))); const line = r => r.map((c, k) => String(c ?? '').slice(0, 48).padEnd(w[k])).join('  ').trimEnd(); return [line(b.head), ...b.rows.map(line)].join('\n') + (b.more ? '\n… ' + b.more : ''); }
  if (b.k === 'links') return '→ ' + b.items.map(i => i.label).join(' · ');
  return '';
}
function termExport(){
  const s = termSession(); if (!s) return;
  const text = `Watchfloor analyst terminal · ${s.name} · exported ${new Date().toISOString()}\nSIMULATED: commands ran against sample data in a browser.\n\n` + s.blocks.map(termBlockText).filter(Boolean).join('\n') + '\n';
  const filename = `watchfloor-terminal-${s.name.toLowerCase().replace(/\s+/g, '-')}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.txt`;
  logAudit(`Exported terminal output (${s.name})`, null, 'terminal');
  if (repDownloads){ repDownloads.save({filename, data:text}).then(() => toast('Terminal output saved', filename, 'var(--st-available)')).catch(e => { if (e && e.code !== 'declined') copyText(text, 'Terminal output'); }); return; }
  try { const url = URL.createObjectURL(new Blob([text], {type:'text/plain;charset=utf-8'})), a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); toast('Terminal output saved', filename, 'var(--st-available)'); }
  catch(e){ copyText(text, 'Terminal output'); }
}
// From an investigation: open the panel in a session for that incident and show its summary
function termOpenFor(id){
  if (!can('terminal.use')) return;
  termBuild();
  let s = termState.sessions.find(x => x.ctx === id);
  if (!s){ termNewSession(); s = termSession(); s.ctx = id; s.name = id; }
  termState.active = s.id;
  if (current !== 'terminal'){ termState.dockOpen = true; termMount(); } else termMount();
  if (!s.opened){ s.opened = true; termRun('incident'); }
  setTimeout(() => { const i = $('#termInput'); if (i) i.focus(); }, 40);
}
