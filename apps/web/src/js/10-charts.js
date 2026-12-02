
/* =========================================================
   Chart helpers (SVG and HTML). Colours come from the chart tokens in
   styles/09-charts.css. Every chart has a hover tooltip through data-tip.
   ========================================================= */
function niceMax(v){
  if (!(v > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v))), m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
const fmtNum = v => Math.round(v).toLocaleString();

// Line chart. series: [{name, color, values, dashed}] all the same length as labels.
// tips: optional per-point tooltip text. One y-axis only.
function lineChart({labels, series, tips, height = 230, fmt = fmtNum, aria = ''}){
  const W = 720, H = height, L = 46, R = 16, T = 14, B = 30, n = labels.length;
  const max = niceMax(Math.max(1, ...series.flatMap(s => s.values)));
  const x = k => L + (n === 1 ? (W - L - R) / 2 : k * (W - L - R) / (n - 1));
  const y = v => T + (1 - v / max) * (H - T - B);
  let g = '';
  for (let k = 0; k <= 4; k++){ const v = max * k / 4; g += `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="gl"/><text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${fmt(v)}</text>`; }
  const every = Math.max(1, Math.ceil(n / 7));
  for (let k = 0; k < n; k += every) g += `<text x="${x(k).toFixed(1)}" y="${H - 9}" text-anchor="${k === 0 ? 'start' : 'middle'}">${esc(labels[k])}</text>`;
  const path = s => s.values.map((v, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const lines = series.map(s => `<path d="${path(s)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${s.dashed ? ' stroke-dasharray="5 5" opacity=".7"' : ''}/>`).join('');
  const ends = series.filter(s => !s.dashed).map(s => `<circle cx="${x(n - 1).toFixed(1)}" cy="${y(s.values[n - 1]).toFixed(1)}" r="4" fill="${s.color}" stroke="var(--surface)" stroke-width="2"/>`).join('');
  const step = n > 1 ? (W - L - R) / (n - 1) : W - L - R;
  const hits = labels.map((lab, k) => {
    const tip = tips ? tips[k] : `${lab}\n` + series.map(s => `${s.name}: ${fmt(s.values[k])}`).join('\n');
    return `<g class="hit" data-tip="${esc(tip)}"><rect x="${(x(k) - step / 2).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${H - T - B}" fill="transparent"/><line class="xh" x1="${x(k).toFixed(1)}" x2="${x(k).toFixed(1)}" y1="${T}" y2="${H - B}"/></g>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="lc" role="img" aria-label="${esc(aria)}">${g}${lines}${ends}${hits}</svg>`;
}

// Horizontal bars with an optional tick for the previous period.
// rows: [{label, value, prev, valueText, tip, attrs, cls}]
function hbars(rows){
  const max = niceMax(Math.max(1, ...rows.map(r => Math.max(r.value, r.prev || 0, r.cap || 0))));
  return `<div class="bars">${rows.map(r => `<button class="bar-row ${r.cls || ''}" ${r.attrs || ''} data-tip="${esc(r.tip || '')}">
      <span class="bl">${esc(r.label)}</span>
      <span class="bt"><i class="cur" style="width:${(r.value / max * 100).toFixed(1)}%"></i>${r.prev != null ? `<i class="prev" style="left:${(r.prev / max * 100).toFixed(1)}%"></i>` : ''}${r.cap != null ? `<i class="cap" style="left:${(r.cap / max * 100).toFixed(1)}%"></i>` : ''}</span>
      <span class="bv">${r.valueText != null ? r.valueText : r.value}</span></button>`).join('')}</div>`;
}

// Change compared with the previous period. betterLow: a drop is good (e.g. time to resolve).
function deltaTxt(cur, prev, betterLow, noun = 'previous period'){
  if (!prev) return `<span class="delta">no earlier data</span>`;
  const ch = (cur - prev) / prev * 100, flat = Math.abs(ch) < 3;
  const tone = flat ? 'flat' : (betterLow ? ch < 0 : ch > 0) ? 'good' : 'bad';
  const arrow = flat ? '→' : ch > 0 ? '▲' : '▼';
  return `<span class="delta"><span class="ar ${tone}" aria-hidden="true">${arrow}</span>${flat ? 'about the same as' : Math.abs(ch).toFixed(0) + '% ' + (ch > 0 ? 'higher' : 'lower') + ' than'} the ${noun}</span>`;
}

// Progress toward a percentage goal, with a goal marker and a worded status.
function progressRow({label, pct, goal, sub, tip}){
  const p = Math.max(0, Math.min(100, pct));
  const st = pct >= goal ? 'good' : pct >= goal - 10 ? 'warning' : 'critical';
  const word = {good:'On target', warning:'Slightly below target', critical:'Below target'}[st];
  return `<div class="prog" data-tip="${esc(tip || '')}">
    <div class="prog-h"><span>${esc(label)}</span><b>${isFinite(pct) ? pct.toFixed(0) + '%' : '—'}</b></div>
    <div class="prog-t"><i class="s-${st}" style="width:${p}%"></i><span class="goal" style="left:${goal}%" aria-hidden="true"></span></div>
    <div class="prog-s"><span class="stat-word s-${st}">${word}</span><span class="muted">goal ${goal}% · ${sub}</span></div></div>`;
}

// Heatmap: rows of cells, coloured on one sequential ramp (6 steps).
function heatmap({rows, cols, unit}){
  const all = rows.flatMap(r => r.cells.map(c => c.v));
  const max = Math.max(1, ...all);
  const step = v => v <= 0 ? 0 : Math.min(5, 1 + Math.floor(v / max * 4.999));
  return `<div class="heat" style="grid-template-columns:64px repeat(${cols.length},minmax(10px,1fr))">
    <span></span>${cols.map((c, k) => `<span class="hx">${k % 3 === 0 ? esc(c) : ''}</span>`).join('')}
    ${rows.map(r => `<span class="hy">${esc(r.label)}</span>${r.cells.map(c => `<span class="hc h${step(c.v)}" data-tip="${esc(c.tip)}"></span>`).join('')}`).join('')}
  </div>
  <div class="heat-legend"><span>Fewer ${unit}</span>${[1, 2, 3, 4, 5].map(k => `<i class="hc h${k}"></i>`).join('')}<span>More</span></div>`;
}
