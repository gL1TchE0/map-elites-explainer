// node test.js — runs MAP-Elites on palettes, checks the archive invariants,
// and compares against pure random search with the same evaluation budget.
const assert = require('assert');
const { MapElites, mulberry32 } = require('./mapelites');
const P = require('./palette');

const GRID = [10, 10];
const ITERS = 400; // 200 initial + 399 * 50 offspring = 20,150 evaluations

function makeME(seed) {
  return new MapElites({
    gridSize: GRID,
    randomSolution: P.randomPalette,
    mutate: P.mutatePalette,
    evaluate: P.evaluatePalette,
    initialSamples: 200,
    batchSize: 50,
    seed,
  });
}

// --- 1. cell indexing round-trips
const probe = makeME(1);
assert.strictEqual(probe.cellIndex([0, 0]), 0);
assert.strictEqual(probe.cellIndex([1, 1]), 99);
assert.deepStrictEqual(probe.cellCoords(probe.cellIndex([0.35, 0.72])), [3, 7]);

// --- 2. evaluation is in range
const rng = mulberry32(7);
for (let i = 0; i < 1000; i++) {
  const r = P.evaluatePalette(P.randomPalette(rng));
  assert(r.fitness >= 0 && r.fitness <= 1, 'fitness in [0,1]');
  r.descriptors.forEach((d) => assert(d >= 0 && d <= 1, 'descriptor in [0,1]'));
}

// --- 3. run, checking that no cell's elite ever gets worse
const me = makeME(42);
const best = new Map();
for (let i = 0; i < ITERS; i++) {
  me.step();
  for (const [cell, e] of me.archive) {
    const prev = best.get(cell) ?? -Infinity;
    assert(e.fitness >= prev, 'elite fitness never decreases');
    best.set(cell, e.fitness);
    assert.strictEqual(me.cellIndex(P.evaluatePalette(e.genome).descriptors), cell, 'elite sits in its own cell');
  }
}
const s = me.stats();

// --- 4. baseline: random search, same number of evaluations, same archive rules
const rs = makeME(42);
rs.mutate = (_g, r) => P.randomPalette(r); // "mutation" = throw away the parent
rs.run(ITERS);
const b = rs.stats();

const f = (x) => x.toFixed(3);
console.log(`evaluations        ${me.evaluations}`);
console.log(`                   MAP-Elites   random search`);
console.log(`coverage           ${f(s.coverage)}        ${f(b.coverage)}`);
console.log(`QD-score           ${s.qdScore.toFixed(1).padStart(5)}        ${b.qdScore.toFixed(1).padStart(5)}`);
console.log(`mean fitness       ${f(s.meanFitness)}        ${f(b.meanFitness)}`);
console.log(`max fitness        ${f(s.maxFitness)}        ${f(b.maxFitness)}`);

// ASCII map of the archive: rows = contrast (high at top), cols = warmth (cool -> warm)
console.log('\nArchive (fitness x10, "." = empty)  rows: contrast high->low, cols: warmth cool->warm');
for (let row = GRID[1] - 1; row >= 0; row--) {
  let line = '';
  for (let col = 0; col < GRID[0]; col++) {
    const e = me.archive.get(col * GRID[1] + row);
    line += e ? ` ${Math.min(9, Math.floor(e.fitness * 10))}` : ' .';
  }
  console.log(line);
}

assert(s.qdScore > b.qdScore, 'MAP-Elites should beat random search on QD-score');

// --- 5. the other problems: invalid designs are never stored, elites sit in their own cell,
//        and MAP-Elites beats random search on QD-score
const C = require('./creatures'), G = require('./golf'), D = require('./drone');
const others = [
  ['creatures', C, C.randomCreature, C.mutateCreature, C.evaluateCreature, 60],
  ['golf', G, G.randomCourse, G.mutateCourse, G.evaluateCourse, 200],
  ['drone', D, D.randomDrone, D.mutateDrone, D.evaluateDrone, 200],
];
const Mz = require('./maze');
others.push(['maze', Mz, Mz.randomGenome, Mz.mutate, Mz.evaluate, 200]);
const Tr = require('./triangles');
for (const t of ['star', 'heart', 'smiley'])
  others.push([`tri-${t}`, { GRID: [8, 8] }, Tr.randomGenome, (g, r) => Tr.mutate(g, r, 0.1), (g) => Tr.evaluate(g, t), 100]);
console.log('');
for (const [name, mod, rand, mut, ev, iters] of others) {
  const a = new MapElites({ gridSize: mod.GRID, randomSolution: rand, mutate: mut, evaluate: ev, seed: 11 });
  const r = new MapElites({ gridSize: mod.GRID, randomSolution: rand, mutate: (_g, x) => rand(x), evaluate: ev, seed: 11 });
  a.run(iters); r.run(iters);
  for (const [cell, e] of a.archive) {
    const re = ev(e.genome);
    assert(re.valid !== false, `${name}: invalid design stored`);
    assert.strictEqual(a.cellIndex(re.descriptors), cell, `${name}: elite in wrong cell`);
  }
  const sa = a.stats(), sr = r.stats();
  console.log(`${name.padEnd(10)} ${a.evaluations} evals  cells ${sa.filled}/${a.numCells} (random ${sr.filled})  QD ${sa.qdScore.toFixed(1)} (random ${sr.qdScore.toFixed(1)})  invalid ${a.invalid}`);
  assert(sa.qdScore > sr.qdScore, `${name}: MAP-Elites should beat random search`);
}
console.log('\nAll checks passed.');
