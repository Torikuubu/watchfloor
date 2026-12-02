/* =========================================================
   Hover labels: show the name of what is under the pointer.
   Uses data-tip, title or aria-label. Skips buttons whose visible
   text already says the same thing, unless that text is cut off.
   ========================================================= */
const tipBox = document.createElement('div');
tipBox.className = 'tip'; tipBox.setAttribute('role', 'tooltip'); tipBox.hidden = true;
document.body.appendChild(tipBox);
let tipFor = null, tipTimer = null, tipPending = null;
const TIP_TARGETS = 'button, a[href], [role="button"], [role="tab"], [data-tip], [title], .flabel, .tcell, .dd-btn';
function tipText(el){
  if (el.hasAttribute('title')){ if (el.getAttribute('title')) el.dataset.tip = el.getAttribute('title'); el.removeAttribute('title'); }
  const own = (el.dataset.tip || el.getAttribute('aria-label') || '').trim();
  const vis = ((el.innerText !== undefined ? el.innerText : el.textContent) || '').trim().replace(/\s+/g, ' ');
  const cut = el.scrollWidth > el.clientWidth + 1 || !!Array.from(el.querySelectorAll('.lbl, .title, span')).find(s => s.scrollWidth > s.clientWidth + 1);
  if (!own) return cut ? vis : '';
  if (vis && vis.toLowerCase() === own.toLowerCase() && !cut) return '';
  if (el.classList.contains('dd-btn')) return cut ? own : '';
  return own;
}
function placeTip(r){
  const tw = tipBox.offsetWidth, th = tipBox.offsetHeight;
  let x = r.left + r.width / 2 - tw / 2, y = r.top - th - 8;
  if (y < 6) y = r.bottom + 8;
  x = Math.max(6, Math.min(x, innerWidth - tw - 6));
  tipBox.style.left = x + 'px'; tipBox.style.top = y + 'px';
}
function showTip(el){
  const t = tipText(el); if (!t){ hideTip(); return; }
  tipFor = el; tipBox.textContent = t; tipBox.hidden = false;
  placeTip(el.getBoundingClientRect()); tipBox.classList.add('on');
}
function showTipAt(x, y, t){
  tipFor = null; tipBox.textContent = t; tipBox.hidden = false;
  placeTip({left:x, top:y - 6, width:0, height:0, bottom:y + 18}); tipBox.classList.add('on');
}
function hideTip(){ clearTimeout(tipTimer); tipFor = null; tipBox.classList.remove('on'); tipBox.hidden = true; }
document.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  const el = e.target.closest && e.target.closest(TIP_TARGETS);
  if (!el || el === tipFor || el.closest('.dd-menu')) return;
  clearTimeout(tipTimer);
  tipPending = el;
  tipTimer = setTimeout(() => { if (el.isConnected && tipPending === el) showTip(el); }, tipFor ? 60 : 350);
});
document.addEventListener('pointerout', e => {
  const el = e.target.closest && e.target.closest(TIP_TARGETS);
  if (el && (!e.relatedTarget || !el.contains(e.relatedTarget))){ clearTimeout(tipTimer); if (tipPending === el) tipPending = null; if (tipFor === el) hideTip(); }
});
document.addEventListener('focusin', e => { const el = e.target.closest && e.target.closest(TIP_TARGETS); if (el && el.matches(':focus-visible')) showTip(el); });
document.addEventListener('focusout', hideTip);
['pointerdown', 'keydown', 'wheel'].forEach(ev => document.addEventListener(ev, hideTip, true));
document.addEventListener('scroll', hideTip, true);
function deskTip(id){
  const a = analystAtDesk(id), d = deskById[id]; if (!d) return '';
  const ws = WS[wsState(d)].label, zn = zoneById[d.zone];
  if (!a) return `Desk ${id}${zn ? ' · ' + zn.name : ''}\nWorkstation: ${ws.toLowerCase()}${d.fault ? '\n' + d.fault : ''}`;
  const st = deskState(d), n = openFor(a.id).length;
  return `${a.name} · desk ${id}\n${a.role} · ${STATE[st].label}${n ? ` · ${n} open incident${n === 1 ? '' : 's'}` : ''}\nWorkstation: ${ws.toLowerCase()}`;
}

const hostTheme = document.documentElement.getAttribute('data-theme');
function applyTheme(){
  const r = document.documentElement;
  if (prefs.theme === 'system'){ if (hostTheme) r.setAttribute('data-theme', hostTheme); else r.removeAttribute('data-theme'); }
  else r.setAttribute('data-theme', prefs.theme);
  applySceneTheme();
  renderThemeBtn();
}
function applyDensity(){ document.body.classList.toggle('compact', prefs.density === 'compact'); }
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { applySceneTheme(); renderThemeBtn(); });
new MutationObserver(() => { applySceneTheme(); renderThemeBtn(); }).observe(document.documentElement, {attributes:true, attributeFilter:['data-theme']});
// The side-rail note under "Simulated data": where incidents come from, in a few words
function dataSourceLabel(){
  if (API_MODE) return BOOT.error ? 'API unreachable · own sample data' : 'From the API · sample data';
  return prefs.live ? 'Simulation running · no live source' : 'Simulation paused · no live source';
}
function renderShift(){
  const on = ANALYSTS.filter(a => a.presence === 'online').length;
  $('#shiftChip').innerHTML = `<i class="dot sim"></i><span><b>${esc(prefs.shiftName)}</b> · ${shiftWindow('B')}</span><span class="muted">${on} on floor (sample)</span>`;
  $('#connTxt').textContent = dataSourceLabel();
  if (current) $('#pageSub').textContent = VIEWS[current].sub();
}

