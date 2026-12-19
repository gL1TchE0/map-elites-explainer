/*
 * explorer.js — a reusable MAP-Elites page: grid of elites, run controls,
 * stats, and a detail panel. Each problem page supplies its own drawing code.
 *
 * Explorer.create({
 *   mount, problem: { gridSize, randomSolution, mutate, evaluate },
 *   xLabel, yLabel, rowNames?, colNames?,
 *   scoreLabel, formatScore(f),
 *   drawThumb(ctx, w, h, elite, frac),   // frac = fitness relative to the best (0..1)
 *   renderDetail(container, elite, me),
 *   invalidLabel,                        // e.g. "unplayable courses thrown out"
 *   seed, cellAspect
 * })
 */
(function (root) {
  'use strict';

  const CSS = `
  .ex { display: grid; grid-template-columns: minmax(420px, 620px) minmax(360px, 1fr); gap: 20px; padding: 14px 28px 28px; align-items: start; }
  .ex .panel { background: #fff; border: 1px solid #e2e0db; border-radius: 10px; padding: 16px; }
  .ex h2 { font-size: 15px; margin: 0 0 8px; }
  .ex .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px; }
  .ex button { font: inherit; padding: 6px 14px; border-radius: 6px; border: 1px solid #e2e0db; background: #fff; cursor: pointer; }
  .ex button.primary { background: #2f5bea; color: #fff; border-color: #2f5bea; }
  .ex label { color: #6b6b70; display: flex; gap: 6px; align-items: center; }
  .ex .mapwrap { display: grid; grid-template-columns: auto 1fr; grid-template-rows: 1fr auto auto; gap: 4px; }
  .ex .ylab { writing-mode: vertical-rl; transform: rotate(180deg); text-align: center; color: #6b6b70; font-size: 12px; }
  .ex .xlab { grid-column: 2; text-align: center; color: #6b6b70; font-size: 12px; }
  .ex .ticks { grid-column: 2; display: grid; font-size: 10.5px; color: #6b6b70; text-align: center; }
  .ex .grid { display: grid; gap: 3px; }
  .ex .cell { border-radius: 4px; background: #ebe9e3; cursor: pointer; outline: 2px solid transparent; transition: outline-color .5s; position: relative; overflow: hidden; }
  .ex .cell canvas { width: 100%; height: 100%; display: block; }
  .ex .cell .d { position: absolute; left: 2px; top: 1px; padding: 0 3px; border-radius: 3px; background: rgba(255,255,255,.85); font-size: 10px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .ex .cell.flash-new { outline-color: #18a058; transition: none; }
  .ex .cell.flash-improved { outline-color: #e0a100; transition: none; }
  .ex .cell.selected { box-shadow: 0 0 0 3px #1d1d1f; z-index: 1; }
  .ex .legend { display: flex; gap: 14px; font-size: 12px; color: #6b6b70; margin-top: 8px; flex-wrap: wrap; }
  .ex .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
  .ex .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
  .ex .stat { border: 1px solid #e2e0db; border-radius: 8px; padding: 8px 10px; }
  .ex .stat b { display: block; font-size: 18px; font-variant-numeric: tabular-nums; }
  .ex .stat small { color: #6b6b70; }
  .ex canvas.chart { width: 100%; height: 120px; display: block; }
  .ex table { border-collapse: collapse; width: 100%; font-size: 13px; margin-top: 10px; }
  .ex td { padding: 3px 0; border-bottom: 1px solid #e2e0db; }
  .ex td:last-child { text-align: right; font-variant-numeric: tabular-nums; }
  .ex .hint { color: #6b6b70; font-size: 12.5px; }
  @media (max-width: 960px) { .ex { grid-template-columns: 1fr; } }`;

  function create(o) {
    const [COLS, ROWS] = o.problem.gridSize;
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    const m = o.mount;
    m.className = 'ex';
    m.innerHTML = `
      <section class="panel">
        <div class="controls">
          <button class="primary" data-k="run">Run</button><button data-k="step">Step</button><button data-k="reset">Reset</button>
          <label>Speed <input data-k="speed" type="range" min="1" max="20" value="${o.defaultSpeed || 2}"></label>
          <label>Seed <input data-k="seed" type="number" value="${o.seed || 5}" style="width:64px;font:inherit;padding:3px"></label>
        </div>
        <div class="mapwrap">
          <div class="ylab">${o.yLabel}</div>
          <div class="grid" data-k="grid" style="grid-template-columns:repeat(${COLS},1fr)"></div>
          <div class="ticks" data-k="xt" style="grid-template-columns:repeat(${COLS},1fr)"></div>
          <div class="xlab">${o.xLabel}</div>
        </div>
        <div class="legend">
          <span>Number in each square = ${o.scoreLabel}</span>
          <span><i style="background:#18a058"></i>new kind found</span>
          <span><i style="background:#e0a100"></i>replaced by a better one</span>
        </div>
        ${o.gridNote ? `<p class="hint">${o.gridNote}</p>` : ''}
      </section>
      <section>
        <div class="panel" style="margin-bottom:16px">
          <div class="stats">
            <div class="stat"><small>Designs tested</small><b data-k="evals">0</b></div>
            <div class="stat"><small>Kinds found</small><b data-k="cov">0</b></div>
            <div class="stat"><small>Best ${o.scoreShort || 'score'}</small><b data-k="best">–</b></div>
            <div class="stat"><small>${o.invalidLabel || 'Invalid designs'}</small><b data-k="invalid">0</b></div>
          </div>
          <canvas class="chart" data-k="chart"></canvas>
          <div class="legend"><span><i style="background:#2f5bea"></i>kinds found (share of grid)</span><span><i style="background:#e0a100"></i>average ${o.scoreShort || 'score'} of the kept designs (relative to the best)</span></div>
        </div>
        <div class="panel">
          <div class="controls" style="justify-content:space-between;margin-bottom:6px">
            <h2 data-k="dtitle" style="margin:0">Selected design</h2>
            <button data-k="showbest">Show the overall best</button>
          </div>
          <p class="hint" data-k="dempty">Press Run, then click any filled square.</p>
          <div data-k="detail"></div>
        </div>
      </section>`;
    const $ = (k) => m.querySelector(`[data-k="${k}"]`);

    if (o.colNames) $('xt').innerHTML = o.colNames.map((t) => `<span>${t}</span>`).join('');

    const cells = [];
    for (let row = ROWS - 1; row >= 0; row--) for (let col = 0; col < COLS; col++) {
      const index = col * ROWS + row;  // = MapElites.cellIndex([x, y])
      const el = document.createElement('div');
      el.className = 'cell';
      el.style.aspectRatio = o.cellAspect || '1';
      el.innerHTML = `<canvas width="${o.thumbW || 80}" height="${o.thumbH || 80}"></canvas><span class="d"></span>`;
      if (o.rowNames && col === 0) el.title = o.rowNames[row];
      el.onclick = () => select(index);
      $('grid').appendChild(el);
      cells[index] = el;
    }

    let me, running = false, selected = null, lastMax = 0;

    function reset() {
      running = false; $('run').textContent = 'Run';
      me = new MapElites({ ...o.problem, initialSamples: 200, batchSize: 50, seed: Number($('seed').value) || 1 });
      selected = null; lastMax = 0;
      $('detail').innerHTML = ''; $('dempty').hidden = false; $('dtitle').textContent = 'Selected design';
      render();
    }

    function render() {
      const flashes = new Map(me.lastEvents.map((e) => [e.cell, e.outcome]));
      const s = me.stats();
      const rescale = s.maxFitness > 0 && Math.abs(s.maxFitness - lastMax) / s.maxFitness > 0.03;
      if (rescale) lastMax = s.maxFitness;
      cells.forEach((el, i) => {
        const e = me.archive.get(i);
        el.classList.toggle('selected', i === selected);
        if (flashes.has(i)) {
          el.classList.remove('flash-new', 'flash-improved'); void el.offsetWidth;
          el.classList.add('flash-' + flashes.get(i));
          setTimeout(() => el.classList.remove('flash-new', 'flash-improved'), 80);
        }
        const cv = el.firstChild;
        if (!e) { if (el._born !== -1) { cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); el.lastChild.textContent = ''; el.lastChild.style.display = 'none'; el._born = -1; } return; }
        if (el._born !== e.born || rescale) {
          el._born = e.born;
          const ctx = cv.getContext('2d');
          ctx.clearRect(0, 0, cv.width, cv.height);
          o.drawThumb(ctx, cv.width, cv.height, e, lastMax ? e.fitness / lastMax : 0);
          el.lastChild.style.display = '';
          el.lastChild.textContent = o.formatScore(e.fitness);
        }
      });
      me.lastEvents = [];
      $('evals').textContent = me.evaluations.toLocaleString();
      $('cov').textContent = `${s.filled} / ${me.numCells}`;
      $('best').textContent = s.filled ? o.formatScore(s.maxFitness, true) : '–';
      $('invalid').textContent = me.invalid.toLocaleString();
      drawChart();
    }

    function drawChart() {
      const cv = $('chart'), dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
      cv.width = W * dpr; cv.height = H * dpr;
      const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
      const pad = { l: 30, r: 6, t: 6, b: 16 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
      ctx.strokeStyle = '#e2e0db'; ctx.fillStyle = '#6b6b70'; ctx.font = '10.5px system-ui';
      for (const v of [0, 0.5, 1]) { const y = pad.t + ph * (1 - v); ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke(); ctx.fillText(Math.round(v * 100) + '%', 0, y + 4); }
      const h = me.history; if (h.length < 2) return;
      const maxE = h.at(-1).evaluations, best = h.at(-1).maxFitness || 1;
      ctx.fillText(maxE.toLocaleString() + ' tested', W - pad.r - 90, H - 3);
      const line = (fn, color) => { ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath(); h.forEach((p, i) => { const x = pad.l + pw * p.evaluations / maxE, y = pad.t + ph * (1 - fn(p)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); };
      line((p) => p.coverage, '#2f5bea');
      line((p) => p.meanFitness / best, '#e0a100');
    }

    function select(index) {
      const e = me.archive.get(index); if (!e) return;
      selected = index;
      $('dempty').hidden = true;
      $('dtitle').textContent = o.detailTitle ? o.detailTitle(e, me) : 'Selected design';
      o.renderDetail($('detail'), e, me);
      render();
    }

    function loop() {
      if (!running) return;
      const t0 = performance.now(), events = [];
      for (let i = 0; i < Number($('speed').value) && performance.now() - t0 < 40; i++) { me.step(); events.push(...me.lastEvents); }
      me.lastEvents = events;
      render();
      setTimeout(loop, 0);
    }

    $('run').onclick = () => { running = !running; $('run').textContent = running ? 'Pause' : 'Run'; if (running) loop(); };
    $('step').onclick = () => { me.step(); render(); };
    $('reset').onclick = reset;
    $('showbest').onclick = () => { const b = me.best(); if (b) select(b.cell); };
    window.addEventListener('resize', () => me && drawChart());
    reset();
    return { get me() { return me; }, select, render };
  }

  root.Explorer = { create };
})(typeof self !== 'undefined' ? self : this);
