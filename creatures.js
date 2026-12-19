/*
 * creatures.js — the "walking creatures" problem for MAP-Elites.
 *
 * A creature is 3 to 6 joints (point masses) in 2D. Every pair of joints is
 * linked by a muscle whose length swings back and forth like a sine wave.
 * A small physics simulation (gravity, ground, friction) runs it for 8 seconds.
 *
 * Genome      : joint positions, each muscle's swing size + timing, one rhythm speed
 * Fitness     : metres walked to the right (more is better)
 * Descriptors : [body height, number of feet]  ->  a 10 x 6 grid
 */
(function (root) {
  'use strict';

  const MAX_JOINTS = 6, MIN_JOINTS = 3;
  const MAX_HEIGHT = 1.2;            // metres; descriptor 0 is height / MAX_HEIGHT
  const SIM = { dt: 1 / 30, seconds: 8, warmup: 1, gravity: 9.8, iterations: 3, stiffness: 0.5, friction: 0.1, damping: 0.99 };
  const GRID = [10, 6];

  const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
  const TAU = Math.PI * 2;
  function gaussian(rng) {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * rng());
  }

  // Muscles are stored for all 15 pairs of the 6 possible joint slots,
  // so adding or removing a joint never reshuffles them.
  const PAIRS = [];
  for (let i = 0; i < MAX_JOINTS; i++) for (let j = i + 1; j < MAX_JOINTS; j++) PAIRS.push([i, j]);

  // ------------------------------------------------------------ genome
  const randomJoint = (rng) => ({ x: (rng() - 0.5) * 1.2, y: rng() * MAX_HEIGHT });
  const randomMuscle = (rng) => ({ amp: rng() * 0.35, phase: rng() * TAU });

  function randomCreature(rng) {
    const n = MIN_JOINTS + Math.floor(rng() * (MAX_JOINTS - MIN_JOINTS + 1));
    return {
      joints: Array.from({ length: n }, () => randomJoint(rng)),
      muscles: PAIRS.map(() => randomMuscle(rng)),
      freq: 0.5 + rng() * 2,       // swings per second
    };
  }

  /**
   * Mutation: nudge joint positions (30% each), muscle swing/timing (20% each)
   * and the rhythm (20%); 5% chance to grow a joint, 5% to lose one.
   */
  function mutateCreature(g, rng) {
    const c = {
      joints: g.joints.map((j) => ({ ...j })),
      muscles: g.muscles.map((m) => ({ ...m })),
      freq: g.freq,
    };
    for (const j of c.joints) if (rng() < 0.3) {
      j.x = clamp(j.x + gaussian(rng) * 0.08, -0.6, 0.6);
      j.y = clamp(j.y + gaussian(rng) * 0.08, 0, MAX_HEIGHT);
    }
    for (const m of c.muscles) if (rng() < 0.2) {
      m.amp = clamp(m.amp + gaussian(rng) * 0.05, 0, 0.35);
      m.phase = (m.phase + gaussian(rng) * 0.6 + TAU) % TAU;
    }
    if (rng() < 0.2) c.freq = clamp(c.freq + gaussian(rng) * 0.2, 0.5, 2.5);
    if (rng() < 0.05 && c.joints.length < MAX_JOINTS) c.joints.push(randomJoint(rng));
    if (rng() < 0.05 && c.joints.length > MIN_JOINTS) c.joints.pop();
    return c;
  }

  // ------------------------------------------------------------ physics
  /**
   * Position-based (Verlet) simulation. Muscles are distance constraints whose
   * target length is rest * (1 + amp * sin(2 pi f t + phase)). Joints touching
   * the ground lose most of their sideways speed (friction), which is what lets
   * a rhythmic body push itself along.
   */
  function simulate(g, record = false) {
    const n = g.joints.length;
    const minY = Math.min(...g.joints.map((j) => j.y));
    const p = g.joints.map((j) => ({ x: j.x, y: j.y - minY + 0.01 }));
    const prev = p.map((q) => ({ ...q }));
    const springs = [];
    PAIRS.forEach(([i, j], k) => {
      if (i >= n || j >= n) return;
      const rest = Math.hypot(p[j].x - p[i].x, p[j].y - p[i].y);
      if (rest > 0.03) springs.push({ i, j, rest, amp: g.muscles[k].amp, phase: g.muscles[k].phase });
    });

    const steps = Math.round(SIM.seconds / SIM.dt);
    const warm = Math.round(SIM.warmup / SIM.dt);
    const contact = new Array(n).fill(0);
    const frames = record ? [] : null;
    let heightSum = 0, startX = 0;
    const comX = () => p.reduce((s, q) => s + q.x, 0) / n;
    const g2 = SIM.gravity * SIM.dt * SIM.dt;

    for (let s = 0; s < steps; s++) {
      const t = s * SIM.dt;
      for (let i = 0; i < n; i++) {
        const vx = (p[i].x - prev[i].x) * SIM.damping, vy = (p[i].y - prev[i].y) * SIM.damping;
        prev[i].x = p[i].x; prev[i].y = p[i].y;
        p[i].x += vx; p[i].y += vy - g2;
      }
      for (let it = 0; it < SIM.iterations; it++) {
        for (const sp of springs) {
          const a = p[sp.i], b = p[sp.j];
          const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1e-9;
          const target = sp.rest * (1 + sp.amp * Math.sin(TAU * g.freq * t + sp.phase));
          const k = (0.5 * SIM.stiffness * (len - target)) / len;
          a.x += dx * k; a.y += dy * k; b.x -= dx * k; b.y -= dy * k;
        }
        for (let i = 0; i < n; i++) {
          if (p[i].y < 0) {
            p[i].y = 0;
            prev[i].y = 0;
            p[i].x = prev[i].x + (p[i].x - prev[i].x) * SIM.friction; // ground grips: a foot barely slides
          }
        }
      }
      if (s === warm) startX = comX();
      if (s >= warm) {
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < n; i++) {
          if (p[i].y < 0.005) contact[i]++;
          lo = Math.min(lo, p[i].y); hi = Math.max(hi, p[i].y);
        }
        heightSum += hi - lo;
      }
      if (record) frames.push(p.map((q) => [q.x, q.y]));
    }

    const measured = steps - warm;
    const distance = comX() - startX;
    const feet = contact.filter((c) => c / measured > 0.3).length;
    return { distance, height: heightSum / measured, feet, frames, springs };
  }

  function evaluateCreature(g) {
    const r = simulate(g);
    const ok = Number.isFinite(r.distance) && Number.isFinite(r.height);
    const feet = clamp(r.feet, 1, MAX_JOINTS);
    return {
      fitness: ok ? Math.max(0, r.distance) : 0,
      descriptors: [ok ? clamp(r.height / MAX_HEIGHT, 0, 1) : 0, (feet - 1) / (MAX_JOINTS - 1)],
      details: { distance: ok ? r.distance : 0, height: ok ? r.height : 0, feet, joints: g.joints.length, freq: g.freq },
    };
  }

  const api = { GRID, SIM, MAX_JOINTS, MAX_HEIGHT, randomCreature, mutateCreature, evaluateCreature, simulate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Creatures = api;
})(typeof self !== 'undefined' ? self : this);
