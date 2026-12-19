/*
 * maze.js — the deceptive maze problem: why MAP-Elites beats a plain GA.
 *
 * A robot starts inside a big room right below the goal. The room's top wall
 * blocks the goal; the only way out is a gap in the room's bottom-right corner,
 * then down, all the way left along the bottom, up the left side and across the top.
 * (The right-hand corridor is a second dead end.) Heading towards the goal leads into a trap.
 *
 * Genome      : SEGMENTS straight dashes, each [direction, length 1-8]; a dash stops early at a wall
 * Fitness     : 1 - straight-line distance from the end point to the goal / largest possible distance,
 *               minus a small penalty (up to 0.05) for path length; a robot stops when it reaches the goal
 * Descriptors : the robot's final (x, y) position -> the MAP-Elites grid IS the maze
 */
(function (root) {
  'use strict';

  const LAYOUT = [
    '#####################',
    '#.........G##########',
    '#.#################.#',
    '#.#...............#.#',
    '#.#...............#.#',
    '#.#...............#.#',
    '#.#...............#.#',
    '#.#...............#.#',
    '#.#...............#.#',
    '#.#.......S.......#.#',
    '#.#...............#.#',
    '#.#...............#.#',
    '#.#...............#.#',
    '#.##############....#',
    '#.#################.#',
    '#.#################.#',
    '#.#################.#',
    '#.#################.#',
    '#.#################.#',
    '#...................#',
    '#####################',
  ];
  const H = LAYOUT.length, W = LAYOUT[0].length;
  const GRID = [W, H];
  const SEGMENTS = 30, MAX_LEN = 8;
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // up, right, down, left
  const MUTATION_RATE = 0.1;
  const EFFICIENCY_WEIGHT = 0.05;   // up to 5 points off for using every possible step

  let start, goal;
  const wall = [];
  LAYOUT.forEach((row, y) => [...row].forEach((ch, x) => {
    wall[y * W + x] = ch === '#';
    if (ch === 'S') start = [x, y];
    if (ch === 'G') goal = [x, y];
  }));
  const isWall = (x, y) => x < 0 || y < 0 || x >= W || y >= H || wall[y * W + x];
  const MAX_DIST = Math.hypot(W, H);

  const randomSegment = (rng) => [Math.floor(rng() * 4), 1 + Math.floor(rng() * MAX_LEN)];
  const randomGenome = (rng) => Array.from({ length: SEGMENTS }, () => randomSegment(rng));

  /**
   * Each dash changes with 10% chance (at least one always changes):
   * half the time it turns to a new direction, otherwise its length changes by up to 3.
   */
  function mutate(g, rng) {
    const c = g.map((s) => s.slice());
    const change = (s) => {
      if (rng() < 0.5) s[0] = Math.floor(rng() * 4);
      else s[1] = Math.min(MAX_LEN, Math.max(1, s[1] + (rng() < 0.5 ? -1 : 1) * (1 + Math.floor(rng() * 3))));
    };
    let changed = false;
    for (const s of c) if (rng() < MUTATION_RATE) { change(s); changed = true; }
    if (!changed) change(c[Math.floor(rng() * c.length)]);
    return c;
  }

  /** One-point crossover, used only by the plain GA. */
  function crossover(a, b, rng) {
    const cut = 1 + Math.floor(rng() * (a.length - 1));
    return a.slice(0, cut).concat(b.slice(cut)).map((s) => s.slice());
  }

  /** Run the robot. Returns the visited cells (for drawing) and where it ended. */
  function run(g, keepPath = false) {
    let [x, y] = start;
    const path = keepPath ? [[x, y]] : null;
    let steps = 0;
    outer: for (const [d, n] of g) {
      for (let k = 0; k < n; k++) {
        if (x === goal[0] && y === goal[1]) break outer;
        const nx = x + DIRS[d][0], ny = y + DIRS[d][1];
        if (isWall(nx, ny)) break;            // the dash stops at a wall
        x = nx; y = ny; steps++;
        if (keepPath) path.push([x, y]);
      }
    }
    return { x, y, path, steps, solved: x === goal[0] && y === goal[1] };
  }

  function evaluate(g) {
    const r = run(g);
    const d = Math.hypot(r.x - goal[0], r.y - goal[1]);
    return {
      // Mostly: how close it ends to the goal. A small bonus for a shorter path means two robots
      // ending on the same tile can still be told apart, so elites can be replaced by quicker ones.
      fitness: 1 - d / MAX_DIST - EFFICIENCY_WEIGHT * (r.steps / (SEGMENTS * MAX_LEN)),
      descriptors: [(r.x + 0.5) / W, (r.y + 0.5) / H],
      details: { x: r.x, y: r.y, distance: d, solved: r.solved, steps: r.steps },
    };
  }

  /**
   * Plain GA: population 50, best 2 kept (elitism), 3-way tournament,
   * one-point crossover, same mutation. Optimises fitness only.
   */
  class PlainGA {
    constructor(rng, size = 50) {
      this.rng = rng; this.size = size; this.evaluations = 0;
      this.pop = Array.from({ length: size }, () => this.make(randomGenome(rng)));
    }
    make(genome) { this.evaluations++; return { genome, ...evaluate(genome) }; }
    tournament() {
      let best = null;
      for (let i = 0; i < 3; i++) { const c = this.pop[Math.floor(this.rng() * this.size)]; if (!best || c.fitness > best.fitness) best = c; }
      return best;
    }
    generation() {
      const sorted = [...this.pop].sort((a, b) => b.fitness - a.fitness);
      const next = sorted.slice(0, 2);
      while (next.length < this.size) {
        const child = this.rng() < 0.7 ? crossover(this.tournament().genome, this.tournament().genome, this.rng) : this.tournament().genome;
        next.push(this.make(mutate(child, this.rng)));
      }
      this.pop = next;
    }
    best() { return this.pop.reduce((a, b) => (b.fitness > a.fitness ? b : a)); }
    solved() { return this.pop.some((p) => p.details.solved); }
  }

  const api = { LAYOUT, W, H, GRID, SEGMENTS, MAX_LEN, start, goal, isWall, randomGenome, mutate, crossover, run, evaluate, PlainGA };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Maze = api;
})(typeof self !== 'undefined' ? self : this);
