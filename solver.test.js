// Run with: node --test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { solveBeam, resultant } = require('./solver.js');

const near = (actual, expected, label = '') =>
  assert.ok(
    Math.abs(actual - expected) <= 1e-6 * Math.max(1, Math.abs(expected)),
    `${label} expected ${expected}, got ${actual}`,
  );
const pin = (x) => ({ id: `s${x}`, type: 'pin', x });
const roller = (x) => ({ id: `s${x}`, type: 'roller', x });
const fixed = (x) => ({ id: `s${x}`, type: 'fixed', x });
const point = (P, x) => ({ type: 'point', P, x });
const dist = (w1, w2, x1, x2) => ({ type: 'dist', w1, w2, x1, x2 });
const moment = (M, x) => ({ type: 'moment', M, x });
const solve = (length, supports, loads) => {
  const r = solveBeam({ length, supports, loads });
  assert.ok(r.ok, `solver refused: ${r.code}`);
  return r;
};

test('simple beam, point load', () => {
  const r = solve(6, [pin(0), roller(6)], [point(30, 2)]);
  near(r.reactions[0].R, 20, 'RA');
  near(r.reactions[1].R, 10, 'RB');
  near(r.extremes.Mmax.value, 40, 'Mmax'); // Pab/L
  near(r.extremes.Mmax.x, 2);
  near(r.V(2, -1), 20);
  near(r.V(2, 1), -10);
  assert.equal(r.degree, 0);
});

test('simple beam, uniform load', () => {
  const r = solve(8, [pin(0), roller(8)], [dist(5, 5, 0, 8)]);
  near(r.reactions[0].R, 20);
  near(r.extremes.Mmax.value, (5 * 64) / 8);
  near(r.extremes.Mmax.x, 4);
  near(r.EIy(4), (-5 * 5 * 8 ** 4) / 384, 'midspan deflection');
});

test('simple beam, triangular load', () => {
  const r = solve(6, [pin(0), roller(6)], [dist(0, 12, 0, 6)]);
  near(r.reactions[0].R, 12); // wL/6
  near(r.reactions[1].R, 24); // wL/3
  near(r.extremes.Mmax.value, (12 * 36) / (9 * Math.sqrt(3)));
  near(r.extremes.Mmax.x, 6 / Math.sqrt(3));
});

test('simple beam, applied couple', () => {
  const r = solve(5, [pin(0), roller(5)], [moment(20, 2)]);
  near(r.reactions[0].R, 4); // ccw couple lifts at A
  near(r.reactions[1].R, -4);
  near(r.M(2, -1), 8);
  near(r.M(2, 1), -12);
});

test('overhanging beam', () => {
  const r = solve(8, [pin(0), roller(6)], [point(12, 8)]);
  near(r.reactions[0].R, -4);
  near(r.reactions[1].R, 16);
  near(r.extremes.Mmin.value, -24);
  near(r.extremes.Mmin.x, 6);
});

test('cantilever from either end', () => {
  const left = solve(3, [fixed(0)], [point(10, 3), dist(4, 4, 0, 3)]);
  near(left.reactions[0].R, 22);
  near(left.reactions[0].M, 10 * 3 + (4 * 9) / 2);
  near(left.M(0, 1), -48);
  near(left.EIy(3), -(10 * 27) / 3 - (4 * 81) / 8);
  const right = solve(3, [fixed(3)], [point(10, 0)]);
  near(right.reactions[0].M, -30);
  near(right.M(3, -1), -30);
});

test('propped cantilever, uniform load', () => {
  const r = solve(4, [fixed(0), roller(4)], [dist(6, 6, 0, 4)]);
  near(r.reactions[0].R, (5 * 6 * 4) / 8);
  near(r.reactions[1].R, (3 * 6 * 4) / 8);
  near(r.reactions[0].M, (6 * 16) / 8);
  near(r.extremes.Mmax.value, (9 * 6 * 16) / 128);
  assert.equal(r.degree, 1);
  assert.equal(r.bendingDegree, 1);
});

test('fixed-fixed beam', () => {
  const r = solve(5, [fixed(0), fixed(5)], [point(50, 2)]);
  near(r.reactions[0].M, (50 * 2 * 9) / 25); // Pab²/L²
  near(r.reactions[1].M, -(50 * 4 * 3) / 25); // Pa²b/L²
  near(r.reactions[0].R, (50 * 9 * (5 + 4)) / 125); // Pb²(L+2a)/L³
  assert.equal(r.degree, 3);
});

test('continuous beams, uniform load', () => {
  const two = solve(10, [pin(0), roller(5), roller(10)], [dist(8, 8, 0, 10)]);
  near(two.reactions[0].R, 0.375 * 40);
  near(two.reactions[1].R, 1.25 * 40);
  near(two.extremes.Mmin.value, (-8 * 25) / 8);
  const three = solve(12, [pin(0), roller(4), roller(8), roller(12)], [dist(5, 5, 0, 12)]);
  [0.4, 1.1, 1.1, 0.4].forEach((k, i) => near(three.reactions[i].R, k * 20, `support ${i}`));
  near(three.M(4), -0.1 * 5 * 16);
});

test('two pins: axially redundant, but bending is still determinate', () => {
  const r = solve(6, [pin(0), pin(6)], [point(30, 2)]);
  assert.equal(r.degree, 1);
  assert.equal(r.bendingDegree, 0);
  near(r.reactions[0].R, 20);
});

test('rollers only: solved for vertical load, flagged as free sideways', () => {
  assert.equal(solve(6, [roller(0), roller(6)], [point(1, 3)]).degree, null);
});

test('refuses beams it cannot solve', () => {
  const code = (length, supports, loads = []) => solveBeam({ length, supports, loads }).code;
  assert.equal(code(6, []), 'unstable');
  assert.equal(code(6, [pin(2)]), 'unstable');
  assert.equal(code(6, [pin(2), roller(2)]), 'coincident');
  assert.equal(code(0, [fixed(0)]), 'bad-length');
  assert.equal(code(6, [fixed(0)], [point(1, 7)]), 'bad-load');
  assert.equal(code(6, [fixed(0)], [point(NaN, 2)]), 'bad-load');
  assert.equal(code(6, [fixed(0)], [dist(1, 1, 3, 3)]), 'bad-load');
});

test('reading a diagram at the far end stays on the beam', () => {
  const r = solve(6, [pin(0), roller(6)], [point(30, 2)]);
  near(r.V(6), -10);
  near(solve(3, [fixed(3)], [point(10, 0)]).M(3), -30);
});

test('no load gives zero everywhere', () => {
  const r = solve(6, [pin(0), roller(3), fixed(6)], []);
  for (const q of r.reactions) assert.equal(Math.abs(q.R), 0);
  assert.equal(Math.abs(r.extremes.Mmax.value), 0);
});

test('resultant of a load that crosses zero is a couple', () => {
  const q = resultant(dist(6, -6, 1, 4));
  near(q.W, 0);
  // Moment about x = 0 by integration: ∫ w(x)·x dx, clockwise for downward load.
  near(q.M, 9);
});

// --- Independent check: direct stiffness method, sharing no code with solver.js ---

function stiffness(length, supports, loads) {
  const xs = [0, length, ...supports.map((s) => s.x)];
  for (const q of loads) q.type === 'dist' ? xs.push(q.x1, q.x2) : xs.push(q.x);
  const nodes = [...new Set(xs)].sort((a, b) => a - b);
  const n = nodes.length * 2;
  const K = Array.from({ length: n }, () => new Array(n).fill(0));
  const F = new Array(n).fill(0);
  const at = (x) => nodes.indexOf(x) * 2;
  for (let e = 0; e < nodes.length - 1; e++) {
    const l = nodes[e + 1] - nodes[e];
    const k = [
      [12, 6 * l, -12, 6 * l],
      [6 * l, 4 * l * l, -6 * l, 2 * l * l],
      [-12, -6 * l, 12, -6 * l],
      [6 * l, 2 * l * l, -6 * l, 4 * l * l],
    ];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) K[2 * e + i][2 * e + j] += k[i][j] / l ** 3;
    for (const q of loads) {
      if (q.type !== 'dist' || nodes[e] < q.x1 || nodes[e + 1] > q.x2) continue;
      const w = (x) => q.w1 + ((q.w2 - q.w1) * (x - q.x1)) / (q.x2 - q.x1);
      const a = w(nodes[e]);
      const b = w(nodes[e + 1]);
      F[2 * e] -= (l * (7 * a + 3 * b)) / 20;
      F[2 * e + 1] -= (l * l * (3 * a + 2 * b)) / 60;
      F[2 * e + 2] -= (l * (3 * a + 7 * b)) / 20;
      F[2 * e + 3] += (l * l * (2 * a + 3 * b)) / 60;
    }
  }
  for (const q of loads) {
    if (q.type === 'point') F[at(q.x)] -= q.P;
    if (q.type === 'moment') F[at(q.x) + 1] += q.M;
  }
  const held = new Set(supports.flatMap((s) => (s.type === 'fixed' ? [at(s.x), at(s.x) + 1] : [at(s.x)])));
  const free = [...Array(n).keys()].filter((i) => !held.has(i));
  const m = free.map((i) => [...free.map((j) => K[i][j]), F[i]]);
  for (let c = 0; c < free.length; c++) {
    let p = c;
    for (let r = c + 1; r < free.length; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < free.length; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let j = c; j <= free.length; j++) m[r][j] -= f * m[c][j];
    }
  }
  const d = new Array(n).fill(0);
  free.forEach((i, r) => (d[i] = m[r][free.length] / m[r][r]));
  const force = (i) => K[i].reduce((sum, k, j) => sum + k * d[j], 0) - F[i];
  return supports.map((s) => ({ R: force(at(s.x)), M: s.type === 'fixed' ? force(at(s.x) + 1) : null }));
}

test('500 random beams agree with the stiffness method', () => {
  let seed = 20261231;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  let redundant = 0;
  for (let run = 0; run < 500; run++) {
    const length = 2 + Math.floor(rnd() * 24);
    const spots = [];
    const wanted = 1 + Math.floor(rnd() * 5);
    while (spots.length < wanted) {
      const x = Math.round(rnd() * length * 2) / 2;
      if (!spots.includes(x)) spots.push(x);
      if (spots.length >= length * 2) break;
    }
    const supports = spots
      .sort((a, b) => a - b)
      .map((x) => pick(wanted === 1 ? [fixed] : [pin, roller, roller, fixed])(x));
    const loads = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => {
      const x = Math.round(rnd() * length * 10) / 10;
      const v = Math.round((rnd() * 2 - 0.6) * 500) / 10;
      const kind = pick(['point', 'moment', 'dist']);
      if (kind === 'point') return point(v, x);
      if (kind === 'moment') return moment(v, x);
      const x1 = Math.min(x, length - 1);
      return dist(v, Math.round(rnd() * 300) / 10, x1, x1 + 0.5 + Math.floor(rnd() * 2) / 2);
    });
    const r = solve(length, supports, loads);
    if (r.bendingDegree > 0) redundant++;
    const check = stiffness(length, supports, loads);
    const scale = 1 + Math.max(...check.map((c) => Math.max(Math.abs(c.R), Math.abs(c.M || 0))));
    r.reactions.forEach((q, i) => {
      assert.ok(Math.abs(q.R - check[i].R) < 1e-6 * scale, `run ${run} R${i}: ${q.R} vs ${check[i].R}`);
      if (q.M !== null) assert.ok(Math.abs(q.M - check[i].M) < 1e-6 * scale, `run ${run} M${i}`);
    });
    // Reported peaks must bound a dense scan of the diagrams.
    for (let i = 0; i <= 200; i++) {
      const x = (length * i) / 200;
      const slack = 1e-6 * scale * length;
      assert.ok(r.M(x) <= r.extremes.Mmax.value + slack && r.M(x) >= r.extremes.Mmin.value - slack, `run ${run} M peak`);
      assert.ok(r.V(x) <= r.extremes.Vmax.value + slack && r.V(x) >= r.extremes.Vmin.value - slack, `run ${run} V peak`);
    }
  }
  assert.ok(redundant > 100, 'random set should include plenty of indeterminate beams');
});
