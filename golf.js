/*
 * golf.js — the mini golf course problem for MAP-Elites.
 *
 * A course is a 9 x 14 tile map: grass, wall, sand, water, plus a tee and a hole.
 *
 * Shot model (simple and exact, so every course can be solved perfectly):
 *   - a shot goes in one of 8 directions with power 1..5 tiles (only 1..2 out of sand)
 *   - the ball stops before a wall or the edge of the map
 *   - rolling into sand stops the ball there
 *   - rolling over the hole drops the ball in
 *   - a shot that touches water is lost (the ball goes back), so it is never useful
 *
 * Genome      : the tile map + tee + hole positions
 * Valid       : the hole can be reached, and needs at least 2 shots
 * Descriptors : [obstacle density, par]            -> a 10 x 8 grid
 * Fitness     : 0.3 fairness + 0.25 shape + 0.25 engagement + 0.2 choice   (0..1)
 */
(function (root) {
  'use strict';

  const W = 9, H = 14;
  const GRASS = 0, WALL = 1, SAND = 2, WATER = 3;
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const MAX_POWER = 5, SAND_POWER = 2;
  const MIN_PAR = 2, MAX_PAR = 9, MAX_DENSITY = 0.6;
  const GRID = [10, MAX_PAR - MIN_PAR + 1];
  const WEIGHTS = { fairness: 0.3, shape: 0.25, engagement: 0.25, choice: 0.2 };

  const idx = (x, y) => y * W + x;
  const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

  // ------------------------------------------------------------ genome
  function randomCourse(rng) {
    const density = rng() * 0.45;
    const tiles = Array.from({ length: W * H }, () =>
      rng() < density ? [WALL, WALL, SAND, WATER][Math.floor(rng() * 4)] : GRASS);
    const tee = [Math.floor(rng() * W), H - 1 - Math.floor(rng() * 3)];
    const hole = [Math.floor(rng() * W), Math.floor(rng() * 3)];
    tiles[idx(...tee)] = GRASS; tiles[idx(...hole)] = GRASS;
    return { tiles, tee, hole };
  }

  /**
   * Mutation picks one of three edits:
   *   50% paint a small rectangle (1x1 to 3x3) with one tile type -> builds structure
   *   35% change 1-3 single tiles
   *   15% move the tee or the hole by one tile
   */
  function mutateCourse(g, rng) {
    const c = { tiles: g.tiles.slice(), tee: g.tee.slice(), hole: g.hole.slice() };
    const r = rng();
    const type = () => [GRASS, GRASS, WALL, SAND, WATER][Math.floor(rng() * 5)];
    if (r < 0.5) {
      const w = 1 + Math.floor(rng() * 3), h = 1 + Math.floor(rng() * 3);
      const x0 = Math.floor(rng() * W), y0 = Math.floor(rng() * H), t = type();
      for (let y = y0; y < Math.min(H, y0 + h); y++) for (let x = x0; x < Math.min(W, x0 + w); x++) c.tiles[idx(x, y)] = t;
    } else if (r < 0.85) {
      const k = 1 + Math.floor(rng() * 3);
      for (let i = 0; i < k; i++) c.tiles[Math.floor(rng() * W * H)] = type();
    } else {
      const p = rng() < 0.5 ? c.tee : c.hole;
      const [dx, dy] = DIRS[Math.floor(rng() * 8)];
      if (inside(p[0] + dx, p[1] + dy)) { p[0] += dx; p[1] += dy; }
    }
    c.tiles[idx(...c.tee)] = GRASS; c.tiles[idx(...c.hole)] = GRASS;
    return c;
  }

  // ------------------------------------------------------------ shots and solving
  /** Where does a shot from (x, y) end? Returns a tile index, or -1 if lost in water or it goes nowhere. */
  function shoot(g, x, y, dx, dy, power) {
    const hole = idx(...g.hole);
    let cx = x, cy = y;
    for (let s = 0; s < power; s++) {
      const nx = cx + dx, ny = cy + dy;
      if (!inside(nx, ny)) break;
      const t = g.tiles[idx(nx, ny)];
      if (t === WALL) break;
      if (t === WATER) return -1;
      cx = nx; cy = ny;
      if (idx(cx, cy) === hole) return hole;
      if (t === SAND) break;
    }
    const end = idx(cx, cy);
    return end === idx(x, y) ? -1 : end;
  }

  /** Every shot from every tile: moves[tile] = [{ to, dx, dy, power }]. */
  function allMoves(g) {
    const moves = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = idx(x, y), list = [];
      if (g.tiles[i] === GRASS || g.tiles[i] === SAND) {
        const maxP = g.tiles[i] === SAND ? SAND_POWER : MAX_POWER;
        const seen = new Set();
        for (const [dx, dy] of DIRS) for (let p = 1; p <= maxP; p++) {
          const to = shoot(g, x, y, dx, dy, p);
          if (to >= 0 && !seen.has(to)) { seen.add(to); list.push({ to, dx, dy, power: p }); }
        }
      }
      moves.push(list);
    }
    return moves;
  }

  function bfs(starts, neighbours, n) {
    const dist = new Array(n).fill(Infinity), queue = [];
    for (const s of starts) { dist[s] = 0; queue.push(s); }
    for (let q = 0; q < queue.length; q++) {
      const u = queue[q];
      for (const v of neighbours(u)) if (dist[v] === Infinity) { dist[v] = dist[u] + 1; queue.push(v); }
    }
    return dist;
  }

  /** Full analysis of a course: par, best route, and the fitness terms. */
  function analyse(g) {
    const n = W * H, tee = idx(...g.tee), hole = idx(...g.hole);
    const moves = allMoves(g);
    const reverse = Array.from({ length: n }, () => []);
    moves.forEach((list, u) => list.forEach((m) => reverse[m.to].push(u)));

    const fromTee = bfs([tee], (u) => (u === hole ? [] : moves[u].map((m) => m.to)), n);
    const toHole = bfs([hole], (u) => reverse[u], n);
    const par = toHole[tee];

    // Fairness: of the spots a player can reach, how many can still finish? (no traps)
    let reachable = 0, recoverable = 0;
    for (let i = 0; i < n; i++) if (fromTee[i] < Infinity && i !== hole) {
      reachable++;
      if (toHole[i] < Infinity) recoverable++;
    }
    const fairness = reachable ? recoverable / reachable : 0;

    // Choice: how many different first shots still let you make par? (6 or more = full marks)
    const firstTargets = new Set(moves[tee].filter((m) => toHole[m.to] === par - 1).map((m) => m.to));
    const choice = Math.min(1, firstTargets.size / 6);

    // Shape: obstacles that sit in clumps of their own type (2+ same-type neighbours)
    // look designed; lone scattered tiles look like noise.
    let obstacles = 0, clumped = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const t = g.tiles[idx(x, y)];
      if (t === GRASS) continue;
      obstacles++;
      const same = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => inside(x + dx, y + dy) && g.tiles[idx(x + dx, y + dy)] === t).length;
      if (same >= 2) clumped++;
    }
    const shape = obstacles ? clumped / obstacles : 0;

    // One optimal route, for drawing.
    const route = [];
    if (par < Infinity) {
      let u = tee;
      while (u !== hole) {
        const m = moves[u].find((mv) => toHole[mv.to] === toHole[u] - 1);
        route.push({ from: u, ...m });
        u = m.to;
      }
    }
    // Engagement: share of the best route's shots that land next to an obstacle,
    // i.e. the obstacles actually shape how the hole is played.
    const nearObstacle = (i) => {
      const x = i % W, y = Math.floor(i / W);
      return DIRS.some(([dx, dy]) => inside(x + dx, y + dy) && g.tiles[idx(x + dx, y + dy)] !== GRASS);
    };
    const engagement = route.length ? route.filter((s) => s.to === hole ? nearObstacle(hole) : nearObstacle(s.to)).length / route.length : 0;

    return { par, fairness, choice, shape, engagement, density: obstacles / n, route, firstChoices: firstTargets.size };
  }

  function evaluateCourse(g) {
    const a = analyse(g);
    const valid = a.par < Infinity && a.par >= MIN_PAR;
    const par = Math.min(a.par, MAX_PAR);
    return {
      valid,
      fitness: WEIGHTS.fairness * a.fairness + WEIGHTS.shape * a.shape + WEIGHTS.engagement * a.engagement + WEIGHTS.choice * a.choice,
      descriptors: [Math.min(1, a.density / MAX_DENSITY), valid ? (par - MIN_PAR) / (MAX_PAR - MIN_PAR) : 0],
      details: { par: a.par, density: a.density, fairness: a.fairness, shape: a.shape, engagement: a.engagement, choice: a.choice, firstChoices: a.firstChoices },
    };
  }

  const api = { W, H, GRASS, WALL, SAND, WATER, GRID, MIN_PAR, MAX_PAR, MAX_DENSITY, WEIGHTS,
    randomCourse, mutateCourse, evaluateCourse, analyse, idx };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Golf = api;
})(typeof self !== 'undefined' ? self : this);
