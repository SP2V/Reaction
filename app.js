(function () {
  'use strict';
  const { solveBeam, resultant } = window.BeamSolver;
  const $ = (id) => document.getElementById(id);

  // ---------------------------------------------------------------- state

  const UNITS = {
    kN: { perKN: 1, P: 10, w: 5, M: 10 },
    kgf: { perKN: 101.971621, P: 1000, w: 500, M: 1000 },
    tf: { perKN: 0.101971621, P: 1, w: 0.5, M: 1 },
  };
  const STORE = 'reaction.beam';
  const KIND = { pin: 'Pin', roller: 'Roller', fixed: 'Fixed', point: 'แรงจุด', dist: 'แรงแผ่', moment: 'โมเมนต์' };
  const isSupport = (type) => type === 'pin' || type === 'roller' || type === 'fixed';

  // Magnitudes are in kN and kN/m; opening one converts it to the unit in use.
  const PRESETS = [
    ['คานช่วงเดียว แรงจุด', 6, [['pin', 0], ['roller', 6]], [['point', 30, 2]]],
    ['คานช่วงเดียว แรงแผ่สม่ำเสมอ', 8, [['pin', 0], ['roller', 8]], [['dist', 5, 5, 0, 8]]],
    ['คานช่วงเดียว แรงแผ่สามเหลี่ยม', 6, [['pin', 0], ['roller', 6]], [['dist', 0, 12, 0, 6]]],
    ['คานปลายยื่น', 8, [['pin', 0], ['roller', 6]], [['dist', 5, 5, 0, 6], ['point', 12, 8]]],
    ['คานยื่น (cantilever)', 3, [['fixed', 0]], [['dist', 4, 4, 0, 3], ['point', 10, 3]]],
    ['คานยื่นมีค้ำปลาย (propped)', 4, [['fixed', 0], ['roller', 4]], [['dist', 6, 6, 0, 4]]],
    ['คานต่อเนื่อง 2 ช่วง', 10, [['pin', 0], ['roller', 5], ['roller', 10]], [['dist', 8, 8, 0, 10], ['point', 20, 2.5]]],
  ];

  let nextId = 1;
  const newId = () => `i${nextId++}`;
  const tidy = (v, digits = 6) => Number(v.toPrecision(digits));

  function fromPreset([, L, supports, loads], unit) {
    const k = (v) => tidy(v * UNITS[unit].perKN);
    return {
      L,
      supports: supports.map(([type, x]) => ({ id: newId(), type, x })),
      loads: loads.map(([type, a, b, c, d]) =>
        type === 'dist'
          ? { id: newId(), type, w1: k(a), w2: k(b), x1: c, x2: d }
          : { id: newId(), type, P: k(a), x: b },
      ),
    };
  }

  /** Everything that makes two beams the same drawing: no ids, no input order, no conversion noise. */
  function fingerprint({ L, supports, loads }) {
    const list = (items, fields) =>
      items.map((q) => fields.map((f) => (typeof q[f] === 'number' ? tidy(q[f], 5) : q[f] ?? '')).join()).sort();
    return JSON.stringify([L, list(supports, ['type', 'x']), list(loads, ['type', 'P', 'M', 'ccw', 'x', 'w1', 'w2', 'x1', 'x2'])]);
  }

  /** Index of the example now on the sheet, or '' once the beam has been changed into something else. */
  function openPreset() {
    const now = fingerprint(state);
    const i = PRESETS.findIndex((p) => fingerprint(fromPreset(p, state.unit)) === now);
    return i < 0 ? '' : String(i);
  }

  const beamOf = (s) => ({
    length: s.L,
    supports: s.supports,
    loads: s.loads.map((q) => (q.type === 'moment' ? { ...q, M: q.ccw ? q.M : -q.M } : q)),
  });

  function restore() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE));
      const known =
        UNITS[s.unit] &&
        s.supports.every((q) => isSupport(q.type)) &&
        s.loads.every((q) => ['point', 'dist', 'moment'].includes(q.type));
      const r = known && solveBeam(beamOf(s));
      if (!r || (!r.ok && r.code.startsWith('bad'))) return null;
      for (const q of [...s.supports, ...s.loads]) q.id = newId();
      return s;
    } catch (e) {
      return null;
    }
  }

  let state = restore() || { unit: 'kN', tensionSide: false, ...fromPreset(PRESETS[0], 'kN') };
  let result = null;
  let selected = null;
  let cutX = null;
  const history = [];

  /** Remember the beam as it is now, so the change about to happen can be undone. */
  function checkpoint() {
    const now = JSON.stringify(state);
    if (history[history.length - 1] !== now) history.push(now);
    if (history.length > 100) history.shift();
  }

  function undo() {
    const now = JSON.stringify(state);
    while (history.length) {
      const before = history.pop();
      if (before === now) continue;
      state = JSON.parse(before);
      selected = null;
      break;
    }
    update();
  }

  // -------------------------------------------------------------- numbers

  /** Two decimals, or three significant figures below 1. */
  function fmt(v) {
    const a = tidy(Math.abs(v), 10); // drops float noise, so 36.875 always rounds the same way
    const text =
      a > 0 && a < 1
        ? String(Number(a.toPrecision(3)))
        : a.toLocaleString('en-US', { maximumFractionDigits: 2 });
    return (v < 0 && Number(text.replace(/,/g, '')) !== 0 ? '−' : '') + text;
  }
  const fmtX = (x) => String(Number(x.toFixed(3)));
  const uF = () => state.unit;
  const uW = () => `${state.unit}/m`;
  const uM = () => `${state.unit}·m`;

  // ---------------------------------------------------------------- items

  const all = () => [...state.supports, ...state.loads];
  const find = (id) => all().find((q) => q.id === id);
  const snapStep = () => (state.L > 40 ? 0.5 : state.L < 3 ? 0.05 : 0.1);
  const snap = (x) => tidy(Math.round(x / snapStep()) * snapStep(), 9);
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  /** Snapped position, except that the very end of the beam is always reachable. */
  const onBeam = (x) => (x >= state.L - snapStep() / 2 ? state.L : clamp(snap(x), 0, state.L));
  const occupied = (x, except) => state.supports.some((s) => s.id !== except && Math.abs(s.x - x) < 1e-3 * state.L);

  /** part: 'body', or 'start' / 'end' for the two edges of a distributed load. */
  function moveItem(q, part, x) {
    if (q.type !== 'dist') {
      const to = onBeam(x);
      if (isSupport(q.type) && occupied(to, q.id)) return;
      q.x = to;
    } else if (part === 'start') {
      q.x1 = Math.min(onBeam(x), tidy(q.x2 - snapStep(), 9));
      q.x1 = Math.max(0, q.x1);
    } else if (part === 'end') {
      q.x2 = Math.max(onBeam(x), tidy(q.x1 + snapStep(), 9));
      q.x2 = Math.min(state.L, q.x2);
    } else {
      const len = q.x2 - q.x1;
      const from = clamp(snap(x), 0, state.L - len);
      q.x1 = tidy(from, 9);
      q.x2 = Math.min(state.L, tidy(from + len, 9));
    }
  }

  const positionOf = (q, part) => (q.type !== 'dist' ? q.x : part === 'end' ? q.x2 : q.x1);

  /** Create an item at x, or somewhere sensible when x is not given. Returns null if there is no room. */
  function createItem(type, x) {
    const L = state.L;
    const def = UNITS[state.unit];
    const spots = [0, 1, 0.5, 0.25, 0.75, 0.125, 0.375, 0.625, 0.875].map((f) => tidy(f * L, 9));
    if (isSupport(type)) {
      const at = x === undefined ? spots.find((s) => !occupied(s)) : onBeam(x);
      if (at === undefined || occupied(at)) return null;
      const s = { id: newId(), type, x: at };
      state.supports.push(s);
      return s;
    }
    let q;
    if (type === 'dist') {
      const len = x === undefined ? L : Math.max(snapStep(), snap(L / 3));
      const from = x === undefined ? 0 : clamp(snap(x - len / 2), 0, L - len);
      q = { id: newId(), type, w1: def.w, w2: def.w, x1: tidy(from, 9), x2: Math.min(L, tidy(from + len, 9)) };
    } else {
      const used = (s) => state.loads.some((p) => p.type !== 'dist' && Math.abs(p.x - s) < 1e-3 * L);
      const at = x === undefined ? (spots.slice(2).find((s) => !used(s)) ?? L / 2) : onBeam(x);
      q = type === 'point' ? { id: newId(), type, P: def.P, x: at } : { id: newId(), type, M: def.M, ccw: true, x: at };
    }
    state.loads.push(q);
    return q;
  }

  function removeItem(id) {
    checkpoint();
    state.supports = state.supports.filter((q) => q.id !== id);
    state.loads = state.loads.filter((q) => q.id !== id);
    if (selected === id) selected = null;
    update();
  }

  /** Items sitting at the old end of the beam follow it; the rest stay where they are. */
  function setLength(L) {
    const old = state.L;
    const at = (x) => (Math.abs(x - old) < 1e-9 ? L : Math.min(x, L));
    for (const s of state.supports) s.x = at(s.x);
    state.loads = state.loads.filter((q) => q.type !== 'dist' || q.x1 < L - 1e-6);
    for (const q of state.loads) {
      if (q.type === 'dist') q.x2 = at(q.x2);
      else q.x = at(q.x);
    }
    state.L = L;
  }

  function setUnit(unit) {
    const k = UNITS[unit].perKN / UNITS[state.unit].perKN;
    for (const q of state.loads) for (const f of ['P', 'M', 'w1', 'w2']) if (f in q) q[f] = tidy(q[f] * k);
    state.unit = unit;
  }

  // -------------------------------------------------------------- drawing

  const svg = $('svg');
  const NS = 'http://www.w3.org/2000/svg';
  let X = null; // metres to pixels, set by draw()
  let toMetres = null;
  let plots = [];

  function el(parent, tag, attrs) {
    const node = document.createElementNS(NS, tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    parent.append(node);
    return node;
  }

  const ruler = document.createElement('canvas').getContext('2d');
  function measure(str, size = 13) {
    ruler.font = `600 ${size}px "Bai Jamjuree", "Leelawadee UI", Tahoma, sans-serif`;
    return ruler.measureText(str.replace('_', '')).width;
  }

  /** Text; a leading "R_A" or "M_A" gets a real subscript. */
  function text(parent, str, x, y, cls = '', anchor = 'middle') {
    const node = el(parent, 'text', { x, y, class: cls, 'text-anchor': anchor });
    const m = /^([RM])_(\w+)(.*)$/.exec(str);
    if (!m) {
      node.textContent = str;
      return node;
    }
    node.append(m[1]);
    el(node, 'tspan', { dy: 4, class: 'sub' }).textContent = m[2];
    el(node, 'tspan', { dy: -4 }).textContent = m[3];
    return node;
  }

  function head(parent, x, y, dx, dy, size = 9) {
    const n = Math.hypot(dx, dy) || 1;
    const ux = dx / n;
    const uy = dy / n;
    const bx = x - ux * size;
    const by = y - uy * size;
    const w = size * 0.45;
    el(parent, 'path', { class: 'solid', d: `M${x} ${y}L${bx - uy * w} ${by + ux * w}L${bx + uy * w} ${by - ux * w}Z` });
  }

  function arrow(parent, x1, y1, x2, y2, size) {
    const n = Math.hypot(x2 - x1, y2 - y1) || 1;
    const k = Math.max(0, n - (size || 9) * 0.8) / n;
    el(parent, 'path', { class: 'line', d: `M${x1} ${y1}L${x1 + (x2 - x1) * k} ${y1 + (y2 - y1) * k}` });
    head(parent, x2, y2, x2 - x1, y2 - y1, size);
  }

  /** Curved arrow from angle a0 to a1, in degrees counter-clockwise from the right. */
  function arcArrow(parent, cx, cy, r, a0, a1) {
    const at = (a) => [cx + r * Math.cos((a * Math.PI) / 180), cy - r * Math.sin((a * Math.PI) / 180)];
    const pts = Array.from({ length: 25 }, (_, i) => at(a0 + ((a1 - a0) * i) / 24));
    const d = 'M' + pts.slice(0, 24).map((p) => p.join(' ')).join('L');
    el(parent, 'path', { class: 'under', d });
    el(parent, 'path', { class: 'line', d });
    const [ex, ey] = pts[24];
    const [px, py] = pts[22];
    head(parent, ex, ey, ex - px, ey - py);
  }

  /** Keeps labels off each other and off the shapes they describe. */
  function makeLayout(W) {
    const taken = [];
    const hits = (b) => taken.some((t) => b.x0 < t.x1 && b.x1 > t.x0 && b.y0 < t.y1 && b.y1 > t.y0);
    const boxAt = (str, x, y, size) => {
      const w = measure(str, size) + 6;
      const cx = clamp(x, w / 2 + 2, W - w / 2 - 2);
      return { x0: cx - w / 2, x1: cx + w / 2, y0: y - size, y1: y + 4, cx, y };
    };
    return {
      block: (x0, y0, x1, y1) => taken.push({ x0, y0, x1, y1 }),
      /** Slide by `step` until the label is clear. */
      push(str, x, y, step, size = 13) {
        let b = boxAt(str, x, y, size);
        for (let i = 0; i < 30 && hits(b); i++) b = boxAt(str, x, b.y + step, size);
        taken.push(b);
        return b;
      },
      /** Take the spot only if it is free. */
      offer(str, x, y, size = 13) {
        const b = boxAt(str, x, y, size);
        if (hits(b)) return null;
        taken.push(b);
        return b;
      },
    };
  }

  function itemGroup(parent, q, part, label) {
    const at = positionOf(q, part);
    return el(parent, 'g', {
      class: `item${part === 'body' ? '' : ' edge'}${selected === q.id && part === 'body' ? ' selected' : ''}`,
      'data-id': q.id,
      'data-part': part,
      tabindex: 0,
      role: 'slider',
      'aria-label': label,
      'aria-valuemin': 0,
      'aria-valuemax': state.L,
      'aria-valuenow': at,
      'aria-valuetext': `x = ${fmtX(at)} m`,
    });
  }
  const hitBox = (g, x0, y0, x1, y1) => el(g, 'rect', { class: 'hit', x: x0, y: y0, width: x1 - x0, height: y1 - y0 });

  function drawSupport(parent, s, name) {
    const x = X(s.x);
    const g = itemGroup(parent, s, 'body', `${KIND[s.type]} ${name}`);
    hitBox(g, x - 18, s.type === 'fixed' ? -30 : 1, x + 18, 32);
    if (s.type === 'fixed') {
      const end = s.x >= state.L - 1e-9;
      const interior = !end && s.x > 1e-9;
      let d = '';
      if (interior) {
        el(g, 'rect', { class: 'body', x: x - 13, y: 3, width: 26, height: 14 });
        for (let i = -13; i < 13; i += 6.5) d += `M${x + i} 27l6 -10`;
      } else {
        const side = end ? 1 : -1;
        d = `M${x} -26V26`;
        for (let y = -22; y <= 26; y += 8) d += `M${x} ${y}l${side * 8} ${-6 * side * side + 12}`;
      }
      el(g, 'path', { class: 'line', d });
      text(g, name, end ? x - 13 : interior ? x + 24 : x + 13, 21);
      return;
    }
    if (s.type === 'pin') el(g, 'path', { class: 'body', d: `M${x} 3L${x - 11} 22H${x + 11}Z` });
    else el(g, 'circle', { class: 'body', cx: x, cy: 12.5, r: 9 });
    let d = `M${x - 16} 22.5H${x + 16}`;
    for (let i = -12; i <= 16; i += 7) d += `M${x + i} 22.5l-5 6`;
    el(g, 'path', { class: 'line', d });
    text(g, name, x + 22, 17);
  }

  const LANE = 56; // height given to each layer of overlapping distributed loads

  function drawLoads(parent, layout) {
    const dists = state.loads.filter((q) => q.type === 'dist').sort((a, b) => a.x1 - b.x1);
    const points = state.loads.filter((q) => q.type === 'point');
    const lanes = [];
    const laneOf = new Map();
    for (const q of dists) {
      let i = lanes.findIndex((end) => q.x1 >= end - 1e-9);
      if (i < 0) i = lanes.length;
      lanes[i] = q.x2;
      laneOf.set(q, i);
    }
    let top = -96;

    const pMax = Math.max(...points.map((q) => Math.abs(q.P)), 1e-12);
    const tailOf = (q) => {
      const over = Math.max(0, ...dists.filter((d) => q.x >= d.x1 && q.x <= d.x2).map((d) => laneOf.get(d) + 1));
      return -(5 + over * LANE + 42 + (22 * Math.abs(q.P)) / pMax);
    };
    for (const q of points) layout.block(X(q.x) - 5, tailOf(q), X(q.x) + 5, -4);

    const pending = [];
    const wMax = Math.max(...dists.flatMap((q) => [Math.abs(q.w1), Math.abs(q.w2)]), 1e-12);
    for (const q of dists) {
      const base = -5 - laneOf.get(q) * LANE;
      const [x0, x1] = [X(q.x1), X(q.x2)];
      const w = (t) => q.w1 + (q.w2 - q.w1) * t;
      const h = (t) => (34 * Math.abs(w(t))) / wMax;
      const g = itemGroup(parent, q, 'body', `${KIND.dist} ${fmt(q.w1)} ถึง ${fmt(q.w2)} ${uW()}`);
      hitBox(g, x0, base - 38, x1, base + 2);
      const cross = q.w1 * q.w2 < 0 ? q.w1 / (q.w1 - q.w2) : null;
      const outline = [0, ...(cross === null ? [] : [cross]), 1].map((t) => `${x0 + (x1 - x0) * t} ${base - h(t)}`);
      el(g, 'path', { class: 'wash', d: `M${x0} ${base}L${outline.join('L')}L${x1} ${base}Z` });
      el(g, 'path', { class: 'line', d: `M${outline.join('L')}` });
      const n = Math.max(1, Math.round((x1 - x0) / 26));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = x0 + (x1 - x0) * t;
        const tall = h(t);
        if (tall < 7) continue;
        if (w(t) > 0) arrow(g, x, base - tall, x, base, 6);
        else arrow(g, x, base, x, base - tall, 6);
      }
      for (let i = 0; i < 10; i++) {
        const tall = Math.max(h(i / 10), h((i + 1) / 10));
        layout.block(x0 + ((x1 - x0) * i) / 10, base - tall, x0 + ((x1 - x0) * (i + 1)) / 10, base);
      }
      // Grips sit on the top corners, clear of supports and of point load arrowheads.
      const grip = (t) => base - Math.max(h(t), 3);
      for (const [x, t] of [[x0, 0], [x1, 1]]) layout.block(x - 5, grip(t) - 5, x + 5, grip(t) + 5);
      const above = (t) => grip(t) - 10;
      const tag = (str, x, t) => {
        const b = layout.push(str, x, above(t), -15);
        text(labels, str, b.cx, b.y);
        top = Math.min(top, b.y - 14);
      };
      pending.push(() => {
        if (q.w1 !== q.w2) {
          if (q.w1 !== 0) tag(`${fmt(q.w1)} ${uW()}`, x0, 0);
          if (q.w2 !== 0) tag(`${fmt(q.w2)} ${uW()}`, x1, 1);
          return;
        }
        // Anywhere along a uniform load will do, so look for a stretch without a point load.
        const str = `${fmt(q.w1)} ${uW()}`;
        const free = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map((t) => layout.offer(str, x0 + (x1 - x0) * t, above(0))).find(Boolean);
        if (!free) {
          tag(str, (x0 + x1) / 2, 0.5);
          return;
        }
        text(labels, str, free.cx, free.y);
        top = Math.min(top, free.y - 14);
      });
      for (const [part, x, y, name] of [['start', x0, grip(0), 'ขอบซ้ายของแรงแผ่'], ['end', x1, grip(1), 'ขอบขวาของแรงแผ่']]) {
        const e = itemGroup(parent, q, part, name);
        hitBox(e, x - 12, y - 12, x + 12, y + 12);
        el(e, 'circle', { class: 'handle', cx: x, cy: y, r: 4.5 });
      }
    }

    const labels = document.createElementNS(NS, 'g');
    for (const place of pending) place();

    for (const q of points) {
      const x = X(q.x);
      const tail = tailOf(q);
      const g = itemGroup(parent, q, 'body', `${KIND.point} ${fmt(q.P)} ${uF()}`);
      hitBox(g, x - 14, tail - 2, x + 14, -2);
      if (q.P >= 0) arrow(g, x, tail, x, -4, 10);
      else arrow(g, x, -4, x, tail, 10);
    }
    for (const q of points) {
      const x = X(q.x);
      const tail = tailOf(q);
      const str = `${fmt(Math.abs(q.P))} ${uF()}`;
      const b = layout.push(str, x, tail - 7, -15);
      text(labels, str, b.cx, b.y);
      top = Math.min(top, b.y - 14);
    }
    parent.append(labels);

    for (const q of state.loads.filter((p) => p.type === 'moment')) {
      const x = X(q.x);
      const g = itemGroup(parent, q, 'body', `${KIND.moment} ${fmt(q.M)} ${uM()}`);
      hitBox(g, x - 24, -26, x + 24, 18);
      if (q.ccw) arcArrow(g, x, 0, 20, -35, 215);
      else arcArrow(g, x, 0, 20, 215, -35);
      el(g, 'circle', { class: 'solid', cx: x, cy: 0, r: 4.5 });
      layout.block(x - 22, -22, x + 22, 14);
    }
    return top;
  }

  function drawReactions(parent, layout) {
    let bottom = 96;
    const rMax = Math.max(...result.reactions.map((q) => Math.abs(q.R)), 1e-12);
    const FOOT = 35;
    for (const q of result.reactions) {
      const x = X(q.x);
      const g = el(parent, 'g', { class: 'red' });
      if (q.R !== 0) {
        const len = 22 + (20 * Math.abs(q.R)) / rMax;
        if (q.R > 0) arrow(g, x, FOOT + len, x, FOOT, 11);
        else arrow(g, x, FOOT, x, FOOT + len, 11);
        layout.block(x - 6, FOOT, x + 6, FOOT + len);
      }
      if (q.M) {
        // Drawn on the outer side of the wall, so the head depends on the side as well as the sense.
        const right = q.x >= state.L - 1e-9;
        const [low, high] = right ? [-55, 55] : [235, 125];
        const upward = right ? q.M > 0 : q.M < 0;
        if (upward) arcArrow(g, x, 0, 32, low, high);
        else arcArrow(g, x, 0, 32, high, low);
      }
    }
    for (const q of result.reactions) {
      const lines = [`R_${q.name} = ${fmt(Math.abs(q.R))} ${uF()}`];
      if (q.M) lines.push(`M_${q.name} = ${fmt(Math.abs(q.M))} ${uM()}`);
      for (const str of lines) {
        const b = layout.push(str, X(q.x), FOOT + 60, 18, 15);
        text(parent, str, b.cx, b.y, 'reaction');
        bottom = Math.max(bottom, b.y + 6);
      }
    }
    return bottom;
  }

  function drawMomentTags(parent, layout) {
    let bottom = 0;
    for (const q of state.loads.filter((p) => p.type === 'moment')) {
      const str = `${fmt(q.M)} ${uM()}`;
      const b = layout.push(str, X(q.x), 34, 15);
      text(parent, str, b.cx, b.y);
      bottom = Math.max(bottom, b.y + 6);
    }
    return bottom;
  }

  function drawDimensions(parent, y) {
    const marks = [0, state.L, ...state.supports.map((s) => s.x)];
    for (const q of state.loads) q.type === 'dist' ? marks.push(q.x1, q.x2) : marks.push(q.x);
    const xs = marks.sort((a, b) => a - b).filter((x, i) => i === 0 || x - marks[i - 1] > 1e-6 * state.L);
    const chain = (list, at) => {
      let d = `M${X(list[0])} ${at}H${X(list[list.length - 1])}`;
      for (const x of list) d += `M${X(x) - 4} ${at + 4}l8 -8`;
      el(parent, 'path', { class: 'thin', d });
      for (let i = 1; i < list.length; i++) {
        const str = list.length === 2 ? `L = ${fmtX(list[1] - list[0])} m` : fmtX(list[i] - list[i - 1]);
        if (measure(str) + 8 > X(list[i]) - X(list[i - 1])) continue;
        text(parent, str, (X(list[i]) + X(list[i - 1])) / 2, at - 5, 'soft');
      }
    };
    if (xs.length > 2) {
      chain(xs, y);
      y += 22;
    }
    chain([0, state.L], y);
    return y;
  }

  /** One diagram. `dir` is +1 when positive values go up. */
  function drawPlot(key, title, unit, top, height, W, dir) {
    const read = result[key];
    const ext = result.extremes;
    const [hi, lo] = [Math.max(0, ext[`${key}max`].value), Math.min(0, ext[`${key}min`].value)];
    const [up, down] = dir > 0 ? [hi, -lo] : [-lo, hi];
    const room = height - 64; // title above, one label row each side
    const k = up + down > 0 ? room / (up + down) : 0;
    const zero = k ? top + 40 + up * k : top + 40 + room / 2;
    const Y = (v) => zero - dir * v * k;
    const g = el(svg, 'g');
    const layout = makeLayout(W);

    let d = `M${X(0)} ${zero}`;
    const pts = result.points;
    pts.forEach((p, i) => {
      d += `L${X(p.x)} ${Y(p[key])}`;
      const q = pts[i + 1];
      if (!q || q.x === p.x) return;
      for (let s = 1; s < 20; s++) {
        const x = p.x + ((q.x - p.x) * s) / 20;
        d += `L${X(x).toFixed(2)} ${Y(read(x, 1)).toFixed(2)}`;
      }
    });
    d += `L${X(state.L)} ${zero}`;
    el(g, 'path', { class: `area-${key}`, d: `${d}Z` });
    el(g, 'path', { class: 'axis', d: `M${X(0)} ${zero}H${X(state.L)}` });
    el(g, 'path', { class: `plot-${key}`, d });

    el(g, 'path', { class: `plot-${key}`, d: `M12 ${top + 13}h18` });
    text(g, title, 36, top + 18, '', 'start');
    layout.block(0, top, 36 + measure(title), top + 19);

    if (!k) text(g, `${key} = 0 ตลอดคาน`, W / 2, zero - 8, 'soft');
    const peaks = [ext[`${key}max`], ext[`${key}min`]];
    const isPeak = (p) => peaks.some((q) => q.x === p.x && q.value === p[key]);
    const seen = new Set();
    pts
      .filter((p) => p[key] !== 0 && !(key === 'M' && p.kind === 'shear-vertex'))
      .sort((a, b) => isPeak(b) - isPeak(a) || Math.abs(b[key]) - Math.abs(a[key]))
      .forEach((p) => {
        const id = `${p.x.toFixed(6)}|${fmt(p[key])}`;
        if (seen.has(id)) return;
        seen.add(id);
        let str = fmt(p[key]);
        if (key === 'M' && p.kind === 'zero-shear') str += ` (x = ${fmtX(p.x)})`;
        // Shear steps at a support or point load, so each value sits on its own side of the step.
        const shift = key === 'V' && p.kind === 'event' ? p.side * (measure(str) / 2 + 5) : 0;
        const y = Y(p[key]) + (dir * p[key] > 0 ? -6 : 16);
        const b = layout.offer(str, X(p.x) + shift, y);
        if (b) text(g, str, b.cx, b.y);
      });
    plots.push({ key, unit, Y, zero });
    return top + height;
  }

  const MESSAGES = {
    unstable: ['คานยังไม่มั่นคง', 'ใส่ Fixed 1 ตัว หรือ Pin/Roller รวมกัน 2 ตัวขึ้นไป'],
    coincident: ['จุดรองรับ 2 ตัวอยู่ตำแหน่งเดียวกัน', 'เลื่อนหรือลบออก 1 ตัว'],
  };
  const messageFor = (code) => MESSAGES[code] || ['คำนวณไม่ได้', 'ตรวจตำแหน่งและค่าที่กรอก'];

  function drawGrid(W, H) {
    const pxPerM = X(1) - X(0);
    const major = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => s * pxPerM >= 64) || state.L;
    const pitch = (major / 5) * pxPerM;
    let minor = '';
    let strong = '';
    const first = Math.ceil(-X(0) / pitch);
    for (let i = first; X(0) + i * pitch <= W; i++) {
      const line = `M${(X(0) + i * pitch).toFixed(1)} 0V${H}`;
      if (i % 5) minor += line;
      else strong += line;
    }
    for (let i = 1; i * pitch < H; i++) {
      const line = `M0 ${(i * pitch).toFixed(1)}H${W}`;
      if (i % 5) minor += line;
      else strong += line;
    }
    const g = document.createElementNS(NS, 'g');
    el(g, 'path', { class: 'grid', d: minor });
    el(g, 'path', { class: 'grid major', d: strong });
    svg.prepend(g);
  }

  function draw() {
    const focus = document.activeElement?.closest?.('#svg [data-id]');
    const refocus = focus && [focus.dataset.id, focus.dataset.part];
    const W = Math.max(280, $('canvas').clientWidth);
    const pad = W < 520 ? 46 : 72;
    X = (x) => pad + (x / state.L) * (W - 2 * pad);
    toMetres = (px) => ((px - pad) / (W - 2 * pad)) * state.L;
    svg.replaceChildren();
    plots = [];

    // The beam axis is y = 0 inside this group; it is moved down once the labels are placed.
    const fbd = el(svg, 'g');
    const layout = makeLayout(W);
    const names = new Map([...state.supports].sort((a, b) => a.x - b.x).map((s, i) => [s.id, BeamSolver.supportName(i)]));
    for (const s of state.supports) layout.block(X(s.x) - 16, -4, X(s.x) + 28, 31);
    const top = drawLoads(fbd, layout);
    el(fbd, 'path', { class: 'beam', d: `M${X(0)} 0H${X(state.L)}` });
    if (result.ok) {
      const ys = Array.from({ length: 121 }, (_, i) => result.EIy((state.L * i) / 120));
      const peak = Math.max(...ys.map(Math.abs));
      if (peak > 0) {
        const d = ys.map((y, i) => `${X((state.L * i) / 120).toFixed(1)} ${((-13 * y) / peak).toFixed(2)}`).join('L');
        el(fbd, 'path', { class: 'elastic', d: `M${d}` });
      }
    }
    for (const s of state.supports) drawSupport(fbd, s, names.get(s.id));
    // Load edges often sit right on a support; keep them on top so they can still be grabbed.
    fbd.append(...fbd.querySelectorAll('.item.edge'));
    let bottom = 60;
    if (result.ok) bottom = drawReactions(fbd, layout);
    bottom = Math.max(bottom, drawMomentTags(fbd, layout));
    const beamY = 12 - top;
    const dims = drawDimensions(fbd, bottom + 24);
    fbd.setAttribute('transform', `translate(0 ${beamY})`);

    let y = beamY + dims + 22;
    if (result.ok) {
      y = drawPlot('V', `SFD แรงเฉือน (${uF()})`, uF(), y, 156, W, 1);
      y = drawPlot('M', `BMD โมเมนต์ดัด (${uM()})`, uM(), y + 8, 168, W, state.tensionSide ? -1 : 1);
    } else {
      const [title, fix] = messageFor(result.code);
      text(svg, title, W / 2, y + 60, 'message');
      text(svg, fix, W / 2, y + 86, 'soft');
      y += 150;
    }
    drawGrid(W, y);
    svg.setAttribute('height', y);
    el(svg, 'g', { id: 'overlay' });
    svg.dataset.beamY = beamY;
    drawCut();
    if (refocus) svg.querySelector(`[data-id="${refocus[0]}"][data-part="${refocus[1]}"]`)?.focus({ preventScroll: true });
  }

  /** Section cut: one vertical line through all three drawings, with V and M where it falls. */
  function drawCut() {
    const g = $('overlay');
    if (!g) return;
    g.replaceChildren();
    if (cutX === null || !result.ok || drag) return;
    const x = clamp(cutX, 0, state.L);
    const px = X(x);
    const beamY = Number(svg.dataset.beamY);
    const W = $('canvas').clientWidth;
    el(g, 'path', { class: 'cut', d: `M${px} ${beamY - 14}V${svg.getAttribute('height')}` });
    const chip = (str, y) => {
      const w = measure(str) + 14;
      const left = px + 8 + w > W ? px - 8 - w : px + 8;
      el(g, 'rect', { class: 'chip', x: left, y: y - 11, width: w, height: 22, rx: 4 });
      text(g, str, left + w / 2, y + 4.5, 'on-chip');
    };
    chip(`x = ${fmtX(x)} m`, beamY - 14);
    for (const p of plots) {
      const read = result[p.key];
      const inside = x > 0 && x < state.L;
      const [a, b] = inside ? [read(x, -1), read(x, 1)] : [read(x), read(x)];
      const step = fmt(a) !== fmt(b);
      for (const v of step ? [a, b] : [b]) el(g, 'circle', { class: `dot-${p.key}`, cx: px, cy: p.Y(v), r: 5 });
      chip(`${p.key} = ${step ? `${fmt(a)} | ${fmt(b)}` : fmt(b)} ${p.unit}`, p.Y((a + b) / 2));
    }
  }

  // ----------------------------------------------------------- side panel

  const sym = (k, name) => `${k}<sub>${name}</sub>`;
  const turn = (m) => (m > 0 ? '↺' : '↻');

  function drawResults() {
    const box = $('results');
    if (!result.ok) {
      const [title, fix] = messageFor(result.code);
      box.innerHTML = `<h2>${title}</h2><p>${fix}</p>`;
      return;
    }
    const cells = result.reactions.flatMap((q) => {
      const at = `ที่ x = ${fmtX(q.x)} m`;
      const force = `<div><dt>${sym('R', q.name)} ${at}</dt><dd>${fmt(Math.abs(q.R))} <small>${uF()} ${q.R > 0 ? '↑' : q.R < 0 ? '↓' : ''}</small></dd></div>`;
      if (q.M === null) return [force];
      return [force, `<div><dt>${sym('M', q.name)} ${at}</dt><dd>${fmt(Math.abs(q.M))} <small>${uM()} ${q.M ? turn(q.M) : ''}</small></dd></div>`];
    });

    const { degree, bendingDegree, extremes: e } = result;
    let kind;
    if (degree === 0) kind = 'Determinate แก้ด้วยสมการสมดุลได้';
    else if (degree === null) kind = bendingDegree ? `Indeterminate ในแนวดิ่ง ${bendingDegree} ดีกรี` : 'แรงแนวดิ่งแก้ด้วยสมการสมดุลได้';
    else if (bendingDegree === 0) kind = `Indeterminate ${degree} ดีกรี เฉพาะแนวราบ แรงแนวดิ่งยังแก้ด้วยสมการสมดุลได้`;
    else kind = `Indeterminate ${degree} ดีกรี`;

    const warnings = [];
    if (degree === null) warnings.push('ไม่มี Pin หรือ Fixed คานเลื่อนแนวราบได้ เปลี่ยน Roller 1 ตัวเป็น Pin');
    for (const q of result.reactions) {
      if (q.R < 0 && q.type !== 'fixed') warnings.push(`คานจะยกตัวที่ ${q.name} จุดรองรับต้องยึดรั้งลงได้ ${fmt(-q.R)} ${uF()}`);
    }

    const vPeak = Math.abs(e.Vmin.value) > Math.abs(e.Vmax.value) ? e.Vmin : e.Vmax;
    const peaks = [['V สูงสุด', vPeak, uF()]];
    if (e.Mmax.value > 0) peaks.push(['M+ สูงสุด', e.Mmax, uM()]);
    if (e.Mmin.value < 0) peaks.push(['M− สูงสุด', e.Mmin, uM()]);
    box.innerHTML =
      `<dl class="reactions">${cells.join('')}</dl><p>${kind}</p>` +
      warnings.map((w) => `<p class="warn">${w}</p>`).join('') +
      `<div class="peaks">${peaks
        .map(([label, p, unit]) => `<span>${label}</span><span class="num">${fmt(p.value)} ${unit}</span><span class="at">x = ${fmtX(p.x)} m</span>`)
        .join('')}</div>`;
  }

  const field = (id, name, label, unit) =>
    `<label><span>${label}</span> <input type="number" step="any" inputmode="decimal" data-id="${id}" data-field="${name}"> ${unit}</label>`;
  const removeButton = (id) => `<button type="button" class="remove" data-remove="${id}">ลบ</button>`;

  function supportRow(s) {
    const options = ['pin', 'roller', 'fixed'].map((t) => `<option value="${t}">${KIND[t]}</option>`).join('');
    return (
      `<div class="row" data-row="${s.id}"><span class="name"></span>` +
      `<select data-id="${s.id}" data-field="type" aria-label="ชนิดจุดรองรับ">${options}</select>` +
      `${field(s.id, 'x', 'x', 'm')}${removeButton(s.id)}</div>`
    );
  }

  function loadRow(q) {
    let fields;
    if (q.type === 'point') fields = field(q.id, 'P', 'P', uF()) + field(q.id, 'x', 'x', 'm');
    else if (q.type === 'moment') {
      fields =
        field(q.id, 'M', 'M', uM()) +
        field(q.id, 'x', 'x', 'm') +
        `<select data-id="${q.id}" data-field="ccw" aria-label="ทิศโมเมนต์"><option value="1">↺ ทวนเข็ม</option><option value="">↻ ตามเข็ม</option></select>`;
    } else {
      fields =
        field(q.id, 'w1', 'w<sub>1</sub>', uW()) +
        field(q.id, 'x1', 'x<sub>1</sub>', 'm') +
        field(q.id, 'w2', 'w<sub>2</sub>', uW()) +
        field(q.id, 'x2', 'x<sub>2</sub>', 'm');
    }
    return `<div class="row" data-row="${q.id}"><span class="kind">${KIND[q.type]}</span>${removeButton(q.id)}<div class="fields">${fields}</div></div>`;
  }

  let builtFor = '';
  let rowOrder = [];
  function drawRows() {
    const place = new Map(rowOrder.map((id, i) => [id, i]));
    const typing = document.activeElement?.closest?.('.rows');
    const start = (q) => (q.type === 'dist' ? q.x1 : q.x);
    const inOrder = (list) =>
      [...list].sort((a, b) => (typing ? (place.get(a.id) ?? 1e9) - (place.get(b.id) ?? 1e9) : start(a) - start(b)));
    const [supports, loads] = [inOrder(state.supports), inOrder(state.loads)];
    rowOrder = [...supports, ...loads].map((q) => q.id);
    const key = state.unit + [...supports, ...loads].map((q) => q.id + (isSupport(q.type) ? '' : q.type)).join();
    if (key !== builtFor) {
      builtFor = key;
      $('supports').innerHTML = supports.map(supportRow).join('') || '<p class="empty">ยังไม่มีจุดรองรับ ลาก Pin, Roller หรือ Fixed ลงบนคาน</p>';
      $('loads').innerHTML = loads.map(loadRow).join('') || '<p class="empty">ยังไม่มีแรง ลากแรงจุด แรงแผ่ หรือโมเมนต์ลงบนคาน</p>';
    }
    // Leave the field being typed in alone; everything else follows the state.
    for (const input of document.querySelectorAll('.rows [data-field]')) {
      if (input === document.activeElement) continue;
      const v = find(input.dataset.id)[input.dataset.field];
      input.value = input.dataset.field === 'ccw' ? (v ? '1' : '') : v;
      input.removeAttribute('aria-invalid');
    }
    const order = [...state.supports].sort((a, b) => a.x - b.x);
    for (const row of document.querySelectorAll('.row')) {
      row.classList.toggle('selected', row.dataset.row === selected);
      const name = row.querySelector('.name');
      if (name) name.textContent = BeamSolver.supportName(order.findIndex((s) => s.id === row.dataset.row));
    }
  }

  // -------------------------------------------------------------- working

  const paren = (v) => `(${fmt(v)})`;
  const minus = (v) => (v < 0 ? `− ${paren(v)}` : `− ${fmt(v)}`);
  const signed = (v) => (v < 0 ? `− ${fmt(-v)}` : `+ ${fmt(v)}`);
  const eq = (html, cls = '') => `<p class="eq ${cls}">${html}</p>`;
  const step = (title, ...lines) => `<div class="step"><p>${title}</p>${lines.join('')}</div>`;

  function drawWorking() {
    const box = $('working');
    if (!result.ok) {
      box.innerHTML = '';
      return;
    }
    const loads = beamOf(state).loads.map((q) => ({ q, ...resultant(q) }));
    const forces = loads.filter((r) => r.W !== 0);
    const couples = loads.filter((r) => r.M !== 0);
    const sumW = forces.reduce((s, r) => s + r.W, 0);
    const sumMoment = (x0) => forces.reduce((s, r) => s - r.W * (r.x - x0), 0) + couples.reduce((s, r) => s + r.M, 0);
    const momentTerms = (x0) =>
      [...forces.map((r) => `${minus(r.W)}(${fmt(r.x - x0)})`), ...couples.map((r) => signed(r.M))].join(' ');
    const forceTerms = forces.map((r) => minus(r.W)).join(' ');
    const [a, b] = result.reactions;
    const out = ['<h2>วิธีคำนวณ</h2>'];

    const spread = loads.filter((r) => r.q.type === 'dist' && r.W !== 0);
    if (spread.length) {
      out.push(
        step(
          'รวมแรงแผ่เป็นแรงลัพธ์ที่ centroid',
          ...spread.map(({ q, W, x }) =>
            eq(`W = ½(${fmt(q.w1)} + ${q.w2 < 0 ? paren(q.w2) : fmt(q.w2)})(${fmt(q.x2 - q.x1)}) = ${fmt(W)} ${uF()} ที่ x = ${fmtX(x)} m`),
          ),
        ),
      );
    }

    if (result.bendingDegree === 0 && a.type === 'fixed') {
      out.push(
        step('ΣF<sub>y</sub> = 0', eq(`${sym('R', a.name)} ${forceTerms} = 0`), eq(`${sym('R', a.name)} = ${fmt(a.R)} ${uF()}`, 'answer')),
        step(
          `Σ${sym('M', a.name)} = 0 ทวนเข็มเป็นบวก`,
          eq(`${sym('M', a.name)} ${momentTerms(a.x)} = 0`),
          eq(`${sym('M', a.name)} = ${fmt(a.M)} ${uM()}`, 'answer'),
        ),
      );
    } else if (result.bendingDegree === 0) {
      const span = b.x - a.x;
      const m = sumMoment(a.x);
      out.push(
        step(
          `Σ${sym('M', a.name)} = 0 ทวนเข็มเป็นบวก`,
          eq(`${sym('R', b.name)}(${fmt(span)}) ${momentTerms(a.x)} = 0`),
          eq(`${sym('R', b.name)} = ${fmt(-m)} / ${fmt(span)} = ${fmt(b.R)} ${uF()}`, 'answer'),
        ),
        step(
          'ΣF<sub>y</sub> = 0',
          eq(`${sym('R', a.name)} + ${sym('R', b.name)} ${forceTerms} = 0`),
          eq(`${sym('R', a.name)} = ${fmt(sumW)} ${minus(b.R)} = ${fmt(a.R)} ${uF()}`, 'answer'),
        ),
      );
    } else {
      const names = (list) => list.map((q) => q.name).join(', ');
      const walls = result.reactions.filter((q) => q.type === 'fixed');
      const n = result.bendingDegree + 2;
      out.push(
        step(
          `ตัวไม่ทราบค่าในแนวดิ่ง ${n} ตัว แต่สมการสมดุลมี 2 (ΣF<sub>y</sub>, ΣM) จึงใช้เงื่อนไขการโก่งตัวเพิ่ม โดยถือว่า EI คงที่ตลอดคาน`,
          eq(`y = 0 ที่ ${names(result.reactions)}`),
          walls.length ? eq(`θ = 0 ที่ ${names(walls)}`) : '',
        ),
        step(
          'แก้พร้อมกันได้',
          ...result.reactions.map((q) =>
            eq(`${sym('R', q.name)} = ${fmt(q.R)} ${uF()}${q.M === null ? '' : `, ${sym('M', q.name)} = ${fmt(q.M)} ${uM()}`}`, 'answer'),
          ),
        ),
        step(
          'ตรวจสมดุล',
          eq(`ΣR = ${fmt(result.reactions.reduce((s, q) => s + q.R, 0))} และแรงกระทำรวม = ${fmt(sumW)} ${uF()}`),
          eq(
            `Σ${sym('M', a.name)} จากจุดรองรับ = ${fmt(result.reactions.reduce((s, q) => s + q.R * (q.x - a.x) + (q.M || 0), 0))} และจากแรงกระทำ = ${fmt(sumMoment(a.x))} ${uM()}`,
          ),
        ),
      );
    }
    box.innerHTML = out.join('');
  }

  function drawTable() {
    const box = $('table');
    if (!result.ok) {
      box.innerHTML = '';
      return;
    }
    const xs = [...new Set(result.points.map((p) => p.x))];
    const pair = (key, x) => {
      if (x <= 0 || x >= state.L) return fmt(result[key](x));
      const [l, r] = [fmt(result[key](x, -1)), fmt(result[key](x, 1))];
      return l === r ? l : `${l} | ${r}`;
    };
    box.innerHTML =
      '<h2>ค่าที่จุดสำคัญ</h2><div class="scroll"><table>' +
      `<thead><tr><th>x (m)</th><th>V (${uF()})</th><th>M (${uM()})</th></tr></thead><tbody>` +
      xs.map((x) => `<tr><td>${fmtX(x)}</td><td>${pair('V', x)}</td><td>${pair('M', x)}</td></tr>`).join('') +
      '</tbody></table></div><p class="note">ซ้าย | ขวา คือค่าก่อนและหลังจุดที่กราฟกระโดด</p>';
  }

  // --------------------------------------------------------------- update

  function update() {
    result = solveBeam(beamOf(state));
    draw();
    drawResults();
    drawRows();
    drawWorking();
    drawTable();
    for (const [id, value] of [['length', state.L], ['unit', state.unit]]) {
      if ($(id) !== document.activeElement || id === 'unit') $(id).value = value;
    }
    $('preset').value = openPreset();
    $('tension-side').checked = state.tensionSide;
    $('undo').disabled = history.length === 0;
    try {
      localStorage.setItem(STORE, JSON.stringify(state));
    } catch (e) {
      // Storage can be blocked; the beam just is not remembered between visits.
    }
  }

  let queued = false;
  function updateSoon() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      update();
    });
  }

  // -------------------------------------------------------------- pointer

  let drag = null; // moving an item on the beam
  let carry = null; // bringing a new item over from the toolbar

  const metresAt = (e) => toMetres(e.clientX - svg.getBoundingClientRect().left);

  function select(id) {
    selected = id;
    updateSoon();
  }

  function startDrag(q, part, e, grab) {
    drag = { q, part, grab, from: e.clientX, moved: false };
    document.body.classList.add('dragging');
    select(q.id);
  }

  svg.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const node = e.target.closest('[data-id]');
    if (!node) {
      const x = metresAt(e);
      cutX = x < 0 || x > state.L ? null : snap(x);
      select(null);
      return;
    }
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    svg.setPointerCapture(e.pointerId);
    checkpoint();
    const q = find(node.dataset.id);
    const part = node.dataset.part;
    startDrag(q, part, e, metresAt(e) - positionOf(q, part));
  });

  svg.addEventListener('pointermove', (e) => {
    if (drag || carry) return;
    // Settle on the exact position of a support or load when the pointer is close to one.
    const x = metresAt(e);
    const reach = Math.abs(toMetres(7) - toMetres(0));
    const near = result.ok ? result.points.find((p) => Math.abs(p.x - x) < reach) : null;
    cutX = near ? near.x : x < 0 || x > state.L ? null : snap(x);
    drawCut();
  });
  svg.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'mouse') return; // lifting a finger should leave the values readable
    cutX = null;
    drawCut();
  });

  let swallowClick = false;
  for (const button of document.querySelectorAll('[data-add]')) {
    const type = button.dataset.add;
    button.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      swallowClick = false;
      carry = { type, x: e.clientX, y: e.clientY };
    });
    button.addEventListener('click', () => {
      if (swallowClick) return;
      checkpoint();
      const q = createItem(type);
      if (q) selected = q.id;
      update();
    });
  }

  window.addEventListener('pointermove', (e) => {
    if (carry && Math.hypot(e.clientX - carry.x, e.clientY - carry.y) > 6) {
      swallowClick = true;
      document.body.classList.add('dragging');
      const box = svg.getBoundingClientRect();
      if (e.clientY > box.top && e.clientY < box.bottom && e.clientX > box.left && e.clientX < box.right) {
        const before = JSON.stringify(state);
        const q = createItem(carry.type, metresAt(e));
        if (q) {
          if (history[history.length - 1] !== before) history.push(before);
          carry = null;
          startDrag(q, 'body', e, q.type === 'dist' ? metresAt(e) - q.x1 : 0);
          drag.moved = true;
        }
      }
    }
    if (!drag) return;
    if (!drag.moved && Math.abs(e.clientX - drag.from) < 3) return;
    drag.moved = true;
    moveItem(drag.q, drag.part, metresAt(e) - drag.grab);
    updateSoon();
  });

  function endPointer(e) {
    carry = null;
    document.body.classList.remove('dragging');
    if (!drag) return;
    const { q, moved } = drag;
    drag = null;
    update();
    // A plain click on an item goes straight to its value when the panel is alongside.
    if (!moved && e.type === 'pointerup' && e.pointerType === 'mouse' && matchMedia('(min-width: 1021px)').matches) {
      const input = document.querySelector(`[data-row="${q.id}"] input`);
      input?.focus();
      input?.select();
    }
  }
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);

  svg.addEventListener('keydown', (e) => {
    const node = e.target.closest('[data-id]');
    if (!node) return;
    const q = find(node.dataset.id);
    const part = node.dataset.part;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      checkpoint();
      moveItem(q, part, positionOf(q, part) + (e.key === 'ArrowLeft' ? -1 : 1) * snapStep());
      selected = q.id;
      update();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeItem(q.id);
      svg.focus({ preventScroll: true });
    }
  });

  // --------------------------------------------------------------- fields

  const rows = [$('supports'), $('loads')];
  let editing = null;
  function readField(input) {
    const q = find(input.dataset.id);
    const name = input.dataset.field;
    if (name === 'type') return { q, name, value: input.value, good: true };
    if (name === 'ccw') return { q, name, value: input.value === '1', good: true };
    const value = input.valueAsNumber;
    let good = Number.isFinite(value);
    if (name === 'x') good = good && value >= 0 && value <= state.L;
    if (name === 'x1') good = good && value >= 0 && value < q.x2;
    if (name === 'x2') good = good && value > q.x1 && value <= state.L;
    if (name === 'M') good = good && value >= 0;
    return { q, name, value, good };
  }
  for (const box of rows) {
    box.addEventListener('focusin', (e) => {
      if (!e.target.dataset.field) return;
      editing = null;
      selected = e.target.dataset.id;
      draw();
      drawRows();
    });
    box.addEventListener('input', (e) => {
      if (!e.target.dataset.field) return;
      const { q, name, value, good } = readField(e.target);
      e.target.toggleAttribute('aria-invalid', false);
      if (!good) {
        e.target.setAttribute('aria-invalid', 'true');
        return;
      }
      if (editing !== e.target) checkpoint();
      editing = e.target;
      q[name] = value;
      update();
    });
    box.addEventListener('focusout', () => setTimeout(drawRows));
    box.addEventListener('click', (e) => {
      if (e.target.dataset.remove) removeItem(e.target.dataset.remove);
    });
  }

  $('length').addEventListener('change', (e) => {
    const L = e.target.valueAsNumber;
    if (Number.isFinite(L) && L >= 0.1 && L <= 1000) {
      checkpoint();
      setLength(L);
    }
    e.target.value = state.L;
    update();
  });
  $('unit').addEventListener('change', (e) => {
    checkpoint();
    setUnit(e.target.value);
    update();
  });
  PRESETS.forEach(([name], i) => $('preset').add(new Option(name, i)));
  $('preset').addEventListener('change', (e) => {
    if (e.target.value === '') return;
    checkpoint();
    state = { ...state, ...fromPreset(PRESETS[e.target.value], state.unit) };
    selected = null;
    update();
  });
  $('tension-side').addEventListener('change', (e) => {
    state.tensionSide = e.target.checked;
    update();
  });

  $('undo').addEventListener('click', () => {
    editing = null;
    undo();
  });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !e.target.closest('input')) {
      e.preventDefault();
      undo();
    }
  });

  const prefersDark = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (document.documentElement.dataset.theme || (prefersDark.matches ? 'dark' : 'light')) === 'dark';
  const nameTheme = () => ($('theme').textContent = isDark() ? 'กระดาษ' : 'กระดานดำ');
  $('theme').addEventListener('click', () => {
    const theme = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('reaction.theme', theme);
    } catch (e) {
      // Same as above: the choice lasts for this visit only.
    }
    nameTheme();
  });
  prefersDark.addEventListener('change', nameTheme);
  nameTheme();

  new ResizeObserver(() => draw()).observe($('canvas'));
  document.fonts?.ready.then(() => draw());
  update();
})();
