/*
 * Beam solver: Macaulay (singularity function) method, constant EI.
 *
 * Bending moment is written once for the whole beam as
 *     M(x) = Σ c·<x − a>^n
 * so V = dM/dx, EI·θ = ∫M + C1 and EI·y = ∬M + C1·x + C2 come from the same terms.
 * Unknowns are the support reactions plus C1 and C2. The equations are
 * V(L+) = 0, M(L+) = 0, y = 0 at every support and θ = 0 at every fixed support,
 * which covers determinate and indeterminate beams alike.
 *
 * Sign convention
 *   loads      P, w      positive downward
 *              M         positive counter-clockwise
 *   reactions  R         positive upward
 *              M         positive counter-clockwise
 *   internal   V         positive = net upward force on the left part
 *              M         positive = sagging
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BeamSolver = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EPS = 1e-9; // tolerance on positions, as a fraction of beam length

  /** <s>^n. For n = 0 the value at s = 0 depends on which side is being read. */
  function bracket(s, n, side) {
    if (n === 0) return s > EPS || (s >= -EPS && side > 0) ? 1 : 0;
    return s > 0 ? Math.pow(s, n) : 0;
  }

  const termM = (t, x, side) => t.c * bracket(x - t.a, t.n, side);
  const termV = (t, x, side) => (t.n === 0 ? 0 : t.c * t.n * bracket(x - t.a, t.n - 1, side));
  const termSlope = (t, x) => (t.c * bracket(x - t.a, t.n + 1, 1)) / (t.n + 1);
  const termY = (t, x) => (t.c * bracket(x - t.a, t.n + 2, 1)) / ((t.n + 1) * (t.n + 2));

  /** Loads as M(x) terms, with x in fractions of L and all magnitudes in force units. */
  function loadTerms(load, L) {
    if (load.type === 'point') return [{ a: load.x / L, n: 1, c: -load.P }];
    if (load.type === 'moment') return [{ a: load.x / L, n: 0, c: -load.M / L }];
    const a = load.x1 / L;
    const b = load.x2 / L;
    const w1 = load.w1 * L;
    const w2 = load.w2 * L;
    const k = (w2 - w1) / (b - a);
    return [
      { a, n: 2, c: -w1 / 2 },
      { a, n: 3, c: -k / 6 },
      { a: b, n: 2, c: w2 / 2 },
      { a: b, n: 3, c: k / 6 },
    ];
  }

  /** Gaussian elimination with partial pivoting. Returns null if singular. */
  function solveLinear(A, b) {
    const n = b.length;
    const m = A.map((row, i) => [...row, b[i]]);
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
      }
      if (Math.abs(m[pivot][col]) < 1e-14) return null;
      [m[col], m[pivot]] = [m[pivot], m[col]];
      for (let r = col + 1; r < n; r++) {
        const f = m[r][col] / m[col][col];
        if (f === 0) continue;
        for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
      }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r--) {
      let sum = m[r][n];
      for (let c = r + 1; c < n; c++) sum -= m[r][c] * x[c];
      x[r] = sum / m[r][r];
    }
    return x;
  }

  /** Real roots of the quadratic through (0,f0), (½,fm), (1,f1), strictly inside (0,1). */
  function quadraticRoots(f0, fm, f1) {
    const a = 2 * f0 - 4 * fm + 2 * f1;
    const b = -3 * f0 + 4 * fm - f1;
    const c = f0;
    const scale = Math.max(Math.abs(f0), Math.abs(fm), Math.abs(f1));
    if (scale === 0) return [];
    let roots;
    if (Math.abs(a) < 1e-10 * scale) {
      roots = Math.abs(b) < 1e-10 * scale ? [] : [-c / b];
    } else {
      const disc = b * b - 4 * a * c;
      if (disc < 0) return [];
      const q = -0.5 * (b + (b >= 0 ? 1 : -1) * Math.sqrt(disc));
      roots = q === 0 ? [0] : [q / a, c / q];
    }
    return roots.filter((r) => r > 1e-9 && r < 1 - 1e-9);
  }

  const fail = (code, ids) => ({ ok: false, code, ids: ids || [] });

  function validate(beam) {
    const L = beam.length;
    if (!(Number.isFinite(L) && L > 0)) return fail('bad-length');
    const inside = (x) => Number.isFinite(x) && x >= -EPS * L && x <= L * (1 + EPS);
    for (const s of beam.supports) if (!inside(s.x)) return fail('bad-support', [s.id]);
    for (const q of beam.loads) {
      const good =
        q.type === 'point'
          ? inside(q.x) && Number.isFinite(q.P)
          : q.type === 'moment'
            ? inside(q.x) && Number.isFinite(q.M)
            : inside(q.x1) && inside(q.x2) && q.x2 - q.x1 > EPS * L &&
              Number.isFinite(q.w1) && Number.isFinite(q.w2);
      if (!good) return fail('bad-load', [q.id]);
    }
    return null;
  }

  function solveBeam(beam) {
    const invalid = validate(beam);
    if (invalid) return invalid;

    const L = beam.length;
    const supports = [...beam.supports].sort((p, q) => p.x - q.x);
    for (let i = 1; i < supports.length; i++) {
      if (supports[i].x - supports[i - 1].x < 1e-4 * L) {
        return fail('coincident', [supports[i - 1].id, supports[i].id]);
      }
    }
    const vertical = supports.reduce((n, s) => n + (s.type === 'fixed' ? 2 : 1), 0);
    if (vertical < 2) return fail('unstable');

    // Unknown reaction terms, then C1 and C2.
    const unknowns = [];
    for (const s of supports) {
      unknowns.push({ s, kind: 'R', term: { a: s.x / L, n: 1, c: 1 } });
      if (s.type === 'fixed') unknowns.push({ s, kind: 'M', term: { a: s.x / L, n: 0, c: -1 } });
    }
    const applied = beam.loads.flatMap((q) => loadTerms(q, L));
    const A = [];
    const b = [];
    const equation = (fn, c1, c2) => {
      A.push([...unknowns.map((u) => fn(u.term)), c1, c2]);
      b.push(-applied.reduce((sum, t) => sum + fn(t), 0));
    };
    equation((t) => termV(t, 1, 1), 0, 0);
    equation((t) => termM(t, 1, 1), 0, 0);
    for (const s of supports) {
      const x = s.x / L;
      equation((t) => termY(t, x), x, 1);
      if (s.type === 'fixed') equation((t) => termSlope(t, x), 1, 0);
    }
    const solution = solveLinear(A, b);
    if (!solution) return fail('unstable');

    const C2 = solution.pop();
    const C1 = solution.pop();
    const terms = [...applied, ...unknowns.map((u, i) => ({ ...u.term, c: u.term.c * solution[i] }))];

    // Anything this far below the applied loads is rounding noise, not a result.
    const loadScale = applied.reduce((sum, t) => sum + Math.abs(t.c), 0);
    const clean = (v) => (Math.abs(v) <= 1e-9 * loadScale ? 0 : v);

    const Vn = (x, side) => clean(terms.reduce((sum, t) => sum + termV(t, x, side), 0));
    const Mn = (x, side) => clean(terms.reduce((sum, t) => sum + termM(t, x, side), 0));
    const yn = (x) => terms.reduce((sum, t) => sum + termY(t, x), 0) + C1 * x + C2;

    const reactions = supports.map((s, i) => {
      const of = (kind) => {
        const at = unknowns.findIndex((u) => u.s === s && u.kind === kind);
        return at < 0 ? null : clean(solution[at]);
      };
      const m = of('M');
      return {
        id: s.id,
        name: supportName(i),
        type: s.type,
        x: s.x,
        R: of('R'),
        M: m === null ? null : m * L,
      };
    });

    // Every place where V or M can jump or change formula.
    const raw = [0, 1, ...supports.map((s) => s.x / L), ...applied.map((t) => t.a)].sort((p, q) => p - q);
    const events = raw.filter((x, i) => i === 0 || x - raw[i - 1] > EPS);

    // Peaks sit at an event, where V = 0 (for M), or at the vertex of V (for V).
    const samples = [];
    const sample = (x, side, kind) => samples.push({ x, side, kind, V: Vn(x, side), M: Mn(x, side) });
    for (let i = 0; i < events.length - 1; i++) {
      const p = events[i];
      const q = events[i + 1];
      const f0 = Vn(p, 1);
      const fm = Vn((p + q) / 2, 1);
      const f1 = Vn(q, -1);
      sample(p, 1, 'event');
      for (const r of quadraticRoots(f0, fm, f1)) sample(p + r * (q - p), 1, 'zero-shear');
      const curve = 2 * f0 - 4 * fm + 2 * f1;
      const vertex = curve === 0 ? -1 : (3 * f0 - 4 * fm + f1) / (2 * curve);
      if (vertex > 1e-9 && vertex < 1 - 1e-9) sample(p + vertex * (q - p), 1, 'shear-vertex');
      sample(q, -1, 'event');
    }
    samples.sort((p, q) => p.x - q.x || p.side - q.side);
    const points = samples.map((s) => ({ ...s, x: s.x * L, M: s.M * L }));
    const pick = (key, better) => {
      let best = points[0];
      for (const p of points) if (better(p[key], best[key])) best = p;
      return { x: best.x, value: best[key] };
    };
    const more = (p, q) => p > q + 1e-9 * Math.abs(q);
    const less = (p, q) => p < q - 1e-9 * Math.abs(q);

    const horizontal = supports.filter((s) => s.type !== 'roller').length;
    return {
      ok: true,
      length: L,
      reactions,
      events: events.map((x) => x * L),
      points,
      // side picks which face of a jump to read: -1 just left of x, +1 just right.
      // At the far end only the left face is still on the beam.
      V: (x, side = x >= L * (1 - EPS) ? -1 : 1) => Vn(x / L, side),
      M: (x, side = x >= L * (1 - EPS) ? -1 : 1) => Mn(x / L, side) * L,
      /** EI·y in force·length³, positive upward. */
      EIy: (x) => yn(x / L) * L * L * L,
      extremes: {
        Vmax: pick('V', more),
        Vmin: pick('V', less),
        Mmax: pick('M', more),
        Mmin: pick('M', less),
      },
      /** Redundants among vertical forces and moments: 0 means ΣFy and ΣM are enough. */
      bendingDegree: vertical - 2,
      /** Total degree r − 3, or null when nothing holds the beam sideways. */
      degree: horizontal === 0 ? null : vertical + horizontal - 3,
    };
  }

  const supportName = (i) => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : '');

  /** Load as one force W (down +) at x, or one couple M (ccw +). */
  function resultant(load) {
    if (load.type === 'point') return { W: load.P, x: load.x, M: 0 };
    if (load.type === 'moment') return { W: 0, x: load.x, M: load.M };
    const { w1, w2, x1, x2 } = load;
    const len = x2 - x1;
    const W = ((w1 + w2) / 2) * len;
    // First moment about x1, so a load that crosses zero still sums correctly.
    const first = (len * len * (w1 + 2 * w2)) / 6;
    if (Math.abs(W) < 1e-12 * (Math.abs(w1) + Math.abs(w2)) * len) return { W: 0, x: x1, M: -first };
    return { W, x: x1 + first / W, M: 0 };
  }

  return { solveBeam, resultant, supportName };
});
