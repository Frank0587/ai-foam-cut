/* formdruck.js — Formenbau: Export für den 3D-Druck, auf der Endleiste stehend mit Opferkante.
 *
 *   Winglet, Randbogen oder Tragfläche(nstücke) werden so gedreht, dass die Endleiste unten liegt: Die Düse fährt
 *   das Profil in jeder Schicht als Kontur ab, Ober- und Unterseite brauchen keine Stützen. Eine ausgeglichene Ebene
 *   durch die Endleistenlinie bestimmt die Lage. Was dann noch bis zum Druckbett fehlt (geschwungene Endleiste,
 *   Sichelspitze, Übergangsbogen), füllt die Opferkante: eine dünne Wand genau unter der Endleiste mit Fuß.
 *   Sie ist an der Endleiste am dünnsten und wird nach dem Druck dort abgetrennt — das Profil bleibt vollständig.
 *
 *   Quelle: Formenbau.printSource() -> { tip, wing } mit Netzen und Ringen; die Endleistenlinie kommt aus den
 *   Ringen (Punkt 0 und letzter Punkt = Ober-/Unterkante der Endleiste), nicht aus dem Netz.
 *   Wand und Fuß sind eigene geschlossene Körper, die das Teil überlappen (Slicer vereinigen das). */
(function () {
  'use strict';
  const App = (window.App = window.App || {});
  const T = s => window.I18N ? window.I18N.t(s) : s;
  const DEF = {
    formPrPart: 'tip',      // 'tip' Winglet / Randbogen | 'wing' Tragfläche (mit Segmentierung: jedes Stück)
    formPrSide: 'one',      // 'one' wie im Modell | 'mir' gespiegelt | 'both'
    formPrEdge: true,       // Opferkante
    formPrH: 3,             // Abstand tiefster Punkt der Endleiste – Druckbett (mm)
    formPrNeck: 0.45,       // Stärke direkt an der Endleiste (mm), mindestens eine Linienbreite
    formPrWall: 1.2,        // Wandstärke darunter (mm)
    formPrFootW: 10,        // Fußbreite (mm), 0 = ohne Fuß
    formPrFootH: 0.6,       // Fußhöhe (mm)
    formPrAng: 50,          // ab dieser Steigung der Endleiste (° gegen das Bett) trägt sie sich selbst
    formPrBedX: 256, formPrBedY: 256, formPrBedZ: 256
  };
  const cfg = () => App.state.cfg;
  const C = k => cfg()[k] == null ? DEF[k] : cfg()[k];
  const S = (k, v) => { cfg()[k] = v; };
  const num = (k, lo, hi) => { const v = +C(k); return Math.max(lo, Math.min(hi, isFinite(v) ? v : DEF[k])); };

  // ---------- Vektoren ----------------------------------------------------------------------------
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = a => Math.hypot(a[0], a[1], a[2]), unit = a => { const l = len(a) || 1; return mul(a, 1 / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  // Lineares 3×3-System (Cramer)
  function solve3(A, b) {
    const det = m => dot(m[0], cross(m[1], m[2])), D = det(A); if (Math.abs(D) < 1e-30) return null;
    return [0, 1, 2].map(k => det(A.map((r, i) => r.map((v, j) => j === k ? b[i] : v))) / D);
  }

  // ---------- Endleistenlinie ---------------------------------------------------------------------
  // Je Ring: p = Mitte der Endleiste, w = ihre Dicke, c = Nase − Endleiste (Sehnenrichtung nach vorn).
  // m = Weg von der Endleiste ins Profil (entlang der Mittellinie), bis es dicker als need ist.
  function teLine(rings, zA, zB, need) {
    const pt = (r, q) => [q.x, q.y, q.z == null ? r.z : q.z];
    let L = rings.map(r => {
      const n = r.pts.length, a = pt(r, r.pts[0]), b = pt(r, r.pts[n - 1]), p = lerp(a, b, 0.5);
      let far = a, d = -1; for (const q of r.pts) { const v = pt(r, q), e = len(sub(v, p)); if (e > d) { d = e; far = v; } }
      const w = len(sub(a, b)), c = sub(far, p); let m = [0, 0, 0], w0 = w, m0 = m;
      if (w < need) for (let i = 1; i < n / 2 - 1; i++) {
        const A = pt(r, r.pts[i]), B = pt(r, r.pts[n - 1 - i]), wi = len(sub(A, B)), mi = sub(lerp(A, B, 0.5), p);
        if (wi >= need) { m = lerp(m0, mi, (need - w0) / (wi - w0 || 1)); break; }
        w0 = wi; m0 = m = mi;
        if (len(mi) > 0.5 * d) break;   // zusammenlaufende Spitze: wird nirgends dick genug
      }
      return { p, w, c, m };
    });
    // Stück zwischen zwei Trennebenen z = konst: an den Grenzen interpolieren
    if (zA != null || zB != null) {
      const lo = zA == null ? -Infinity : zA, hi = zB == null ? Infinity : zB, out = [];
      const cut = (a, b, z) => { const t = (z - a.p[2]) / (b.p[2] - a.p[2]); return { p: lerp(a.p, b.p, t), w: a.w + (b.w - a.w) * t, c: lerp(a.c, b.c, t), m: lerp(a.m, b.m, t) }; };
      L.forEach((q, i) => {
        const o = i ? L[i - 1] : null;
        if (o) for (const z of [lo, hi]) if ((o.p[2] - z) * (q.p[2] - z) < 0) out.push(cut(o, q, z));
        if (q.p[2] >= lo && q.p[2] <= hi) out.push(q);
      });
      L = out;
    }
    // gleichmäßig nach Bogenlänge (dichte Ringe an der Spitze sollen die Lage nicht bestimmen)
    const s = [0]; for (let i = 1; i < L.length; i++) s.push(s[i - 1] + len(sub(L[i].p, L[i - 1].p)));
    const tot = s[s.length - 1]; if (!(tot > 0.5)) return null;
    const n = Math.max(8, Math.min(600, Math.ceil(tot / 0.8))), out = [];
    for (let i = 0, k = 0; i <= n; i++) {
      const q = tot * i / n; while (k < L.length - 2 && s[k + 1] < q) k++;
      const h = s[k + 1] - s[k], t = h > 1e-9 ? Math.min(1, (q - s[k]) / h) : 0, a = L[k], b = L[k + 1];
      out.push({ p: lerp(a.p, b.p, t), w: a.w + (b.w - a.w) * t, c: lerp(a.c, b.c, t), m: lerp(a.m, b.m, t) });
    }
    return out;
  }

  /* Lage: Einheitsvektor „oben“ (Druckrichtung). Ausgangslage u0 = mittlere Sehnenrichtung zur Nase; dann die Ebene,
   * in der die Endleiste am besten flach liegt (kleinste Quadrate, sanft an u0 gebunden — sonst wäre die Drehung um
   * eine gerade Endleiste frei). Abschnitte, die sich steil genug selbst tragen, zählen nicht mit. */
  function upVector(L, angMax) {
    let u0 = [0, 0, 0]; for (const q of L) u0 = add(u0, q.c); u0 = unit(u0);
    let u = u0; const sinMax = Math.sin(angMax * Math.PI / 180);
    for (let it = 0; it < 6; it++) {
      const keep = L.filter((q, i) => { const a = L[Math.max(0, i - 1)].p, b = L[Math.min(L.length - 1, i + 1)].p; return Math.abs(dot(unit(sub(b, a)), u)) < sinMax; });
      const P = keep.length > 3 ? keep : L; let m = [0, 0, 0]; for (const q of P) m = add(m, q.p); m = mul(m, 1 / P.length);
      const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (const q of P) { const d = sub(q.p, m); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) A[i][j] += d[i] * d[j] / P.length; }
      const k = 0.3 + 0.0005 * (A[0][0] + A[1][1] + A[2][2]); for (let i = 0; i < 3; i++) A[i][i] += k;
      let v = solve3(A, mul(u0, k)); if (!v) break; v = unit(v); if (dot(v, u0) < 0) v = mul(v, -1);
      // höchstens 35° gegen die Sehnenrichtung kippen (sonst hängen die Profilflächen über)
      const a = Math.acos(Math.max(-1, Math.min(1, dot(v, u0)))), am = 35 * Math.PI / 180;
      if (a > am) { const e = unit(sub(v, mul(u0, dot(v, u0)))); v = add(mul(u0, Math.cos(am)), mul(e, Math.sin(am))); }
      const done = len(sub(v, u)) < 1e-6; u = v; if (done) break;
    }
    return u;
  }
  // Drehung (Zeilen = neue Achsen): z' = u, Grundriss mit kleinster Hüllfläche, lange Seite längs X.
  function frameOf(u, P) {
    const a0 = unit(cross(Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], u)), b0 = cross(u, a0); let best = null;
    const st = Math.max(3, Math.floor(P.length / 3 / 4000) * 3), Q = []; for (let i = 0; i + 2 < P.length; i += st) { const q = [P[i], P[i + 1], P[i + 2]]; Q.push([dot(q, a0), dot(q, b0)]); }
    for (let g = 0; g < 180; g++) {
      const c = Math.cos(g * Math.PI / 180), s = Math.sin(g * Math.PI / 180); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const q of Q) { const x = c * q[0] + s * q[1], y = c * q[1] - s * q[0]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const F = (x1 - x0) * (y1 - y0); if (x1 - x0 >= y1 - y0 && (!best || F < best.F)) best = { F, c, s };
    }
    if (!best) best = { c: 1, s: 0 };
    return [add(mul(a0, best.c), mul(b0, best.s)), add(mul(b0, best.c), mul(a0, -best.s)), u];
  }

  // ---------- Opferkante --------------------------------------------------------------------------
  const tri = (v, a, b, c) => { v.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); };
  // Abschnitt, der eine Wand braucht: vom ersten bis zum letzten Punkt, an dem die Endleiste flacher als angMax verläuft.
  function span(L, angMax) {
    const flat = i => { const d = sub(L[i + 1].p, L[i].p); return Math.abs(d[2]) <= Math.hypot(d[0], d[1]) * Math.tan(angMax * Math.PI / 180); };
    let i0 = 0, i1 = L.length - 2;
    while (i0 <= i1 && !flat(i0)) i0++; while (i1 >= i0 && !flat(i1)) i1--;
    return i1 < i0 ? null : L.slice(i0, i1 + 2);
  }
  /* Wand: Querschnitt je Stützpunkt senkrecht zum Verlauf, unten Wandstärke, in 1 mm auf den Hals (Stärke an der
   * Endleiste). Der Hals läuft in der Mittellinie des Profils weiter, bis dieses dicker ist als er selbst: Slicer
   * lassen Stellen unter einer Linienbreite weg (klassischer Wandgenerator), sonst entstünde dort eine Lücke. */
  function wall(L, o) {
    const n = L.length, sec = [];
    for (let i = 0; i < n; i++) {
      const a = L[Math.max(0, i - 1)].p, b = L[Math.min(n - 1, i + 1)].p; let tx = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      const p = L[i].p, m = L[i].m, nk = o.neck / 2, wd = Math.max(nk, o.wall / 2), up = Math.max(0, m[2]) + 0.1, sh = -ty * m[0] + tx * m[1];
      const z2 = Math.max(0.2, p[2] - 0.3), z1 = Math.max(0.1, z2 - 1), e = q => [[p[0] - ty * q[0], p[1] + tx * q[0], q[2]], [p[0] - ty * q[1], p[1] + tx * q[1], q[2]]];
      sec.push([[wd, -wd, 0], [wd, -wd, z1], [nk, -nk, z2], [nk, -nk, p[2]], [sh + nk, sh - nk, p[2] + up]].map(e));   // [links, rechts]
    }
    const v = [], quad = (a, b, c, d) => { tri(v, a, b, c); tri(v, a, c, d); };
    for (let i = 0; i + 1 < n; i++) {
      const A = sec[i], B = sec[i + 1];
      for (let k = 0; k < 4; k++) { quad(B[k][0], A[k][0], A[k + 1][0], B[k + 1][0]); quad(A[k][1], B[k][1], B[k + 1][1], A[k + 1][1]); }
      quad(A[0][0], B[0][0], B[0][1], A[0][1]); quad(A[4][1], B[4][1], B[4][0], A[4][0]);
    }
    for (let k = 0; k < 4; k++) { const A = sec[0], B = sec[n - 1]; quad(A[k][0], A[k][1], A[k + 1][1], A[k + 1][0]); quad(B[k][1], B[k][0], B[k + 1][0], B[k + 1][1]); }
    return v;
  }
  /* Fuß: Fläche mit Abstand ≤ Breite/2 zum Verlauf. Der Umriss kommt als Höhenlinie eines Abstandsfelds (Marching
   * Squares) — bleibt auch in engen Bögen und bei Sichelspitzen eine einfache Kontur ohne Schleifen. */
  function foot(L, o) {
    const R = o.footW / 2, P = L.map(q => q.p), h = Math.max(0.4, Math.min(1, R / 5));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of P) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    x0 -= R + 2 * h; y0 -= R + 2 * h; const nx = Math.ceil((x1 + R + 2 * h - x0) / h) + 1, ny = Math.ceil((y1 + R + 2 * h - y0) / h) + 1;
    const F = new Float64Array(nx * ny).fill(1e9);
    for (let k = 0; k + 1 < P.length; k++) {   // nur Rasterpunkte in der Nähe jeder Strecke
      const a = P[k], b = P[k + 1], dx = b[0] - a[0], dy = b[1] - a[1], q = dx * dx + dy * dy || 1e-12, m = R + 2 * h;
      const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - m - x0) / h)), i1 = Math.min(nx - 1, Math.ceil((Math.max(a[0], b[0]) + m - x0) / h));
      const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - m - y0) / h)), j1 = Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1]) + m - y0) / h));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = x0 + i * h, y = y0 + j * h, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / q)), d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
        if (d < F[j * nx + i]) F[j * nx + i] = d;
      }
    }
    // Netz direkt aus dem Raster: je Zelle zwei Dreiecke gegen F = R kappen; Rand = Kanten, die nur einmal vorkommen
    const v = [], key = p => p[0].toFixed(6) + ',' + p[1].toFixed(6), E = new Map(), T2 = [];
    const val = k => { const d = F[k] - R; return Math.abs(d) < 1e-3 ? 1e-3 : d; };   // Rasterpunkte genau auf der Linie vermeiden
    const clip = tr => {
      const out = []; for (let i = 0; i < 3; i++) { const a = tr[i], b = tr[(i + 1) % 3]; if (a[2] <= 0) out.push(a);
        if ((a[2] <= 0) !== (b[2] <= 0)) { const [s, e] = a[3] < b[3] ? [a, b] : [b, a], t = s[2] / (s[2] - e[2]); out.push([s[0] + (e[0] - s[0]) * t, s[1] + (e[1] - s[1]) * t, 0]); } }
      for (let i = 1; i + 1 < out.length; i++) T2.push([out[0], out[i], out[i + 1]]);
    };
    for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
      const nd = (a, b) => { const k = (j + b) * nx + i + a; return [x0 + (i + a) * h, y0 + (j + b) * h, val(k), k]; };
      const a = nd(0, 0), b = nd(1, 0), c = nd(1, 1), d = nd(0, 1); if (a[2] > 0 && b[2] > 0 && c[2] > 0 && d[2] > 0) continue;
      clip([a, b, c]); clip([a, c, d]);
    }
    const H = o.footH, up = p => [p[0], p[1], H], dn = p => [p[0], p[1], 0];
    for (const t of T2) {
      tri(v, up(t[0]), up(t[1]), up(t[2])); tri(v, dn(t[0]), dn(t[2]), dn(t[1]));
      for (let i = 0; i < 3; i++) { const a = t[i], b = t[(i + 1) % 3], ka = key(a), kb = key(b); if (E.has(kb + '|' + ka)) E.delete(kb + '|' + ka); else E.set(ka + '|' + kb, [a, b]); }
    }
    for (const [a, b] of E.values()) { tri(v, dn(a), dn(b), up(b)); tri(v, dn(a), up(b), up(a)); }
    return v;
  }

  // ---------- Ein Teil in Drucklage ----------------------------------------------------------------
  /* src = { v (Eckpunkte), rings, zA?, zB?, mirror? } -> { v: Float32Array, nPart, info } oder { err }. */
  function buildPart(src, o) {
    let L = teLine(src.rings, src.zA, src.zB, o.neck + 0.04); if (!L) return { err: T('Endleiste nicht gefunden.') };
    let P = src.v;
    if (src.mirror) {   // Gegenseite: an der Wurzelebene spiegeln, Umlaufsinn umkehren
      const m = new Array(P.length); for (let i = 0; i < P.length; i += 9) for (let k = 0; k < 3; k++) { const s = i + 3 * k, d = i + 3 * (2 - k); m[d] = P[s]; m[d + 1] = P[s + 1]; m[d + 2] = -P[s + 2]; }
      P = m; L = L.map(q => ({ p: [q.p[0], q.p[1], -q.p[2]], w: q.w, c: [q.c[0], q.c[1], -q.c[2]], m: [q.m[0], q.m[1], -q.m[2]] }));
    }
    const u = upVector(L, o.ang), R = frameOf(u, P), rot = p => [dot(R[0], p), dot(R[1], p), dot(R[2], p)];
    const n = P.length, out = new Array(n); let zmin = Infinity, zmax = -Infinity;
    for (let i = 0; i < n; i += 3) { const q = rot([P[i], P[i + 1], P[i + 2]]); out[i] = q[0]; out[i + 1] = q[1]; out[i + 2] = q[2]; if (q[2] < zmin) zmin = q[2]; if (q[2] > zmax) zmax = q[2]; }
    const dz = (o.edge ? o.h : 0) - zmin; for (let i = 2; i < n; i += 3) out[i] += dz;
    const chMax = Math.max.apply(null, L.map(q => len(q.c)));   // zusammenlaufende Spitze zählt nicht für die Endleistendicke
    L = L.map(q => { const p = rot(q.p); p[2] += dz; return { p, w: q.w, ch: len(q.c), m: rot(q.m) }; });
    const info = { hMax: 0, len: 0, edge: false, over: 0, tMin: Infinity, gap: 0 };
    let zl = Infinity, zh = -Infinity; const Q = span(L, o.ang);
    if (Q) for (const q of Q) { zl = Math.min(zl, q.p[2]); zh = Math.max(zh, q.p[2]); if (q.ch > 0.25 * chMax) info.tMin = Math.min(info.tMin, q.w); }
    if (Q) info.gap = zh - zl;
    let all = out;
    if (o.edge && Q) {
      info.edge = true; info.hMax = zh; for (let i = 1; i < Q.length; i++) info.len += Math.hypot(Q[i].p[0] - Q[i - 1].p[0], Q[i].p[1] - Q[i - 1].p[1]);
      all = out.concat(wall(Q, o), o.footW > 0 ? foot(Q, o) : []);
    }
    // Überhang flacher als 45° (ohne die Endleiste selbst, die auf der Opferkante steht)
    for (let i = 0; i < n; i += 9) {
      const a = [out[i], out[i + 1], out[i + 2]], b = [out[i + 3], out[i + 4], out[i + 5]], c = [out[i + 6], out[i + 7], out[i + 8]], N = cross(sub(b, a), sub(c, a)), l = len(N);
      if (l < 1e-12 || N[2] / l > -0.7072) continue;
      const m = mul(add(add(a, b), c), 1 / 3);
      if (!o.edge && m[2] < 0.3) continue;
      if (Q && Q.some(q => Math.hypot(q.p[0] - m[0], q.p[1] - m[1]) < Math.max(1, q.w) && Math.abs(q.p[2] - m[2]) < 0.6)) continue;
      info.over += l / 200;
    }
    // auf die Ecke des Druckbetts setzen
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < all.length; i += 3) { if (all[i] < x0) x0 = all[i]; if (all[i] > x1) x1 = all[i]; if (all[i + 1] < y0) y0 = all[i + 1]; if (all[i + 1] > y1) y1 = all[i + 1]; if (all[i + 2] > z1) z1 = all[i + 2]; }
    const v = new Float32Array(all.length); for (let i = 0; i < all.length; i += 3) { v[i] = all[i] - x0; v[i + 1] = all[i + 1] - y0; v[i + 2] = all[i + 2]; }
    info.size = [x1 - x0, y1 - y0, z1];
    return { v, nPart: n / 9, info, up: u };
  }

  // ---------- Dateiliste ---------------------------------------------------------------------------
  function options() {
    return { edge: !!C('formPrEdge'), h: num('formPrH', 1.5, 50), neck: num('formPrNeck', 0.2, 3), wall: num('formPrWall', 0.4, 10), footW: num('formPrFootW', 0, 60), footH: num('formPrFootH', 0.2, 5), ang: num('formPrAng', 30, 80) };
  }
  // src = Formenbau.printSource(): { base, tip: {v, rings, wl} | null, wing: { rings, pieces: [{v, zA, zB}] } | null }
  function buildList(src) {
    const o = options(), side = C('formPrSide'), pick = C('formPrPart') === 'wing' && src.wing || !src.tip ? 'wing' : 'tip', list = [], errs = [];
    const base = src.base + (pick === 'wing' ? '_flaeche' : src.tip.wl ? '_winglet' : '_randbogen') + '_druck';
    const parts = pick === 'wing' ? src.wing.pieces.map((p, i, a) => Object.assign({ rings: src.wing.rings, suf: a.length > 1 ? '_' + T('teil') + String(i + 1).padStart(2, '0') : '' }, p)) : [Object.assign({ suf: '' }, src.tip)];
    let y = 0;
    for (const mir of side === 'both' ? [false, true] : [side === 'mir']) for (const p of parts) {
      const r = buildPart(Object.assign({}, p, { mirror: mir }), o); if (r.err) { errs.push(r.err); continue; }
      for (let i = 1; i < r.v.length; i += 3) r.v[i] += y;   // mehrere Teile nebeneinander legen
      y += r.info.size[1] + 8;
      list.push({ name: base + p.suf + (mir ? '_' + T('gespiegelt') : '') + '.stl', v: r.v, tint: { from: r.nPart, col: [0.74, 0.86, 0.30] }, info: r.info });
    }
    return { list, errs, pick, base };
  }

  // ---------- Fenster (STL-Vorschau mit Einstellungen) ----------------------------------------------
  const f1 = x => x.toFixed(1), f2 = x => x.toFixed(2);
  function open(src) {
    if (!src || (!src.tip && !src.wing)) { alert(T('Kein Modell für den 3D-Druck vorhanden.')); return; }
    let cur = buildList(src);
    if (!cur.list.length) { alert(cur.errs[0] || T('Kein Modell für den 3D-Druck vorhanden.')); return; }
    const panel = {
      title: T('Export für 3D-Druck'),
      build(el, setList) {
        const { numRow, boolRow, selectRow, subhead, hint } = App, out = document.createElement('div'); out.style.cssText = 'white-space:pre-line;font-size:12px;line-height:1.5;margin-top:8px;color:var(--muted)';
        const upd = () => { cur = buildList(src); if (cur.list.length) setList(cur.list, cur.base + '.3mf'); info(); };
        const redo = () => { upd(); el.innerHTML = ''; panel.build(el, setList); };
        const n = (lbl, k, opt) => numRow(el, lbl, () => C(k), v => { S(k, v); upd(); }, Object.assign({ norender: true }, opt));
        const info = () => {
          const L = [], bad = []; const bed = [num('formPrBedX', 20, 5000), num('formPrBedY', 20, 5000), num('formPrBedZ', 20, 5000)];
          cur.list.forEach((it, i) => {
            const q = it.info, s = q.size;
            if (i < 6) L.push((cur.list.length > 1 ? (i + 1) + ': ' : '') + s.map(f1).join(' × ') + ' mm' + (q.edge ? '\n' + T('Opferkante:') + ' ' + f1(q.len) + ' mm ' + T('lang, bis') + ' ' + f1(q.hMax) + ' mm ' + T('hoch') : ''));
            if ((Math.max(s[0], s[1]) > Math.max(bed[0], bed[1]) || Math.min(s[0], s[1]) > Math.min(bed[0], bed[1])) || s[2] > bed[2]) bad.push(T('Teil passt nicht in den Druckraum:') + ' ' + (i + 1));
          });
          const q = cur.list.reduce((a, it) => ({ over: Math.max(a.over, it.info.over), tMin: Math.min(a.tMin, it.info.tMin), gap: Math.max(a.gap, it.info.gap), z: Math.max(a.z, it.info.size[2]) }), { over: 0, tMin: Infinity, gap: 0, z: 0 });
          L.push(T('Überhang unter 45° (ohne Endleiste):') + ' ' + f2(q.over) + ' cm²');
          if (q.over > 1.5) bad.push(T('Es bleiben überhängende Flächen: im Slicer prüfen, ob dort Stützen nötig sind.'));
          if (q.tMin < 0.3) bad.push(T('Die Endleiste ist stellenweise dünner als 0,3 mm. Mit einer 0,4-mm-Düse wird sie dort dicker gedruckt oder ausgelassen: Endleistendicke im Formenbau erhöhen.'));
          if (!C('formPrEdge') && q.gap > 0.2) bad.push(T('Ohne Opferkante liegt die Endleiste nicht überall auf, größter Abstand:') + ' ' + f1(q.gap) + ' mm');
          out.textContent = L.join('\n'); if (bad.length) { const w = document.createElement('div'); w.style.color = 'var(--accent2)'; w.textContent = bad.map(b => '⚠ ' + b).join('\n'); out.appendChild(w); }
        };
        hint(el, 'Das Teil steht auf der Endleiste, die Nase zeigt nach oben. So entsteht das Profil in jeder Schicht als Kontur und braucht keine Stützen. Im Slicer nicht mehr drehen.');
        if (src.tip && src.wing) selectRow(el, 'Teil', [['tip', src.tip.wl ? 'Winglet' : 'Randbogen'], ['wing', 'Tragfläche']], () => cur.pick, v => { S('formPrPart', v); redo(); });
        selectRow(el, 'Seite', [['one', 'wie im Modell'], ['mir', 'gespiegelt'], ['both', 'beide']], () => C('formPrSide'), v => { S('formPrSide', v); upd(); });
        boolRow(el, 'Opferkante', () => C('formPrEdge'), v => { S('formPrEdge', v); redo(); },
          'Dünne Wand unter der Endleiste bis zum Druckbett. Bei geschwungener Endleiste füllt sie den Abstand zum Bett, das Teil steht überall auf. Nach dem Druck an der Endleiste abschneiden, dann ist die volle Profiltiefe da.');
        if (C('formPrEdge')) {
          n('Höhe unter der Endleiste (mm)', 'formPrH', { step: 0.5, min: 1.5, max: 50, hint: 'Abstand vom tiefsten Punkt der Endleiste zum Druckbett. Bei geschwungener Endleiste wird die Opferkante an den anderen Stellen höher.' });
          n('Stärke an der Endleiste (mm)', 'formPrNeck', { step: 0.05, min: 0.2, max: 3, hint: 'Trennstelle. Etwas mehr als eine Linienbreite (0,4-mm-Düse: 0,45), sonst lässt der Slicer die Stelle aus und das Teil schwebt. Ist die Endleiste dünner, läuft diese Stärke noch 1 bis 2 mm ins Profil hinein, bis es selbst dick genug ist; dort nach dem Druck kurz überschleifen.' });
          n('Wandstärke der Opferkante (mm)', 'formPrWall', { step: 0.1, min: 0.4, max: 10, hint: 'Ab gut 1 mm unter der Endleiste. Bei hoher Opferkante (stark geschwungene Endleiste) dicker wählen.' });
          n('Fußbreite (mm)', 'formPrFootW', { step: 1, min: 0, max: 60, hint: 'Platte auf dem Druckbett, ersetzt den Brim. Für schmale, hohe Teile wie den Randbogen breiter wählen. 0 = ohne Fuß.' });
          n('Fußhöhe (mm)', 'formPrFootH', { step: 0.1, min: 0.2, max: 5 });
          n('Selbsttragend ab Steigung (°)', 'formPrAng', { step: 5, min: 30, max: 80, hint: 'Steigt die Endleiste am Ende steiler an (gerundete Spitze), trägt sie sich beim Drucken selbst und bekommt dort keine Opferkante.' });
        }
        subhead(el, 'Druckraum');
        n('Breite X (mm)', 'formPrBedX', { step: 1, min: 20 }); n('Tiefe Y (mm)', 'formPrBedY', { step: 1, min: 20 }); n('Höhe Z (mm)', 'formPrBedZ', { step: 1, min: 20 });
        el.appendChild(out); info();
      }
    };
    return App.stlSaveMany(cur.list, 'svStl', { name: cur.base + '.3mf', panel });
  }

  window.FormDruck = { open, buildList, _test: { teLine, upVector, buildPart, options, DEF } };
})();
