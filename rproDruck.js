/* rproDruck.js — Reiter „Rumpf": Rumpf für den 3D-Druck in Teile trennen und Kanäle für Fädelrohre anlegen
 * (Feature „rproDruck", benötigt „rumpfpro").
 *
 * Trennstellen: Ebenen senkrecht zur Rumpfachse (X = const), Lage als Abstand von der Rumpfspitze. Jedes Teil wird als
 * geschlossener Volumenkörper ausgegeben (Wände/Füllung macht der Slicer — um jeden Rohrkanal legt er eigene Wände):
 * das Rumpfnetz (model.mesh) wird an den Ebenen exakt zerschnitten. Schnittpunkte Kante/Ebene werden immer vom Kantenende
 * mit kleinerem X aus gerechnet, damit beide Nachbardreiecke bitgleiche Punkte bekommen; die Trennflächen entstehen aus
 * den gerichteten Schnittkanten (Außenkontur/Loch über den Umlaufsinn) und werden mit earcut neu vernetzt (T-Stöße
 * nachgeteilt). Ebenen, die genau auf Netzpunkten lägen, rücken um Tausendstel-mm zur Seite.
 * Rohre: rund oder rechteckig (Eckradius, Drehung im Querschnitt), auch als Paar ±Z, Anfang/Ende ab Rumpfspitze. Sie
 * laufen IMMER parallel zur Rumpfachse und stehen damit senkrecht auf jeder Trennfläche — die Teile lassen sich auf die
 * Rohre auffädeln. Kanal = Rohrmaß + Spiel; an jeder Trennfläche offen, am Rohrende im Teil ein Sackloch. Passprüfung je
 * Querschnitt aus dem Rumpfgitter model.G (zeilenweise linear zwischen den Spalten — genau so verbindet das 3D-Netz die
 * Spalten): Mindestwand zur Außenhaut, sonst wird der Kanal auf den längsten passenden Abschnitt gekürzt.
 * STEP je Teil: der Rumpf-STEP (glatte Freiformflächen, rumpfpro stepBody) wird im CAD-Kern (MeshOCC) an denselben Ebenen
 * geteilt, die Kanäle werden als echte Zylinder/Quader mit gerundeten Kanten abgezogen.
 * Einhängepunkte in rumpfpro.js wie bei rproAntrieb.js (App.rproDrvHost; dort alles geschützt über window.RproDruck).
 * Daten: state.cfg.rproPrint (Projekt, Rückgängig über den Verlauf des Rumpf-Reiters).
 * Koordinaten wie rumpfpro: X Nase -> Heck, Y hoch, Z seitlich.
 */
(function () {
  'use strict';
  const App = (window.App = window.App || {});
  const T = s => (window.I18N ? window.I18N.t(s) : s);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const r1 = v => Math.round(v * 10) / 10;
  const fin = (v, d) => { v = +v; return isFinite(v) ? v : d; };
  const RAD = Math.PI / 180;
  const HOST = () => (App.rproDrvHost ? App.rproDrvHost() : null);

  const TUBE_DEF = { name: '', shape: 'round', d: 8, w: 10, h: 10, r: 1, rot: 0, y: 0, z: 0, mir: false, x0: 0, x1: 0 };
  const TOP_DEF = { on: true, cuts: [], play: 0.2, wall: 1.2, tubes: [], expl: false, gap: 40, xray: true, orient: 'stand', bed: { x: 250, y: 210, z: 220 }, n: 3 };
  const PART_COL = ['#6fa8dc', '#e3b66a', '#7cc68d', '#c98fd6', '#e38f84', '#7fd1d1', '#b8c46a', '#9aa7e8'];
  const TUBE_COL = ['#ff9f43', '#4dd0e1', '#f06292', '#aed581', '#ffd54f', '#9575cd'];
  const CUT_COL = '#ff5ad1';
  const SNAP = 1.0;      // Rohrende bis 1 mm vor einer Trennstelle -> bis zur Trennstelle gekürzt (kein hauchdünner Boden)
  const SHOW_MAX = 1500000;   // Explosionsdarstellung / Kantenprüfung bis zu so vielen Dreiecken je Teil

  function deepFill(o, d) {
    for (const k in d) {
      const dv = d[k], isObj = dv && typeof dv === 'object' && !Array.isArray(dv);
      if (o[k] == null) o[k] = dv && typeof dv === 'object' ? JSON.parse(JSON.stringify(dv)) : dv;
      else if (isObj && typeof o[k] === 'object') deepFill(o[k], dv);
    }
    return o;
  }
  function cfg() {
    const st = App.state, c = st && st.cfg && st.cfg.rproPrint;
    if (!c || typeof c !== 'object') return null;
    deepFill(c, TOP_DEF);
    if (!Array.isArray(c.cuts)) c.cuts = [];
    if (!Array.isArray(c.tubes)) c.tubes = [];
    c.tubes.forEach(t => deepFill(t, TUBE_DEF));
    return c;
  }

  // ---------- Querschnitte aus dem Rumpfgitter ----------
  // model.G[a][b] = [x, y, z ≥ 0]: Spalten b bei X = const, Zeilen a = Halbspant oben -> unten (inkl. Anbauten).
  // Ring = Halbspant + gespiegelte Gegenseite; zwischen zwei Spalten zeilenweise linear (wie die Dreiecke des 3D-Netzes).
  let colC = { m: null, xs: null, rings: new Map() };
  function colsOf(m) {
    if (colC.m !== m) {
      const G = m && m.G; let xs = null;
      if (G && G.length >= 3 && G[0] && G[0].length >= 2) { xs = new Float64Array(G[0].length); for (let b = 0; b < xs.length; b++) xs[b] = G[0][b][0]; }
      colC = { m, xs, rings: new Map() };
    }
    return colC.xs;
  }
  function ringAt(m, x) {
    const xs = colsOf(m); if (!xs) return null;
    const NB = xs.length; if (!(x >= xs[0] && x <= xs[NB - 1])) return null;
    const key = Math.round(x * 50), RC = colC.rings;
    if (RC.has(key)) return RC.get(key);
    if (RC.size > 20000) RC.clear();
    const xx = clamp(key / 50, xs[0], xs[NB - 1]);
    let lo = 0, hi = NB - 1;
    while (hi - lo > 1) { const md = (lo + hi) >> 1; if (xs[md] <= xx) lo = md; else hi = md; }
    const G = m.G, K = G.length, dx = xs[hi] - xs[lo], t = dx > 1e-12 ? clamp((xx - xs[lo]) / dx, 0, 1) : 1;
    const n = 2 * K - 2, Y = new Float64Array(n), Z = new Float64Array(n);
    let y0 = Infinity, y1 = -Infinity, zM = 0;
    for (let a = 0; a < K; a++) {
      const p = G[a][lo], q = G[a][hi], y = p[1] + (q[1] - p[1]) * t, z = Math.max(0, p[2] + (q[2] - p[2]) * t);
      Y[a] = y; Z[a] = z; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z > zM) zM = z;
      if (a > 0 && a < K - 1) { Y[n - a] = y; Z[n - a] = -z; }
    }
    const r = { x: xx, Y, Z, n, y0, y1, zM };
    RC.set(key, r); return r;
  }
  // Punkt (y, z) im Ring? (gerade-ungerade)
  function inRing(Y, Z, n, y, z) {
    let ins = false;
    for (let i = 0, j = n - 1; i < n; j = i++) if ((Y[i] > y) !== (Y[j] > y) && z < (Z[j] - Z[i]) * (y - Y[i]) / (Y[j] - Y[i]) + Z[i]) ins = !ins;
    return ins;
  }

  // ---------- Rohrquerschnitt (Loch = Rohrmaß + Spiel) ----------
  // O: Umriss [[y, z], …] mit Ecken auf dem Umkreis (die Kanten unterschreiten das Maß nie), dense: Prüfpunkte ≤ 0,4 mm,
  // sdf(y, z): vorzeichenbehafteter Abstand zum Loch (< 0 innen). grow: Form um grow vergrößert (Anzeige der Mindestwand).
  function shapeOf(t, play, cy, cz, mir, grow) {
    play = Math.max(0, fin(play, 0)); grow = grow || 0;
    const sh = { cy, cz, mir: !!mir, rect: t.shape === 'rect' }, O = [];
    if (sh.rect) {
      const hw = (Math.max(0.3, fin(t.w, 10)) + play) / 2 + grow, hh = (Math.max(0.3, fin(t.h, 10)) + play) / 2 + grow;
      const r0 = Math.max(0, fin(t.r, 0)), rr = Math.min(Math.min(hw, hh) * 0.999, (r0 > 0 ? r0 + play / 2 : 0) + grow);
      let th = fin(t.rot, 0) * RAD; if (mir) th = -th;
      const c = Math.cos(th), s = Math.sin(th);
      const toW = (u, v) => [cy + u * s + v * c, cz + u * c - v * s];   // u längs Breite (Z), v längs Höhe (Y), gedreht um th
      sh.sdf = (y, z) => {
        const dz = z - cz, dy = y - cy, u = dz * c + dy * s, v = -dz * s + dy * c, px = Math.abs(u) - (hw - rr), py = Math.abs(v) - (hh - rr);
        return Math.hypot(Math.max(px, 0), Math.max(py, 0)) + Math.min(Math.max(px, py), 0) - rr;
      };
      const C = [[hw - rr, hh - rr, 0], [-(hw - rr), hh - rr, 90], [-(hw - rr), -(hh - rr), 180], [hw - rr, -(hh - rr), 270]];
      for (const [cu, cv, a0] of C) {
        if (rr < 0.01) { O.push(toW(cu + Math.sign(cu) * rr, cv + Math.sign(cv) * rr)); continue; }
        const mS = clamp(Math.ceil((Math.PI / 2) * rr / 0.4), 2, 16), d = 90 / mS, rc = rr / Math.cos(d / 2 * RAD);
        O.push(toW(cu + rr * Math.cos(a0 * RAD), cv + rr * Math.sin(a0 * RAD)));
        for (let k = 1; k <= mS; k++) { const a = (a0 + (k - 0.5) * d) * RAD; O.push(toW(cu + rc * Math.cos(a), cv + rc * Math.sin(a))); }
        O.push(toW(cu + rr * Math.cos((a0 + 90) * RAD), cv + rr * Math.sin((a0 + 90) * RAD)));
      }
      sh.w = 2 * hw; sh.h = 2 * hh;
    } else {
      const R = (Math.max(0.3, fin(t.d, 8)) + play) / 2 + grow, n = clamp(Math.ceil(Math.PI * 2 * R / 0.5), 32, 160), rc = R / Math.cos(Math.PI / n);
      for (let k = 0; k < n; k++) { const a = (k + 0.5) * 2 * Math.PI / n; O.push([cy + rc * Math.sin(a), cz + rc * Math.cos(a)]); }
      sh.sdf = (y, z) => Math.hypot(y - cy, z - cz) - R;
      sh.w = sh.h = 2 * R;
    }
    // doppelte Punkte (Ecke ohne Radius) entfernen
    const P = []; for (const q of O) { const l = P[P.length - 1]; if (!l || Math.abs(l[0] - q[0]) + Math.abs(l[1] - q[1]) > 1e-9) P.push(q); }
    if (P.length > 2 && Math.abs(P[0][0] - P[P.length - 1][0]) + Math.abs(P[0][1] - P[P.length - 1][1]) < 1e-9) P.pop();
    sh.O = P;
    const D = [];
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.4));
      for (let j = 0; j < k; j++) D.push(a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k);
    }
    sh.dense = Float64Array.from(D);
    let rad = 0, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const q of P) { rad = Math.max(rad, Math.hypot(q[0] - cy, q[1] - cz)); y0 = Math.min(y0, q[0]); y1 = Math.max(y1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
    Object.assign(sh, { rad, y0, y1, z0, z1 });
    return sh;
  }
  const shapeName = t => t.shape === 'rect' ? r1(fin(t.w, 10)) + ' × ' + r1(fin(t.h, 10)) : 'Ø ' + r1(fin(t.d, 8));

  // Restwand eines Rohrlochs gegen eine Kontur: kleinster Abstand Lochrand – Kontur (−∞: Lochmitte liegt außerhalb).
  // Prüft Konturpunkte gegen die Lochform und die Lochrandpunkte gegen die Kontursegmente (Segment quer durchs Loch).
  function clearance(Y, Z, n, sh, inside) {
    if (inside === false) return -Infinity;
    const R = sh.rad + 8, cy = sh.cy, cz = sh.cz, D = sh.dense;
    let clr = Infinity;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ya = Y[j], za = Z[j], yb = Y[i], zb = Z[i];
      if (Math.min(ya, yb) > cy + R || Math.max(ya, yb) < cy - R || Math.min(za, zb) > cz + R || Math.max(za, zb) < cz - R) continue;
      const d0 = sh.sdf(yb, zb); if (d0 < clr) clr = d0;
      const ey = yb - ya, ez = zb - za, L2 = ey * ey + ez * ez;
      for (let k = 0; k < D.length; k += 2) {
        const py = D[k], pz = D[k + 1]; let t = L2 > 1e-18 ? ((py - ya) * ey + (pz - za) * ez) / L2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dy = ya + ey * t - py, dz = za + ez * t - pz, d = Math.sqrt(dy * dy + dz * dz); if (d < clr) clr = d;
      }
    }
    return clr;
  }
  function fitAt(m, x, sh) {
    const S = ringAt(m, x); if (!S) return -Infinity;
    return clearance(S.Y, S.Z, S.n, sh, inRing(S.Y, S.Z, S.n, sh.cy, sh.cz));
  }
  // Wirksamer Bereich eines Rohrs: längster Abschnitt im gewünschten Bereich, in dem die Mindestwand überall eingehalten ist
  // (pref: dieser X-Wert soll möglichst im Abschnitt liegen). Grenzen per Bisektion auf ~0,01 mm.
  function runFit(m, sh, xa, xb, wall, pref) {
    if (!(xb - xa > 1)) return null;
    const n = clamp(Math.ceil((xb - xa) / 2), 4, 600), xs = new Float64Array(n + 1), cl = new Float64Array(n + 1);
    for (let k = 0; k <= n; k++) { xs[k] = xa + (xb - xa) * k / n; cl[k] = fitAt(m, xs[k], sh); }
    let best = null, hit = null;
    for (let i = 0; i <= n;) {
      if (cl[i] >= wall) {
        let j = i; while (j + 1 <= n && cl[j + 1] >= wall) j++;
        if (j > i) { if (!best || j - i > best[1] - best[0]) best = [i, j]; if (pref != null && xs[i] <= pref && xs[j] >= pref) hit = [i, j]; }
        i = j + 1;
      } else i++;
    }
    const run = hit || best; if (!run) return null;
    let a = xs[run[0]], b = xs[run[1]];
    if (run[0] > 0) { let lo = xs[run[0] - 1], hi = a; for (let k = 0; k < 9; k++) { const md = (lo + hi) / 2; if (fitAt(m, md, sh) >= wall) hi = md; else lo = md; } a = hi; }
    if (run[1] < n) { let lo = b, hi = xs[run[1] + 1]; for (let k = 0; k < 9; k++) { const md = (lo + hi) / 2; if (fitAt(m, md, sh) >= wall) lo = md; else hi = md; } b = lo; }
    let mn = Infinity; for (let k = run[0]; k <= run[1]; k++) mn = Math.min(mn, cl[k]);
    return { a, b, clr: mn, full: run[0] === 0 && run[1] === n };
  }
  let fitC = { m: null, map: new Map() };
  function tubeFit(m, t, it, c, X0, X1) {
    if (fitC.m !== m) fitC = { m, map: new Map() };
    const key = JSON.stringify([t.shape, t.d, t.w, t.h, t.r, t.rot, t.y, it.cz, it.mir, t.x0, t.x1, c.play, c.wall]);
    if (fitC.map.has(key)) return Object.assign({}, fitC.map.get(key));
    let ra = m.x0 + fin(t.x0, 0), rb = m.x0 + fin(t.x1, 0); if (rb < ra) { const s = ra; ra = rb; rb = s; }
    const wall = Math.max(0, fin(c.wall, 1.2)), ew = Math.max(0.5, wall), xa = Math.max(ra, X0 + ew), xb = Math.min(rb, X1 - ew);   // Boden zur Rumpfspitze/zum Heck: auch Mindestwand
    const f = runFit(m, it.sh, xa, xb, wall, null), r = { ra, rb, a: NaN, b: NaN, st: 'none', clr: NaN };
    if (f) Object.assign(r, { a: f.a, b: f.b, clr: f.clr, st: f.full && xa === ra && xb === rb ? 'ok' : 'short' });
    if (fitC.map.size > 400) fitC.map.clear();
    fitC.map.set(key, r); return Object.assign({}, r);
  }

  // ---------- Geometrie (leicht: Trennstellen, Teile, Rohre, Anzeige-Netze; Cache je Rumpfmodell + Einstellungen) ----------
  let cache = { m: null, key: '', g: null };
  function geo(Hs) {
    Hs = Hs || HOST(); const c = cfg();
    if (!Hs || !c || !c.on) return null;
    const m = Hs.model; if (!m || m.err || !(m.x1 > m.x0)) return null;
    const xs = colsOf(m); if (!xs) return null;
    const key = JSON.stringify(c); if (cache.m === m && cache.key === key) return cache.g;
    let g;
    try { g = compute(Hs, m, c, xs); } catch (e) { console.warn('Rumpf/3D-Druck:', e); g = { c, err: e.message, cuts: [], parts: [], tubes: [], inst: [], meshes: [], warn: [] }; }
    cache = { m, key, g }; return g;
  }
  function compute(Hs, m, c, xs) {
    const X0 = xs[0], X1 = xs[xs.length - 1], x0 = m.x0, warn = [];
    // Trennstellen: sortiert, im Rumpf, mindestens 2 mm auseinander
    const cuts = [];
    c.cuts.map((s, i) => ({ s: fin(s, NaN), i })).filter(q => isFinite(q.s)).sort((p, q) => p.s - q.s).forEach(q => {
      const x = x0 + q.s;
      if (x <= X0 + 1 || x >= X1 - 1) { warn.push(T('Trennstelle') + ' ' + (q.i + 1) + ': ' + T('liegt nicht im Rumpf — ausgelassen.')); return; }
      if (cuts.length && x - cuts[cuts.length - 1].x < 2) { warn.push(T('Trennstelle') + ' ' + (q.i + 1) + ': ' + T('weniger als 2 mm neben der vorigen — ausgelassen.')); return; }
      cuts.push({ x, i: q.i });
    });
    // Teile mit Größtmaßen (aus den Querschnitten)
    const bnd = [X0].concat(cuts.map(q => q.x), [X1]), parts = [], bed = c.bed;
    for (let k = 0; k + 1 < bnd.length; k++) {
      const xa = bnd[k], xb = bnd[k + 1], ns = Math.max(8, Math.ceil((xb - xa) / 4));
      let y0 = Infinity, y1 = -Infinity, zM = 0;
      for (let i = 0; i <= ns; i++) { const S = ringAt(m, xa + (xb - xa) * i / ns); if (!S) continue; y0 = Math.min(y0, S.y0); y1 = Math.max(y1, S.y1); zM = Math.max(zM, S.zM); }
      const p = { k, xa, xb, len: xb - xa, h: isFinite(y1 - y0) ? y1 - y0 : 0, w: 2 * zM, y0, y1, zM };
      const bx = fin(bed.x, 250), by = fin(bed.y, 210), bz = fin(bed.z, 220);
      p.fits = p.len <= bz && ((p.h <= bx && p.w <= by) || (p.h <= by && p.w <= bx));
      parts.push(p);
    }
    // Rohre
    const tubes = [], inst = [];
    c.tubes.forEach((t, ti) => {
      const tb = { t, ti, col: TUBE_COL[ti % TUBE_COL.length], label: (t.name && String(t.name).trim()) || T('Rohr') + ' ' + (ti + 1), inst: [] };
      const z = fin(t.z, 0), zs = t.mir && Math.abs(z) > 1e-6 ? [Math.abs(z), -Math.abs(z)] : [z];
      zs.forEach((cz, j) => {
        const it = { tb, j, cz, mir: j === 1, sh: shapeOf(t, c.play, fin(t.y, 0), cz, j === 1) };
        Object.assign(it, tubeFit(m, t, it, c, X0, X1));
        if (it.st === 'ok' || it.st === 'short') {
          for (const q of cuts) { if (it.a < q.x && q.x - it.a <= SNAP) it.a = q.x; if (it.b > q.x && it.b - q.x <= SNAP) it.b = q.x; }
          if (!(it.b - it.a > 1)) it.st = 'none';
          else if (!cuts.some(q => q.x >= it.a - 1e-9 && q.x <= it.b + 1e-9)) it.st = 'closed';
        }
        tb.inst.push(it); inst.push(it);
      });
      tubes.push(tb);
    });
    // Rohre untereinander: überschneiden sich Kanäle, fällt der spätere weg
    const live = () => inst.filter(it => it.st === 'ok' || it.st === 'short');
    const L = live();
    for (let i = 0; i < L.length; i++) for (let j = 0; j < i; j++) {
      const A = L[i], B = L[j]; if (A.st === 'clash' || B.st === 'clash') continue;
      if (Math.min(A.b, B.b) - Math.max(A.a, B.a) <= 0) continue;
      if (Math.hypot(A.sh.cy - B.sh.cy, A.sh.cz - B.sh.cz) > A.sh.rad + B.sh.rad + 1) continue;
      let mn = B.sh.sdf(A.sh.cy, A.sh.cz); const D = A.sh.dense; for (let k = 0; k < D.length && mn >= 0.4; k += 2) mn = Math.min(mn, B.sh.sdf(D[k], D[k + 1]));
      if (mn < 0.4) { A.st = 'clash'; A.with = B.tb.label; }
    }
    for (const it of inst) it.parts = (it.st === 'ok' || it.st === 'short') ? parts.filter(p => Math.min(p.xb, it.b) - Math.max(p.xa, it.a) > 0.05).map(p => p.k + 1) : [];
    // Anzeige im 3D: Kanal in Rohrfarbe, gewünschter, aber nicht passender Teil rot
    const meshes = [];
    const mk = (it, xa, xb, bad) => {
      if (!(xb - xa > 0.05)) return;
      const G = it.sh.O.map(q => [[xa, q[0], q[1]], [xb, q[0], q[1]]]); G.push(G[0]);
      const ms = Hs.meshFromGrid(G, { closedU: true, tagAll: 8, cv: G.map(() => [bad ? 1 : 0, bad ? 1 : 0]) });
      ms.col = it.tb.col; ms.drv = true; ms.prn = true; ms.st = bad ? 'hit' : 'ok';
      meshes.push(ms);
    };
    for (const it of inst) {
      const lo = Math.max(it.ra, X0), hi = Math.min(it.rb, X1);
      if (it.st === 'ok' || it.st === 'short') { mk(it, it.a, it.b, false); mk(it, lo, Math.min(hi, it.a), true); mk(it, Math.max(lo, it.b), hi, true); }
      else mk(it, lo, hi, true);
    }
    return { c, X0, X1, x0, cuts, parts, tubes, inst, meshes, warn };
  }

  // ---------- Teile als geschlossene Netze ----------
  function fbuf(n) { return { a: new Float32Array(Math.max(96, n | 0)), n: 0 }; }
  function fpush(b, x, y, z) {
    if (b.n + 3 > b.a.length) { const o = new Float32Array(b.a.length * 2); o.set(b.a.subarray(0, b.n)); b.a = o; }
    b.a[b.n++] = x; b.a[b.n++] = y; b.a[b.n++] = z;
  }
  const fdone = b => b.a.slice(0, b.n);
  // Ebenen, die (fast) auf Netzpunkten liegen, um Tausendstel-mm verschieben -> kein Punkt liegt in einer Ebene
  function nudgePlanes(pos, xs) {
    const near = xs.map(() => new Set());
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i]; let lo = 0, hi = xs.length;
      while (lo < hi) { const md = (lo + hi) >> 1; if (xs[md] < x) lo = md + 1; else hi = md; }
      for (const j of [lo - 1, lo]) if (j >= 0 && j < xs.length && Math.abs(x - xs[j]) < 0.06) near[j].add(x);
    }
    return xs.map((c, j) => {
      const L = [...near[j]]; if (!L.length) return c;
      const md = cc => { let d = Infinity; for (const x of L) d = Math.min(d, Math.abs(x - cc)); return d; };
      if (md(c) >= 1e-3) return c;
      for (let k = 1; k <= 24; k++) for (const sg of [1, -1]) { const cc = c + sg * k * 0.0021; if (md(cc) >= 1e-3) return cc; }
      return c + 0.0577;
    });
  }
  // Netz (pos/idx/nrm wie meshFromGrid) an den Ebenen zerschneiden -> je Teil Dreiecke (+ Normalen) und je Ebene die
  // gerichteten Schnittkanten der Trennfläche des Teils DAVOR (Normale +X): Außenkonturen links herum (Fläche in (y, z) > 0).
  function splitMesh(mesh, planes, nrmOn) {
    const pos = mesh.pos, nrm = mesh.nrm, idx = mesh.idx, NP = planes.length + 1, NM = planes.length;
    const V = [], N = [];
    for (let p = 0; p < NP; p++) { V.push(fbuf(idx.length * 3 / NP * 1.1)); N.push(nrmOn ? fbuf(idx.length * 3 / NP * 1.1) : null); }
    const segs = planes.map(() => []);
    let vol = 0;
    for (let t = 0; t < idx.length; t += 3) {
      const a = 3 * idx[t], b = 3 * idx[t + 1], c = 3 * idx[t + 2];
      vol += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
    }
    const flip = vol < 0;   // Umlaufsinn nach innen -> beim Lesen umdrehen, damit alles nach außen zeigt
    const pid = x => { let lo = 0, hi = NM; while (lo < hi) { const md = (lo + hi) >> 1; if (planes[md] < x) lo = md + 1; else hi = md; } return lo; };
    // Schnittpunkt Kante (u, w) mit Ebene X = c, immer vom Ende mit kleinerem X aus -> bitgleich in beiden Nachbardreiecken
    const ept = (u, w, c) => {
      let P = 3 * u, Q = 3 * w; if (pos[Q] < pos[P]) { const s = P; P = Q; Q = s; }
      const t = (c - pos[P]) / (pos[Q] - pos[P]), o = [c, pos[P + 1] + (pos[Q + 1] - pos[P + 1]) * t, pos[P + 2] + (pos[Q + 2] - pos[P + 2]) * t];
      if (nrmOn) { o.push(nrm[P] + (nrm[Q] - nrm[P]) * t, nrm[P + 1] + (nrm[Q + 1] - nrm[P + 1]) * t, nrm[P + 2] + (nrm[Q + 2] - nrm[P + 2]) * t); }
      return o;
    };
    const vtx = u => nrmOn ? [pos[3 * u], pos[3 * u + 1], pos[3 * u + 2], nrm[3 * u], nrm[3 * u + 1], nrm[3 * u + 2]] : [pos[3 * u], pos[3 * u + 1], pos[3 * u + 2]];
    const put = (p, q) => { fpush(V[p], q[0], q[1], q[2]); if (nrmOn) fpush(N[p], q[3], q[4], q[5]); };
    const vs = [0, 0, 0];
    for (let t = 0; t < idx.length; t += 3) {
      const i0 = idx[t], i1 = flip ? idx[t + 2] : idx[t + 1], i2 = flip ? idx[t + 1] : idx[t + 2];
      const a = 3 * i0, b = 3 * i1, c = 3 * i2;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
      if (Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) < 1e-9) continue;   // entartet (wie meshFromGrid)
      const xa = Math.min(pos[a], pos[b], pos[c]), xb = Math.max(pos[a], pos[b], pos[c]), pa = pid(xa), pb = pid(xb);
      if (pa === pb) {
        const B = V[pa];
        fpush(B, pos[a], pos[a + 1], pos[a + 2]); fpush(B, pos[b], pos[b + 1], pos[b + 2]); fpush(B, pos[c], pos[c + 1], pos[c + 2]);
        if (nrmOn) { const NB = N[pa]; fpush(NB, nrm[a], nrm[a + 1], nrm[a + 2]); fpush(NB, nrm[b], nrm[b + 1], nrm[b + 2]); fpush(NB, nrm[c], nrm[c + 1], nrm[c + 2]); }
        continue;
      }
      vs[0] = i0; vs[1] = i1; vs[2] = i2;
      for (let p = pa; p <= pb; p++) {
        const lo = p > 0 ? planes[p - 1] : -Infinity, hi = p < NM ? planes[p] : Infinity, poly = [];
        for (let e = 0; e < 3; e++) {
          const u = vs[e], w = vs[(e + 1) % 3], xu = pos[3 * u], xw = pos[3 * w];
          if (xu > lo && xu < hi) poly.push(vtx(u));
          if (xu < xw) { if (xu < lo && xw > lo) poly.push(ept(u, w, lo)); if (xu < hi && xw > hi) poly.push(ept(u, w, hi)); }
          else { if (xu > hi && xw < hi) poly.push(ept(u, w, hi)); if (xu > lo && xw < lo) poly.push(ept(u, w, lo)); }
        }
        for (let k = 1; k + 1 < poly.length; k++) { put(p, poly[0]); put(p, poly[k]); put(p, poly[k + 1]); }
      }
      // Trennfläche des Teils davor (Normale +X) läuft gegen die Polygonkante Austritt -> Eintritt: Eintritt -> Austritt
      for (let j = pa; j < pb; j++) {
        const cp = planes[j]; let en = null, ex = null;
        for (let e = 0; e < 3; e++) {
          const u = vs[e], w = vs[(e + 1) % 3], xu = pos[3 * u], xw = pos[3 * w];
          if (xu < cp && xw > cp) ex = ept(u, w, cp); else if (xu > cp && xw < cp) en = ept(u, w, cp);
        }
        if (en && ex) segs[j].push([en[1], en[2], ex[1], ex[2]]);
      }
    }
    return { V, N, segs, flip };
  }
  // Gerichtete Schnittkanten zu geschlossenen Konturen verketten (Punkte bitgleich -> exakter Schlüssel)
  function chainLoops(segs, warn, label) {
    const K = (y, z) => y + '|' + z, from = new Map();
    segs.forEach((s, i) => { const k = K(s[0], s[1]), l = from.get(k); if (l) l.push(i); else from.set(k, [i]); });
    const used = new Uint8Array(segs.length), loops = [], open = [];
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue; used[i] = 1;
      const s0 = segs[i], k0 = K(s0[0], s0[1]), Lp = [[s0[0], s0[1]]]; let cur = s0, guard = 0;
      for (;;) {
        const ke = K(cur[2], cur[3]);
        if (ke === k0) { loops.push(Lp); break; }
        Lp.push([cur[2], cur[3]]);
        const cand = from.get(ke); let nx = -1;
        if (cand) for (const q of cand) if (!used[q]) { nx = q; break; }
        if (nx < 0 || ++guard > segs.length) { open.push(Lp); break; }
        used[nx] = 1; cur = segs[nx];
      }
    }
    if (open.length) {   // offenes Netz: Enden zum nächsten Anfang verbinden, Rest gerade schließen
      let gapMax = 0;
      while (open.length) {
        const A = open.pop(); let changed = true;
        while (changed) {
          changed = false; const e = A[A.length - 1];
          let bi = -1, bd = Infinity; open.forEach((B, k) => { const d = Math.hypot(B[0][0] - e[0], B[0][1] - e[1]); if (d < bd) { bd = d; bi = k; } });
          const dSelf = Math.hypot(A[0][0] - e[0], A[0][1] - e[1]);
          if (bi >= 0 && bd < dSelf) { gapMax = Math.max(gapMax, bd); A.push(...open.splice(bi, 1)[0]); changed = true; }
        }
        gapMax = Math.max(gapMax, Math.hypot(A[0][0] - A[A.length - 1][0], A[0][1] - A[A.length - 1][1]));
        if (A.length >= 3) loops.push(A);
      }
      if (gapMax > 1e-6) warn.push(label + ': ' + T('Rumpfnetz an der Trennstelle nicht geschlossen — Lücke bis') + ' ' + gapMax.toFixed(3) + ' mm ' + T('gerade geschlossen.'));
    }
    return loops.map(P => { let A = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; A += p[0] * q[1] - q[0] * p[1]; } return { P, A: A / 2 }; });
  }
  function inPoly(P, y, z) { let ins = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][0] > y) !== (P[j][0] > y) && z < (P[j][1] - P[i][1]) * (y - P[i][0]) / (P[j][0] - P[i][0]) + P[i][1]) ins = !ins; return ins; }
  // earcut lässt Punkte auf geraden Randstücken aus und führt Brückenkanten über Lochecken -> T-Stöße. Jede Dreieckskante,
  // auf der ein anderer Punkt liegt, wird über diese Punkte geführt (Fächer vom dritten Eckpunkt). Rasterzellen für das Suchen.
  function fixT(V, tris) {
    const n = V.length; if (n < 4 || !tris.length) return tris;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of V) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    const h = Math.max(Math.max(x1 - x0, y1 - y0) / Math.sqrt(n) * 1.5, 1e-6), nx = Math.floor((x1 - x0) / h) + 1, ny = Math.floor((y1 - y0) / h) + 1;
    const cell = new Map(), ck = (i, j) => i + nx * j;
    V.forEach((p, i) => { const k = ck(Math.floor((p[0] - x0) / h), Math.floor((p[1] - y0) / h)), l = cell.get(k); if (l) l.push(i); else cell.set(k, [i]); });
    const between = (a, b) => {
      const A = V[a], B = V[b], ex = B[0] - A[0], ey = B[1] - A[1], L2 = ex * ex + ey * ey; if (L2 < 1e-18) return null;
      const L = Math.sqrt(L2), mid = [];
      const test = i => {
        if (i === a || i === b) return; const P = V[i], t = ((P[0] - A[0]) * ex + (P[1] - A[1]) * ey) / L2;
        if (t <= 1e-9 || t >= 1 - 1e-9 || Math.abs((P[0] - A[0]) * ey - (P[1] - A[1]) * ex) / L > 1e-7) return;
        if (Math.abs(P[0] - A[0]) + Math.abs(P[1] - A[1]) < 1e-12 || Math.abs(P[0] - B[0]) + Math.abs(P[1] - B[1]) < 1e-12) return;
        if (!mid.some(q => Math.abs(q[1] - t) < 1e-12)) mid.push([i, t]);
      };
      const i0 = Math.floor((Math.min(A[0], B[0]) - x0) / h), i1 = Math.floor((Math.max(A[0], B[0]) - x0) / h), j0 = Math.floor((Math.min(A[1], B[1]) - y0) / h), j1 = Math.floor((Math.max(A[1], B[1]) - y0) / h);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > n) { for (let i = 0; i < n; i++) test(i); }
      else for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const l = cell.get(ck(i, j)); if (l) for (const q of l) test(q); }
      return mid.length ? mid.sort((p, q) => p[1] - q[1]).map(q => q[0]) : null;
    };
    const todo = tris.slice(), done = []; let guard = 0;
    while (todo.length && guard++ < 400000) {
      const t = todo.pop(); let split = false;
      for (let e = 0; e < 3 && !split; e++) {
        const a = t[e], b = t[(e + 1) % 3], c2 = t[(e + 2) % 3], mid = between(a, b); if (!mid) continue;
        const ch = [a].concat(mid, [b]); for (let k = 0; k + 1 < ch.length; k++) todo.push([ch[k], ch[k + 1], c2]);
        split = true;
      }
      if (!split) done.push(t);
    }
    return done.concat(todo);
  }
  const polyArea = P => { let A = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; A += p[0] * q[1] - q[0] * p[1]; } return A / 2; };
  // Dreieck p, q, r (je [x, y, z]) mit Normale ungefähr n ablegen
  function triOut(out, p, q, r, n) {
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], wx = r[0] - p[0], wy = r[1] - p[1], wz = r[2] - p[2];
    const cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx, s = cx * n[0] + cy * n[1] + cz * n[2] >= 0;
    const B = out.V; if (s) { fpush(B, p[0], p[1], p[2]); fpush(B, q[0], q[1], q[2]); fpush(B, r[0], r[1], r[2]); } else { fpush(B, p[0], p[1], p[2]); fpush(B, r[0], r[1], r[2]); fpush(B, q[0], q[1], q[2]); }
    if (out.N) { const L = Math.hypot(cx, cy, cz) || 1, k = s ? 1 / L : -1 / L; for (let i = 0; i < 3; i++) fpush(out.N, cx * k, cy * k, cz * k); }
  }
  // Trennfläche bei X = x: Konturen (Umlauf der Fläche des Teils davor) + Rohrlöcher -> Dreiecke mit Normale (nx, 0, 0)
  function capFace(loops, holes, x, nx, out, warn, label) {
    const outers = loops.filter(L => L.A > 0).sort((p, q) => p.A - q.A), groups = outers.map(L => ({ L, holes: [] }));
    for (const L of loops) {
      if (L.A >= 0) continue;
      const g = groups.find(G => inPoly(G.L.P, L.P[0][0], L.P[0][1]));
      if (g) g.holes.push(L.P); else warn.push(label + ': ' + T('Innenkontur ohne Außenkontur — ausgelassen.'));
    }
    for (const h of holes) { const g = groups.find(G => inPoly(G.L.P, h.cy, h.cz)); if (g) g.holes.push(h.O); }
    let area = 0;
    for (const G of groups) {
      const rings = [G.L.P].concat(G.holes).map(R => R.map(p => ({ x: p[0], y: p[1] })));
      const res = App.earcut(rings); if (!res || !res.tris) continue;
      const tris = fixT(res.V, res.tris);
      let want = Math.abs(G.L.A), got = 0; for (const H of G.holes) want -= Math.abs(polyArea(H));
      for (const t of tris) {
        const p = res.V[t[0]], q = res.V[t[1]], r = res.V[t[2]];
        const a2 = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); got += Math.abs(a2) / 2;
        if (Math.abs(a2) < 1e-14) continue;
        triOut(out, [x, p[0], p[1]], [x, q[0], q[1]], [x, r[0], r[1]], [nx, 0, 0]);
      }
      area += want;
      if (Math.abs(got - want) > Math.max(0.01, want * 1e-4)) warn.push(label + ': ' + T('Trennfläche nicht sauber vernetzt — STL prüfen.'));
    }
    return area;
  }
  // Kanalwand (Normalen zur Rohrachse = aus dem Körper heraus) + Böden geschlossener Enden
  function tubeOut(out, sh, xa, xb, openA, openB) {
    const O = sh.O, n = O.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, A = [xa, O[i][0], O[i][1]], B = [xa, O[j][0], O[j][1]], C = [xb, O[j][0], O[j][1]], D = [xb, O[i][0], O[i][1]];
      const nn = [0, sh.cy - (O[i][0] + O[j][0]) / 2, sh.cz - (O[i][1] + O[j][1]) / 2];
      triOut(out, A, B, C, nn); triOut(out, A, C, D, nn);
    }
    if (!openA) for (let i = 1; i + 1 < n; i++) triOut(out, [xa, O[0][0], O[0][1]], [xa, O[i][0], O[i][1]], [xa, O[i + 1][0], O[i + 1][1]], [1, 0, 0]);
    if (!openB) for (let i = 1; i + 1 < n; i++) triOut(out, [xb, O[0][0], O[0][1]], [xb, O[i][0], O[i][1]], [xb, O[i + 1][0], O[i + 1][1]], [-1, 0, 0]);
  }
  let partC = { m: null, key: '', r: null };
  function buildParts(nrmOn) {
    const H0 = HOST(); if (!H0 || !H0.mesh) return null;
    const m = H0.mesh(); if (!m || !m.mesh || !m.mesh.idx || !m.mesh.pos) return null;
    const Hs = HOST(), g = geo(Hs); if (!g || g.err) return null;
    const c = g.c, key = JSON.stringify([c.cuts, c.tubes, c.play, c.wall]);
    if (partC.m === m && partC.key === key && partC.r && (partC.r.nrm || !nrmOn)) return partC.r;
    const mesh = m.mesh, warn = [], planesN = g.cuts.map(q => q.x), planes = nudgePlanes(mesh.pos, planesN);
    const toPl = x => { for (let j = 0; j < planesN.length; j++) if (Math.abs(x - planesN[j]) < 1e-9) return planes[j]; return x; };
    // Rohrkanäle mit verschobenen Ebenen
    const tub = g.inst.filter(it => it.st === 'ok' || it.st === 'short').map(it => ({ it, sh: it.sh, a: toPl(it.a), b: toPl(it.b), cy: it.sh.cy, cz: it.sh.cz, O: it.sh.O, ok: true }));
    const sp = splitMesh(mesh, planes, nrmOn);
    const loops = planes.map((x, j) => chainLoops(sp.segs[j], warn, T('Trennstelle') + ' ' + (j + 1)));
    // Umlaufsinn absichern (Summe der Flächen > 0)
    for (const L of loops) { const s = L.reduce((a, q) => a + q.A, 0); if (s < 0) for (const q of L) { q.P.reverse(); q.A = -q.A; } }
    // Rohrlöcher gegen die echte Schnittkontur prüfen; passt ein Loch nicht, fällt das ganze Rohr weg (sonst offenes Netz)
    planes.forEach((x, j) => {
      const L = loops[j]; if (!L.length) return;
      const nPts = L.reduce((a, q) => a + q.P.length, 0), Y = new Float64Array(nPts), Z = new Float64Array(nPts);
      for (const tb of tub) {
        if (!tb.ok || !(tb.a <= x + 1e-9 && tb.b >= x - 1e-9)) continue;
        let ins = false, clr = Infinity;
        for (const q of L) {
          const n = q.P.length; for (let i = 0; i < n; i++) { Y[i] = q.P[i][0]; Z[i] = q.P[i][1]; }
          if (inRing(Y, Z, n, tb.cy, tb.cz)) ins = !ins;
          clr = Math.min(clr, clearance(Y, Z, n, tb.sh, true));
        }
        if (!ins || clr < 0.05) { tb.ok = false; warn.push(tb.it.tb.label + ': ' + T('Kanal liegt an Trennstelle') + ' ' + (j + 1) + ' ' + T('nicht sauber im Querschnitt — Rohr nicht ausgegeben.')); }
      }
    });
    const live = tub.filter(q => q.ok), parts = [];
    const bmn = [Infinity, Infinity, Infinity], bmx = [-Infinity, -Infinity, -Infinity];
    { const P = mesh.pos; for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { if (P[i + k] < bmn[k]) bmn[k] = P[i + k]; if (P[i + k] > bmx[k]) bmx[k] = P[i + k]; } }
    for (let p = 0; p <= planes.length; p++) {
      const out = { V: sp.V[p], N: sp.N[p] }, lo = p > 0 ? planes[p - 1] : -Infinity, hi = p < planes.length ? planes[p] : Infinity;
      let areaA = 0, areaB = 0;
      if (p > 0) areaA = capFace(loops[p - 1], live.filter(q => q.a <= lo + 1e-9 && q.b > lo + 1e-9), lo, -1, out, warn, T('Teil') + ' ' + (p + 1));
      if (p < planes.length) areaB = capFace(loops[p], live.filter(q => q.a < hi - 1e-9 && q.b >= hi - 1e-9), hi, 1, out, warn, T('Teil') + ' ' + (p + 1));
      for (const q of live) {
        const ca = Math.max(q.a, lo), cb = Math.min(q.b, hi); if (!(cb - ca > 0.05)) continue;
        tubeOut(out, q.sh, ca, cb, ca === lo, cb === hi);
      }
      const v = fdone(out.V), nn = out.N ? fdone(out.N) : null;
      parts.push({ k: p, xa: p > 0 ? lo : bmn[0], xb: p < planes.length ? hi : bmx[0], v, n: nn, ntri: v.length / 9, areaA, areaB });
    }
    const r = { m, parts, warn, nrm: !!nrmOn, bmn, bmx, tubes: live.length };
    partC = { m, key, r }; return r;
  }
  // Offene Kanten (jede Kante muss je Richtung gleich oft vorkommen), Punkte auf 1 µm gerundet
  function openEdges(v) {
    const mp = new Map(), key = i => Math.round(v[i] * 1000) + '_' + Math.round(v[i + 1] * 1000) + '_' + Math.round(v[i + 2] * 1000);
    for (let i = 0; i < v.length; i += 9) {
      const k = [key(i), key(i + 3), key(i + 6)];
      if (k[0] === k[1] || k[1] === k[2] || k[0] === k[2]) continue;
      for (let e = 0; e < 3; e++) { const ab = k[e] + '>' + k[(e + 1) % 3]; mp.set(ab, (mp.get(ab) || 0) + 1); }
    }
    let bad = 0; for (const [e, n] of mp) { const p = e.split('>'); if ((mp.get(p[1] + '>' + p[0]) || 0) !== n) bad++; }
    return bad;
  }
  function volumeOf(v) { let s = 0; for (let i = 0; i < v.length; i += 9) s += v[i] * (v[i + 4] * v[i + 8] - v[i + 5] * v[i + 7]) - v[i + 1] * (v[i + 3] * v[i + 8] - v[i + 5] * v[i + 6]) + v[i + 2] * (v[i + 3] * v[i + 7] - v[i + 4] * v[i + 6]); return s / 6; }

  // Explosionsdarstellung im 3D: Teile längs X auseinandergezogen, je Teil eigene Farbe (Tag 8 über mesh.col, mesh.shell)
  let dispC = { r: null, gap: null, list: null };
  function explodeMeshes() {
    const c = cfg(); if (!c || !c.on || !c.expl) return null;
    let r = null; try { r = buildParts(true); } catch (e) { console.warn('Rumpf/3D-Druck:', e); return null; }
    if (!r || !r.parts.length || !r.nrm) return null;
    if (r.parts.some(p => p.ntri > SHOW_MAX)) return null;
    const gap = Math.max(0, fin(c.gap, 40));
    if (dispC.r === r && dispC.gap === gap) return dispC.list;
    const n = r.parts.length, list = r.parts.map((p, k) => {
      const off = (k - (n - 1) / 2) * gap, v = p.v, nv = v.length / 3, pos = new Float32Array(v.length);
      for (let i = 0; i < v.length; i += 3) { pos[i] = v[i] + off; pos[i + 1] = v[i + 1]; pos[i + 2] = v[i + 2]; }
      const idx = new Uint32Array(nv); for (let i = 0; i < nv; i++) idx[i] = i;
      return { v: pos, pos, nrm: p.n, tag: new Float32Array(nv).fill(8), kv: new Float32Array(nv), cv: new Float32Array(nv), idx, lines: new Uint32Array(0), ft: new Uint8Array(nv / 3), ntri: nv / 3, col: PART_COL[k % PART_COL.length], shell: true, prnPart: k, off };
    });
    dispC = { r, gap, list }; return list;
  }

  // ---------- Zeichnen 2D ----------
  function hexRGB(h) { const m = /^#([0-9a-f]{6})$/i.exec(h || ''); return m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)] : [150, 160, 180]; }
  const rgba = (c, a) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  const good = it => it.st === 'ok' || it.st === 'short';
  function label(ctx, txt, x, y, colr) {
    ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const w = ctx.measureText(txt).width;
    ctx.fillStyle = 'rgba(15,18,22,.72)'; ctx.fillRect(x - w / 2 - 3, y - 10, w + 6, 13);
    ctx.fillStyle = colr || 'rgba(230,236,245,.95)'; ctx.fillText(txt, x, y);
  }
  function draw2d(kind, ctx, P) {
    const Hs = HOST(), g = geo(Hs); if (!g || g.err || (kind !== 'side' && kind !== 'top')) return;
    const m = Hs.model, side = kind === 'side';
    ctx.save(); ctx.setLineDash([]);
    // Rohre: Band über die Lochbreite, gewünschter Bereich gestrichelt, nicht passender Teil rot
    const band = (xa, xb, v0, v1, fill, stroke, dash) => {
      if (!(xb > xa)) return;
      const a = P(xa, v1), b = P(xb, v0);
      ctx.beginPath(); ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.3; if (dash) ctx.setLineDash(dash); ctx.stroke(); ctx.setLineDash([]); }
    };
    for (const tb of g.tubes) for (const it of tb.inst) {
      if (side && it.mir) continue;
      const sh = it.sh, v0 = side ? sh.y0 : sh.z0, v1 = side ? sh.y1 : sh.z1, cc = hexRGB(tb.col);
      const lo = Math.max(it.ra, g.X0), hi = Math.min(it.rb, g.X1);
      band(lo, hi, v0, v1, null, rgba(cc, 0.6), [5, 3]);
      if (good(it)) {
        band(it.a, it.b, v0, v1, rgba(cc, 0.35), rgba(cc, 0.95));
        band(lo, Math.min(hi, it.a), v0, v1, 'rgba(255,70,60,.28)', '#ff4d4d');
        band(Math.max(lo, it.b), hi, v0, v1, 'rgba(255,70,60,.28)', '#ff4d4d');
      } else band(lo, hi, v0, v1, 'rgba(255,70,60,.28)', '#ff4d4d');
      const cv = side ? sh.cy : sh.cz, a = P(lo, cv), b = P(hi, cv);
      ctx.strokeStyle = rgba(cc, 0.8); ctx.lineWidth = 1; ctx.setLineDash([10, 3, 2, 3]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
      if (!it.mir) { const q = P((lo + hi) / 2, v1); label(ctx, tb.label + ' · ' + shapeName(tb.t), q.x, q.y - 5, good(it) ? tb.col : '#ff7b7b'); }
    }
    // Trennstellen + Teile
    let top = -Infinity;
    for (const p of g.parts) top = Math.max(top, side ? p.y1 : p.zM);
    g.cuts.forEach((q, j) => {
      const S = ringAt(m, q.x); if (!S) return;
      const e0 = side ? S.y0 - 4 : -S.zM - 4, e1 = side ? S.y1 + 4 : S.zM + 4, a = P(q.x, e0), b = P(q.x, e1);
      ctx.strokeStyle = CUT_COL; ctx.lineWidth = 1.8; ctx.setLineDash([7, 3]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
      label(ctx, '✂ ' + (j + 1) + ' · ' + (q.x - g.x0).toFixed(0), b.x, b.y - 12, CUT_COL);
    });
    if (isFinite(top)) for (const p of g.parts) {
      const s = P((p.xa + p.xb) / 2, top + 6);
      label(ctx, T('Teil') + ' ' + (p.k + 1) + ': ' + p.len.toFixed(0) + ' mm', s.x, s.y - 18, p.fits ? 'rgba(230,236,245,.95)' : '#ffb020');
    }
    ctx.restore();
  }
  // Schnitt (Spant-/Schnittansicht): Rohrlöcher und Mindestwand; pl = { n, d, U, W }, Bild über P(u, v)
  function drawSection(ctx, pl, P, x) {
    const Hs = HOST(), g = geo(Hs); if (!g || g.err) return;
    const isX = Math.abs(Math.abs(pl.n[0]) - 1) < 1e-9; if (isX) x = pl.d * pl.n[0];
    ctx.save(); ctx.setLineDash([]);
    if (isX) {
      const pr = (y, z) => P(x * pl.U[0] + y * pl.U[1] + z * pl.U[2], x * pl.W[0] + y * pl.W[1] + z * pl.W[2]);
      const path = O => { ctx.beginPath(); O.forEach((q, i) => { const s = pr(q[0], q[1]); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); }); ctx.closePath(); };
      for (const tb of g.tubes) for (const it of tb.inst) {
        if (!(x >= Math.min(it.ra, it.rb) - 1e-6 && x <= Math.max(it.ra, it.rb) + 1e-6)) continue;
        const ok = good(it) && x >= it.a - 1e-6 && x <= it.b + 1e-6, cc = hexRGB(tb.col);
        const W = shapeOf(tb.t, g.c.play, it.sh.cy, it.cz, it.mir, Math.max(0, fin(g.c.wall, 1.2)));
        path(W.O); ctx.strokeStyle = ok ? 'rgba(255,255,255,.45)' : 'rgba(255,90,80,.6)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.stroke(); ctx.setLineDash([]);
        path(it.sh.O); ctx.fillStyle = ok ? rgba(cc, 0.45) : 'rgba(255,70,60,.35)'; ctx.fill(); ctx.strokeStyle = ok ? tb.col : '#ff4d4d'; ctx.lineWidth = 1.6; ctx.stroke();
        const s = pr(it.sh.y1, it.cz); label(ctx, tb.label + (ok ? '' : ' — ' + T('passt hier nicht')), s.x, s.y - 6, ok ? tb.col : '#ff7b7b');
      }
      const q = g.cuts.find(q => Math.abs(q.x - x) < 0.5);
      if (q) { const S = ringAt(Hs.model, x); if (S) { const s = pr(S.y1, 0); label(ctx, '✂ ' + T('Trennstelle') + ' ' + (g.cuts.indexOf(q) + 1), s.x, s.y - 22, CUT_COL); } }
    } else {
      // freie Ebene: Kanalnetze schneiden
      for (const ms of g.meshes) {
        const V = ms.v, n = pl.n, U = pl.U, W = pl.W, segs = [];
        for (let i = 0; i < V.length; i += 9) {
          const d = [0, 3, 6].map(o => n[0] * V[i + o] + n[1] * V[i + o + 1] + n[2] * V[i + o + 2] - pl.d), Q = [];
          for (let e = 0; e < 3; e++) {
            const a = e, b = (e + 1) % 3; if ((d[a] < 0) === (d[b] < 0)) continue;
            const t = d[a] / (d[a] - d[b]), ia = i + a * 3, ib = i + b * 3, X = V[ia] + (V[ib] - V[ia]) * t, Yv = V[ia + 1] + (V[ib + 1] - V[ia + 1]) * t, Zv = V[ia + 2] + (V[ib + 2] - V[ia + 2]) * t;
            Q.push(P(X * U[0] + Yv * U[1] + Zv * U[2], X * W[0] + Yv * W[1] + Zv * W[2]));
          }
          if (Q.length === 2) segs.push(Q);
        }
        if (!segs.length) continue;
        ctx.strokeStyle = ms.st === 'hit' ? '#ff4d4d' : ms.col; ctx.lineWidth = 1.6; ctx.beginPath();
        for (const sg of segs) { ctx.moveTo(sg[0].x, sg[0].y); ctx.lineTo(sg[1].x, sg[1].y); }
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  // 3D: Trennkonturen und Teilnummern über dem WebGL-Bild (scr(x, y, z) -> Bildpunkt)
  function overlay3d(ctx, scr, expl) {
    const Hs = HOST(), g = geo(Hs); if (!g || g.err) return;
    const m = Hs.model;
    ctx.save(); ctx.setLineDash([]);
    if (!expl) {
      ctx.strokeStyle = CUT_COL; ctx.lineWidth = 2;
      for (const q of g.cuts) {
        const S = ringAt(m, q.x); if (!S) continue;
        ctx.beginPath(); for (let i = 0; i <= S.n; i++) { const k = i % S.n, s = scr(q.x, S.Y[k], S.Z[k]); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); } ctx.stroke();
      }
    }
    const n = g.parts.length, gap = expl ? Math.max(0, fin(g.c.gap, 40)) : 0;
    for (const p of g.parts) {
      const off = expl ? (p.k - (n - 1) / 2) * gap : 0, s = scr((p.xa + p.xb) / 2 + off, isFinite(p.y1) ? p.y1 + 8 : 0, 0);
      label(ctx, String(p.k + 1), s.x, s.y, p.fits ? 'rgba(230,236,245,.95)' : '#ffb020');
    }
    ctx.restore();
  }

  // ---------- Griffe (Seiten-/Draufsicht) ----------
  function handles(kind) {
    const Hs = HOST(), g = geo(Hs); if (!g || g.err || (kind !== 'side' && kind !== 'top')) return [];
    const side = kind === 'side', out = [], m = Hs.model;
    for (const q of g.cuts) { const S = ringAt(m, q.x); if (S) out.push({ t: 'drv', k: 'pc' + q.i, u: q.x, v: side ? S.y1 + 4 : S.zM + 4, col: CUT_COL }); }
    for (const tb of g.tubes) {
      const it = tb.inst[0]; if (!it) continue;
      const v = side ? it.sh.cy : it.sh.cz, ra = clamp(it.ra, g.X0, g.X1), rb = clamp(it.rb, g.X0, g.X1);
      out.push({ t: 'drv', k: 'pm' + tb.ti, u: (ra + rb) / 2, v, col: tb.col }, { t: 'drv', k: 'pa' + tb.ti, u: ra, v, col: tb.col }, { t: 'drv', k: 'pb' + tb.ti, u: rb, v, col: tb.col });
    }
    return out;
  }
  // Trennstelle längs X; Rohr: Mitte = ganzes Rohr (Seite: X/Höhe, Draufsicht: X/seitlich; Strg = nur längs), Enden = Anfang/Ende
  function apply(h, u, v, ctrl, kind) {
    const Hs = HOST(), c = cfg(); if (!Hs || !c || !Hs.model) return;
    const x0 = Hs.model.x0, k = String(h.k), i = +k.slice(2);
    if (k.startsWith('pc')) { if (i >= 0 && i < c.cuts.length) c.cuts[i] = r1(u - x0); return; }
    const t = c.tubes[i]; if (!t) return;
    if (k.startsWith('pa')) { if (fin(t.x0, 0) <= fin(t.x1, 0)) t.x0 = r1(u - x0); else t.x1 = r1(u - x0); }
    else if (k.startsWith('pb')) { if (fin(t.x0, 0) <= fin(t.x1, 0)) t.x1 = r1(u - x0); else t.x0 = r1(u - x0); }
    else if (k.startsWith('pm')) {
      const g = geo(Hs), tb = g && g.tubes.find(q => q.ti === i), it = tb && tb.inst[0];
      const ra = it ? clamp(it.ra, g.X0, g.X1) : x0 + fin(t.x0, 0), rb = it ? clamp(it.rb, g.X0, g.X1) : x0 + fin(t.x1, 0), du = u - (ra + rb) / 2;
      t.x0 = r1(fin(t.x0, 0) + du); t.x1 = r1(fin(t.x1, 0) + du);
      if (!ctrl) { if (kind === 'side') t.y = r1(v); else t.z = r1(t.mir ? Math.abs(v) : v); }
    }
  }

  // ---------- Anlegen / Helfer ----------
  function fuseRange(Hs) { const xs = colsOf(Hs.model); return xs ? [xs[0], xs[xs.length - 1]] : [Hs.model.x0, Hs.model.x1]; }
  function evenCuts(Hs, c, n) {
    const [X0, X1] = fuseRange(Hs), x0 = Hs.model.x0; n = clamp(Math.round(n), 1, 60); c.cuts = [];
    for (let k = 1; k < n; k++) c.cuts.push(r1(X0 + (X1 - X0) * k / n - x0));
  }
  // Rohr so lang wie möglich: längster passender Abschnitt über den ganzen Rumpf (bevorzugt der um die bisherige Mitte)
  function maxTube(Hs, c, t) {
    const m = Hs.model, [X0, X1] = fuseRange(Hs), wall = Math.max(0, fin(c.wall, 1.2)), z = fin(t.z, 0);
    const sh = shapeOf(t, c.play, fin(t.y, 0), t.mir ? Math.abs(z) : z, false), sh2 = t.mir && Math.abs(z) > 1e-6 ? shapeOf(t, c.play, fin(t.y, 0), -Math.abs(z), true) : null;
    const pref = m.x0 + (fin(t.x0, 0) + fin(t.x1, 0)) / 2;
    const ew = Math.max(0.5, wall), f = runFit(m, sh, X0 + ew, X1 - ew, wall, pref); if (!f) return false;
    let a = f.a, b = f.b;
    if (sh2) { const f2 = runFit(m, sh2, a, b, wall, (a + b) / 2); if (!f2) return false; a = f2.a; b = f2.b; }
    t.x0 = Math.ceil((a - m.x0) * 10) / 10; t.x1 = Math.floor((b - m.x0) * 10) / 10; return true;
  }
  function centerTube(Hs, t) {
    const m = Hs.model, [X0, X1] = fuseRange(Hs), S = ringAt(m, clamp(m.x0 + (fin(t.x0, 0) + fin(t.x1, 0)) / 2, X0, X1)); if (!S) return;
    t.y = r1((S.y0 + S.y1) / 2); if (!t.mir) t.z = 0;
  }
  function addTube(Hs, c, shape) {
    const m = Hs.model, [X0, X1] = fuseRange(Hs), t = deepFill({ shape }, TUBE_DEF);
    if (shape === 'rect') { t.w = 10; t.h = 10; t.r = 1; }
    const xm = (X0 + X1) / 2; t.x0 = r1(X0 - m.x0); t.x1 = r1(X1 - m.x0);
    const S = ringAt(m, xm); if (S) t.y = r1((S.y0 + S.y1) / 2);
    const prev = c.tubes.length; if (prev) { const p = c.tubes[prev - 1]; t.y = r1(fin(p.y, 0) - (shape === 'rect' ? fin(t.h, 10) : fin(t.d, 8)) - 6); }
    t.x0 = r1(xm - m.x0 - 1); t.x1 = r1(xm - m.x0 + 1);
    c.tubes.push(t);
    if (!maxTube(Hs, c, t)) { t.x0 = r1(X0 - m.x0 + 0.1 * (X1 - X0)); t.x1 = r1(X1 - m.x0 - 0.3 * (X1 - X0)); }
    return t;
  }
  function create(Hs) {
    const c = JSON.parse(JSON.stringify(TOP_DEF));
    App.state.cfg.rproPrint = c;
    if (Hs && Hs.model && !Hs.model.err && colsOf(Hs.model)) {
      const [X0, X1] = fuseRange(Hs); c.n = Math.max(2, Math.ceil((X1 - X0) / (fin(c.bed.z, 220) - 2)));
      evenCuts(Hs, c, c.n); addTube(Hs, c, 'round');
    }
    return c;
  }

  // ---------- STL ----------
  function stlBinary(v) {
    const n = Math.floor(v.length / 9), buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf), hdr = 'AI Foam Cut Rumpf 3D-Druck';
    for (let i = 0; i < 80; i++) dv.setUint8(i, i < hdr.length ? hdr.charCodeAt(i) & 0x7f : 0);
    dv.setUint32(80, n, true); let o = 84;
    for (let i = 0; i < n * 9; i += 9) {
      const ux = v[i + 3] - v[i], uy = v[i + 4] - v[i + 1], uz = v[i + 5] - v[i + 2], wx = v[i + 6] - v[i], wy = v[i + 7] - v[i + 1], wz = v[i + 8] - v[i + 2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const L = Math.hypot(nx, ny, nz) || 1;
      dv.setFloat32(o, nx / L, true); dv.setFloat32(o + 4, ny / L, true); dv.setFloat32(o + 8, nz / L, true); o += 12;
      for (let k = 0; k < 9; k++) { dv.setFloat32(o, v[i + k], true); o += 4; }
      dv.setUint16(o, 0, true); o += 2;
    }
    return buf;
  }
  // Lage im STL: 'stand' = Rumpfachse senkrecht, größere Trennfläche auf dem Druckbett; 'orig' = wie im Rumpf (Achsen wie
  // „Rumpf als STL“, alle Teile in Einbaulage zueinander). Nur Drehungen (Determinante +1) -> Umlaufsinn bleibt.
  function orient(p, r, mode, up) {
    const v = p.v, o = new Float32Array(v.length);
    if (mode === 'orig') {
      const mn = up === 'z' ? [r.bmn[0], -r.bmx[2], r.bmn[1]] : r.bmn;
      for (let i = 0; i < v.length; i += 3) {
        if (up === 'z') { o[i] = v[i] - mn[0]; o[i + 1] = -v[i + 2] - mn[1]; o[i + 2] = v[i + 1] - mn[2]; }
        else { o[i] = v[i] - mn[0]; o[i + 1] = v[i + 1] - mn[1]; o[i + 2] = v[i + 2] - mn[2]; }
      }
      return o;
    }
    const downA = p.areaA >= p.areaB;
    for (let i = 0; i < v.length; i += 3) {
      if (downA) { o[i] = v[i + 1]; o[i + 1] = v[i + 2]; o[i + 2] = v[i] - p.xa; }
      else { o[i] = v[i + 1]; o[i + 1] = -v[i + 2]; o[i + 2] = p.xb - v[i]; }
    }
    const mn = [Infinity, Infinity, Infinity]; for (let i = 0; i < o.length; i += 3) for (let k = 0; k < 3; k++) if (o[i + k] < mn[k]) mn[k] = o[i + k];
    for (let i = 0; i < o.length; i += 3) for (let k = 0; k < 3; k++) o[i + k] -= mn[k];
    return o;
  }
  async function exportParts(which) {
    const Hs0 = HOST(), c = cfg(); if (!Hs0 || !c || !c.on) return;
    if (App.demoSaveBlocked && App.demoSaveBlocked('svStl')) return;
    let r;
    try { r = buildParts(false); } catch (e) { console.error(e); alert(T('Die Druckteile konnten nicht erzeugt werden: ') + T(e && e.message || String(e))); return; }
    if (!r || !r.parts.length) { alert(T('Kein Rumpf.')); return; }
    const Hs = HOST(), g = geo(Hs), base = (Hs && Hs.name ? Hs.name() : 'rumpf') + '_druck', n = r.parts.length, up = Hs && Hs.up ? Hs.up() : 'z';
    const probs = r.warn.slice(), list = [];
    if (g) for (const it of g.inst) if (!good(it)) probs.push(it.tb.label + ': ' + T(it.st === 'closed' ? 'liegt ganz in einem Teil — ohne Kanal ausgegeben.' : it.st === 'clash' ? 'überschneidet sich mit einem anderen Rohr — ohne Kanal ausgegeben.' : 'passt nicht in den Rumpf — ohne Kanal ausgegeben.'));
    r.parts.forEach((p, k) => {
      if (which != null && which !== k) return;
      const oe = p.ntri <= SHOW_MAX ? openEdges(p.v) : -1;
      if (oe > 0) probs.push(T('Teil') + ' ' + (k + 1) + ': ' + oe + ' ' + T('offene Kanten'));
      list.push({ name: base + '_teil' + (k + 1) + '_von' + n + '.stl', v: orient(p, r, c.orient, up) });
    });
    if (probs.length && !confirm(T('Hinweise zum Export:') + '\n\n' + probs.join('\n') + '\n\n' + T('Trotzdem speichern?'))) return;
    if (App.stlSaveMany) await App.stlSaveMany(list, 'svStl', { name: base });
    else if (App.download) list.forEach((it, i) => setTimeout(() => App.download(it.name, stlBinary(it.v), 'model/stl', 'svStl'), 300 * i));
  }

  // ---------- STEP (CAD-Kern) ----------
  // Rohrkanal als exakter Körper von X = xa bis xb (Programmkoordinaten): Zylinder bzw. Quader mit gerundeten Längskanten
  function tubeSolid(OC, t, sh, xa, xb) {
    const oc = OC.oc, L = xb - xa;
    if (!sh.rect) {
      const p = new oc.gp_Pnt(xa, sh.cy, sh.cz), d = new oc.gp_Dir(1, 0, 0), ax = new oc.gp_Ax2(p, d), mk = new oc.BRepPrimAPI_MakeCylinder(ax, sh.w / 2, L), s = mk.Shape();
      mk.delete(); ax.delete(); d.delete(); p.delete(); return s;
    }
    const hw = sh.w / 2, hh = sh.h / 2, r0 = Math.max(0, fin(t.r, 0)), rr = r0 > 0 ? Math.min(Math.min(hw, hh) * 0.999, r0 + (sh.w - Math.max(0.3, fin(t.w, 10))) / 2) : 0;   // Radius wie shapeOf: + halbes Spiel
    let s = OC.box([0, -hh, -hw], [L, hh, hw]);
    if (rr > 0.01) {
      const mk = new oc.BRepFilletAPI_MakeFillet(s, oc.ChFi3d_FilletShape.ChFi3d_Rational), ex = new oc.TopExp_Explorer(s, oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE), done = [];
      for (; ex.More(); ex.Next()) {
        const e = oc.TopoDS.Edge(ex.Current()); if (done.some(q => q.IsSame(e))) continue; done.push(e);
        const c = new oc.BRepAdaptor_Curve(e), a = c.Value(c.FirstParameter()), b = c.Value(c.LastParameter()), along = Math.abs(a.X() - b.X()) > L / 2;
        a.delete(); b.delete(); c.delete(); if (along) mk.Add(rr, e);
      }
      s = mk.Shape(); ex.delete(); mk.delete();
    }
    const th = fin(t.rot, 0) * RAD * (sh.mir ? -1 : 1), c = Math.cos(th), n = Math.sin(th);   // wie toW: y = u·sin + v·cos, z = u·cos − v·sin
    return OC.transform(s, [1, 0, 0, 0, c, n, 0, -n, c], [0, 0, 0], [xa, sh.cy, sh.cz]);
  }
  // Rumpfkörper -> Teile [{ k, shape (Einbaulage, Ausgabeachsen) }]; which = nur dieses Teil
  async function buildStepParts(which) {
    const OC = window.MeshOCC; if (!OC || !OC.available || !OC.available()) throw new Error(T('CAD-Kern (OpenCascade) ist in dieser Ausgabe nicht enthalten.'));
    const H0 = HOST(); if (!H0 || !H0.stepBody || !H0.mesh()) throw new Error(T('Kein Rumpf.'));
    const src = await H0.stepBody(); if (!src) return null;   // Grund steht schon in der Meldung des Rumpf-Exports
    const g = geo(HOST()); if (!g || g.err) throw new Error(g && g.err || T('Kein Rumpf.'));
    const o = src.xform.o, R = src.up ? [1, 0, 0, 0, 0, -1, 0, 1, 0] : null, B = 1e5, warn = [], txts = [];
    const tubes = g.inst.filter(good), NP = g.parts.length;
    for (const p of g.parts) {
      if (which != null && which !== p.k) continue;
      const K = await OC.fresh();   // eigener Kern je Teil: Speicher der Schnitte ist danach wieder frei
      const nm = T('Teil') + ' ' + (p.k + 1), first = p.k === 0, last = p.k === NP - 1;
      if (App.toast) App.toast(T('STEP-Teile werden berechnet …') + ' ' + nm + ' / ' + NP);
      await new Promise(r => setTimeout(r, 20));   // Meldung zeigen lassen
      const body = K.fromText(src.txt);
      let s = NP === 1 ? body : K.common(body, K.box([first ? -B : p.xa + o[0], -B, -B], [last ? B : p.xb + o[0], B, B]));
      for (const it of tubes) {
        const a = Math.max(it.a, p.xa), b = Math.min(it.b, p.xb); if (!(b - a > 0.05)) continue;
        const openA = !first && it.a <= p.xa + 1e-9, openB = !last && it.b >= p.xb - 1e-9;
        const solid = (xa, xb) => K.transform(tubeSolid(K, it.tb.t, it.sh, xa, xb), R, [0, 0, 0], o);
        // Kanal muss ganz im Material liegen (im STEP fehlen z. B. Tragflächenanformungen)
        const core = solid(a, b), v = K.volume(core); let vi = 0; try { vi = K.volume(K.common(core, s)); } catch (e) { vi = 0; }
        if (Math.abs(vi) < Math.abs(v) * 0.995) warn.push(nm + ': ' + it.tb.label + ' ' + T('tritt im STEP seitlich aus dem Material — bitte prüfen.'));
        s = K.cut(s, solid(openA ? a - 1 : a, openB ? b + 1 : b));   // an offenen Enden über die Trennfläche hinaus schneiden
      }
      const nB = K.splitBodies(s).length;
      if (!nB) throw new Error(nm + ': ' + T('leeres Ergebnis im CAD-Kern.'));
      if (!K.valid(s)) warn.push(nm + ': ' + T('CAD-Körper nicht einwandfrei — bitte prüfen.'));
      if (nB > 1) warn.push(nm + ': ' + T('besteht aus mehreren getrennten Körpern') + ' (' + nB + ')');
      txts.push([p, K.writeSTEP([s])]);
    }
    // fertige Teile gemeinsam in einem Kern (Ausrichten, Vorschau, Sammeldatei)
    const K = await OC.fresh(), big = txts.reduce((n, q) => n + q[1].length, 0) > 12e6;   // sehr welliger Netz-Rumpf: gröberes Vorschaunetz
    const parts = txts.map(([p, txt]) => ({ k: p.k, xa: p.xa + o[0], xb: p.xb + o[0], y0: p.y0, zM: p.zM, txt, shape: K.fromText(txt) }));
    const view = sh => { sh.__OC = K; sh.__tess = big ? [0.2, 0.5] : [0.1, 0.2]; return sh; };
    return { OC: K, parts, warn, note: src.note, up: src.up, n: NP, g, o, view };
  }
  // stehend wie orient(): größere Trennfläche unten, kleinste Ecke bei 0
  function standShape(OC, p, up, downA, o) {
    // Ausgabeachsen -> Programm (y = hoch, z = seitlich) -> [y, z, x − xa] bzw. [y, −z, xb − x]
    const Y = up ? [0, 0, 1] : [0, 1, 0], Z = up ? [0, -1, 0] : [0, 0, 1], X = [1, 0, 0], neg = v => v.map(q => -q), dot = v => v[0] * o[0] + v[1] * o[1] + v[2] * o[2];
    return OC.transform(p.shape, Y.concat(downA ? Z : neg(Z), downA ? X : neg(X)), [0, 0, 0], [-(p.y0 + dot(Y)), p.zM - (downA ? 1 : -1) * dot(Z), downA ? -p.xa : p.xb]);
  }
  let stepBusy = false;
  // which: Teilnummer oder null = alle; one: alle Teile als einzelne Körper in einer Datei (Einbaulage)
  async function exportStepParts(which, one) {
    const c = cfg(); if (!HOST() || !c || !c.on || stepBusy) return;
    if (App.demoSaveBlocked && App.demoSaveBlocked('svStl')) return;
    stepBusy = true;
    try {
      if (App.toast) App.toast(T('STEP-Teile werden berechnet …'));
      await new Promise(r => setTimeout(r, 40));
      const r = await buildStepParts(which); if (!r) return;
      const { OC, g } = r, base = HOST().name() + '_druck', probs = r.warn.slice();
      for (const it of g.inst) if (!good(it)) probs.push(it.tb.label + ': ' + T(it.st === 'closed' ? 'liegt ganz in einem Teil — ohne Kanal ausgegeben.' : it.st === 'clash' ? 'überschneidet sich mit einem anderen Rohr — ohne Kanal ausgegeben.' : 'passt nicht in den Rumpf — ohne Kanal ausgegeben.'));
      if (probs.length && !confirm(T('Hinweise zum Export:') + '\n\n' + probs.join('\n') + '\n\n' + T('Trotzdem speichern?'))) return;
      if (one) {
        const txt = OC.writeSTEP(r.parts.map(p => p.shape));
        await App.download(base + '_alle_teile.step', txt, 'application/step', 'svStl', { note: r.note, occ: r.view(OC.fromText(txt)) }); return;
      }
      let stand = null;
      if (c.orient !== 'orig') { const q = buildParts(false); stand = k => { const p = q && q.parts[k]; return !p || p.areaA >= p.areaB; }; }
      const files = r.parts.map(p => { const shape = stand ? standShape(OC, p, r.up, stand(p.k), r.o) : p.shape; return { name: base + '_teil' + (p.k + 1) + '_von' + r.n + '.step', shape: r.view(shape), txt: stand ? OC.writeSTEP([shape]) : p.txt }; });
      if (files.length === 1) { await App.download(files[0].name, files[0].txt, 'application/step', 'svStl', { note: r.note, occ: files[0].shape }); return; }
      // mehrere Dateien: eine gemeinsame Vorschau (Teile auseinandergezogen), dann ein Ordner
      if (App.stepPreview) {
        const gap = Math.max(5, fin(c.gap, 40)), txt = OC.writeSTEP(r.parts.map((p, i) => OC.translate(p.shape, [i * gap, 0, 0])));
        if (!(await App.stepPreview(base + ' (' + files.length + ' ' + T('Teile') + ')', txt, T('Vorschau auseinandergezogen — gespeichert wird je Teil eine Datei.') + ' ' + r.note, r.view(OC.fromText(txt))))) return;
      }
      if (App.FS_SUPPORTED && window.showDirectoryPicker) {
        const dh = App.dirHandles || {}; let root;
        try { root = await window.showDirectoryPicker({ mode: 'readwrite', startIn: dh.svStl || dh.save || 'documents' }); } catch (e) { return; }
        for (const f of files) { const fh = await root.getFileHandle(f.name, { create: true }), w = await fh.createWritable(); await w.write(f.txt); await w.close(); }
        if (App.toast) App.toast(T('Gespeichert: ') + files.length + ' ' + T('Dateien') + '  (' + (root.name || T('Ordner')) + ')');
      } else files.forEach((f, i) => setTimeout(() => App.anchorDownload(f.name, f.txt, 'application/step', 'svStl'), 300 * i));
    } catch (e) { console.error(e); alert(T('STEP-Export fehlgeschlagen:') + ' ' + T(e && e.message || String(e))); }
    finally { stepBusy = false; }
  }

  // ---------- Text ----------
  function tubeLine(it, x0) {
    const tb = it.tb, nm = tb.label + (tb.inst.length > 1 ? (it.mir ? ' (' + T('rechts') + ')' : ' (' + T('links') + ')') : '') + ' · ' + shapeName(tb.t) + ': ';
    const rng = (a, b) => (a - x0).toFixed(0) + '–' + (b - x0).toFixed(0) + ' mm';
    if (it.st === 'none') return '<span style="color:#ff6b6b">✖</span> ' + nm + T('passt im gewünschten Bereich nirgends in den Rumpf (Lage, Größe oder Mindestwand prüfen).');
    if (it.st === 'clash') return '<span style="color:#ff6b6b">✖</span> ' + nm + T('überschneidet sich mit') + ' ' + it.with + ' — ' + T('wird nicht ausgegeben.');
    if (it.st === 'closed') return '<span style="color:#ff6b6b">✖</span> ' + nm + T('liegt ganz in einem Teil (keine Trennstelle im Rohrbereich) — wird nicht ausgegeben.');
    const pp = it.parts.length ? (it.parts.length > 1 ? T('durch Teile') + ' ' + it.parts[0] + '–' + it.parts[it.parts.length - 1] : T('in Teil') + ' ' + it.parts[0]) : '';
    const w = isFinite(it.clr) ? (it.clr > 8 ? ' · ' + T('Restwand über 8 mm') : ' · ' + T('Restwand ab') + ' ' + it.clr.toFixed(1) + ' mm') : '';
    const icon = it.st === 'ok' ? '<span style="color:#7cdb8a">✔</span>' : '<span style="color:#ffb020">⚠</span>';
    return icon + ' ' + nm + rng(it.a, it.b) + ' ' + T('ab Rumpfspitze') + ' (' + (it.b - it.a).toFixed(0) + ' mm), ' + pp + w + (it.st === 'short' ? ' · ' + T('gekürzt (gewünscht') + ' ' + rng(it.ra, it.rb) + ')' : '');
  }
  function statusHtml() {
    const Hs = HOST(), g = geo(Hs); if (!g) return '';
    if (g.err) return '⚠ ' + g.err;
    const L = [], c = g.c, bed = c.bed;
    L.push('<b>' + g.parts.length + ' ' + T(g.parts.length === 1 ? 'Teil' : 'Teile') + '</b> (' + T('Länge × Höhe × Breite') + ')');
    for (const p of g.parts) L.push((p.fits ? '<span style="color:#7cdb8a">✔</span>' : '<span style="color:#ffb020">⚠</span>') + ' ' + T('Teil') + ' ' + (p.k + 1) + ': ' + (p.xa - g.x0).toFixed(0) + '–' + (p.xb - g.x0).toFixed(0) + ' mm · ' + p.len.toFixed(0) + ' × ' + p.h.toFixed(0) + ' × ' + p.w.toFixed(0) + ' mm' + (p.fits ? '' : ' · ' + T('größer als der Druckraum') + ' ' + fin(bed.x, 0) + ' × ' + fin(bed.y, 0) + ' × ' + fin(bed.z, 0)));
    if (g.inst.length) { L.push('<b>' + T('Rohre') + '</b>'); for (const it of g.inst) L.push(tubeLine(it, g.x0)); }
    for (const w of g.warn) L.push('⚠ ' + w);
    const r = partC.r && partC.m === Hs.model ? partC.r : null;
    if (r && r.warn.length) for (const w of r.warn) L.push('⚠ ' + w);
    return L.join('<br>');
  }
  function info() {
    const g = geo(); if (!g || g.err) return '';
    const bad = g.inst.filter(it => !good(it)).map(it => it.tb.label), short = g.inst.filter(it => it.st === 'short').map(it => it.tb.label), big = g.parts.filter(p => !p.fits).length;
    let s = T('3D-Druck') + ': ' + g.parts.length + ' ' + T(g.parts.length === 1 ? 'Teil' : 'Teile') + (g.inst.length ? ' · ' + g.inst.filter(good).length + ' / ' + g.inst.length + ' ' + T('Rohrkanäle') : '');
    if (bad.length) s += ' · <span style="color:#ff7b7b">' + T('ohne Kanal') + ': ' + [...new Set(bad)].join(', ') + '</span>';
    if (short.length) s += ' · <span style="color:#ffc04a">' + T('gekürzt') + ': ' + [...new Set(short)].join(', ') + '</span>';
    if (big) s += ' · <span style="color:#ffc04a">' + big + ' ' + T('zu groß für den Druckraum') + '</span>';
    return s;
  }
  const wantXray = () => { const c = cfg(); return !!(c && c.on && c.xray !== false && !c.expl && c.tubes.length); };

  // ---------- Seitenleiste ----------
  const ui = { body: null, live: [] };
  function rowEl(body, lbl) { const row = document.createElement('div'); row.className = 'row'; const l = document.createElement('label'); l.textContent = T(lbl); row.appendChild(l); body.appendChild(row); return row; }
  function chk(body, lbl, get, set, h) { if (h) App.hint(body, h); const row = rowEl(body, lbl), i = document.createElement('input'); i.type = 'checkbox'; i.checked = !!get(); i.onchange = () => set(i.checked); row.appendChild(i); return i; }
  function sel(body, lbl, opts, get, set, h) {
    if (h) App.hint(body, h);
    const row = rowEl(body, lbl), s = document.createElement('select');
    opts.forEach(o => { const e = document.createElement('option'); e.value = o[0]; e.textContent = T(o[1]); s.appendChild(e); });
    s.value = get(); s.onchange = () => set(s.value); row.appendChild(s); return s;
  }
  function nr(body, lbl, obj, key, opt) {
    opt = opt || {};
    const f = App.numRowEnter || App.numRow;
    return f(body, lbl, () => obj[key], v => {
      if (!isFinite(v)) return;
      if (opt.min != null) v = Math.max(opt.min, v); if (opt.max != null) v = Math.min(opt.max, v);
      obj[key] = opt.int ? Math.round(v) : v; if (opt.after) opt.after(); changed(opt.rebuild);
    }, Object.assign({ norender: true, step: 1 }, opt));
  }
  function bar(body) { const d = document.createElement('div'); d.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin:4px 0'; body.appendChild(d); return d; }
  function btn(b, txt, fn, title) { const e = App.mkMini(T(txt), fn); if (title) e.title = T(title); b.appendChild(e); return e; }
  function changed(full) {
    const Hs = HOST();
    if (full) fill();
    if (Hs) { Hs.draw(); Hs.commit(); }
    if (!full) for (const f of ui.live) f();
  }
  function sidebar() {
    const g = App.grp('3D-Druck: Teilen & Rohre', false, 'rpro', { key: 'rproPrnGrp' });
    ui.body = g.body; fill(); return g.g;
  }
  function refreshSidebar() { if (ui.body && ui.body.isConnected) fill(); }
  function fill() {
    const body = ui.body; if (!body) return;
    body.innerHTML = ''; ui.live = [];
    const Hs = HOST(), c = cfg();
    chk(body, 'Rumpf für den 3D-Druck teilen', () => !!(c && c.on), v => { if (v && !c) create(Hs); else if (c) c.on = v; changed(true); },
      'Teilt den Rumpf an Trennstellen senkrecht zur Rumpfachse in Teile für den 3D-Druck (je Teil ein geschlossener Körper als STL — Wände und Füllung macht der Slicer). Dazu Kanäle für runde und rechteckige Rohre (z. B. Kohlerohre): sie laufen immer parallel zur Rumpfachse, also senkrecht durch jede Trennfläche — so lassen sich die Teile auf die Rohre auffädeln und ausrichten. Gezeigt in Seiten-, Draufsicht, Spant-, Schnittansicht und 3D.');
    if (!c || !c.on) return;
    c.cuts.sort((a, b) => fin(a, 0) - fin(b, 0));
    const st = document.createElement('div'); st.className = 'hint'; st.id = 'rproPrnStat'; st.style.cssText = 'white-space:normal;line-height:1.5;opacity:1'; body.appendChild(st);
    const upd = () => { st.innerHTML = statusHtml(); }; upd(); ui.live.push(upd);
    const vb = bar(body);
    btn(vb, 'Seitenansicht', () => Hs && Hs.view('side')); btn(vb, 'Draufsicht', () => Hs && Hs.view('top')); btn(vb, '3D', () => Hs && Hs.view('3d'));

    // --- Trennstellen ---
    App.subhead(body, 'Trennstellen (senkrecht zur Rumpfachse)');
    App.hint(body, 'Lage = Abstand von der Rumpfspitze. In Seiten- und Draufsicht am magentafarbenen Griff verschiebbar.');
    c.cuts.forEach((s, i) => {
      const inp = nr(body, T('Trennstelle') + ' ' + (i + 1) + ' (' + T('mm ab Rumpfspitze') + ')', c.cuts, i, { step: 5, rebuild: true });
      const x = App.mkMini('✕', () => { c.cuts.splice(i, 1); changed(true); }); x.title = T('Trennstelle entfernen');
      if (inp && inp.parentNode) inp.parentNode.appendChild(x);
    });
    const cb = bar(body);
    btn(cb, '+ Trennstelle', () => {
      const g = geo(Hs); if (!g || !g.parts.length) return;
      const p = g.parts.reduce((a, q) => (q.len > a.len ? q : a), g.parts[0]); c.cuts.push(r1((p.xa + p.xb) / 2 - g.x0)); changed(true);
    }, 'Neue Trennstelle in der Mitte des längsten Teils.');
    if (c.cuts.length) btn(cb, 'alle entfernen', () => { c.cuts = []; changed(true); });
    nr(body, 'Anzahl Teile', c, 'n', { int: true, min: 1, max: 60 });
    const eb = bar(body);
    btn(eb, 'gleichmäßig teilen', () => { if (Hs && Hs.model) { evenCuts(Hs, c, c.n); changed(true); } }, 'Ersetzt alle Trennstellen: Rumpf in „Anzahl Teile“ gleich lange Teile.');
    btn(eb, 'nach Druckhöhe teilen', () => {
      if (!Hs || !Hs.model) return; const [X0, X1] = fuseRange(Hs);
      c.n = Math.max(1, Math.ceil((X1 - X0) / Math.max(10, fin(c.bed.z, 220) - 2))); evenCuts(Hs, c, c.n); changed(true);
    }, 'So wenige gleich lange Teile wie möglich, die stehend (Rumpfachse senkrecht) in die Druckhöhe passen.');
    App.subhead(body, 'Druckraum');
    nr(body, 'Druckbett X (mm)', c.bed, 'x', { step: 5, min: 10 });
    nr(body, 'Druckbett Y (mm)', c.bed, 'y', { step: 5, min: 10 });
    nr(body, 'Druckhöhe Z (mm)', c.bed, 'z', { step: 5, min: 10, hint: 'Prüfmaß für die stehende Lage (Rumpfachse senkrecht): Teillänge ≤ Druckhöhe, Querschnitt passt aufs Druckbett. Zu große Teile sind orange markiert.' });

    // --- Rohre ---
    App.subhead(body, 'Rohre zum Auffädeln');
    App.hint(body, 'Rohre laufen immer parallel zur Rumpfachse — also senkrecht durch jede Trennfläche. Der Kanal (Rohrmaß + Spiel) ist an jeder Trennfläche offen, am Rohrende im Teil ein Sackloch. Wo die Mindestwand zur Außenhaut nicht reicht, wird der Kanal auf den längsten passenden Abschnitt gekürzt (rot = gewünscht, passt aber nicht). In Seiten-/Draufsicht: mittlerer Griff verschiebt das Rohr (Strg = nur längs), die Endgriffe setzen Anfang und Ende.');
    nr(body, 'Spiel (mm, auf Ø bzw. Breite/Höhe)', c, 'play', { step: 0.05, min: 0, max: 5 });
    nr(body, 'Mindestwand zur Außenhaut (mm)', c, 'wall', { step: 0.1, min: 0, hint: 'Material zwischen Kanal und Außenhaut — etwa 2–3 Druckbahnen.' });
    const g = geo(Hs);
    c.tubes.forEach((t, i) => {
      const tb = g && g.tubes.find(q => q.ti === i);
      const card = document.createElement('div'); card.style.cssText = 'border:1px solid var(--line,#445);border-radius:6px;padding:4px 6px;margin:4px 0;display:grid;gap:2px'; body.appendChild(card);
      const hd = document.createElement('div'); hd.style.cssText = 'display:flex;gap:4px;align-items:center'; card.appendChild(hd);
      const sw = document.createElement('span'); sw.style.cssText = 'width:10px;height:10px;border-radius:2px;flex:none;background:' + TUBE_COL[i % TUBE_COL.length]; hd.appendChild(sw);
      const nm = document.createElement('input'); nm.type = 'text'; nm.value = t.name || ''; nm.placeholder = T('Rohr') + ' ' + (i + 1); nm.style.cssText = 'flex:1;min-width:0';
      nm.oninput = () => { t.name = nm.value; changed(); }; hd.appendChild(nm);
      btn(hd, '⧉', () => { const o = JSON.parse(JSON.stringify(t)); o.name = ''; o.y = r1(fin(t.y, 0) - (t.shape === 'rect' ? fin(t.h, 10) : fin(t.d, 8)) - 6); c.tubes.splice(i + 1, 0, o); changed(true); }, 'Kopie darunter anlegen');
      btn(hd, '✕', () => { c.tubes.splice(i, 1); changed(true); }, 'Entfernen');
      if (tb) { const sl = document.createElement('div'); sl.className = 'hint'; sl.style.cssText = 'white-space:normal;line-height:1.45;opacity:1'; card.appendChild(sl); const u = () => { const g2 = geo(HOST()), q = g2 && g2.tubes.find(z => z.ti === i); sl.innerHTML = q ? q.inst.map(it => tubeLine(it, g2.x0)).join('<br>') : ''; }; u(); ui.live.push(u); }
      sel(card, 'Form', [['round', 'Rundrohr'], ['rect', 'Vierkant-/Rechteckrohr']], () => t.shape, v => { t.shape = v; changed(true); });
      if (t.shape === 'rect') {
        nr(card, 'Breite außen (mm, quer)', t, 'w', { step: 0.5, min: 0.3 });
        nr(card, 'Höhe außen (mm)', t, 'h', { step: 0.5, min: 0.3 });
        nr(card, 'Eckradius außen (mm)', t, 'r', { step: 0.25, min: 0 });
        nr(card, 'Drehung im Querschnitt (°)', t, 'rot', { step: 5, min: -90, max: 90 });
      } else nr(card, 'Ø außen (mm)', t, 'd', { step: 0.5, min: 0.3 });
      nr(card, 'Mitte Höhe Y (mm)', t, 'y', { step: 0.5 });
      nr(card, t.mir ? 'Abstand von der Mitte Z (mm)' : 'Mitte seitlich Z (mm)', t, 'z', { step: 0.5 });
      chk(card, 'als Paar links und rechts (±Z)', () => !!t.mir, v => { t.mir = v; if (v && Math.abs(fin(t.z, 0)) < 0.5) t.z = r1((t.shape === 'rect' ? fin(t.w, 10) : fin(t.d, 8)) / 2 + 3); changed(true); });
      nr(card, 'Anfang ab Rumpfspitze (mm)', t, 'x0', { step: 5 });
      nr(card, 'Ende ab Rumpfspitze (mm)', t, 'x1', { step: 5 });
      const b2 = bar(card);
      btn(b2, 'mittig in den Querschnitt', () => { if (Hs) { centerTube(Hs, t); changed(true); } }, 'Höhe auf die Mitte des Rumpfquerschnitts an der Rohrmitte, seitlich auf 0 (beim Paar bleibt der Abstand).');
      btn(b2, 'so lang wie möglich', () => { if (Hs && !maxTube(Hs, c, t)) alert(T('Das Rohr passt an dieser Höhe/Seitenlage nirgends in den Rumpf.')); changed(true); }, 'Anfang und Ende auf den längsten Abschnitt, in dem der Kanal mit Mindestwand in den Rumpf passt (bevorzugt um die bisherige Rohrmitte).');
      btn(b2, 'Schnitt hier', () => { if (Hs && Hs.model) Hs.cutAt(Hs.model.x0 + (fin(t.x0, 0) + fin(t.x1, 0)) / 2); }, 'Schnittansicht quer durch die Rohrmitte.');
    });
    const ab = bar(body);
    btn(ab, '+ Rundrohr', () => { if (Hs && Hs.model) { addTube(Hs, c, 'round'); changed(true); } });
    btn(ab, '+ Vierkantrohr', () => { if (Hs && Hs.model) { addTube(Hs, c, 'rect'); changed(true); } });

    // --- Ansicht ---
    App.subhead(body, 'Ansicht');
    chk(body, 'Teile im 3D auseinandergezogen zeigen', () => !!c.expl, v => { c.expl = v; changed(true); }, 'Explosionsdarstellung: die echten Druckteile mit Trennflächen und Kanälen (wie im STL), längs der Rumpfachse auseinandergerückt.');
    if (c.expl) nr(body, 'Abstand der Teile (mm)', c, 'gap', { step: 5, min: 0 });
    chk(body, 'Rumpf im 3D durchsichtig (Rohre sichtbar)', () => c.xray !== false, v => { c.xray = v; changed(); });

    // --- Export ---
    App.subhead(body, 'Export');
    sel(body, 'Lage der Teile (STL und STEP)', [['stand', 'stehend: Trennfläche aufs Druckbett (größere unten)'], ['orig', 'wie im Rumpf (Einbaulage, zum Prüfen/Zusammensetzen)']], () => c.orient, v => { c.orient = v; changed(); });
    const xb = bar(body);
    btn(xb, 'Alle Teile als STL…', () => exportParts(null));
    const gg = geo(Hs);
    if (gg && gg.parts.length > 1) gg.parts.forEach(p => btn(xb, T('Teil') + ' ' + (p.k + 1), () => exportParts(p.k), 'Nur dieses Teil als STL.'));
    if (Hs && Hs.stepBody && window.MeshOCC) {
      const sb = bar(body);
      btn(sb, 'Alle Teile als STEP…', () => exportStepParts(null), 'Je Teil eine STEP-Datei mit glatten Flächen, die Rohrkanäle als echte Bohrungen.');
      if (gg && gg.parts.length > 1) {
        gg.parts.forEach(p => btn(sb, T('Teil') + ' ' + (p.k + 1), () => exportStepParts(p.k), 'Nur dieses Teil als STEP.'));
        btn(sb, 'Alle in einer STEP-Datei…', () => exportStepParts(null, true), 'Alle Teile als getrennte Körper in einer Datei, in Einbaulage.');
      }
      App.hint(body, 'STEP zum Weiterbearbeiten im CAD: gleiche Trennstellen und Rohrkanäle wie im STL. Nicht enthalten sind Tragflächenanformung, V- und Höhenleitwerk, Ruder und Rumpfboot (nur im STL).');
    }
    App.hint(body, 'Jedes Teil ist ein geschlossener Körper. Im Slicer Wandlinien und Füllung wählen (z. B. leichter Rumpf: 2 Wände, 0–5 % Füllung) — um jeden Rohrkanal legt der Slicer automatisch Wände.');
  }

  // Rumpf maßstäblich skaliert (Reiter „Rumpf“, scaleUniform): Trennstellen und Rohrlagen wandern mit, Rohrmaße (Kaufteile),
  // Spiel und Mindestwand bleiben.
  function scaleBy(f) {
    const c = cfg(); if (!c || !(f > 0)) return false;
    const s = v => r1(fin(v, 0) * f);
    c.cuts = c.cuts.map(v => isFinite(+v) && v !== null && v !== '' ? s(v) : v);
    for (const t of c.tubes) { t.x0 = s(t.x0); t.x1 = s(t.x1); t.y = s(t.y); t.z = s(t.z); }
    return true;
  }

  window.RproDruck = { geo, cfg, handles, apply, draw2d, drawSection, overlay3d, explodeMeshes, sidebar, refreshSidebar, info, wantXray, exportParts, exportStepParts, scaleBy,
    on: () => { const c = cfg(); return !!(c && c.on); },
    _test: { buildStepParts, tubeSolid, standShape, ringAt, shapeOf, fitAt, runFit, buildParts, splitMesh, chainLoops, capFace, fixT, nudgePlanes, openEdges, volumeOf, orient, statusHtml, maxTube, evenCuts } };
})();
