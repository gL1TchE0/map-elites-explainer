/*
 * mapelites.js — a generic, problem-agnostic MAP-Elites implementation.
 *
 * MAP-Elites (Mouret & Clune, 2015) keeps an ARCHIVE: a grid over a
 * "behavior space". Each cell stores the single best solution (the elite)
 * found so far whose behavior falls in that cell. The result is not one
 * winner but a map of high-quality, diverse solutions.
 *
 * The problem plugs in through four functions:
 *   randomSolution(rng)          -> genome
 *   mutate(genome, rng)          -> new genome (must not modify the input)
 *   evaluate(genome)             -> { fitness: number, descriptors: [d0, d1, ...], valid?: boolean }
 *                                    each descriptor normalised to [0, 1]; valid:false = never stored
 *
 * Works in the browser (global `MapElites`) and in Node (require).
 */
(function (root) {
  'use strict';

  /** Small, fast, seedable PRNG so runs are reproducible. Returns floats in [0, 1). */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class MapElites {
    /**
     * @param {object} opts
     * @param {number[]} opts.gridSize        cells per descriptor axis, e.g. [10, 10]
     * @param {Function} opts.randomSolution  (rng) => genome
     * @param {Function} opts.mutate          (genome, rng) => genome
     * @param {Function} opts.evaluate        (genome) => { fitness, descriptors }
     * @param {number}   [opts.initialSamples=200] random solutions before evolution starts
     * @param {number}   [opts.batchSize=50]  offspring generated per iteration
     * @param {number}   [opts.seed=1]
     */
    constructor(opts) {
      this.gridSize = opts.gridSize;
      this.randomSolution = opts.randomSolution;
      this.mutate = opts.mutate;
      this.evaluate = opts.evaluate;
      this.initialSamples = opts.initialSamples ?? 200;
      this.batchSize = opts.batchSize ?? 50;
      this.rng = mulberry32(opts.seed ?? 1);

      this.numCells = this.gridSize.reduce((a, b) => a * b, 1);
      this.archive = new Map();  // cellIndex -> elite { genome, fitness, descriptors, cell, born }
      this.evaluations = 0;
      this.invalid = 0;          // evaluated solutions the problem marked invalid
      this.iterations = 0;
      this.history = [];         // per-iteration stats, for plotting
      this.lastEvents = [];      // insertions from the last iteration (for animation)
    }

    /** Map a descriptor vector in [0,1]^n to a single cell index. */
    cellIndex(descriptors) {
      let index = 0;
      for (let i = 0; i < this.gridSize.length; i++) {
        const n = this.gridSize[i];
        const d = Math.min(Math.max(descriptors[i], 0), 1);
        const bin = Math.min(Math.floor(d * n), n - 1); // d = 1.0 goes in the last bin
        index = index * n + bin;
      }
      return index;
    }

    /** Cell index -> per-axis coordinates, e.g. 37 -> [3, 7] on a 10x10 grid. */
    cellCoords(index) {
      const coords = [];
      for (let i = this.gridSize.length - 1; i >= 0; i--) {
        coords.unshift(index % this.gridSize[i]);
        index = Math.floor(index / this.gridSize[i]);
      }
      return coords;
    }

    /**
     * Evaluate a genome and try to place it in the archive.
     * It is kept if its cell is empty or it beats the current elite there.
     * Returns 'new' | 'improved' | 'rejected'.
     */
    tryInsert(genome, parentCell = null) {
      return this.commit(this.consider(genome, parentCell));
    }

    /**
     * Evaluate a genome and work out what the archive rule would do with it,
     * WITHOUT changing the archive. Lets a UI show the decision before it happens.
     */
    consider(genome, parentCell = null) {
      const result = this.evaluate(genome);
      this.evaluations++;
      const cell = this.cellIndex(result.descriptors);
      const incumbent = this.archive.get(cell) || null;
      // A problem may mark a solution invalid (e.g. an unplayable course); it is never stored.
      const valid = result.valid !== false;
      const accept = valid && (!incumbent || result.fitness > incumbent.fitness);
      return { genome, ...result, valid, cell, incumbent, accept, parentCell };
    }

    /** Apply the archive rule to a candidate from consider(). Returns 'new' | 'improved' | 'rejected'. */
    commit(c) {
      if (!c.accept) { if (!c.valid) this.invalid++; return c.valid ? 'rejected' : 'invalid'; }
      this.archive.set(c.cell, {
        genome: c.genome,
        fitness: c.fitness,
        descriptors: c.descriptors,
        details: c.details,
        extra: c.extra,
        cell: c.cell,
        parentCell: c.parentCell,
        born: this.evaluations,
      });
      const outcome = c.incumbent ? 'improved' : 'new';
      this.lastEvents.push({ cell: c.cell, outcome, parentCell: c.parentCell });
      return outcome;
    }

    /** Best elite overall: what a normal single-answer optimizer would return. */
    best() {
      let b = null;
      for (const e of this.archive.values()) if (!b || e.fitness > b.fitness) b = e;
      return b;
    }

    /** Uniformly pick one elite from the archive (the classic MAP-Elites selection). */
    selectParent() {
      // Inside step() the parent pool is frozen for the whole batch; elsewhere it is live.
      const elites = this._eliteList || [...this.archive.values()];
      return elites[Math.floor(this.rng() * elites.length)];
    }

    /**
     * One iteration. The first iteration fills the archive with random
     * solutions; after that each iteration makes `batchSize` offspring by
     * selecting random elites and mutating them.
     */
    step() {
      this.lastEvents = [];
      const counts = { new: 0, improved: 0, rejected: 0, invalid: 0 };

      if (this.archive.size === 0) {
        for (let i = 0; i < this.initialSamples; i++) {
          counts[this.tryInsert(this.randomSolution(this.rng))]++;
        }
      } else {
        this._eliteList = [...this.archive.values()];
        for (let i = 0; i < this.batchSize; i++) {
          const parent = this.selectParent();
          const child = this.mutate(parent.genome, this.rng);
          counts[this.tryInsert(child, parent.cell)]++;
        }
        this._eliteList = null;
      }

      this.iterations++;
      const s = this.stats();
      this.history.push({ iteration: this.iterations, evaluations: this.evaluations, ...s, ...counts });
      return counts;
    }

    run(iterations) {
      for (let i = 0; i < iterations; i++) this.step();
      return this.stats();
    }

    /**
     * coverage  = share of cells that hold an elite (diversity)
     * qdScore   = sum of elite fitnesses (diversity AND quality in one number)
     * maxFitness / meanFitness over the elites
     */
    stats() {
      let qd = 0, max = -Infinity;
      for (const e of this.archive.values()) {
        qd += e.fitness;
        if (e.fitness > max) max = e.fitness;
      }
      const filled = this.archive.size;
      return {
        filled,
        coverage: filled / this.numCells,
        qdScore: qd,
        maxFitness: filled ? max : 0,
        meanFitness: filled ? qd / filled : 0,
      };
    }
  }

  const api = { MapElites, mulberry32 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : this);
