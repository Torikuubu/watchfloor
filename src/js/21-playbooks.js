/* =========================================================
   4. Playbooks
   ========================================================= */
let pbSel = 'ransom', pbResetArm = 0;
const savePlaybooks = () => store.set('playbooks', PLAYBOOKS);
function renderPlaybookList(){
  const cM = can('playbooks.manage');
  const pb = PLAYBOOKS.find(p => p.id === pbSel) || PLAYBOOKS[0]; pbSel = pb.id;
  const usedBy = TPL.filter((t, k) => TPL_PB[k] === pb.id);
  const openUsing = incidents.filter(i => isOpen(i) && TPL_PB[i.tpl] === pb.id);
  $('#view-playbooks').innerHTML = pbTabs() + `
    ${cM ? '' : `<div class="perm-note">${ICON.lock}<span>Your role (${esc(roleOf(me()).name)}) can follow playbooks in incidents but can't edit them.</span></div>`}
    <div class="pb-wrap">
      <div class="pb-list" role="tablist">${PLAYBOOKS.map(p => { const o = incidents.filter(i => isOpen(i) && TPL_PB[i.tpl] === p.id).length; return `<button class="pb-item" data-pb="${p.id}" aria-pressed="${p.id === pb.id}"><b>${esc(p.name)}</b><span>${p.steps.length} steps${o ? ` · ${o} open incident${o === 1 ? '' : 's'}` : ''}</span></button>`; }).join('')}</div>
      <div class="card"><div class="card-h" style="flex-wrap:wrap"><h2>${esc(pb.name)}</h2><span class="muted">${pb.steps.length} steps</span>${cM ? `<div class="right"><button class="btn sm" id="pbReset">Reset all playbooks</button></div>` : ''}</div>
        <div class="card-b" style="display:flex;flex-direction:column;gap:16px">
          <p class="muted" style="margin:0;max-width:70ch">${esc(pb.desc)}</p>
          <div><div class="sec-h">Used for</div><div style="display:flex;flex-wrap:wrap;gap:6px">${usedBy.map(t => `<span class="chip">${esc(t.title)}</span>`).join('') || '<span class="muted">No incident types yet</span>'}</div></div>
          <div><div class="sec-h">Steps</div><ol class="steps">${pb.steps.map(s => `<li><span class="ph">${esc(s.phase)}</span><span class="txt">${esc(s.text)}</span>${cM ? `<button class="icon-btn ghost" data-pb-del="${s.id}" aria-label="Remove step: ${esc(s.text)}" title="Remove step" style="width:28px;height:28px">${ICON.trash}</button>` : ''}</li>`).join('') || '<li class="muted">No steps yet.</li>'}</ol></div>
          ${cM ? `<form id="pbAdd" class="toolbar"><select class="select" id="pbPhase" aria-label="Phase">${PHASES.map(p => `<option>${p}</option>`).join('')}</select><input class="input" id="pbText" placeholder="Add a step, for example: Check the firewall logs" style="flex:1 1 260px" maxlength="160" aria-label="Step text" autocomplete="off"><button class="btn primary" type="submit">${ICON.plus}Add step</button></form>` : ''}
          ${openUsing.length ? `<div><div class="sec-h">Open incidents using this playbook</div><div class="list">${openUsing.map(i => { const pr = pbProgress(i); return `<button class="item" data-inc="${i.id}"><span class="grow"><span class="title">${esc(i.title)}</span><span class="sub"><span class="mono">${i.id}</span> · ${pr.done} of ${pr.total} steps done</span></span><span class="progress" style="width:90px"><i style="width:${pr.pct}%"></i></span></button>`; }).join('')}</div></div>` : ''}
        </div></div>
    </div>`;
  const v = $('#view-playbooks');
  $$('[data-pb]', v).forEach(b => b.addEventListener('click', () => { pbSel = b.dataset.pb; renderPlaybooks(); }));
  $$('[data-pb-del]', v).forEach(b => b.addEventListener('click', () => { pb.steps = pb.steps.filter(s => s.id !== b.dataset.pbDel); savePlaybooks(); renderPlaybooks(); toast('Step removed', pb.name, 'var(--accent)'); }));
  const add = $('#pbAdd'); if (add) add.addEventListener('submit', e => {
    e.preventDefault();
    const text = cleanText($('#pbText').value, 160), phase = $('#pbPhase').value; if (!text) return;
    let at = -1; pb.steps.forEach((s, k) => { if (PHASES.indexOf(s.phase) <= PHASES.indexOf(phase)) at = k; });
    pb.steps.splice(at + 1, 0, {id:'s-' + Date.now(), phase, text});
    savePlaybooks(); renderPlaybooks(); toast('Step added', `${phase}: ${text}`, 'var(--st-available)');
  });
  const rs = $('#pbReset'); if (rs) rs.addEventListener('click', () => {
    if (Date.now() - pbResetArm > 4000){ pbResetArm = Date.now(); rs.textContent = 'Click again to reset'; rs.classList.add('danger'); return; }
    PLAYBOOKS = clone(DEFAULT_PLAYBOOKS); savePlaybooks(); renderPlaybooks(); toast('Playbooks reset', 'All playbooks are back to the defaults.', 'var(--accent)');
  });
}

