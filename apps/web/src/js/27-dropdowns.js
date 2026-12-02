/* =========================================================
   Styled dropdowns: every select.select becomes a button + menu
   that matches the rest of the design. The native select stays
   in the page (hidden) so existing code and forms keep working.
   ========================================================= */
const SEL_VALUE = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
let ddOpen = null;
const ddMenu = document.createElement('div');
ddMenu.className = 'dd-menu'; ddMenu.hidden = true; ddMenu.setAttribute('role', 'listbox');
document.body.appendChild(ddMenu);
function ddLabelFor(sel){
  if (sel.getAttribute('aria-label')) return sel.getAttribute('aria-label');
  if (sel.id){ const l = document.querySelector(`label[for="${CSS.escape(sel.id)}"]`); if (l) return l.textContent.trim(); }
  return '';
}
function enhanceSelect(sel){
  if (sel.dataset.enh || !sel.parentNode) return;
  sel.dataset.enh = '1';
  const wrap = document.createElement('span');
  wrap.className = 'dd';
  if (sel.getAttribute('style')){ wrap.setAttribute('style', sel.getAttribute('style')); sel.removeAttribute('style'); }
  sel.parentNode.insertBefore(wrap, sel);
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'dd-btn';
  btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = `<span class="lbl"></span><svg class="i" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>`;
  wrap.appendChild(btn); wrap.appendChild(sel);
  sel.classList.add('dd-native'); sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');
  if (!wrap.style.width){
    const longest = Math.max(4, ...Array.from(sel.options).map(o => o.textContent.length));
    btn.style.minWidth = Math.min(280, Math.round(longest * 7.3 + 48)) + 'px';
  }
  const update = () => {
    const o = sel.selectedOptions[0], txt = o ? o.textContent : '';
    btn.querySelector('.lbl').textContent = txt;
    btn.disabled = sel.disabled;
    btn.title = sel.getAttribute('title') || '';
    const name = ddLabelFor(sel);
    btn.setAttribute('aria-label', name ? `${name}: ${txt}` : txt);
  };
  Object.defineProperty(sel, 'value', {configurable:true, get(){ return SEL_VALUE.get.call(this); }, set(v){ SEL_VALUE.set.call(this, v); update(); }});
  new MutationObserver(update).observe(sel, {childList:true, subtree:true, attributes:true, attributeFilter:['disabled','title']});
  sel.addEventListener('change', update);
  btn.addEventListener('click', e => { e.stopPropagation(); if (ddOpen && ddOpen.sel === sel) ddClose(); else ddOpenFor(sel, btn); });
  btn.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp'){ e.preventDefault(); ddOpenFor(sel, btn); } });
  if (sel.id){ const l = document.querySelector(`label[for="${CSS.escape(sel.id)}"]`); if (l) l.addEventListener('click', e => { e.preventDefault(); btn.focus(); }); }
  update();
}
function ddOpenFor(sel, btn){
  ddClose();
  if (sel.disabled) return;
  const opts = Array.from(sel.options), searchable = opts.length > 8;
  ddMenu.innerHTML = (searchable ? `<label class="dd-filter"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg><input class="dd-search" placeholder="Filter" aria-label="Filter options" autocomplete="off" spellcheck="false"></label>` : '') + `<div class="dd-list" tabindex="-1"></div>`;
  const list = ddMenu.querySelector('.dd-list');
  ddOpen = {sel, btn, items:[], active:0};
  const render = q => {
    q = (q || '').trim().toLowerCase();
    const shown = opts.map((o, k) => ({o, k})).filter(x => !q || x.o.textContent.toLowerCase().includes(q));
    list.innerHTML = shown.map(({o, k}) => `<button type="button" class="dd-opt" role="option" tabindex="-1" data-k="${k}" aria-selected="${o.selected}" ${o.disabled ? 'disabled' : ''}>${esc(o.textContent)}</button>`).join('') || '<div class="dd-empty">No matches</div>';
    ddOpen.items = $$('.dd-opt:not(:disabled)', list);
    const sel0 = ddOpen.items.findIndex(b => b.getAttribute('aria-selected') === 'true');
    ddOpen.active = q ? 0 : Math.max(0, sel0);
    ddHighlight();
  };
  render('');
  btn.setAttribute('aria-expanded', 'true');
  ddMenu.hidden = false;
  ddPosition();
  const s = ddMenu.querySelector('.dd-search');
  if (s){ s.addEventListener('input', () => render(s.value)); s.focus(); } else list.focus();
}
function ddHighlight(){
  if (!ddOpen) return;
  ddOpen.items.forEach((b, i) => b.classList.toggle('active', i === ddOpen.active));
  const a = ddOpen.items[ddOpen.active]; if (a) a.scrollIntoView({block:'nearest'});
}
function ddClose(){
  if (!ddOpen) return;
  ddOpen.btn.setAttribute('aria-expanded', 'false');
  ddOpen = null; ddMenu.hidden = true; ddMenu.innerHTML = '';
}
function ddPick(k){
  const {sel, btn} = ddOpen; ddClose();
  const o = sel.options[k];
  btn.focus();
  if (!o || o.disabled || o.selected) return;
  sel.value = o.value;
  sel.dispatchEvent(new Event('change', {bubbles:true}));
}
function ddPosition(){
  if (!ddOpen) return;
  const r = ddOpen.btn.getBoundingClientRect();
  if (!r.width || !ddOpen.btn.isConnected){ ddClose(); return; }
  const w = Math.max(r.width, 200), vh = innerHeight, below = vh - r.bottom - 10, above = r.top - 10;
  ddMenu.style.minWidth = w + 'px';
  ddMenu.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  if (below < 220 && above > below){ ddMenu.style.top = 'auto'; ddMenu.style.bottom = (vh - r.top + 4) + 'px'; ddMenu.style.maxHeight = Math.min(340, above) + 'px'; }
  else { ddMenu.style.bottom = 'auto'; ddMenu.style.top = (r.bottom + 4) + 'px'; ddMenu.style.maxHeight = Math.min(340, below) + 'px'; }
}
ddMenu.addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('.dd-opt'); if (b && !b.disabled) ddPick(+b.dataset.k); });
ddMenu.addEventListener('mousemove', e => { const b = e.target.closest('.dd-opt'); if (!b || !ddOpen) return; const i = ddOpen.items.indexOf(b); if (i >= 0 && i !== ddOpen.active){ ddOpen.active = i; ddHighlight(); } });
ddMenu.addEventListener('keydown', e => {
  e.stopPropagation();
  if (!ddOpen) return;
  const n = ddOpen.items.length;
  if (e.key === 'ArrowDown'){ e.preventDefault(); ddOpen.active = Math.min(n - 1, ddOpen.active + 1); ddHighlight(); }
  else if (e.key === 'ArrowUp'){ e.preventDefault(); ddOpen.active = Math.max(0, ddOpen.active - 1); ddHighlight(); }
  else if (e.key === 'Home'){ e.preventDefault(); ddOpen.active = 0; ddHighlight(); }
  else if (e.key === 'End'){ e.preventDefault(); ddOpen.active = n - 1; ddHighlight(); }
  else if (e.key === 'Enter' || (e.key === ' ' && !e.target.matches('.dd-search'))){ e.preventDefault(); const b = ddOpen.items[ddOpen.active]; if (b) ddPick(+b.dataset.k); }
  else if (e.key === 'Escape'){ e.preventDefault(); const b = ddOpen.btn; ddClose(); b.focus(); }
  else if (e.key === 'Tab'){ const b = ddOpen.btn; ddClose(); b.focus(); }
});
document.addEventListener('pointerdown', e => { if (ddOpen && !ddMenu.contains(e.target) && !ddOpen.btn.contains(e.target)) ddClose(); }, true);
document.addEventListener('scroll', e => { if (ddOpen && !ddMenu.contains(e.target)) ddClose(); }, true);
window.addEventListener('resize', ddClose);
new MutationObserver(muts => {
  muts.forEach(m => m.addedNodes.forEach(n => {
    if (n.nodeType !== 1) return;
    if (n.matches('select.select')) enhanceSelect(n);
    else n.querySelectorAll('select.select').forEach(enhanceSelect);
  }));
}).observe(document.body, {childList:true, subtree:true});
$$('select.select').forEach(enhanceSelect);

