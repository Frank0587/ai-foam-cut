/* steppreview.js — Vorschau vor dem STEP-Export, mit Zebra-Analyse.
 *
 *   Zeigt, was in der Datei steht: die fertige STEP-Datei wird zurückgelesen und ihre Flächen
 *   (B-Spline, eben, Zylinder) werden exakt ausgewertet — die Normalen kommen aus den Ableitungen
 *   der Flächen, nicht aus einem Dreiecksnetz. Zebra-Streifen (Spiegelbild paralleler Lichtbänder)
 *   zeigen die Glätte: über einen tangentenstetigen Übergang (G1) laufen die Streifen ohne Versatz,
 *   über einen krümmungsstetigen (G2) zusätzlich ohne Knick. Versatz = Kante, Knick = Krümmungssprung,
 *   Wellen = Beulen in der Fläche.
 *
 *   Einhängen wie stlpreview.js: App.download und App.exportViaPicker werden umhüllt. Dateien mit
 *   .step/.stp, die AI Foam Cut selbst geschrieben hat (stepexport.js, Facetten-STEP der
 *   3D-Bearbeitung), laufen erst durch die Vorschau; erst „Speichern“ schreibt die Datei. Von
 *   OpenCascade geschriebene Dateien (getrimmte Flächen) gehen ohne Vorschau durch — außer der Aufrufer gibt
 *   den Körper mit ({ occ: TopoDS_Shape }): dann vernetzt der CAD-Kern ihn selbst (Normalen exakt aus der
 *   Fläche je Netzknoten, MeshOCC.tess), Zebra wie sonst.
 *   Optionales 5. Argument { note, occ }: eine Zeile zum Export (z. B. Abweichung der schlanken Fläche).
 *   Rückgabe des umhüllten Aufrufs: null, wenn in der Vorschau abgebrochen wurde.
 *
 *   Ansicht: orthografisch, die flachste Ausdehnung zeigt nach oben (Tragfläche liegt), WebGL2
 *   (2D-Rückfall). Links ziehen = drehen, rechts/Mitte ziehen = verschieben, Rad = Zoom zum
 *   Cursor, Mausrad-Doppelklick = Drehpunkt, ⌂/Pos1 = Ansicht zurücksetzen. */
(function () {
  'use strict';
  const App = (window.App = window.App || {});
  const T = s => window.I18N ? window.I18N.t(s) : s;

  const MAX_BYTES = 80 * 1048576;            // größere Dateien: keine 3D-Auswertung (Speicher/Zeit)
  const CAP_DIR = 400, PER_SPAN = 8;          // Abtastpunkte je Flächenrichtung / je Knotenintervall
  const FACE_COLS = [[0.62, 0.74, 0.88], [0.95, 0.72, 0.42], [0.55, 0.84, 0.62], [0.82, 0.62, 0.90], [0.92, 0.85, 0.50], [0.50, 0.82, 0.86], [0.92, 0.60, 0.66], [0.72, 0.72, 0.72]];
  const YAW0 = -0.62, PITCH0 = 0.62;
  const isStep = (name, mime) => /\.(step|stp)$/i.test(name || '') || mime === 'application/step' || mime === 'model/step';
  const isOurs = txt => typeof txt === 'string' && /'AI Foam Cut STEP'|AI Foam Cut faceted model/.test(txt.slice(0, 4000));

  // ---------- STEP lesen (nur das, was zum Darstellen nötig ist) ---------------------------------
  function scan(txt) {
    const ents = new Map(), n = txt.length;
    let i = txt.indexOf('DATA;'); if (i < 0) return ents; i += 5;
    for (;;) {
      const h = txt.indexOf('#', i); if (h < 0) break;
      let j = h + 1, id = 0;
      for (; j < n; j++) { const c = txt.charCodeAt(j); if (c < 48 || c > 57) break; id = id * 10 + c - 48; }
      while (j < n && txt.charCodeAt(j) <= 32) j++;
      if (txt.charCodeAt(j) !== 61) { i = j; continue; }   // kein „#n=“ am Anfang
      let k = j + 1, q = false;
      for (; k < n; k++) { const c = txt.charCodeAt(k); if (c === 39) q = !q; else if (c === 59 && !q) break; }
      ents.set(id, txt.slice(j + 1, k));
      i = k + 1;
    }
    return ents;
  }
  // „TYP(arg, …)“ -> { t, a }; Verweise -> { r: id }, Zahlen -> Number, Aufzählungen -> '.T.' usw.
  function parse(s) {
    let p = 0; const n = s.length;
    const ws = () => { while (p < n && s.charCodeAt(p) <= 32) p++; };
    function val() {
      ws(); const c = s[p];
      if (c === '(') {
        p++; const out = [];
        for (;;) { ws(); if (p >= n) return out; if (s[p] === ')') { p++; return out; } out.push(val()); ws(); if (s[p] === ',') p++; }
      }
      if (c === "'") { let e = p + 1; for (;;) { e = s.indexOf("'", e); if (e < 0) { e = n; break; } if (s[e + 1] === "'") { e += 2; continue; } break; } const v = s.slice(p + 1, e); p = e + 1; return v; }
      if (c === '#') { let e = p + 1, id = 0; while (e < n) { const d = s.charCodeAt(e); if (d < 48 || d > 57) break; id = id * 10 + d - 48; e++; } p = e; return { r: id }; }
      if (c === '.') { const e = s.indexOf('.', p + 1); const v = s.slice(p, e + 1); p = e + 1; return v; }
      if (c === '$' || c === '*') { p++; return c; }
      const st = p;
      if (/[A-Za-z_]/.test(c)) {   // getypter Wert, z. B. LENGTH_MEASURE(0.1)
        while (p < n && /[A-Za-z0-9_]/.test(s[p])) p++;
        const t = s.slice(st, p); ws();
        if (s[p] === '(') return { t, a: val() };
        return t;
      }
      while (p < n) { const d = s[p]; if (d === ',' || d === ')' || s.charCodeAt(p) <= 32) break; p++; }
      return +s.slice(st, p);
    }
    ws();
    if (s[p] === '(') return { t: '(complex)', a: [] };   // zusammengesetzte Entität (Einheiten u. ä.)
    const st = p; while (p < n && s[p] !== '(') p++;
    const t = s.slice(st, p).trim();
    return { t, a: val() };
  }

  // ---------- kleine Vektorhelfer ------------------------------------------------------------------
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const nrm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  // ---------- B-Splines ----------------------------------------------------------------------------
  function fullKnots(mult, knots) { const U = []; knots.forEach((k, i) => { for (let m = 0; m < mult[i]; m++) U.push(k); }); return U; }
  function findSpan(U, p, nCP, u) {
    const n = nCP - 1;
    if (u >= U[n + 1]) { let i = n; while (i > p && U[i] >= U[n + 1]) i--; return i; }
    if (u <= U[p]) { let i = p; while (i < n && U[i + 1] <= U[p]) i++; return i; }
    let lo = p, hi = n + 1, mid = (lo + hi) >> 1;
    while (u < U[mid] || u >= U[mid + 1]) { if (u < U[mid]) hi = mid; else lo = mid; mid = (lo + hi) >> 1; }
    return mid;
  }
  // Basisfunktionen und erste Ableitungen (NURBS-Buch A2.3, n = 1)
  function ders1(U, p, i, u) {
    const ndu = []; for (let j = 0; j <= p; j++) ndu.push(new Float64Array(p + 1));
    const left = new Float64Array(p + 1), right = new Float64Array(p + 1);
    ndu[0][0] = 1;
    for (let j = 1; j <= p; j++) {
      left[j] = u - U[i + 1 - j]; right[j] = U[i + j] - u; let saved = 0;
      for (let r = 0; r < j; r++) {
        ndu[j][r] = right[r + 1] + left[j - r];
        const tmp = ndu[j][r] ? ndu[r][j - 1] / ndu[j][r] : 0;
        ndu[r][j] = saved + right[r + 1] * tmp; saved = left[j - r] * tmp;
      }
      ndu[j][j] = saved;
    }
    const N = new Float64Array(p + 1), D = new Float64Array(p + 1);
    for (let j = 0; j <= p; j++) N[j] = ndu[j][p];
    for (let r = 0; r <= p; r++) {
      let d = 0;
      if (r >= 1 && ndu[p][r - 1]) d += ndu[r - 1][p - 1] / ndu[p][r - 1];
      if (r <= p - 1 && ndu[p][r]) d -= ndu[r][p - 1] / ndu[p][r];
      D[r] = p * d;
    }
    return { N, D };
  }
  // Abtastparameter einer Richtung: alle Knoten (bei sehr vielen ausgedünnt) plus Zwischenwerte
  function samples(knots) {
    const ks = []; for (const k of knots) if (!ks.length || k > ks[ks.length - 1] + 1e-14) ks.push(k);
    let base = ks;
    if (ks.length - 1 > CAP_DIR) { base = []; for (let i = 0; i <= CAP_DIR; i++) base.push(ks[Math.round(i * (ks.length - 1) / CAP_DIR)]); }
    const nInt = base.length - 1, per = Math.max(1, Math.min(PER_SPAN, Math.floor(CAP_DIR / Math.max(1, nInt)))), out = [];
    for (let i = 0; i < nInt; i++) for (let s = 0; s < per; s++) out.push(base[i] + (base[i + 1] - base[i]) * s / per);
    out.push(base[nInt]);
    return out;
  }
  function curvePts(c, n) {   // B-Spline-Kurve abtasten (ganze Kurve)
    const U = fullKnots(c.mult, c.knots), p = c.deg, ts = [], P = c.P, out = [];
    const ks = samples(c.knots), step = Math.max(1, Math.floor(ks.length / (n || 400)));
    for (let i = 0; i < ks.length; i += step) ts.push(ks[i]);
    if (ts[ts.length - 1] !== ks[ks.length - 1]) ts.push(ks[ks.length - 1]);
    for (const t of ts) {
      const sp = findSpan(U, p, P.length, t), { N } = ders1(U, p, sp, t); let x = 0, y = 0, z = 0;
      for (let a = 0; a <= p; a++) { const q = P[sp - p + a], w = N[a]; x += w * q[0]; y += w * q[1]; z += w * q[2]; }
      out.push([x, y, z]);
    }
    return out;
  }

  // ---------- Modell aus der Datei -----------------------------------------------------------------
  function buildModel(txt) {
    const ents = scan(txt), cache = new Map();
    const E = id => { let v = cache.get(id); if (v === undefined) { const b = ents.get(id); v = b == null ? null : parse(b); cache.set(id, v); } return v; };
    const R = x => (x && typeof x === 'object' && x.r != null ? E(x.r) : null);
    const ptC = new Map();
    // Punkte direkt aus dem Text (ohne Zwischenobjekte — Formhälften haben über eine Million davon)
    const PT_RE = /^\s*CARTESIAN_POINT\s*\(\s*'[^']*'\s*,\s*\(\s*([^,()\s]+)\s*,\s*([^,()\s]+)\s*(?:,\s*([^,()\s]+)\s*)?\)/;
    const pt = x => { const id = x && x.r; if (id == null) return null; let v = ptC.get(id); if (v !== undefined) return v; const b = ents.get(id), mm = b && PT_RE.exec(b); v = mm ? [+mm[1], +mm[2], mm[3] != null ? +mm[3] : 0] : null; ptC.set(id, v); return v; };
    const dirOf = x => { const e = R(x); return e && e.t === 'DIRECTION' ? nrm(e.a[1].map(Number)) : null; };
    const axis = x => {
      const e = R(x); if (!e || e.t !== 'AXIS2_PLACEMENT_3D') return null;
      const o = pt(e.a[1]), z = dirOf(e.a[2]) || [0, 0, 1];
      let xd = dirOf(e.a[3]); if (!xd) xd = Math.abs(z[0]) < 0.9 ? nrm(cross([0, 1, 0], z)) : nrm(cross([0, 0, 1], z));
      xd = nrm(sub(xd, z.map(c => c * dot(xd, z))));
      return { o, z, x: xd, y: cross(z, xd) };
    };
    const vtx = x => { const e = R(x); return e && e.t === 'VERTEX_POINT' ? pt(e.a[1]) : null; };

    // Kurve einer Kante als Punktfolge von v1 nach v2
    const edgeC = new Map();
    function edgePts(eid) {
      let r = edgeC.get(eid); if (r) return r;
      const e = E(eid); if (!e || e.t !== 'EDGE_CURVE') return null;
      const A = vtx(e.a[1]), B = vtx(e.a[2]), c = R(e.a[3]), same = e.a[4] !== '.F.';
      let P = null, circ = null;
      if (c && c.t === 'B_SPLINE_CURVE_WITH_KNOTS') {
        P = curvePts({ deg: c.a[1], P: c.a[2].map(pt), mult: c.a[6], knots: c.a[7] }, 400);
        if (!same) P.reverse();
      } else if (c && c.t === 'CIRCLE') {
        const ax = axis(c.a[1]), rr = +c.a[2];
        if (ax && A && B) {
          const ang = Q => { const d = sub(Q, ax.o); return Math.atan2(dot(d, ax.y), dot(d, ax.x)); };
          let a0 = ang(same ? A : B), a1 = ang(same ? B : A);
          while (a1 <= a0 + 1e-9) a1 += 2 * Math.PI;
          if (len(sub(A, B)) < 1e-9) a1 = a0 + 2 * Math.PI;
          const k = Math.max(8, Math.ceil(48 * (a1 - a0) / (2 * Math.PI)));
          P = []; for (let i = 0; i <= k; i++) { const t = a0 + (a1 - a0) * i / k, ct = Math.cos(t) * rr, st = Math.sin(t) * rr; P.push([ax.o[0] + ct * ax.x[0] + st * ax.y[0], ax.o[1] + ct * ax.x[1] + st * ax.y[1], ax.o[2] + ct * ax.x[2] + st * ax.y[2]]); }
          if (!same) P.reverse();
          circ = { o: ax.o, z: ax.z, r: rr };
        }
      } else if (c && c.t === 'POLYLINE') {
        P = c.a[1].map(pt); if (!same) P.reverse();
      }
      if (!P || !P.length) P = A && B ? [A, B] : [];
      r = { P, circ }; edgeC.set(eid, r); return r;
    }
    // Rand einer Fläche: Schleifen als Punktfolgen (in Umlaufrichtung), Kanten-Zählung für die Topologie
    const use = new Map();
    function loopsOf(boundsArr) {
      const out = [];
      for (const bref of boundsArr) {
        const b = R(bref); if (!b || (b.t !== 'FACE_OUTER_BOUND' && b.t !== 'FACE_BOUND')) continue;
        const lp = R(b.a[1]); if (!lp) continue;
        const pts = [], circs = [];
        if (lp.t === 'EDGE_LOOP') {
          for (const oref of lp.a[1]) {
            const oe = R(oref); if (!oe || oe.t !== 'ORIENTED_EDGE') continue;
            const eid = oe.a[3] && oe.a[3].r; if (eid == null) continue;
            use.set(eid, (use.get(eid) || 0) + 1);
            const ep = edgePts(eid); if (!ep) continue;
            let P = ep.P; if (oe.a[4] === '.F.') P = P.slice().reverse();
            for (let k = 0; k < P.length; k++) { if (pts.length && k === 0 && len(sub(pts[pts.length - 1], P[0])) < 1e-9) continue; pts.push(P[k]); }
            if (ep.circ) circs.push(ep.circ);
          }
        } else if (lp.t === 'POLY_LOOP') lp.a[1].forEach(x => pts.push(pt(x)));
        if (pts.length > 1 && len(sub(pts[0], pts[pts.length - 1])) < 1e-9) pts.pop();
        if (b.a[2] === '.F.') pts.reverse();
        out.push({ outer: b.t === 'FACE_OUTER_BOUND', pts, circs });
      }
      if (out.length && !out.some(l => l.outer)) out[0].outer = true;
      return out;
    }

    const faces = [], stats = { bs: 0, plane: 0, cyl: 0, other: 0, ctrl: 0, sizes: [], solids: 0, shells: 0, open: 0 };
    for (const [id, body] of ents) {
      const t0 = body.slice(0, 24);
      if (/^\s*(MANIFOLD_SOLID_BREP)/.test(t0)) stats.solids++;
      if (/^\s*(CLOSED_SHELL)/.test(t0)) stats.shells++;
      if (/^\s*(OPEN_SHELL)/.test(t0)) { stats.shells++; stats.open++; }
      if (!/^\s*(ADVANCED_FACE|FACE_SURFACE)\s*\(/.test(t0)) continue;
      const f = E(id), srf = R(f.a[2]), same = f.a[3] !== '.F.';
      const loops = loopsOf(f.a[1]);
      if (!srf) { stats.other++; continue; }
      let mesh = null;
      try {
        if (srf.t === 'B_SPLINE_SURFACE_WITH_KNOTS') { mesh = bsMesh(srf, pt, same, loops); stats.bs++; }
        else if (srf.t === 'PLANE') { mesh = planeMesh(axis(srf.a[1]), same, loops); stats.plane++; }
        else if (srf.t === 'CYLINDRICAL_SURFACE') { mesh = cylMesh(axis(srf.a[1]), +srf.a[2], same, loops); stats.cyl++; }
        else stats.other++;
      } catch (e) { console.warn('STEP-Vorschau: Fläche #' + id + ' nicht darstellbar', e); stats.other++; }
      if (mesh) { mesh.id = id; mesh.kind = srf.t; faces.push(mesh); if (mesh.nu) { stats.ctrl += mesh.nu * mesh.nv; stats.sizes.push([mesh.nu, mesh.nv, mesh.du, mesh.dv]); } }
    }
    // Topologie: jede Kante eines geschlossenen Körpers gehört zu genau zwei Flächen
    let open = 0, multi = 0; for (const c of use.values()) { if (c === 1) open++; else if (c > 2) multi++; }
    const edges = []; for (const eid of use.keys()) { const ep = edgeC.get(eid); if (ep && ep.P.length > 1) edges.push(ep.P); }
    return { faces, edges, stats, topo: { edges: use.size, open, multi } };
  }

  // B-Spline-Fläche: Raster mit exakten Normalen (Su × Sv)
  function bsMesh(s, pt, same, loops) {
    const du = s.a[1], dv = s.a[2], grid = s.a[3].map(row => row.map(pt));
    const nu = grid.length, nv = grid[0].length;
    const Uu = fullKnots(s.a[8], s.a[10]), Uv = fullKnots(s.a[9], s.a[11]);
    const us = samples(s.a[10]), vs = samples(s.a[11]);
    const bu = us.map(u => { const sp = findSpan(Uu, du, nu, u); return Object.assign({ sp }, ders1(Uu, du, sp, u)); });
    const bv = vs.map(v => { const sp = findSpan(Uv, dv, nv, v); return Object.assign({ sp }, ders1(Uv, dv, sp, v)); });
    const NU = us.length, NV = vs.length, P = new Float64Array(NU * NV * 3), Nn = new Float64Array(NU * NV * 3), ok = new Uint8Array(NU * NV);
    for (let i = 0; i < NU; i++) {
      const a = bu[i];
      for (let j = 0; j < NV; j++) {
        const b = bv[j]; let x = 0, y = 0, z = 0, ux = 0, uy = 0, uz = 0, vx = 0, vy = 0, vz = 0;
        for (let k = 0; k <= du; k++) {
          const row = grid[a.sp - du + k], Nk = a.N[k], Dk = a.D[k];
          for (let l = 0; l <= dv; l++) {
            const q = row[b.sp - dv + l], w = Nk * b.N[l], wu = Dk * b.N[l], wv = Nk * b.D[l];
            x += w * q[0]; y += w * q[1]; z += w * q[2];
            ux += wu * q[0]; uy += wu * q[1]; uz += wu * q[2];
            vx += wv * q[0]; vy += wv * q[1]; vz += wv * q[2];
          }
        }
        const o = (i * NV + j) * 3; P[o] = x; P[o + 1] = y; P[o + 2] = z;
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const L = Math.hypot(nx, ny, nz), ref = Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz);
        if (L > 1e-9 * ref && L > 1e-30) { const sg = same ? 1 : -1; Nn[o] = sg * nx / L; Nn[o + 1] = sg * ny / L; Nn[o + 2] = sg * nz / L; ok[i * NV + j] = 1; }
      }
    }
    // Entartete Stellen (zusammengelaufene Ränder): Normale aus den Rasternachbarn, sonst aus der Nachbarzeile
    const at = (i, j) => { const o = (i * NV + j) * 3; return [P[o], P[o + 1], P[o + 2]]; };
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
      const q = i * NV + j; if (ok[q]) continue;
      let n = null;
      if (pass === 0) {
        const c = cross(sub(at(Math.min(NU - 1, i + 1), j), at(Math.max(0, i - 1), j)), sub(at(i, Math.min(NV - 1, j + 1)), at(i, Math.max(0, j - 1))));
        if (len(c) > 1e-18) n = nrm(same ? c : c.map(v => -v));
      } else {
        for (let d = 1; d < Math.max(NU, NV) && !n; d++) for (const [a, b] of [[i, j + d], [i, j - d], [i + d, j], [i - d, j]]) if (a >= 0 && a < NU && b >= 0 && b < NV && ok[a * NV + b]) { const o = (a * NV + b) * 3; n = [Nn[o], Nn[o + 1], Nn[o + 2]]; break; }
      }
      if (n) { Nn[q * 3] = n[0]; Nn[q * 3 + 1] = n[1]; Nn[q * 3 + 2] = n[2]; ok[q] = 2; }
    }
    /* Innenränder (Passbohrungen im Flansch): Dreiecke darin weglassen. Kreise direkt; andere Ränder (Schnitt-
     * kurve einer senkrechten Bohrung mit schrägem Flansch) als Vieleck in ihrer Mittelebene. */
    const holes = [], polys = [];
    for (const l of loops) {
      if (l.outer) continue;
      if (l.circs.length) { for (const c of l.circs) holes.push(c); continue; }
      if (l.pts.length < 3) continue;
      const Q = l.pts, ctr = [0, 0, 0]; let n = [0, 0, 0];
      for (let k = 0; k < Q.length; k++) {
        const a = Q[k], b = Q[(k + 1) % Q.length];
        n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]);
        ctr[0] += a[0] / Q.length; ctr[1] += a[1] / Q.length; ctr[2] += a[2] / Q.length;
      }
      if (len(n) < 1e-12) continue;
      n = nrm(n);
      const ex = nrm(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0])), ey = cross(n, ex);
      let rad = 0; const q2 = Q.map(p => { const d = sub(p, ctr); rad = Math.max(rad, len(d)); return [dot(d, ex), dot(d, ey)]; });
      polys.push({ ctr, n, ex, ey, q2, rad });
    }
    const inPoly = (g, m) => {
      const d = sub(m, g.ctr); if (Math.abs(dot(d, g.n)) > g.rad || len(d) > 1.5 * g.rad) return false;
      const x = dot(d, g.ex), y = dot(d, g.ey); let ins = false;
      for (let k = 0, j = g.q2.length - 1; k < g.q2.length; j = k++) { const a = g.q2[k], b = g.q2[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) ins = !ins; }
      return ins;
    };
    const inHoleM = m => {
      for (const h of holes) { const d = sub(m, h.o), ax = dot(d, h.z); if (len(sub(d, h.z.map(v => v * ax))) < h.r) return true; }
      for (const g of polys) if (inPoly(g, m)) return true;
      return false;
    };
    const inHole = (a, b, c) => (holes.length || polys.length) && inHoleM([(P[a] + P[b] + P[c]) / 3, (P[a + 1] + P[b + 1] + P[c + 1]) / 3, (P[a + 2] + P[b + 2] + P[c + 2]) / 3]);
    /* Rasterzellen, die eine Bohrung berühren, fein unterteilen (sonst fehlt um das Loch ein eckiges Feld
     * von Zellgröße): Punkte und Normalen dort neu auswerten. */
    const ctrs = holes.map(h => [h.o, h.r]).concat(polys.map(g => [g.ctr, g.rad]));
    const xP = [], xN = []; let nX = NU * NV;
    const evalPN = (u, v) => {
      const su = findSpan(Uu, du, nu, u), sv = findSpan(Uv, dv, nv, v), a = ders1(Uu, du, su, u), b = ders1(Uv, dv, sv, v);
      let x = 0, y = 0, z = 0, ux = 0, uy = 0, uz = 0, vx = 0, vy = 0, vz = 0;
      for (let k = 0; k <= du; k++) {
        const row = grid[su - du + k];
        for (let l = 0; l <= dv; l++) {
          const q = row[sv - dv + l], w = a.N[k] * b.N[l], wu = a.D[k] * b.N[l], wv = a.N[k] * b.D[l];
          x += w * q[0]; y += w * q[1]; z += w * q[2]; ux += wu * q[0]; uy += wu * q[1]; uz += wu * q[2]; vx += wv * q[0]; vy += wv * q[1]; vz += wv * q[2];
        }
      }
      const n = nrm([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]), sg = same ? 1 : -1;
      return [x, y, z, sg * n[0], sg * n[1], sg * n[2]];
    };
    const tri = [];
    for (let i = 0; i + 1 < NU; i++) for (let j = 0; j + 1 < NV; j++) {
      const a = i * NV + j, b = (i + 1) * NV + j, c = (i + 1) * NV + j + 1, d = i * NV + j + 1;
      if (ctrs.length) {
        const m = [0, 0, 0]; for (const q of [a, b, c, d]) for (let k = 0; k < 3; k++) m[k] += P[q * 3 + k] / 4;
        let cs = 0; for (const q of [a, b, c, d]) cs = Math.max(cs, len(sub([P[q * 3], P[q * 3 + 1], P[q * 3 + 2]], m)));
        if (ctrs.some(([o, r]) => len(sub(m, o)) < r + cs)) {
          const S = 24, base = nX;
          for (let si = 0; si <= S; si++) for (let sj = 0; sj <= S; sj++) {
            const e = evalPN(us[i] + (us[i + 1] - us[i]) * si / S, vs[j] + (vs[j + 1] - vs[j]) * sj / S);
            xP.push(e[0], e[1], e[2]); xN.push(e[3], e[4], e[5]); nX++;
          }
          const at = (si, sj) => base + si * (S + 1) + sj, pp = q => { const o = (q - NU * NV) * 3; return [xP[o], xP[o + 1], xP[o + 2]]; };
          for (let si = 0; si < S; si++) for (let sj = 0; sj < S; sj++) {
            const A = at(si, sj), B = at(si + 1, sj), C = at(si + 1, sj + 1), D = at(si, sj + 1);
            for (const [p, q, r] of [[A, B, C], [A, C, D]]) {
              const P1 = pp(p), P2 = pp(q), P3 = pp(r);
              if (inHoleM([(P1[0] + P2[0] + P3[0]) / 3, (P1[1] + P2[1] + P3[1]) / 3, (P1[2] + P2[2] + P3[2]) / 3])) continue;
              if (same) tri.push(p, q, r); else tri.push(p, r, q);
            }
          }
          continue;
        }
      }
      for (const [p, q, r] of [[a, b, c], [a, c, d]]) {
        if (inHole(p * 3, q * 3, r * 3)) continue;
        if (same) tri.push(p, q, r); else tri.push(p, r, q);
      }
    }
    const net = [];   // Kontrollnetz als Liniensegmente
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { if (j + 1 < nv) net.push(grid[i][j], grid[i][j + 1]); if (i + 1 < nu) net.push(grid[i][j], grid[i + 1][j]); }
    if (xP.length) {   // fein unterteilte Zellen anhängen
      const P2 = new Float64Array(P.length + xP.length), N2 = new Float64Array(Nn.length + xN.length);
      P2.set(P); P2.set(xP, P.length); N2.set(Nn); N2.set(xN, Nn.length);
      return { P: P2, N: N2, tri, nu, nv, du, dv, net };
    }
    return { P, N: Nn, tri, nu, nv, du, dv, net };
  }
  // ebene Fläche: Ränder in die Ebene legen und triangulieren (Löcher als Innenränder)
  function planeMesh(ax, same, loops) {
    if (!ax || !loops.length || !App.earcut) return null;
    const rings = [], all = [];
    const outer = loops.find(l => l.outer); const order = [outer].concat(loops.filter(l => l !== outer));
    for (const l of order) { if (l.pts.length < 3) continue; rings.push(l.pts.map(p => { const d = sub(p, ax.o); return { x: dot(d, ax.x), y: dot(d, ax.y) }; })); l.pts.forEach(p => all.push(p)); }
    if (!rings.length) return null;
    const r = App.earcut(rings); if (!r || !r.tris.length) return null;
    const P = new Float64Array(all.length * 3), N = new Float64Array(all.length * 3), n = same ? ax.z : ax.z.map(v => -v);
    all.forEach((p, i) => { P[i * 3] = p[0]; P[i * 3 + 1] = p[1]; P[i * 3 + 2] = p[2]; N[i * 3] = n[0]; N[i * 3 + 1] = n[1]; N[i * 3 + 2] = n[2]; });
    const tri = [];
    for (const [a, b, c] of r.tris) {
      const A = r.V[a], B = r.V[b], C = r.V[c], ar = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      if (Math.abs(ar) < 1e-18) continue;
      if ((ar > 0) === same) tri.push(a, b, c); else tri.push(a, c, b);
    }
    return { P, N, tri };
  }
  // Zylinder (Passbohrung): Winkel- und Höhenbereich aus dem Rand, dann Raster
  function cylMesh(ax, r, same, loops) {
    const l = loops.find(q => q.outer); if (!ax || !l || l.pts.length < 3) return null;
    let a0 = Infinity, a1 = -Infinity, h0 = Infinity, h1 = -Infinity, prev = null;
    const AH = [];
    for (const p of l.pts) {
      const d = sub(p, ax.o); let a = Math.atan2(dot(d, ax.y), dot(d, ax.x));
      if (prev != null) { while (a - prev > Math.PI) a -= 2 * Math.PI; while (a - prev < -Math.PI) a += 2 * Math.PI; }
      prev = a; a0 = Math.min(a0, a); a1 = Math.max(a1, a);
      const h = dot(d, ax.z); h0 = Math.min(h0, h); h1 = Math.max(h1, h);
      AH.push([a, h]);
    }
    /* Höhenbereich je Winkel aus den Randkurven (Bohrung durch einen schrägen Flansch: der Rand ist keine
     * Höhenlinie); senkrechte Nahtkanten (gleicher Winkel) zählen nicht. */
    const hAt = a => {
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < AH.length; k++) {
        const A = AH[k], B = AH[(k + 1) % AH.length]; if (Math.abs(B[0] - A[0]) < 1e-9) continue;
        if ((a - A[0]) * (a - B[0]) > 1e-12) continue;
        const t = Math.min(1, Math.max(0, (a - A[0]) / (B[0] - A[0]))), h = A[1] + (B[1] - A[1]) * t;
        lo = Math.min(lo, h); hi = Math.max(hi, h);
      }
      return lo < hi ? [lo, hi] : [h0, h1];
    };
    const NA = Math.max(4, Math.ceil(48 * (a1 - a0) / (2 * Math.PI))), NH = 2, P = new Float64Array((NA + 1) * NH * 3), N = new Float64Array((NA + 1) * NH * 3);
    for (let i = 0; i <= NA; i++) {
      const a = a0 + (a1 - a0) * i / NA, c = Math.cos(a), s = Math.sin(a), rd = [c * ax.x[0] + s * ax.y[0], c * ax.x[1] + s * ax.y[1], c * ax.x[2] + s * ax.y[2]];
      const hh = hAt(a);
      for (let j = 0; j < NH; j++) {
        const h = hh[j ? 1 : 0], o = (i * NH + j) * 3, sg = same ? 1 : -1;
        for (let k = 0; k < 3; k++) { P[o + k] = ax.o[k] + r * rd[k] + h * ax.z[k]; N[o + k] = sg * rd[k]; }
      }
    }
    const tri = [];   // Zylindernormale = radial = Su × Sv bei (Winkel, Höhe)
    for (let i = 0; i < NA; i++) { const a = i * NH, b = (i + 1) * NH, c = b + 1, d = a + 1; if (same) tri.push(a, b, c, a, c, d); else tri.push(a, c, b, a, d, c); }
    return { P, N, tri };
  }

  // ---------- Körper aus dem CAD-Kern (getrimmte Flächen): Netz und Normalen von OpenCascade ----------
  function occModel(shape) {
    const OC = shape.__OC || window.MeshOCC; if (!OC || !OC.isReady || !OC.isReady()) return null;
    const oc = OC.oc, F = OC.faces(shape), q = shape.__tess || [0.05, 0.08], t = OC.tess(shape, q[0], q[1], true), nf = F.length;
    const acc = F.map(() => ({ P: [], N: [] }));
    for (let i = 0; i < t.grp.length; i++) {
      const a = acc[t.grp[i]], o = i * 9, S = t.soup, Nn = t.nrm;
      const ux = S[o + 3] - S[o], uy = S[o + 4] - S[o + 1], uz = S[o + 5] - S[o + 2], vx = S[o + 6] - S[o], vy = S[o + 7] - S[o + 1], vz = S[o + 8] - S[o + 2];
      const fn = nrm([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]);
      for (let k = 0; k < 3; k++) {
        a.P.push(S[o + 3 * k], S[o + 3 * k + 1], S[o + 3 * k + 2]);
        const q = Nn ? [Nn[o + 3 * k], Nn[o + 3 * k + 1], Nn[o + 3 * k + 2]] : [NaN];
        if (q.every(isFinite)) a.N.push(q[0], q[1], q[2]); else a.N.push(fn[0], fn[1], fn[2]);
      }
    }
    const faces = [], stats = { bs: 0, plane: 0, cyl: 0, other: 0, sizes: [], ctrl: 0, solids: OC.splitBodies ? OC.splitBodies(shape).length : 1 };
    acc.forEach((a, fi) => {
      if (!a.P.length) return;
      const n = a.P.length / 3, tri = new Uint32Array(n); for (let i = 0; i < n; i++) tri[i] = i;
      faces.push({ P: new Float32Array(a.P), N: new Float32Array(a.N), tri, net: null });
      const ty = OC.faceType(shape, fi);
      if (/BSpline|Bezier/.test(ty)) {
        stats.bs++;
        try { const ad = new oc.BRepAdaptor_Surface(F[fi], true), nu = ad.NbUPoles(), nv = ad.NbVPoles(); ad.delete(); stats.sizes.push([nu, nv]); stats.ctrl += nu * nv; } catch (e) { /* Polzahl unbekannt */ }
      } else if (/Plane/.test(ty)) stats.plane++; else if (/Cylinder/.test(ty)) stats.cyl++; else stats.other++;
    });
    // Flächenränder: jede Kante einmal abtasten; Kanten, die nicht genau zwei Flächen begrenzen, zählen als offen/mehrfach
    const edges = [], E = [], ex = (s0, k) => { const out = [], e = new oc.TopExp_Explorer(s0, oc.TopAbs_ShapeEnum[k], oc.TopAbs_ShapeEnum.TopAbs_SHAPE); for (; e.More(); e.Next()) out.push(e.Current()); e.delete(); return out; };
    F.forEach(f => ex(f, 'TopAbs_EDGE').forEach(e => { const r = E.find(q => q.e.IsSame(e)); if (r) r.n++; else E.push({ e, n: 1 }); }));
    let open = 0, multi = 0;
    for (const r of E) {
      if (r.n === 1) { if (oc.BRep_Tool.Degenerated(oc.TopoDS.Edge(r.e))) continue; open++; }   // zu einem Punkt entartet (Spitze einer Fläche): keine offene Kante
      else if (r.n > 2) multi++;
      try {
        const ca = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(r.e)), t0 = ca.FirstParameter(), t1 = ca.LastParameter(), pl = [];
        for (let i = 0; i <= 48; i++) { const p = ca.Value(t0 + (t1 - t0) * i / 48); pl.push([p.X(), p.Y(), p.Z()]); p.delete(); }
        ca.delete(); edges.push(pl);
      } catch (e) { /* Kante ohne Kurve (entartet) */ }
    }
    // Seam-Kanten (einer Fläche zweimal zugeordnet) zählen im Explorer doppelt -> nicht als „mehrfach“ werten
    return { faces, edges, stats, topo: { edges: E.length, open, multi } };
  }

  // ---------- Dialog -------------------------------------------------------------------------------
  let dom = null;
  function css() {
    if (document.getElementById('stepPrevCss')) return;
    const st = document.createElement('style'); st.id = 'stepPrevCss';
    st.textContent = '#stepPrevModal .modal{width:min(1240px,100%);height:min(800px,92vh)}'
      + '#stepPrevModal .xp-main{flex:1;min-height:0;display:flex}'
      + '#stepPrevModal .xp-view{flex:1;min-width:0;min-height:180px;position:relative;overflow:hidden;background:var(--bg2,#0c0f13)}'
      + '#stepPrevModal .xp-view canvas{position:absolute;inset:0;width:100%;height:100%;display:block}'
      + '#stepPrevModal .xp-side{width:290px;border-left:1px solid var(--line);overflow:auto;padding:8px 10px;font-size:12px}'
      + '#stepPrevModal .xp-row{display:flex;align-items:center;gap:6px;margin:6px 0}'
      + '#stepPrevModal .xp-row label{color:var(--muted);min-width:78px}'
      + '#stepPrevModal .xp-row input[type=range]{flex:1}'
      + '#stepPrevModal .xp-meta{color:var(--muted);font-size:11.5px;line-height:1.5;margin-top:8px;border-top:1px solid var(--line);padding-top:6px}'
      + '#stepPrevModal .xp-help{color:var(--muted);font-size:11px;line-height:1.45;margin-top:8px;border-top:1px solid var(--line);padding-top:6px}'
      + '#stepPrevModal .xp-ok{color:var(--good)}#stepPrevModal .xp-bad{color:var(--accent2)}'
      + '#stepPrevModal .xp-note{color:var(--txt);margin-top:6px}'
      + '#stepPrevModal .foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap}'
      + '#stepPrevModal .xp-sum{flex:1;color:var(--muted);font-size:12px}'
      + '#stepPrevModal .xp-hint{position:absolute;left:10px;top:8px;color:var(--muted);font-size:11px;pointer-events:none;text-shadow:0 0 3px #000}'
      + '#stepPrevModal .xp-wait{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:13px;pointer-events:none}'
      + '@media (max-width:760px){#stepPrevModal .xp-main{flex-direction:column}#stepPrevModal .xp-side{width:auto;max-height:36%;border-left:0;border-top:1px solid var(--line)}}';
    document.head.appendChild(st);
  }
  function build() {
    if (dom) return dom;
    css();
    const bd = document.createElement('div'); bd.className = 'modal-backdrop'; bd.id = 'stepPrevModal';
    bd.innerHTML = '<div class="modal"><div class="head"><h2 class="xp-title"></h2><span style="flex:1"></span><button class="close-x xp-x">×</button></div>'
      + '<div class="xp-main"><div class="xp-view"><canvas class="xp-gl"></canvas><canvas class="xp-ov"></canvas><div class="xp-hint"></div><div class="xp-wait"></div></div>'
      + '<div class="xp-side">'
      + '<div class="xp-row"><label class="l-mode"></label><select class="xp-mode"></select></div>'
      + '<div class="xp-row xp-zr"><label class="l-n"></label><input type="range" class="xp-n" min="8" max="160" step="2"><span class="xp-nv" style="min-width:20px;text-align:right"></span></div>'
      + '<div class="xp-row xp-zr"><label class="l-dir"></label><select class="xp-dir"></select></div>'
      + '<div class="xp-row"><label style="min-width:0;display:flex;align-items:center;gap:5px"><input type="checkbox" class="xp-edges"> <span class="l-edges"></span></label></div>'
      + '<div class="xp-row"><label style="min-width:0;display:flex;align-items:center;gap:5px"><input type="checkbox" class="xp-net"> <span class="l-net"></span></label></div>'
      + '<div class="xp-meta"></div><div class="xp-help"></div></div></div>'
      + '<div class="foot"><span class="xp-sum"></span><button class="xp-cancel"></button><button class="primary xp-save"></button></div></div>';
    document.body.appendChild(bd);
    const q = s => bd.querySelector(s);
    dom = { bd, title: q('.xp-title'), x: q('.xp-x'), view: q('.xp-view'), gl: q('.xp-gl'), ov: q('.xp-ov'), hint: q('.xp-hint'), wait: q('.xp-wait'), side: q('.xp-side'),
      mode: q('.xp-mode'), n: q('.xp-n'), nv: q('.xp-nv'), dir: q('.xp-dir'), edges: q('.xp-edges'), net: q('.xp-net'), meta: q('.xp-meta'), help: q('.xp-help'),
      sum: q('.xp-sum'), cancel: q('.xp-cancel'), save: q('.xp-save') };
    const store = () => { try { localStorage.setItem('hw_stepPrev', JSON.stringify({ mode: V.mode, n: V.stripes, dir: V.dir, edges: V.showEdges, net: V.showNet })); } catch (e) {} };
    dom.mode.onchange = () => { V.mode = dom.mode.value; zebraRows(); store(); draw(); };
    dom.n.oninput = () => { V.stripes = +dom.n.value; dom.nv.textContent = V.stripes; store(); draw(); };
    dom.dir.onchange = () => { V.dir = dom.dir.value; store(); draw(); };
    dom.edges.onchange = () => { V.showEdges = dom.edges.checked; store(); draw(); };
    dom.net.onchange = () => { V.showNet = dom.net.checked; store(); draw(); };
    dom.x.title = T('Abbrechen (Esc)');
    dom.x.onclick = dom.cancel.onclick = () => close(false);
    dom.save.onclick = () => close(true);
    bd.addEventListener('mousedown', e => { if (e.target === bd) close(false); });
    window.addEventListener('keydown', e => {
      if (!bd.classList.contains('open')) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); }
      else if (e.key === 'Enter' && !(document.activeElement && /INPUT|SELECT/.test(document.activeElement.tagName))) { e.preventDefault(); e.stopPropagation(); close(true); }
    }, true);
    bindMouse(dom.ov);
    if (window.ViewCube && ViewCube.midDbl) ViewCube.midDbl(dom.ov, (x, y) => setPivotAt(x, y));
    if (window.ViewCube && ViewCube.home) ViewCube.home({ canvas: () => dom.ov, reset: resetView, redraw: () => draw(), active: () => bd.classList.contains('open') });
    window.addEventListener('resize', () => { if (bd.classList.contains('open')) draw(); });
    return dom;
  }
  function zebraRows() { bd_qsa('.xp-zr').forEach(el => { el.style.display = V.mode === 'zebra' ? '' : 'none'; }); }
  const bd_qsa = s => Array.from(dom.bd.querySelectorAll(s));

  // ---------- Zustand / Kamera (wie stlpreview.js: Z oben, orthografisch) --------------------------
  const V = { mdl: null, perm: [0, 1, 2], sg: [1, 1, 1], mc: [0, 0, 0], R: 1, pivot: null, yaw: YAW0, pitch: PITCH0, zoom: 1, px: 0, py: 0, W: 0, H: 0,
    mode: 'zebra', stripes: 40, dir: 'h', showEdges: true, showNet: false, resolve: null, bb: null };
  try { const s = JSON.parse(localStorage.getItem('hw_stepPrev') || 'null'); if (s) { if (s.mode === 'shade' || s.mode === 'zebra') V.mode = s.mode; if (s.n >= 8 && s.n <= 160) V.stripes = s.n; if (s.dir === 'v' || s.dir === 'h') V.dir = s.dir; V.showEdges = s.edges !== false; V.showNet = !!s.net; } } catch (e) {}
  function mat() {
    const c = Math.cos(V.yaw), s = Math.sin(V.yaw), cp = Math.cos(V.pitch), sp = Math.sin(V.pitch);
    return [c, -s, 0, s * sp, c * sp, cp, -s * cp, -c * cp, sp];   // Zeilen: rechts, oben, zum Betrachter
  }
  const ctr = () => V.pivot || V.mc;
  const scale = () => 0.45 * Math.min(V.W, V.H) / V.R * V.zoom;
  // Dateikoordinaten -> Ansichtskoordinaten (flachste Ausdehnung nach oben, rechtshändig)
  const toView = (x, y, z) => { const p = [x, y, z]; return [V.sg[0] * p[V.perm[0]], V.sg[1] * p[V.perm[1]], V.sg[2] * p[V.perm[2]]]; };
  function proj(x, y, z, M) {
    M = M || mat(); const C = ctr(), dx = x - C[0], dy = y - C[1], dz = z - C[2], s = scale();
    return { x: V.W / 2 + V.px + s * (M[0] * dx + M[1] * dy + M[2] * dz), y: V.H / 2 + V.py - s * (M[3] * dx + M[4] * dy + M[5] * dz), d: -(M[6] * dx + M[7] * dy + M[8] * dz) };
  }
  function resetView() { V.yaw = YAW0; V.pitch = PITCH0; V.zoom = 1; V.px = 0; V.py = 0; V.pivot = null; }
  function setPivotAt(x, y) {
    if (!V.mdl) return false;
    const M = mat(), each = cb => { for (const f of V.mdl.faces) { const P = f.vP, st = Math.max(3, Math.floor(P.length / 3 / 20000) * 3); for (let i = 0; i < P.length; i += st) cb(P[i], P[i + 1], P[i + 2]); } };
    const p = window.ViewCube && ViewCube.pickNear ? ViewCube.pickNear(x, y, each, (a, b, c) => proj(a, b, c, M), 14) : null;
    if (!p) return false;
    const q = proj(p[0], p[1], p[2], M);
    V.px = q.x - V.W / 2; V.py = q.y - V.H / 2; V.pivot = p; draw(); return true;
  }
  function bindMouse(cv) {
    let drag = null;
    cv.style.cursor = 'grab';
    cv.addEventListener('mousedown', e => { e.preventDefault(); drag = { b: e.button, x: e.clientX, y: e.clientY }; cv.style.cursor = 'grabbing'; });
    window.addEventListener('mousemove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
      if (drag.b === 0) { V.yaw += dx * 0.01; V.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, V.pitch + dy * 0.01)); }
      else { V.px += dx; V.py += dy; }
      draw();
    });
    window.addEventListener('mouseup', () => { if (drag) { drag = null; cv.style.cursor = 'grab'; } });
    cv.addEventListener('contextmenu', e => e.preventDefault());
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left - V.W / 2, my = e.clientY - r.top - V.H / 2, f = Math.exp(-e.deltaY * 0.0015);
      V.zoom *= f; V.px = mx - f * (mx - V.px); V.py = my - f * (my - V.py); draw();
    }, { passive: false });
    cv.addEventListener('dblclick', e => { if (e.button === 0) { resetView(); draw(); } });
  }

  // ---------- WebGL2 -------------------------------------------------------------------------------
  let gl = null, prog = null, glFailed = false;
  const VS = '#version 300 es\nin vec3 aP;in vec3 aN;uniform mat3 uM;uniform vec3 uC;uniform vec3 uMc;uniform vec2 uS;uniform vec2 uPan;uniform float uR;uniform float uZo;out vec3 vN;\n'
    + 'void main(){vec3 v=uM*(aP-uC);vec3 w=uM*(aP-uMc);vN=uM*aN;gl_Position=vec4(v.x*uS.x+uPan.x,v.y*uS.y+uPan.y,-w.z/(uR*1.8)+uZo,1.0);}';
  // uMode 0 = schattiert (Flächenfarbe), 1 = Zebra, 2 = Linie in uCol
  const FS = '#version 300 es\nprecision highp float;in vec3 vN;uniform vec3 uCol;uniform int uMode;uniform float uK;uniform int uDir;out vec4 o;\n'
    + 'void main(){if(uMode==2){o=vec4(uCol,1.0);return;}\n'
    + 'vec3 n=normalize(vN);if(!gl_FrontFacing)n=-n;\n'
    + 'vec3 L=normalize(vec3(-0.35,0.55,0.75));float d=max(dot(n,L),0.0);\n'
    + 'if(uMode==1){vec3 r=reflect(vec3(0.0,0.0,-1.0),n);float c=uDir==1?r.x:r.y;float s=acos(clamp(c,-1.0,1.0))*uK/3.14159265;\n'
    + 'float t=abs(fract(s)-0.5)*2.0;float w=clamp(fwidth(s)*2.0,0.0005,0.5);float z=smoothstep(0.5-w,0.5+w,t);\n'
    + 'vec3 base=mix(vec3(0.05),vec3(0.97),z);if(!gl_FrontFacing)base*=vec3(1.0,0.55,0.5);o=vec4(base*(0.82+0.18*d),1.0);return;}\n'
    + 'vec3 c=uCol;float a=0.28;if(!gl_FrontFacing){c=vec3(0.95,0.22,0.20);a=0.6;}\n'
    + 'float h=pow(max(dot(n,normalize(L+vec3(0,0,1))),0.0),40.0);o=vec4(c*(a+(1.0-a)*d)+vec3(0.18*h),1.0);}';
  function initGl() {
    if (gl || glFailed) return gl;
    try {
      gl = dom.gl.getContext('webgl2', { antialias: true, preserveDrawingBuffer: false });
      if (!gl) throw new Error('no webgl2');
      const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
      prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      prog.u = {}; for (const k of ['uM', 'uC', 'uMc', 'uS', 'uPan', 'uR', 'uZo', 'uCol', 'uMode', 'uK', 'uDir']) prog.u[k] = gl.getUniformLocation(prog, k);
      prog.aP = gl.getAttribLocation(prog, 'aP'); prog.aN = gl.getAttribLocation(prog, 'aN');
    } catch (e) { console.warn('STEP-Vorschau: WebGL2 nicht verfügbar, 2D-Rückfall', e); gl = null; glFailed = true; }
    return gl;
  }
  const GLB = [];   // angelegte Puffer/VAOs zum Freigeben
  function vao(P, N, idx) {
    const va = gl.createVertexArray(); gl.bindVertexArray(va); GLB.push(['v', va]);
    const bp = gl.createBuffer(); GLB.push(['b', bp]); gl.bindBuffer(gl.ARRAY_BUFFER, bp); gl.bufferData(gl.ARRAY_BUFFER, P, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(prog.aP); gl.vertexAttribPointer(prog.aP, 3, gl.FLOAT, false, 0, 0);
    if (N) { const bn = gl.createBuffer(); GLB.push(['b', bn]); gl.bindBuffer(gl.ARRAY_BUFFER, bn); gl.bufferData(gl.ARRAY_BUFFER, N, gl.STATIC_DRAW); gl.enableVertexAttribArray(prog.aN); gl.vertexAttribPointer(prog.aN, 3, gl.FLOAT, false, 0, 0); }
    else { gl.disableVertexAttribArray(prog.aN); gl.vertexAttrib3f(prog.aN, 0, 0, 1); }
    if (idx) { const bi = gl.createBuffer(); GLB.push(['b', bi]); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bi); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); }
    gl.bindVertexArray(null);
    return va;
  }
  function upload() {
    if (!gl || !V.mdl) return;
    for (const f of V.mdl.faces) { f.vao = vao(f.vP, f.vN, f.vI); f.cnt = f.vI.length; f.big = f.vI instanceof Uint32Array; }
    const L = V.mdl.lines;
    V.mdl.edgeVao = L.edges.length ? vao(L.edges, null, null) : null;
    V.mdl.netVao = L.net && L.net.length ? vao(L.net, null, null) : null;
  }
  function freeGl() {
    if (!gl) return;
    for (const [k, o] of GLB) { if (k === 'v') gl.deleteVertexArray(o); else gl.deleteBuffer(o); }
    GLB.length = 0;
  }
  function sizeCanvas(cv) {
    const dpr = window.devicePixelRatio || 1, r = dom.view.getBoundingClientRect();
    V.W = r.width; V.H = r.height;
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return dpr;
  }

  function draw() {
    if (!dom || !dom.bd.classList.contains('open')) return;
    const dpr = sizeCanvas(dom.ov); sizeCanvas(dom.gl);
    if (!(V.W > 0 && V.H > 0)) return;
    const M = mat(), s = scale(), C = ctr();
    const o = dom.ov.getContext('2d'); o.setTransform(dpr, 0, 0, dpr, 0, 0); o.clearRect(0, 0, V.W, V.H);
    if (!V.mdl) { if (initGl()) { gl.viewport(0, 0, dom.gl.width, dom.gl.height); gl.clearColor(0.047, 0.059, 0.075, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); } return; }
    if (initGl()) {
      gl.viewport(0, 0, dom.gl.width, dom.gl.height);
      gl.clearColor(0.047, 0.059, 0.075, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE);
      gl.useProgram(prog);
      gl.uniformMatrix3fv(prog.u.uM, true, M);
      gl.uniform3fv(prog.u.uC, C); gl.uniform3fv(prog.u.uMc, V.mc);
      gl.uniform2f(prog.u.uS, 2 * s / V.W, 2 * s / V.H); gl.uniform2f(prog.u.uPan, 2 * V.px / V.W, -2 * V.py / V.H);
      gl.uniform1f(prog.u.uR, V.R); gl.uniform1f(prog.u.uZo, 0);
      gl.uniform1i(prog.u.uMode, V.mode === 'zebra' ? 1 : 0); gl.uniform1f(prog.u.uK, V.stripes); gl.uniform1i(prog.u.uDir, V.dir === 'v' ? 1 : 0);
      V.mdl.faces.forEach((f, i) => {
        if (!f.vao) return;
        gl.uniform3fv(prog.u.uCol, FACE_COLS[i % FACE_COLS.length]); gl.bindVertexArray(f.vao);
        gl.drawElements(gl.TRIANGLES, f.cnt, f.big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
      });
      gl.uniform1i(prog.u.uMode, 2); gl.uniform1f(prog.u.uZo, -0.002);
      if (V.showNet && V.mdl.netVao) { gl.uniform3f(prog.u.uCol, 0.95, 0.35, 0.85); gl.bindVertexArray(V.mdl.netVao); gl.drawArrays(gl.LINES, 0, V.mdl.lines.net.length / 3); }
      if (V.showEdges && V.mdl.edgeVao) { gl.uniform3f(prog.u.uCol, 1.0, 0.62, 0.15); gl.bindVertexArray(V.mdl.edgeVao); gl.drawArrays(gl.LINES, 0, V.mdl.lines.edges.length / 3); }
      gl.bindVertexArray(null);
    } else draw2d(o, M);
    drawAxes(o, M);
    if (V.pivot && window.ViewCube && ViewCube.drawPivot) { const q = proj(V.pivot[0], V.pivot[1], V.pivot[2], M); ViewCube.drawPivot(o, q.x, q.y); }
  }
  // 2D-Rückfall: Maler-Algorithmus, Zebra je Dreieck aus der Dreiecksnormalen, ausgedünnt
  function draw2d(o, M) {
    o.fillStyle = '#0c0f13'; o.fillRect(0, 0, V.W, V.H);
    const tris = [];
    V.mdl.faces.forEach((f, fi) => {
      const P = f.vP, Nn = f.vN, I = f.vI, n = I.length / 3, st = Math.max(1, Math.ceil(n / 40000));
      for (let t = 0; t < n; t += st) {
        const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
        const A = proj(P[a], P[a + 1], P[a + 2], M), B = proj(P[b], P[b + 1], P[b + 2], M), Cc = proj(P[c], P[c + 1], P[c + 2], M);
        const nx = (Nn[a] + Nn[b] + Nn[c]) / 3, ny = (Nn[a + 1] + Nn[b + 1] + Nn[c + 1]) / 3, nz = (Nn[a + 2] + Nn[b + 2] + Nn[c + 2]) / 3;
        tris.push({ A, B, C: Cc, d: A.d + B.d + Cc.d, n: [M[0] * nx + M[1] * ny + M[2] * nz, M[3] * nx + M[4] * ny + M[5] * nz, M[6] * nx + M[7] * ny + M[8] * nz], fi });
      }
    });
    tris.sort((p, q) => p.d - q.d);
    for (const t of tris) {
      let n = nrm(t.n); if (n[2] < 0) n = n.map(v => -v);
      const d = Math.max(0, n[0] * -0.35 + n[1] * 0.55 + n[2] * 0.75);
      let col;
      if (V.mode === 'zebra') { const r = [2 * n[2] * n[0], 2 * n[2] * n[1], -1 + 2 * n[2] * n[2]], c = V.dir === 'v' ? r[0] : r[1], s = Math.acos(Math.max(-1, Math.min(1, c))) * V.stripes / Math.PI; const k = (Math.abs((s % 1) - 0.5) * 2 > 0.5 ? 0.97 : 0.05) * (0.82 + 0.18 * d); col = [k, k, k]; }
      else { const c = FACE_COLS[t.fi % FACE_COLS.length], k = 0.35 + 0.65 * d; col = c.map(v => v * k); }
      o.fillStyle = 'rgb(' + col.map(v => Math.round(v * 255)).join(',') + ')';
      o.beginPath(); o.moveTo(t.A.x, t.A.y); o.lineTo(t.B.x, t.B.y); o.lineTo(t.C.x, t.C.y); o.closePath(); o.fill();
    }
  }
  function drawAxes(o, M) {   // Achsen der DATEI (nicht der Ansicht)
    const x0 = 46, y0 = V.H - 40, L = 28, ax = [[1, 0, 0, '#ff6b6b', 'X'], [0, 1, 0, '#57d38c', 'Y'], [0, 0, 1, '#4aa3ff', 'Z']];
    ax.map(a => { const v = toView(a[0], a[1], a[2]); return { a, sx: M[0] * v[0] + M[1] * v[1] + M[2] * v[2], sy: M[3] * v[0] + M[4] * v[1] + M[5] * v[2], d: M[6] * v[0] + M[7] * v[1] + M[8] * v[2] }; })
      .sort((p, q) => p.d - q.d)
      .forEach(q => {
        const ex = x0 + q.sx * L, ey = y0 - q.sy * L;
        o.strokeStyle = q.a[3]; o.lineWidth = 2; o.beginPath(); o.moveTo(x0, y0); o.lineTo(ex, ey); o.stroke();
        o.fillStyle = q.a[3]; o.font = 'bold 11px system-ui'; o.textAlign = 'center'; o.textBaseline = 'middle';
        o.fillText(q.a[4], x0 + q.sx * (L + 9), y0 - q.sy * (L + 9));
      });
  }

  // ---------- Modell für die Anzeige vorbereiten ---------------------------------------------------
  function prepare(m) {
    // Begrenzung: flachste Ausdehnung nach oben
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const f of m.faces) { const P = f.P; for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { const v = P[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; } }
    if (!isFinite(mn[0])) return false;
    const ext = mx.map((v, k) => v - mn[k]);
    let up = 2; if (ext[0] < ext[up]) up = 0; if (ext[1] < ext[up]) up = 1;
    // rechtshändige Umordnung: oben = Achse „up“, Spannweite/Länge waagerecht
    V.perm = up === 2 ? [0, 1, 2] : up === 1 ? [0, 2, 1] : [1, 2, 0];
    V.sg = up === 1 ? [1, -1, 1] : [1, 1, 1];
    const tv = (P, out) => { for (let i = 0; i < P.length; i += 3) { const v = toView(P[i], P[i + 1], P[i + 2]); out[i] = v[0]; out[i + 1] = v[1]; out[i + 2] = v[2]; } return out; };
    for (const f of m.faces) {
      f.vP = tv(f.P, new Float32Array(f.P.length)); f.vN = tv(f.N, new Float32Array(f.N.length));
      const nV = f.P.length / 3; f.vI = nV > 65535 ? new Uint32Array(f.tri) : new Uint16Array(f.tri);
    }
    const seg = (polys, out) => { for (const p of polys) for (let i = 0; i + 1 < p.length; i++) { const a = toView(p[i][0], p[i][1], p[i][2]), b = toView(p[i + 1][0], p[i + 1][1], p[i + 1][2]); out.push(a[0], a[1], a[2], b[0], b[1], b[2]); } return out; };
    const edges = new Float32Array(seg(m.edges, []));
    let net = null;
    if (m.stats.ctrl <= 250000) { const a = []; for (const f of m.faces) if (f.net) for (let i = 0; i + 1 < f.net.length; i += 2) { const p = toView(f.net[i][0], f.net[i][1], f.net[i][2]), q = toView(f.net[i + 1][0], f.net[i + 1][1], f.net[i + 1][2]); a.push(p[0], p[1], p[2], q[0], q[1], q[2]); } net = new Float32Array(a); }
    m.lines = { edges, net };
    const vmn = toView(mn[0], mn[1], mn[2]), vmx = toView(mx[0], mx[1], mx[2]);
    const lo = vmn.map((v, k) => Math.min(v, vmx[k])), hi = vmn.map((v, k) => Math.max(v, vmx[k]));
    V.bb = { mn, mx }; V.mc = lo.map((v, k) => (v + hi[k]) / 2); V.R = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 || 1;
    return true;
  }

  // ---------- Öffnen / Schließen -------------------------------------------------------------------
  const fmt = x => (Math.abs(x) >= 100 ? x.toFixed(1) : x.toFixed(2)).replace(/\.?0+$/, '') || '0';
  const fmtBytes = b => b > 1048576 ? (b / 1048576).toFixed(2) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' kB';
  const fmtInt = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  function sideInfo(bytes, note) {
    const m = V.mdl, lines = [];
    if (note) lines.push('<div class="xp-note">' + esc(note) + '</div>');
    if (m) {
      const st = m.stats, B = V.bb, sz = B.mx.map((v, k) => v - B.mn[k]);
      lines.push(fmt(sz[0]) + ' × ' + fmt(sz[1]) + ' × ' + fmt(sz[2]) + ' mm (X × Y × Z)');
      const kinds = [st.bs ? st.bs + ' ' + T('B-Spline') : '', st.plane ? st.plane + ' ' + T('eben') : '', st.cyl ? st.cyl + ' ' + T('Zylinder') : ''].filter(Boolean).join(', ');
      lines.push(fmtInt(m.faces.length) + ' ' + T('Flächen') + (kinds ? ' (' + kinds + ')' : ''));
      if (st.other) lines.push('<span class="xp-bad">⚠ ' + st.other + ' ' + T('Flächen nicht darstellbar') + '</span>');
      if (st.sizes.length) {
        const big = st.sizes.slice().sort((a, b) => b[0] * b[1] - a[0] * a[1]).slice(0, 4).map(s => s[0] + ' × ' + s[1]).join(', ');
        lines.push(T('Kontrollpunkte') + ': ' + fmtInt(st.ctrl) + ' (' + T('größte Flächen') + ' ' + big + ')');
      }
      if (st.solids) lines.push(st.solids + ' ' + T('Volumenkörper'));
      const tp = m.topo;
      if (tp.edges) {
        if (!tp.open && !tp.multi) lines.push('<span class="xp-ok">✓ ' + T('geschlossen: jede Kante gehört zu genau zwei Flächen') + '</span>');
        else lines.push('<span class="xp-bad">⚠ ' + [tp.open ? fmtInt(tp.open) + ' ' + T('offene Kanten') : '', tp.multi ? fmtInt(tp.multi) + ' ' + T('mehrfach genutzte Kanten') : ''].filter(Boolean).join(', ') + '</span>');
      }
    }
    lines.push(fmtBytes(bytes));
    dom.meta.innerHTML = lines.join('<br>');
  }
  function close(ok) {
    if (!dom || !dom.bd.classList.contains('open')) return;
    dom.bd.classList.remove('open');
    freeGl(); const r = V.resolve; V.resolve = null; V.mdl = null; V.token++;
    if (r) r(!!ok);
  }
  V.token = 0;
  function open(name, txt, note, occ) {
    build();
    const bytes = txt.length;
    dom.title.textContent = T('STEP-Vorschau') + ' — ' + name;
    dom.hint.textContent = T('Links ziehen = drehen · rechts ziehen = verschieben · Rad = Zoom · Doppelklick = Ansicht zurücksetzen');
    dom.bd.querySelector('.l-mode').textContent = T('Darstellung');
    dom.mode.innerHTML = ''; [['zebra', T('Zebra-Streifen')], ['shade', T('Schattiert, Flächen farbig')]].forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; dom.mode.appendChild(o); });
    dom.mode.value = V.mode;
    dom.bd.querySelector('.l-n').textContent = T('Streifen');
    dom.n.value = V.stripes; dom.nv.textContent = V.stripes;
    dom.bd.querySelector('.l-dir').textContent = T('Richtung');
    dom.dir.innerHTML = ''; [['h', T('waagerecht')], ['v', T('senkrecht')]].forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; dom.dir.appendChild(o); });
    dom.dir.value = V.dir;
    dom.edges.checked = V.showEdges; dom.bd.querySelector('.l-edges').textContent = T('Flächenränder zeigen');
    dom.net.checked = V.showNet; dom.bd.querySelector('.l-net').textContent = T('Kontrollnetz zeigen');
    dom.help.textContent = T('Zebra: Die Streifen sind das Spiegelbild paralleler Lichtbänder. Über einen glatten Flächenübergang laufen sie ohne Versatz und ohne Knick weiter. Versatz = Kante, Knick = Krümmungssprung, Wellen = Beulen. Drehen verschiebt die Streifen über die Fläche.');
    dom.cancel.textContent = T('Abbrechen'); dom.save.textContent = '💾 ' + T('Speichern…');
    dom.sum.textContent = ''; dom.meta.innerHTML = '';
    zebraRows();
    V.mdl = null; resetView();
    dom.bd.classList.add('open');
    const tok = ++V.token;
    if (bytes > MAX_BYTES) {
      dom.wait.textContent = T('Datei zu groß für die Vorschau') + ' (' + fmtBytes(bytes) + ')';
      sideInfo(bytes, note);
    } else {
      dom.wait.textContent = T('Flächen werden ausgewertet …');
      // erst ein Bild zeigen, dann rechnen
      requestAnimationFrame(() => setTimeout(() => {
        if (tok !== V.token) return;
        let m = null;
        try { m = occ ? occModel(occ) : buildModel(txt); if (m && !prepare(m)) m = null; } catch (e) { console.warn('STEP-Vorschau:', e); m = null; }
        if (tok !== V.token) return;
        V.mdl = m;
        dom.wait.textContent = m ? '' : T('Keine darstellbaren Flächen in der Datei.');
        if (m) {
          if (initGl()) upload();
          const nt = m.faces.reduce((s, f) => s + f.tri.length / 3, 0);
          dom.sum.textContent = fmtInt(m.faces.length) + ' ' + T('Flächen') + ' · ' + T('Vorschau aus') + ' ' + fmtInt(Math.round(nt)) + ' ' + T('Dreiecken') + ' · ' + fmtBytes(bytes);
        }
        sideInfo(bytes, note);
        draw();
      }, 30));
    }
    requestAnimationFrame(() => { draw(); dom.save.focus(); });
    return new Promise(res => { V.resolve = res; });
  }

  let chain = Promise.resolve();
  function enqueue(job) { const p = chain.then(job, job); chain = p.catch(() => {}); return p; }
  // Direkter Aufruf (z. B. aus Tests): App.stepPreview(name, text, note, occ) -> Promise<boolean>
  function stepPreview(name, txt, note, occ) { return enqueue(() => open(name || 'modell.step', String(txt || ''), note, occ)); }

  // ---------- Einhängen in die Einzeldatei-Schreibwege ---------------------------------------------
  function wrap(key) {
    const orig = App[key];
    if (typeof orig !== 'function' || orig._stepPrev) return;
    const w = function (name, data, mime, which, opt) {
      let occ = opt && opt.occ;
      // Vom CAD-Kern geschriebene Datei (3D-Bearbeitung): zurücklesen und vom Kern vernetzen lassen
      if (!occ && isStep(name, mime) && typeof data === 'string' && !isOurs(data) && window.MeshOCC && MeshOCC.isReady()) { try { occ = MeshOCC.fromText(data); } catch (e) { console.warn('STEP-Vorschau:', e); } }
      if (!isStep(name, mime) || typeof data !== 'string' || !(isOurs(data) || occ)) return orig.apply(this, arguments);
      if (App.demoSaveBlocked && App.demoSaveBlocked(which)) return Promise.resolve(null);
      const self = this, args = arguments, note = opt && opt.note;
      return enqueue(async () => (await open(name, data, note, occ)) ? orig.apply(self, args) : null);
    };
    w._stepPrev = true; w._stlPrev = orig._stlPrev;
    App[key] = w;
  }
  wrap('download'); wrap('exportViaPicker');

  Object.assign(App, { stepPreview });
  App._stepPreviewTest = { buildModel, scan, parse, occModel };
})();
