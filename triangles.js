/*
 * triangles.js — the "3-Triangle Icon Maker" problem for MAP-Elites, plus a plain GA to compare with.
 *
 * Genome      : 27 numbers in [0, 1] = 3 triangles x (x1, y1, x2, y2, x3, y3, r, g, b)
 * Fitness     : shape match with the target silhouette, IoU x 100 (colour is ignored)
 * Descriptors : [average colour brightness, total triangle area / canvas area]
 *
 * Coverage is computed by testing each of the 64 x 64 pixel centres against the
 * triangles (the same pixels a canvas would paint, minus anti-aliased edges), so
 * it runs anywhere, including Node, and needs no canvas.
 */
(function (root) {
  'use strict';

  const SIZE = 64, PIXELS = SIZE * SIZE, GENES = 27, ALPHA = 0.75, BACKGROUND = '#111827';

  // ------------------------------------------------------------ targets (binary masks)
  function makeMask(inside) {
    const m = new Uint8Array(PIXELS);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const u = (x + 0.5) / SIZE, v = (y + 0.5) / SIZE;     // 0..1, y down
      m[y * SIZE + x] = inside(u, v) ? 1 : 0;
    }
    return m;
  }

  function pointInPolygon(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  const starPts = Array.from({ length: 10 }, (_, i) => {
    const r = i % 2 === 0 ? 0.46 : 0.19, a = -Math.PI / 2 + (i * Math.PI) / 5;
    return [0.5 + r * Math.cos(a), 0.53 + r * Math.sin(a)];
  });

  const TARGETS = {
    star: { name: 'Star', mask: makeMask((u, v) => pointInPolygon(u, v, starPts)) },
    heart: {
      name: 'Heart',
      mask: makeMask((u, v) => {
        const x = (u - 0.5) * 2.6, y = (0.45 - v) * 2.6;        // classic implicit heart
        const a = x * x + y * y - 1;
        return a * a * a - x * x * y * y * y <= 0;
      }),
    },
    smiley: {
      name: 'Smiley',
      mask: makeMask((u, v) => {
        const d = Math.hypot(u - 0.5, v - 0.5);
        if (d > 0.44) return false;
        if (Math.hypot(u - 0.35, v - 0.38) < 0.065 || Math.hypot(u - 0.65, v - 0.38) < 0.065) return false; // eyes
        const m = Math.hypot(u - 0.5, v - 0.5);
        if (v > 0.55 && m > 0.2 && m < 0.29) return false;    // smile arc
        return true;
      }),
    },
  };

  // ------------------------------------------------------------ genome
  const randomGenome = (rng) => Array.from({ length: GENES }, () => rng());

  function gaussian(rng) {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  }

  /** Each gene moves by N(0, sigma) with 25% chance; at least one always moves. Clamped to [0, 1]. */
  function mutate(g, rng, sigma) {
    const c = g.slice();
    let changed = false;
    const nudge = (i) => { c[i] = Math.min(1, Math.max(0, c[i] + gaussian(rng) * sigma)); };
    for (let i = 0; i < GENES; i++) if (rng() < 0.25) { nudge(i); changed = true; }
    if (!changed) nudge(Math.floor(rng() * GENES));
    return c;
  }

  const tri = (g, t) => g.slice(t * 9, t * 9 + 9);

  // ------------------------------------------------------------ phenotype
  /** Covered pixels: 1 where at least one triangle paints the pixel centre. */
  function coverage(g) {
    const cov = new Uint8Array(PIXELS);
    for (let t = 0; t < 3; t++) {
      const [x1, y1, x2, y2, x3, y3] = tri(g, t).map((v) => v * SIZE);
      const d = (x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1);
      if (Math.abs(d) < 1e-9) continue;
      const minX = Math.max(0, Math.floor(Math.min(x1, x2, x3))), maxX = Math.min(SIZE - 1, Math.ceil(Math.max(x1, x2, x3)));
      const minY = Math.max(0, Math.floor(Math.min(y1, y2, y3))), maxY = Math.min(SIZE - 1, Math.ceil(Math.max(y1, y2, y3)));
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w1 = ((x2 - px) * (y3 - py) - (x3 - px) * (y2 - py)) / d;
        const w2 = ((x3 - px) * (y1 - py) - (x1 - px) * (y3 - py)) / d;
        if (w1 >= 0 && w2 >= 0 && w1 + w2 <= 1) cov[y * SIZE + x] = 1;
      }
    }
    return cov;
  }

  /** Shoelace area of each triangle, as a share of the canvas. */
  function areas(g) {
    return [0, 1, 2].map((t) => {
      const [x1, y1, x2, y2, x3, y3] = tri(g, t);
      return Math.abs((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1)) / 2;
    });
  }

  const luminance = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

  function evaluate(g, target) {
    const cov = coverage(g), T = TARGETS[target].mask;
    let inter = 0, union = 0;
    for (let i = 0; i < PIXELS; i++) { if (cov[i] && T[i]) inter++; if (cov[i] || T[i]) union++; }
    const fitness = union ? (100 * inter) / union : 0;
    const brightness = [0, 1, 2].reduce((s, t) => s + luminance(...tri(g, t).slice(6)), 0) / 3;
    const area = Math.min(1, areas(g).reduce((a, b) => a + b, 0));
    return { fitness, descriptors: [brightness, area], details: { brightness, area } };
  }

  // ------------------------------------------------------------ drawing (browser only)
  function draw(ctx, g, size, opts = {}) {
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, size, size);
    for (let t = 0; t < 3; t++) {
      const v = tri(g, t);
      ctx.fillStyle = `rgba(${Math.round(v[6] * 255)},${Math.round(v[7] * 255)},${Math.round(v[8] * 255)},${ALPHA})`;
      ctx.beginPath();
      ctx.moveTo(v[0] * size, v[1] * size); ctx.lineTo(v[2] * size, v[3] * size); ctx.lineTo(v[4] * size, v[5] * size);
      ctx.closePath(); ctx.fill();
    }
    if (opts.outline) drawOutline(ctx, opts.outline, size);
  }

  /** Target edge pixels as a dashed-looking outline. */
  function drawOutline(ctx, target, size) {
    const T = TARGETS[target].mask, s = size / SIZE;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      if (!T[y * SIZE + x]) continue;
      const edge = x === 0 || y === 0 || x === SIZE - 1 || y === SIZE - 1 ||
        !T[y * SIZE + x - 1] || !T[y * SIZE + x + 1] || !T[(y - 1) * SIZE + x] || !T[(y + 1) * SIZE + x];
      if (edge && (x + y) % 2 === 0) ctx.fillRect(x * s, y * s, Math.max(1, s), Math.max(1, s));
    }
  }

  function drawTarget(ctx, target, size) {
    const T = TARGETS[target].mask, s = size / SIZE;
    ctx.fillStyle = BACKGROUND; ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#fff';
    for (let i = 0; i < PIXELS; i++) if (T[i]) ctx.fillRect((i % SIZE) * s, Math.floor(i / SIZE) * s, Math.ceil(s), Math.ceil(s));
  }

  // ------------------------------------------------------------ plain GA (the comparison)
  /**
   * Standard generational GA: population 20, keeps the best 1 (elitism),
   * parents by 3-way tournament, whole-triangle crossover, same mutation.
   * It optimises fitness only, so nothing keeps different styles alive.
   */
  class PlainGA {
    constructor(target, rng, size = 20) {
      this.target = target; this.rng = rng; this.size = size; this.evaluations = 0;
      this.pop = Array.from({ length: size }, () => this.make(randomGenome(rng)));
    }
    make(genome) { this.evaluations++; return { genome, ...evaluate(genome, this.target) }; }
    tournament() {
      let best = null;
      for (let i = 0; i < 3; i++) { const c = this.pop[Math.floor(this.rng() * this.size)]; if (!best || c.fitness > best.fitness) best = c; }
      return best;
    }
    generation(sigma) {
      const sorted = [...this.pop].sort((a, b) => b.fitness - a.fitness);
      const next = [sorted[0]];
      while (next.length < this.size) {
        const a = this.tournament().genome, b = this.tournament().genome;
        const child = [];
        for (let t = 0; t < 3; t++) child.push(...tri(this.rng() < 0.5 ? a : b, t));
        next.push(this.make(mutate(child, this.rng, sigma)));
      }
      this.pop = next;
    }
    best() { return this.pop.reduce((a, b) => (b.fitness > a.fitness ? b : a)); }
    /** How many different grid cells the population occupies. */
    distinctCells(n) {
      const bin = (d) => Math.min(n - 1, Math.floor(d * n));
      return new Set(this.pop.map((p) => bin(p.descriptors[0]) * n + bin(p.descriptors[1]))).size;
    }
  }

  const api = { SIZE, GENES, ALPHA, BACKGROUND, TARGETS, randomGenome, mutate, evaluate, coverage, areas, draw, drawOutline, drawTarget, PlainGA };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Tri = api;
})(typeof self !== 'undefined' ? self : this);
