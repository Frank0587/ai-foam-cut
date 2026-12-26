/* stepexport.js — STEP-Export (ISO 10303-21, AP214) für den Formenbau.
 *
 * Erzeugt aus einem Ring-Stapel (Wurzel -> Spitze, gleiche Punktzahl je Ring)
 * einen echten, geschlossenen B-Rep-Volumenkörper (MANIFOLD_SOLID_BREP) mit
 * B-Spline-Flächen — im Gegensatz zum STL-Export ein glatter, im CAD editierbarer
 * Körper. Topologie:
 *   - Haut: je Ringsegment eine B_SPLINE_SURFACE_WITH_KNOTS-Streifenfläche
 *           (Grad 1 quer = exakt durch die Profilpunkte, Grad 3 in Spannweite = glatt).
 *           Benachbarte Streifen teilen ihre Spannkurve -> lückenlose Schale.
 *   - Deckel: Wurzel- und Spitzenring als planare Fläche.
 *   V - E + F = 2M - 3M + (M+2) = 2  (Euler, geschlossene Mannigfaltigkeit).
 *
 * ringsToStepSpline (Formenbau-Urmodell, Standard): die Querschnitte werden nicht durch die
 * Punkte interpoliert, sondern als B-Spline mit EINEM gemeinsamen Knotenvektor angepasst
 * (fitRingNet, Knotenvorgabe = Knoten der Profilkurven) -> Profilkurven exakt, Datei klein.
 * Flächen: Oberseite, Unterseite (Nase = dreifacher Knoten) und ggf. Endleistenfläche.
 *
 * Alle Spannketten nutzen EINEN gemeinsamen Knotenvektor (gemeinsame Parametrisierung
 * über die Ring-Schwerpunkte); die u=const-Isokurven der Streifenflächen sind damit
 * exakt die geteilten Kantenkurven -> der Kernel näht die Schale lückenlos.
 *
 * Läuft in Browser (window.App.stepExport) und Node (module.exports) — Letzteres
 * für den Test gegen einen echten CAD-Kernel (.claude/step_test.mjs, FreeCAD).
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------- Zahlen
  // STEP-Real: immer mit Dezimalpunkt, kompakt.
  function R(x) {
    if (!isFinite(x)) x = 0;
    if (x === 0) return '0.';
    let s = x.toPrecision(12);
    if (s.indexOf('e') >= 0 || s.indexOf('E') >= 0) {
      let [mm, e] = s.split(/[eE]/);
      if (mm.indexOf('.') < 0) mm += '.';
      return mm + 'E' + (+e);
    }
    if (s.indexOf('.') < 0) return s + '.';
    return s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '.');
  }

  // ------------------------------------------------- Vektor-Kleinkram (3D)
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const norm = a => { const L = len(a) || 1; return [a[0] / L, a[1] / L, a[2] / L]; };

  // ----------------------------------- B-Spline: Basis (De Boor A2.1/A2.2)
  function findSpan(n, p, u, U) {
    if (u >= U[n + 1]) return n;
    if (u <= U[p]) return p;
    let lo = p, hi = n + 1, mid = (lo + hi) >> 1;
    while (u < U[mid] || u >= U[mid + 1]) { if (u < U[mid]) hi = mid; else lo = mid; mid = (lo + hi) >> 1; }
    return mid;
  }
  function basisFuns(span, u, p, U) {
    const N = new Array(p + 1), left = new Array(p + 1), right = new Array(p + 1);
    N[0] = 1;
    for (let j = 1; j <= p; j++) {
      left[j] = u - U[span + 1 - j]; right[j] = U[span + j] - u; let saved = 0;
      for (let r = 0; r < j; r++) { const temp = N[r] / (right[r + 1] + left[j - r]); N[r] = saved + right[r + 1] * temp; saved = left[j - r] * temp; }
      N[j] = saved;
    }
    return N;
  }

  /* Gemeinsame Parametrisierung + Knotenvektor für m Stationen (zentripetal über die
   * gelieferten Repräsentanten-Distanzen dd[1..m-1]). Grad p = min(3, m-1). */
  function commonKnots(dd) {
    const m = dd.length;                 // dd[0] ungenutzt, dd[k]=Abstand Station k-1->k
    const p = Math.min(3, m - 1);
    const uk = new Array(m); uk[0] = 0;
    let tot = 0; for (let k = 1; k < m; k++) tot += dd[k];
    if (tot < 1e-12) { for (let k = 0; k < m; k++) uk[k] = k / (m - 1); }
    else { let acc = 0; for (let k = 1; k < m; k++) { acc += dd[k]; uk[k] = acc / tot; } uk[m - 1] = 1; }
    const nCtrl = m, mKnot = nCtrl + p + 1, U = new Array(mKnot).fill(0);
    for (let i = 0; i <= p; i++) { U[i] = 0; U[mKnot - 1 - i] = 1; }
    for (let j = 1; j <= nCtrl - p - 1; j++) { let s = 0; for (let i = j; i <= j + p - 1; i++) s += uk[i]; U[j + p] = s / p; }
    // Kollokationsmatrix A[k][i] = N_{i,p}(uk[k])
    const A = [];
    for (let k = 0; k < m; k++) {
      const row = new Array(nCtrl).fill(0);
      const span = findSpan(nCtrl - 1, p, uk[k], U), N = basisFuns(span, uk[k], p, U);
      for (let i = 0; i <= p; i++) row[span - p + i] = N[i];
      A.push(row);
    }
    // Knoten als Werte + Multiplizität
    const knots = [], mult = [];
    for (let i = 0; i < mKnot;) { let j = i; while (j < mKnot && Math.abs(U[j] - U[i]) < 1e-12) j++; knots.push(U[i]); mult.push(j - i); i = j; }
    return { p, A, knots, mult };
  }

  /* Bandierte Elimination (A quadratisch, total positiv -> ohne Pivot).
   * B: Matrix m×W (W = 3*M Spalten, alle Ketten gleichzeitig). In-place gelöst. */
  function solveBanded(A, B, p) {
    const n = A.length, W = B[0].length, bw = p + 1;
    for (let c = 0; c < n; c++) {
      const piv = A[c][c] || 1e-30;
      for (let r = c + 1; r < Math.min(n, c + bw + 1); r++) {
        const f = A[r][c] / piv; if (f === 0) continue;
        for (let k = c; k < Math.min(n, c + bw + 1); k++) A[r][k] -= f * A[c][k];
        const Br = B[r], Bc = B[c]; for (let w = 0; w < W; w++) Br[w] -= f * Bc[w];
      }
    }
    for (let r = n - 1; r >= 0; r--) {
      const Br = B[r];
      for (let k = r + 1; k < Math.min(n, r + bw + 1); k++) { const Ark = A[r][k], Bk = B[k]; if (Ark) for (let w = 0; w < W; w++) Br[w] -= Ark * Bk[w]; }
      const piv = A[r][r] || 1e-30; for (let w = 0; w < W; w++) Br[w] /= piv;
    }
  }

  // ------------------------------------------------------- STEP-Schreiber
  function StepWriter() { this.lines = []; this.id = 0; this.ptCache = new Map(); this.dirCache = new Map(); }
  StepWriter.prototype.add = function (body) { const id = ++this.id; this.lines.push('#' + id + '=' + body + ';'); return '#' + id; };
  StepWriter.prototype.num = function (ref) { return ref.slice(1); };
  StepWriter.prototype.pt = function (P) {
    if (this.xf) { const M = this.xf.M, o = this.xf.o || [0, 0, 0]; P = [0, 1, 2].map(i => M[i][0] * P[0] + M[i][1] * P[1] + M[i][2] * P[2] + o[i]); }
    // Gleiche Koordinaten -> dieselbe CARTESIAN_POINT-Entität (spart ~3× Punkte: Spannketten
    // werden von Kantenkurve und beiden Nachbarflächen geteilt). Zulässig; der frühere Absturz
    // lag am Inline-VECTOR in LINE, nicht am Punkt-Sharing.
    const key = R(P[0]) + ',' + R(P[1]) + ',' + R(P[2]);
    let r = this.ptCache.get(key); if (r) return r;
    r = this.add("CARTESIAN_POINT('',(" + R(P[0]) + ',' + R(P[1]) + ',' + R(P[2]) + '))');
    this.ptCache.set(key, r); return r;
  };
  StepWriter.prototype.dir = function (D) {
    if (this.xf) { const M = this.xf.M; D = [0, 1, 2].map(i => M[i][0] * D[0] + M[i][1] * D[1] + M[i][2] * D[2]); }
    const d = norm(D), key = R(d[0]) + ',' + R(d[1]) + ',' + R(d[2]);
    let r = this.dirCache.get(key); if (r) return r;
    r = this.add("DIRECTION('',(" + R(d[0]) + ',' + R(d[1]) + ',' + R(d[2]) + '))');
    this.dirCache.set(key, r); return r;
  };
  const realList = a => '(' + a.map(R).join(',') + ')';
  const intList = a => '(' + a.join(',') + ')';

  /* Steffen-Tangenten (monoton je Koordinate, kein Überschwingen) für eine Punktkette P[k] mit
   * Parametern zr[k]. Rückgabe T[k] = [dx,dy,dz]/dz-Param. */
  function steffenTangents(P, zr) {
    const m = P.length, T = new Array(m);
    for (let k = 0; k < m; k++) {
      const t = [0, 0, 0];
      for (let d = 0; d < 3; d++) {
        if (m < 2) break;
        if (k === 0) { const h = Math.max(1e-9, zr[1] - zr[0]); t[d] = (P[1][d] - P[0][d]) / h; }
        else if (k === m - 1) { const h = Math.max(1e-9, zr[m - 1] - zr[m - 2]); t[d] = (P[m - 1][d] - P[m - 2][d]) / h; }
        else {
          const h0 = Math.max(1e-9, zr[k] - zr[k - 1]), h1 = Math.max(1e-9, zr[k + 1] - zr[k]);
          const s0 = (P[k][d] - P[k - 1][d]) / h0, s1 = (P[k + 1][d] - P[k][d]) / h1;
          const pk = (s0 * h1 + s1 * h0) / (h0 + h1);
          t[d] = (Math.sign(s0) + Math.sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(pk));
        }
      }
      T[k] = t;
    }
    return T;
  }

  /* Adaptive Verfeinerung in Spannweite: wo die kubische (Steffen-)Fläche zwischen zwei Ringen mehr
   * als tol vom linearen Loft (= Heißdraht/STL) abweicht, wird der lineare Zwischenring eingefügt.
   * Abweichung in Segmentmitte = |T_k - T_{k+1}|·h/8 (Bézier bei t=0,5). Wenige Durchläufe reichen. */
  function refineRings(rings, tol) {
    for (let pass = 0; pass < 6; pass++) {
      const m = rings.length, M = rings[0].pts.length, zr = rings.map(r => r.z);
      const G = rings.map(r => r.pts.map(p => [p.x, p.y, (p.z == null ? r.z : p.z)]));
      const need = new Array(m - 1).fill(false); let any = false;
      for (let i = 0; i < M; i++) {
        const P = []; for (let r = 0; r < m; r++) P.push(G[r][i]);
        const T = steffenTangents(P, zr);
        for (let k = 0; k < m - 1; k++) {
          if (need[k]) continue;
          const h = zr[k + 1] - zr[k];
          const dx = (T[k][0] - T[k + 1][0]) * h / 8, dy = (T[k][1] - T[k + 1][1]) * h / 8, dz = (T[k][2] - T[k + 1][2]) * h / 8;
          if (Math.hypot(dx, dy, dz) > tol / 1.5) { need[k] = true; any = true; }   // Sicherheitsfaktor: Maximum liegt nicht exakt bei t=0,5
        }
      }
      if (!any) break;
      const out = [rings[0]];
      for (let k = 0; k < m - 1; k++) {
        if (need[k]) {
          const A = rings[k], B = rings[k + 1];
          out.push({ z: (A.z + B.z) / 2, pts: A.pts.map((p, i) => { const q = B.pts[i]; return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z == null || q.z == null) ? p.z : (p.z + q.z) / 2 }; }) });
        }
        out.push(rings[k + 1]);
      }
      rings = out;
      if (rings.length > 1500) break;
    }
    return rings;
  }

  /* Adaptive Verfeinerung im QUERSCHNITT (u): wo die glatte Katmull-Rom-Kurve zwischen zwei
   * Profilpunkten mehr als tol von der Sehne (= Polylinie/STL) abweicht (Sagitta bei t=0,5 =
   * 3/8·|(Q1-P0)+(Q2-P1)|), wird in ALLEN Ringen der lineare Zwischenpunkt eingefügt (Punktzahl
   * bleibt je Ring gleich). Ecken wie in buildShell (scharf in praktisch allen Ringen). */
  function refineU(rings, tol) {
    for (let pass = 0; pass < 4; pass++) {
      const m = rings.length, M = rings[0].pts.length;
      const G = rings.map(r => r.pts.map(p => [p.x, p.y, (p.z == null ? r.z : p.z)]));
      const TH = Math.cos(24 * Math.PI / 180), CORNER = new Array(M).fill(false);
      for (let i = 0; i < M; i++) {
        let sharp = 0, nonDeg = 0;
        for (let r = 0; r < m; r++) {
          const P = G[r], a = P[(i - 1 + M) % M], b = P[i], c = P[(i + 1) % M], u = sub(b, a), v = sub(c, b), lu = len(u), lv = len(v);
          if (lu < 1e-6 || lv < 1e-6) continue; nonDeg++; if (dot(u, v) / (lu * lv) < TH) sharp++;
        }
        CORNER[i] = nonDeg > 0 && (nonDeg - sharp) <= Math.max(1, Math.floor(0.05 * nonDeg));
      }
      const need = new Array(M).fill(false); let any = false;
      for (let r = 0; r < m; r++) {
        const P = G[r];
        for (let i = 0; i < M; i++) {
          if (need[i]) continue;
          const j = (i + 1) % M, h = (i - 1 + M) % M, j2 = (i + 2) % M;
          const P0 = P[i], P1 = P[j];
          let d1, m1; if (CORNER[i]) { d1 = sub(P1, P0); m1 = len(d1); } else { d1 = sub(P1, P[h]); m1 = Math.min(len(sub(P0, P[h])), len(sub(P1, P0))); }
          let d2, m2; if (CORNER[j]) { d2 = sub(P1, P0); m2 = len(d2); } else { d2 = sub(P[j2], P0); m2 = Math.min(len(sub(P1, P0)), len(sub(P[j2], P1))); }
          const L1 = len(d1) || 1, L2 = len(d2) || 1, s1 = m1 / (3 * L1), s2 = m2 / (3 * L2);
          // (Q1-P0)+(Q2-P1) = d1*s1 - d2*s2
          const ex = d1[0] * s1 - d2[0] * s2, ey = d1[1] * s1 - d2[1] * s2, ez = d1[2] * s1 - d2[2] * s2;
          if (0.375 * Math.hypot(ex, ey, ez) > tol / 1.5) { need[i] = true; any = true; }
        }
      }
      if (!any) break;
      rings = rings.map(r => {
        const pts = [];
        for (let i = 0; i < M; i++) {
          const p = r.pts[i], q = r.pts[(i + 1) % M]; pts.push(p);
          if (need[i]) pts.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z == null || q.z == null) ? p.z : (p.z + q.z) / 2 });
        }
        return { z: r.z, pts };
      });
      if (rings[0].pts.length > 2000) break;
    }
    return rings;
  }

  /* Kern: geschlossene Schale aus Ringen; schreibt Faces in Writer w, gibt Face-Refs zurück. */
  function buildShell(w, rings, opt) {
    const m = rings.length, M = rings[0].pts.length, flip = !!(opt && opt.flip);
    const G = rings.map(r => r.pts.map(p => [p.x, p.y, (p.z == null ? r.z : p.z)]));

    /* Spannweiten-Richtung (v): stückweise kubische Bézier durch JEDEN Ring, Tangenten nach Steffen
     * (monoton je Koordinate) -> KEIN Überschwingen, auch wenn z. B. die Kavität am Randbogen innerhalb
     * weniger mm zusammenfällt (die frühere globale Interpolation überschwang dort ~2 mm). C1 zwischen
     * den Ringen, die Fläche geht exakt durch jeden Ring. chainCo[i] = v-Kontrollzeilen
     * [P0, B1_0, B2_0, P1, B1_1, ...] (mv = 3m-2 Zeilen), Parameter = ring.z (Spannweite/Bogenlänge). */
    const p = 3, mv = 3 * m - 2, zr = rings.map(r => r.z);
    const chainCo = [];
    for (let i = 0; i < M; i++) {
      const P = []; for (let r = 0; r < m; r++) P.push(G[r][i]);
      const T = steffenTangents(P, zr);
      const co = [P[0]];
      for (let k = 0; k < m - 1; k++) {
        const h = Math.max(1e-9, zr[k + 1] - zr[k]);
        co.push([P[k][0] + T[k][0] * h / 3, P[k][1] + T[k][1] * h / 3, P[k][2] + T[k][2] * h / 3]);
        co.push([P[k + 1][0] - T[k + 1][0] * h / 3, P[k + 1][1] - T[k + 1][1] * h / 3, P[k + 1][2] - T[k + 1][2] * h / 3]);
        co.push(P[k + 1]);
      }
      chainCo.push(co);
    }
    const vmultArr = [4]; for (let k = 1; k < m - 1; k++) vmultArr.push(3); vmultArr.push(4);
    const vknotArr = []; for (let k = 0; k < m; k++) vknotArr.push(k);
    const vmult = intList(vmultArr), vknot = realList(vknotArr);
    const co2refs = co => co.map(c => w.pt(c));   // frische Punkte
    const key = P => R(P[0]) + ',' + R(P[1]) + ',' + R(P[2]);
    const coincident = (a, b) => len(sub(a, b)) < 1e-6;

    // Ecken im Querschnitt erkennen (scharfe Knicke: Endleiste, Flansch, Rückseite): Knickwinkel am
    // Punkt i über ALLE Ringe; Ecke, sobald er irgendwo die Schwelle übersteigt. Zwischen Ecken wird
    // EINE glatte, durch alle Profilpunkte interpolierte Fläche gebaut (nicht 1 Streifen je Punkt).
    /* Ecke nur, wenn der Knick in (praktisch) ALLEN nicht-entarteten Ringen scharf ist. Strukturelle
     * Ecken (Flansch, Rückseite, Endleiste, Kavität/Flansch) sind überall scharf. Ausklingende Features
     * (Blutrinne/Huckel mit Auslauf) werden dagegen flach -> KEINE Ecke -> sie bleiben in einem Bogen
     * und werden von der überschwingfreien Katmull-Rom exakt durch die Punkte abgebildet. Sonst laufen
     * ihre Eckkanten dort zusammen, wo das Feature verschwindet (Null-Breiten-Flächen, unsauberer Rand). */
    const CORNER = new Array(M).fill(false);
    {
      const TH = Math.cos(24 * Math.PI / 180);   // Knick > 24° = scharf
      for (let i = 0; i < M; i++) {
        let sharp = 0, nonDeg = 0;
        for (let r = 0; r < m; r++) {
          const P = G[r], a = P[(i - 1 + M) % M], b = P[i], c = P[(i + 1) % M];
          const u = sub(b, a), v = sub(c, b), lu = len(u), lv = len(v);
          if (lu < 1e-6 || lv < 1e-6) continue;   // entartet (kollabiert): nicht werten
          nonDeg++;
          if (dot(u, v) / (lu * lv) < TH) sharp++;
        }
        CORNER[i] = nonDeg > 0 && (nonDeg - sharp) <= Math.max(1, Math.floor(0.05 * nonDeg));
      }
    }
    /* Katmull-Rom-Bézier-Innenkontrollen je Segment i->i+1 (spaltenweise über die v-Kontrollpunkte).
     * Die TangentenLÄNGE wird auf die kürzere Nachbarsehne begrenzt -> KEIN Überschwingen an schmalen
     * Features (Blutrinne, Huckel) oder ungleichen Abständen; C1 an glatten Punkten, C0/scharf an Ecken.
     * Ein Bogen wird daraus als EINE stückweise-Bézier-Fläche gebaut (interne C1-Übergänge unsichtbar). */
    const Q1 = [], Q2 = [];
    for (let i = 0; i < M; i++) {
      const j = (i + 1) % M, h = (i - 1 + M) % M, j2 = (i + 2) % M;
      Q1.push(chainCo[i].map((Pi, cv) => {
        const Ph = chainCo[h][cv], Pj = chainCo[j][cv];
        let dir, mag;
        if (CORNER[i]) { dir = sub(Pj, Pi); mag = len(dir); }
        else { dir = sub(Pj, Ph); mag = Math.min(len(sub(Pi, Ph)), len(sub(Pj, Pi))); }
        const L = len(dir) || 1, s = mag / (3 * L);
        return [Pi[0] + dir[0] * s, Pi[1] + dir[1] * s, Pi[2] + dir[2] * s];
      }));
      Q2.push(chainCo[j].map((Pj, cv) => {
        const Pi = chainCo[i][cv], Pj2 = chainCo[j2][cv];
        let dir, mag;
        if (CORNER[j]) { dir = sub(Pj, Pi); mag = len(dir); }
        else { dir = sub(Pj2, Pi); mag = Math.min(len(sub(Pj, Pi)), len(sub(Pj2, Pj))); }
        const L = len(dir) || 1, s = mag / (3 * L);
        return [Pj[0] - dir[0] * s, Pj[1] - dir[1] * s, Pj[2] - dir[2] * s];
      }));
    }
    // Split-Indizes -> Bögen. Bei < 2 Ecken erzwungene Teilung (glatte Schleife), damit keine
    // Selbstnaht entsteht; ansonsten je Bogen genau ein Abschnitt zwischen zwei Ecken.
    let S = []; for (let i = 0; i < M; i++) if (CORNER[i]) S.push(i);
    /* Loch-induzierte Teilungen: je Passbohrung werden die beiden Punkte, die das Loch (in x, mit
     * Rand) flankieren, zu Ecken. Das Segment unter dem Loch wird dadurch ein eigener Bogen mit
     * einseitigen (ebenen) Tangenten -> exakt ebene Fläche, Kreis liegt exakt auf ihr — unabhängig
     * davon, ob daneben Blutrinne/Huckel liegen. Gilt für Ober- UND Unterseite des Flansches
     * (beide haben Punkte im x-Fenster; je zusammenhängender Indexlauf ein Paar Splits). */
    if (opt && opt.holes && opt.holes.list && opt.holes.list.length) {
      const rr = opt.holes.r, mgn = Math.max(1, rr * 0.35);
      // Löcher mit gleicher x-Lage (z. B. 3 Bohrungen vorn über die Spannweite) teilen sich EIN Paar
      // Splits: Fenster-Indizes als Vereinigung über ALLE Ringe -> gleiche Flanken für alle -> keine
      // sich gegenseitig zerschneidenden Mini-Bögen.
      const groups = new Map();
      for (const H of opt.holes.list) { const k = Math.round(H.x * 1000); if (!groups.has(k)) groups.set(k, { x: H.x, zs: [] }); groups.get(k).zs.push(H.z); }
      for (const grp of groups.values()) {
        const inWinAny = i => { for (let j = 0; j < m; j++) { const x = rings[j].pts[i].x; if (x >= grp.x - rr - mgn && x <= grp.x + rr + mgn) return true; } return false; };
        const W = new Array(M); for (let i = 0; i < M; i++) W[i] = inWinAny(i);
        let start = -1; for (let i = 0; i < M; i++) if (!W[i]) { start = i; break; }
        if (start < 0) continue;
        // Ringe nahe der Loch-z: dort muss der Lauf eben sein (nur Flansch, NICHT Kavität teilen)
        const jms = grp.zs.map(z => { let jm = 0; for (let j = 0; j < m; j++) if (Math.abs(rings[j].z - z) < Math.abs(rings[jm].z - z)) jm = j; return jm; });
        /* Ebenes Plateau um das Loch: vom Fenster-Lauf (bzw. vom überspannenden Segment) aus nach
         * beiden Seiten alle Punkte gleicher Höhe (auf den Loch-Ringen) dazunehmen und die
         * Plateau-ENDEN zu Ecken machen. Der Bogen unter dem Loch bekommt so einseitige Tangenten
         * (Ecke) und ist exakt eben — unabhängig von Nachbarn (Fillet, Blutrinne, Huckel). */
        // eben = gleiche Höhe wie Punkt a auf JEDEM Loch-Ring (je Ring eigene Referenz -> eine leichte
        // Neigung der Trennfläche entlang der Spannweite (µm) stört nicht)
        const flatAt = (k, a) => jms.every(jm => Math.abs(rings[jm].pts[k].y - rings[jm].pts[a].y) <= 0.02);
        const plateau = (a, b) => {
          for (let t = a; ; t = (t + 1) % M) { if (!flatAt(t, a)) return null; if (t === b) break; }
          let L = a, Rr = b, st = 0;
          while (st < M && flatAt((L - 1 + M) % M, a)) { L = (L - 1 + M) % M; st++; }
          st = 0; while (st < M && flatAt((Rr + 1) % M, a)) { Rr = (Rr + 1) % M; st++; }
          return [L, Rr];
        };
        let i = start, seen = 0;
        while (seen < M) {
          i = (i + 1) % M; seen++;
          if (!W[i]) continue;
          const a = i; while (W[(i + 1) % M] && seen < M) { i = (i + 1) % M; seen++; }
          const pl = plateau(a, i);
          if (pl) { S.push(pl[0]); S.push(pl[1]); }
        }
        // Segment (i -> i+1) OHNE Zwischenpunkte, das das Fenster komplett überspannt (z. B. Trennfläche
        // zwischen Endleiste und Formenrand): ebenfalls Plateau bilden.
        for (let i = 0; i < M; i++) {
          const j = (i + 1) % M;
          if (W[i] || W[j]) continue;
          let ok = true;
          for (const jm of jms) {
            const A = rings[jm].pts[i], B = rings[jm].pts[j], lo = Math.min(A.x, B.x), hi = Math.max(A.x, B.x);
            if (!(lo + mgn <= grp.x - rr && grp.x + rr <= hi - mgn) || Math.abs(A.y - B.y) > 0.01) { ok = false; break; }
          }
          if (!ok) continue;
          const pl = plateau(i, j);
          if (pl) { S.push(pl[0]); S.push(pl[1]); }
        }
      }
    }
    // Mindestens 2 Teilungen, damit jeder Bogen ein offenes Rechteck ist (keine Selbstnaht, die OCC
    // nicht zu einem Solid vernäht). Bei genau EINER Ecke (scharfe Endleiste) an der gegenüberliegenden
    // Seite (Nase) teilen — dort bleibt eine feine C0-Kante; mit Endleistendicke > 0 (stumpfe Endleiste
    // = zwei Ecken) entfällt sie und das ganze Profil wird EINE glatte Fläche.
    /* Kurven-Netz (opt.uspline, ringsToStepSpline): die „Ringe" sind B-Spline-Kontrollpunkte mit
     * gemeinsamem Knotenvektor; Bögen fest = Oberseite (0..Nase), Unterseite (Nase..Ende) und — bei
     * offener Endleiste — die Endleistenfläche (Grad 1). Keine Ecken-/Lochlogik. */
    const US = opt && opt.uspline;
    let arcs = [];
    if (US) {
      const jN = US.jNose, rng = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; };
      S = US.closed ? [0, jN] : [0, jN, M - 1];
      arcs = [rng(0, jN), rng(jN, M - 1)];
      if (!US.closed) arcs.push([M - 1, 0]);
    } else {
      if (S.length === 0) S = [0, Math.round(M / 4), Math.round(M / 2), Math.round(3 * M / 4)];
      else if (S.length === 1) S.push((S[0] + Math.round(M / 2)) % M);
      S = Array.from(new Set(S)).sort((a, b) => a - b);
      for (let k = 0; k < S.length; k++) {
        const a = S[k], b = S[(k + 1) % S.length], idx = [a]; let i = a;
        while (i !== b) { i = (i + 1) % M; idx.push(i); }
        arcs.push(idx);   // [a, ..., b] inklusive beider Ecken
      }
    }

    // Randvertices nur an Split-Indizes (verschweißt: koinzidente Ecken teilen sich einen Vertex)
    const vm0 = new Map(), vm1 = new Map(), vtx0 = {}, vtx1 = {};
    for (const s of S) {
      const p0 = chainCo[s][0], p1 = chainCo[s][mv - 1], k0 = key(p0), k1 = key(p1);
      if (!vm0.has(k0)) vm0.set(k0, w.add('VERTEX_POINT(\'\',' + w.pt(p0) + ')')); vtx0[s] = vm0.get(k0);
      if (!vm1.has(k1)) vm1.set(k1, w.add('VERTEX_POINT(\'\',' + w.pt(p1) + ')')); vtx1[s] = vm1.get(k1);
    }
    if (US && US.closed) { vtx0[M - 1] = vtx0[0]; vtx1[M - 1] = vtx1[0]; }   // scharfe Endleiste: Ende = Anfang
    // Eckspannkurven (geteilte u-Ränder zwischen Nachbarbögen): v-Kurve durch chainCo[s]; null wenn entartet
    const cornerSpan = {};
    for (const s of S) {
      const co = chainCo[s];
      let degen = true; for (let r = 1; r < mv; r++) if (!coincident(co[0], co[r])) { degen = false; break; }
      cornerSpan[s] = degen ? null : w.add('EDGE_CURVE(\'\',' + vtx0[s] + ',' + vtx1[s] + ',' +
        w.add("B_SPLINE_CURVE_WITH_KNOTS(''," + p + ',(' + co2refs(co).join(',') + '),.UNSPECIFIED.,.F.,.F.,' + vmult + ',' + vknot + ',.UNSPECIFIED.)') + ',.T.)');
    }
    if (US && US.closed) cornerSpan[M - 1] = cornerSpan[0];   // Ober- und Unterseite teilen die Endleistenkante
    // Kontrollnetz eines Bogens als stückweise Bézier (Grad 3) aus den Katmull-Rom-Kontrollen:
    // u-Spalten [P0, Q1_0, Q2_0, P1, Q1_1, Q2_1, ..., P_{n-1}]; Knoten je Segment (Vielfachheit 3),
    // geometrisch C1 (überschwingfrei). ctrl[nu][nv].
    function interpU(idx) {
      if (US) {
        if (idx.length === 2 && idx[0] === M - 1 && idx[1] === 0)   // Endleistenfläche: gerade (Grad 1)
          return { pu: 1, uknots: realList([0, 1]), umult: intList([2, 2]), ctrl: [chainCo[M - 1], chainCo[0]] };
        const up = idx[0] === 0, h = US.knots.filter(t => up ? t < 0.5 - 1e-12 : t > 0.5 + 1e-12);
        const kv = up ? h.concat([0.5, 0.5, 0.5, 0.5]) : [0.5, 0.5, 0.5, 0.5].concat(h);
        const kn = [], mu = [];
        for (let i = 0; i < kv.length;) { let j = i; while (j < kv.length && Math.abs(kv[j] - kv[i]) < 1e-12) j++; kn.push(kv[i]); mu.push(j - i); i = j; }
        return { pu: 3, uknots: realList(kn), umult: intList(mu), ctrl: idx.map(i => chainCo[i]) };
      }
      const n = idx.length, ctrl = [chainCo[idx[0]]];
      for (let k = 0; k < n - 1; k++) { ctrl.push(Q1[idx[k]]); ctrl.push(Q2[idx[k]]); ctrl.push(chainCo[idx[k + 1]]); }
      const mult = [4]; for (let k = 1; k < n - 1; k++) mult.push(3); mult.push(4);
      const knots = []; for (let k = 0; k < n; k++) knots.push(k);
      return { pu: 3, uknots: realList(knots), umult: intList(mult), ctrl };
    }
    // u-Randkurve (Wurzel/Spitze) durch Kontrollpunkte cps; null wenn entartet
    const uEdge = (cps, va, vb, U) => {
      let degen = true; for (let k = 1; k < cps.length; k++) if (!coincident(cps[0], cps[k])) { degen = false; break; }
      if (degen) return null;
      const crv = w.add("B_SPLINE_CURVE_WITH_KNOTS(''," + U.pu + ',(' + cps.map(c => w.pt(c)).join(',') + '),.UNSPECIFIED.,.F.,.F.,' + U.umult + ',' + U.uknots + ',.UNSPECIFIED.)');
      return w.add('EDGE_CURVE(\'\',' + va + ',' + vb + ',' + crv + ',.T.)');
    };
    // gerade Kante (LINE) für Zylinder-Nahtkanten der Passbohrungen; null bei Null-Länge
    const mkLine = (va, vb, Pa, Pb) => {
      if (coincident(Pa, Pb) || va === vb) return null;
      const vec = w.add('VECTOR(\'\',' + w.dir(sub(Pb, Pa)) + ',1.)');
      const line = w.add('LINE(\'\',' + w.pt(Pa) + ',' + vec + ')');
      return w.add('EDGE_CURVE(\'\',' + va + ',' + vb + ',' + line + ',.T.)');
    };

    const faces = [], orient = flip ? '.F.' : '.T.';

    /* Passbohrungen: senkrechte Zylinder (Achse y) durch je zwei flache, horizontale Flanschbögen.
     * Kreis als Innenrand (FACE_BOUND) auf beiden Bögen + zwei Halbzylinder-Wände. */
    const arcInner = {};   // Bogen-Index -> [innerBound-Refs]
    const cyl = (opt && opt.holes && opt.holes.list && opt.holes.list.length) ? processHoles() : [];
    function processHoles() {
      const rr = opt.holes.r, mgn = Math.max(1, rr * 0.35), out = [];
      const bandFor = cz => { let ja = -1, jb = -1; for (let j = 0; j < m; j++) if (rings[j].z <= cz - rr - mgn) ja = j; for (let j = m - 1; j >= 0; j--) if (rings[j].z >= cz + rr + mgn) jb = j; return [ja, jb]; };
      for (const H of opt.holes.list) {
        const cx = H.x, cz = H.z, band = bandFor(cz), ja = band[0], jb = band[1];
        if (ja < 0 || jb < 0 || jb <= ja) continue;
        if (rings.slice(ja, jb + 1).some(r2 => r2.pts.some(pp => pp.z != null))) continue;   // geneigtes Band -> auslassen
        /* Passende Bögen: der Bogen muss das Loch in x überdecken, und im FENSTER um das Loch
         * (Loch + 2·Rand) müssen alle Bogenpunkte auf einer Höhe liegen (ebener Flansch), damit
         * der Kreis exakt auf der Fläche liegt. Der Rest des Bogens (z. B. Blutrinne/Huckel) darf
         * uneben sein. */
        const fit = [], why = [];   // { ai, cy }; why: Diagnose je Bogen
        arcs.forEach((idx, ai) => {
          let ok = true, cy = null, reason = 'ok';
          const ys = [];   // Höhen aller relevanten Punkte über das Band -> Mittel = Kreishöhe
          for (let j = ja; j <= jb && ok; j++) {
            const P = rings[j].pts;
            // Überdeckung: das Loch (mit Rand) muss innerhalb des Bogens liegen
            let lo = Infinity, hi = -Infinity;
            for (const s of idx) { lo = Math.min(lo, P[s].x); hi = Math.max(hi, P[s].x); }
            if (!(lo + mgn <= cx - rr && cx + rr <= hi - mgn)) { ok = false; reason = 'cover ' + lo.toFixed(1) + '..' + hi.toFixed(1); break; }
            // Punkte, die das Loch berühren, plus bis zu 2 Nachbarn je Seite (am Bogenrand = Ecke
            // mit einseitiger Tangente -> dort reicht der Rand selbst)
            let k0 = -1, k1 = -1;
            for (let k = 0; k < idx.length; k++) { const x = P[idx[k]].x; if (x >= cx - rr - mgn && x <= cx + rr + mgn) { if (k0 < 0) k0 = k; k1 = k; } }
            if (k0 < 0) { k0 = 0; k1 = idx.length - 1; }   // kein Punkt im Lochbereich: ganzes (kurzes) Segment prüfen
            k0 = Math.max(0, k0 - 2); k1 = Math.min(idx.length - 1, k1 + 2);
            for (let k = k0; k <= k1; k++) ys.push(P[idx[k]].y);
          }
          if (ok && ys.length) {
            cy = ys.reduce((s, y) => s + y, 0) / ys.length;
            let mx = 0; for (const y of ys) mx = Math.max(mx, Math.abs(y - cy));
            // Kreis liegt auf Mittelhöhe; Fläche darf um <= 0,02 mm davon abweichen (Toleranz der Datei)
            if (mx > 0.02) { ok = false; reason = 'flat dy' + (mx * 1000).toFixed(1) + 'um (n=' + idx.length + ')'; }
          } else if (ok) { ok = false; reason = 'empty'; }
          why.push(ai + ':' + reason);
          if (ok) fit.push({ ai, cy });
        });
        if (opt.debug) opt.debug.push({ x: cx, z: cz, ja, jb, fit: fit.map(f => [f.ai, +f.cy.toFixed(2)]), arcs: arcs.map(a => a.length), why });
        if (fit.length !== 2) continue;
        const circ = cy => {
          const ax = w.add('AXIS2_PLACEMENT_3D(\'\',' + w.pt([cx, cy, cz]) + ',' + w.dir([0, 1, 0]) + ',' + w.dir([1, 0, 0]) + ')');
          const c = w.add('CIRCLE(\'\',' + ax + ',' + R(rr) + ')');
          const v0 = w.add('VERTEX_POINT(\'\',' + w.pt([cx + rr, cy, cz]) + ')'), v1 = w.add('VERTEX_POINT(\'\',' + w.pt([cx - rr, cy, cz]) + ')');
          const eA = w.add('EDGE_CURVE(\'\',' + v0 + ',' + v1 + ',' + c + ',.T.)');
          const eB = w.add('EDGE_CURVE(\'\',' + v1 + ',' + v0 + ',' + c + ',.T.)');
          return { v0, v1, eA, eB, cy };
        };
        const A = circ(fit[0].cy), Bc = circ(fit[1].cy);
        const innerLoop = C => { const l = w.add('EDGE_LOOP(\'\',(' + w.add('ORIENTED_EDGE(\'\',*,*,' + C.eA + ',.T.)') + ',' + w.add('ORIENTED_EDGE(\'\',*,*,' + C.eB + ',.T.)') + '))'); return w.add('FACE_BOUND(\'\',' + l + ',.F.)'); };
        (arcInner[fit[0].ai] = arcInner[fit[0].ai] || []).push(innerLoop(A));
        (arcInner[fit[1].ai] = arcInner[fit[1].ai] || []).push(innerLoop(Bc));
        const seam0 = mkLine(A.v0, Bc.v0, [cx + rr, A.cy, cz], [cx + rr, Bc.cy, cz]);
        const seam1 = mkLine(A.v1, Bc.v1, [cx - rr, A.cy, cz], [cx - rr, Bc.cy, cz]);
        const axc = w.add('AXIS2_PLACEMENT_3D(\'\',' + w.pt([cx, A.cy, cz]) + ',' + w.dir([0, 1, 0]) + ',' + w.dir([1, 0, 0]) + ')');
        const cs = w.add('CYLINDRICAL_SURFACE(\'\',' + axc + ',' + R(rr) + ')');
        const halfFace = oe => { const l = w.add('EDGE_LOOP(\'\',(' + oe.join(',') + '))'); const b = w.add('FACE_OUTER_BOUND(\'\',' + l + ',.T.)'); return w.add('ADVANCED_FACE(\'\',(' + b + '),' + cs + ',' + (flip ? '.T.' : '.F.') + ')'); };
        out.push(halfFace([w.add('ORIENTED_EDGE(\'\',*,*,' + A.eA + ',.T.)'), w.add('ORIENTED_EDGE(\'\',*,*,' + seam1 + ',.T.)'), w.add('ORIENTED_EDGE(\'\',*,*,' + Bc.eA + ',.F.)'), w.add('ORIENTED_EDGE(\'\',*,*,' + seam0 + ',.F.)')]));
        out.push(halfFace([w.add('ORIENTED_EDGE(\'\',*,*,' + A.eB + ',.T.)'), w.add('ORIENTED_EDGE(\'\',*,*,' + seam0 + ',.T.)'), w.add('ORIENTED_EDGE(\'\',*,*,' + Bc.eB + ',.F.)'), w.add('ORIENTED_EDGE(\'\',*,*,' + seam1 + ',.F.)')]));
      }
      return out;
    }

    // Bogen-Flächen (glatt, kubisch in beiden Richtungen); Wurzel-/Spitzenkurven für die Deckel merken.
    const rootE = [], tipE = [];
    arcs.forEach((idx, ai) => {
      const a = idx[0], b = idx[idx.length - 1], U = interpU(idx);
      const rc = uEdge(U.ctrl.map(c => c[0]), vtx0[a], vtx0[b], U);
      const tc = uEdge(U.ctrl.map(c => c[mv - 1]), vtx1[a], vtx1[b], U);
      rootE.push(rc); tipE.push(tc);
      const parts = [[rc, '.T.'], [cornerSpan[b], '.T.'], [tc, '.F.'], [cornerSpan[a], '.F.']].filter(e => e[0]);
      if (parts.length < 3) return;
      const net = U.ctrl.map(col => '(' + co2refs(col).join(',') + ')').join(',');
      const surf = w.add("B_SPLINE_SURFACE_WITH_KNOTS(''," + U.pu + ',' + p + ',(' + net + '),.UNSPECIFIED.,.F.,.F.,.F.,' + U.umult + ',' + vmult + ',' + U.uknots + ',' + vknot + ',.UNSPECIFIED.)');
      const oe = parts.map(e => w.add('ORIENTED_EDGE(\'\',*,*,' + e[0] + ',' + e[1] + ')'));
      const loop = w.add('EDGE_LOOP(\'\',(' + oe.join(',') + '))');
      const bound = w.add('FACE_OUTER_BOUND(\'\',' + loop + ',.T.)');
      const bounds = arcInner[ai] ? [bound].concat(arcInner[ai]) : [bound];
      faces.push(w.add('ADVANCED_FACE(\'\',(' + bounds.join(',') + '),' + surf + ',' + orient + ')'));
    });
    for (const f of cyl) faces.push(f);
    // Deckel: Rand = die Wurzel-/Spitzen-Bogenkurven (Null-Kanten auslassen)
    const cap0 = capArc(w, chainCo.map(c => c[0]), rootE, true, flip); if (cap0) faces.push(cap0);
    const cap1 = capArc(w, chainCo.map(c => c[mv - 1]), tipE, false, flip); if (cap1) faces.push(cap1);
    return { faces };
  }

  // Planarer Deckel, berandet von den Bogen-Randkurven (edges in Reihenfolge um den Querschnitt).
  /* strict (schlanke Fläche): Ebenennormale = Umlaufsinn der Kantenschleife, Fläche und Schleife
   * gemeinsam per flip gedreht — so prüfen strenge Kerne (SolidCraft) „loops agree with same_sense“.
   * Ohne strict bleibt das bisherige Verhalten (OCC/FreeCAD richtet selbst aus). */
  function capArc(w, ring3, edges, atRoot, flip, strict) {
    const M = ring3.length, c = [0, 0, 0];
    for (const P of ring3) { c[0] += P[0]; c[1] += P[1]; c[2] += P[2]; }
    c[0] /= M; c[1] /= M; c[2] /= M;
    let nn = [0, 0, 0];
    for (let i = 0; i < M; i++) { const a = ring3[i], b = ring3[(i + 1) % M]; nn[0] += (a[1] - b[1]) * (a[2] + b[2]); nn[1] += (a[2] - b[2]) * (a[0] + b[0]); nn[2] += (a[0] - b[0]) * (a[1] + b[1]); }
    nn = norm(nn);
    if (strict && atRoot) nn = [-nn[0], -nn[1], -nn[2]];   // Wurzelschleife läuft gegen die Ringrichtung
    let ref = sub(ring3[0], c); const proj = dot(ref, nn); ref = norm([ref[0] - nn[0] * proj, ref[1] - nn[1] * proj, ref[2] - nn[2] * proj]);
    if (len(ref) < 1e-6) ref = Math.abs(nn[0]) < 0.9 ? norm(cross(nn, [1, 0, 0])) : norm(cross(nn, [0, 1, 0]));
    const axis = w.add('AXIS2_PLACEMENT_3D(\'\',' + w.pt(c) + ',' + w.dir(nn) + ',' + w.dir(ref) + ')');
    const plane = w.add('PLANE(\'\',' + axis + ')');
    const list = edges.filter(e => e);
    if (list.length < 2) return null;
    const oe = [];
    if (atRoot) for (let i = list.length - 1; i >= 0; i--) oe.push(w.add('ORIENTED_EDGE(\'\',*,*,' + list[i] + ',.F.)'));
    else for (let i = 0; i < list.length; i++) oe.push(w.add('ORIENTED_EDGE(\'\',*,*,' + list[i] + ',.T.)'));
    const loop = w.add('EDGE_LOOP(\'\',(' + oe.join(',') + '))');
    const bound = w.add('FACE_OUTER_BOUND(\'\',' + loop + ',' + (strict && flip ? '.F.' : '.T.') + ')');
    return w.add('ADVANCED_FACE(\'\',(' + bound + '),' + plane + ',' + (flip ? '.F.' : '.T.') + ')');
  }

  // Kontext/Produkt/Header um fertige Schalen bauen -> komplette STEP-Datei.
  function assemble(w, shells, opt) {
    const name = (opt && opt.name) || 'foamcut';
    const lenUnit = w.add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
    const angUnit = w.add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
    const solUnit = w.add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
    // Datei-Toleranz: Standard 0,02 mm (Passbohrungen auf Plateaus); die schlanke Fläche gibt 0,001 mm an,
    // sonst lesen Kerne mit Kantenprüfung (SolidCraft) winzige Spitzenkanten mit Warnung.
    const unc = w.add('UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(' + R((opt && opt.uncertainty) || 0.02) + '),' + lenUnit + ",'distance_accuracy_value','edge/vertex')");
    const ctx = w.add('(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((' + unc + '))GLOBAL_UNIT_ASSIGNED_CONTEXT((' + lenUnit + ',' + angUnit + ',' + solUnit + "))REPRESENTATION_CONTEXT('',''))");
    // Bezugssystem der Darstellung: immer das Weltsystem — NICHT mit opt.xform drehen/verschieben
    // (Leser wenden diese Platzierung auf den ganzen Körper an).
    const xf = w.xf; w.xf = null;
    const placement = w.add('AXIS2_PLACEMENT_3D(\'\',' + w.pt([0, 0, 0]) + ',' + w.dir([0, 0, 1]) + ',' + w.dir([1, 0, 0]) + ')');
    w.xf = xf;
    let brepRep;
    if (opt && opt.open) {   // Diagnose: offene Schale als Surface-Model (kein Solid)
      const models = shells.map(sh => { const os = w.add('OPEN_SHELL(\'\',(' + sh.faces.join(',') + '))'); return w.add('SHELL_BASED_SURFACE_MODEL(\'\',(' + os + '))'); });
      brepRep = w.add("MANIFOLD_SURFACE_SHAPE_REPRESENTATION('" + name + "',(" + [placement].concat(models).join(',') + '),' + ctx + ')');
    } else {
      const solids = shells.map(sh => { const cs = w.add('CLOSED_SHELL(\'\',(' + sh.faces.join(',') + '))'); return w.add("MANIFOLD_SOLID_BREP('" + name + "'," + cs + ')'); });
      brepRep = w.add("ADVANCED_BREP_SHAPE_REPRESENTATION('" + name + "',(" + [placement].concat(solids).join(',') + '),' + ctx + ')');
    }
    const appCtx = w.add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
    w.add("APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2010," + appCtx + ')');
    const pc = w.add("PRODUCT_CONTEXT(''," + appCtx + ",'mechanical')");
    const prod = w.add("PRODUCT('" + name + "','" + name + "','',(" + pc + '))');
    w.add("PRODUCT_RELATED_PRODUCT_CATEGORY('part','',(" + prod + '))');
    const pdf = w.add("PRODUCT_DEFINITION_FORMATION('','1'," + prod + ')');
    const pdCtx = w.add("PRODUCT_DEFINITION_CONTEXT('part definition'," + appCtx + ",'design')");
    const pd = w.add("PRODUCT_DEFINITION('design',''," + pdf + ',' + pdCtx + ')');
    const pds = w.add("PRODUCT_DEFINITION_SHAPE('',''," + pd + ')');
    w.add('SHAPE_DEFINITION_REPRESENTATION(' + pds + ',' + brepRep + ')');
    const now = new Date().toISOString();
    const header =
      'ISO-10303-21;\n' +
      'HEADER;\n' +
      "FILE_DESCRIPTION((''),'2;1');\n" +
      "FILE_NAME('" + name + "','" + now + "',(''),(''),'AI Foam Cut STEP','AI Foam Cut','');\n" +
      "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\n" +
      'ENDSEC;\n';
    return header + 'DATA;\n' + w.lines.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n';
  }

  /* Vorzeichenbehaftetes Volumen der geschlossenen Schale (Divergenzsatz) in DERSELBEN
   * Flächenorientierung wie der STEP-Körper (flip=false): Hautstreifen wie im Loft, Deckel
   * als Fächer (Wurzel rückwärts, Spitze vorwärts). <0 => Schale zeigt nach innen -> flip. */
  function signedVolume(rings) {
    const m = rings.length, M = rings[0].pts.length;
    const G = rings.map(r => r.pts.map(p => [p.x, p.y, (p.z == null ? r.z : p.z)]));
    const tv = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    let V = 0;
    for (let r = 0; r < m - 1; r++) for (let i = 0; i < M; i++) {
      const j = (i + 1) % M, a0 = G[r][i], a1 = G[r][j], b0 = G[r + 1][i], b1 = G[r + 1][j];
      V += tv(a0, a1, b1) + tv(a0, b1, b0);
    }
    const cen = ring => { const c = [0, 0, 0]; for (const P of ring) { c[0] += P[0]; c[1] += P[1]; c[2] += P[2]; } return [c[0] / M, c[1] / M, c[2] / M]; };
    const c0 = cen(G[0]), c1 = cen(G[m - 1]);
    for (let i = 0; i < M; i++) { const j = (i + 1) % M; V += tv(c0, G[0][j], G[0][i]); V += tv(c1, G[m - 1][i], G[m - 1][j]); }
    return V / 6;
  }

  /* Entartete/doppelte SPALTEN (Umfangs-Indizes) entfernen: fallen zwei aufeinanderfolgende
   * Profilpunkte über ALLE Ringe (nahezu) zusammen — z. B. Punkt 0 und der letzte Punkt bei
   * scharfer Endleiste (Dicke 0) -> Null-Breiten-Streifen — wird die Spalte zusammengelegt.
   * Nur global entartete Spalten werden entfernt (nicht solche, die sich irgendwo öffnen). */
  function dedupColumns(rings, eps) {
    const m = rings.length, M = rings[0].pts.length;
    const zof = (r, i) => (r.pts[i].z == null ? r.z : r.pts[i].z);
    const close = (i, j) => { for (let r = 0; r < m; r++) { const a = rings[r]; if (Math.hypot(a.pts[i].x - a.pts[j].x, a.pts[i].y - a.pts[j].y, zof(a, i) - zof(a, j)) > eps) return false; } return true; };
    const keep = [0];
    for (let i = 1; i < M; i++) if (!close(i, keep[keep.length - 1])) keep.push(i);
    while (keep.length > 3 && close(keep[keep.length - 1], keep[0])) keep.pop();
    if (keep.length === M) return rings;
    return rings.map(r => ({ pts: keep.map(i => r.pts[i]), z: r.z }));
  }

  /* Ring-Verteilung entlang z vergleichmäßigen: sehr ungleiche Abstände (z. B. dichte Ringe an der
   * Randbogen-Spitze und dann ein großer Sprung zum Spitzenpunkt) lassen die glatte v-Interpolation
   * ÜBERSCHWINGEN (Falte/Zipfel). Ist das Verhältnis größter/typischer Abstand groß, wird der Stapel
   * auf gleichmäßigen z-Abstand (≈ Median) neu abgetastet (Querschnitte linear zwischen Originalringen
   * interpoliert -> Profil bleibt, nur die Stationen liegen gleichmäßig). Sonst unverändert. */
  function resampleZ(rings) {
    const n = rings.length;
    if (n < 4) return rings;
    for (let i = 1; i < n; i++) if (rings[i].z < rings[i - 1].z - 1e-9) return rings;   // nicht monoton -> nicht anfassen
    const lerp = (A, B, t) => ({ z: A.z + (B.z - A.z) * t, pts: A.pts.map((p, i) => { const q = B.pts[i]; return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: (p.z == null || q.z == null) ? p.z : p.z + (q.z - p.z) * t }; }) });
    // 1) Echte Duplikate entfernen: z nah (< 0,3 mm) UND Geometrie (alle Punkte) nahezu gleich. Ein Ring,
    //    der 0,2 mm hinter dem vorigen liegt, aber eine andere Form hat (z. B. der Ring, an dem die Kavität
    //    am Randbogen zusammenfällt), MUSS bleiben — sonst wird der Kavitätsschluss über die ganze
    //    Restlänge verschmiert (war ~2 mm Profilabweichung).
    const sameGeom = (A, B) => { for (let k = 0; k < A.pts.length; k++) { const a = A.pts[k], b = B.pts[k]; if (Math.hypot(a.x - b.x, a.y - b.y, (a.z == null ? 0 : a.z) - (b.z == null ? 0 : b.z)) > 0.05) return false; } return true; };
    const R = [rings[0]];
    for (let i = 1; i < n - 1; i++) { const L = R[R.length - 1]; if (rings[i].z - L.z >= 0.3 || !sameGeom(L, rings[i])) R.push(rings[i]); }
    R.push(rings[n - 1]);
    // 2) Große Lücken auffüllen (linear interpoliert), bis keine Lücke mehr als das 2-Fache der kleineren
    //    Nachbarlücke ist (Untergrenze: ein Viertel des Median-Abstands, damit ein einzelner sehr enger
    //    Ring nicht Hunderte Zwischenringe erzwingt). ORIGINALRINGE BLEIBEN ERHALTEN.
    const gaps0 = []; for (let i = 1; i < R.length; i++) gaps0.push(R[i].z - R[i - 1].z);
    const gs = gaps0.slice().sort((a, b) => a - b), medGap = gs.length ? gs[gs.length >> 1] : 1;
    const gap = i => R[i].z - R[i - 1].z;   // Lücke vor Ring i
    const out = [R[0]];
    for (let i = 1; i < R.length; i++) {
      const g = gap(i), gl = i >= 2 ? gap(i - 1) : g, gr = i + 1 < R.length ? gap(i + 1) : g;
      const ref = Math.max(0.25 * medGap, Math.min(gl, gr, g));
      if (g > 2 * ref) {
        const nIns = Math.min(200, Math.ceil(g / (2 * ref)) - 1);
        for (let k = 1; k <= nIns; k++) out.push(lerp(R[i - 1], R[i], k / (nIns + 1)));
      }
      out.push(R[i]);
    }
    return out;
  }

  // Öffentliche API: Ringe -> STEP-String eines geschlossenen Solids.
  function ringsToStep(rings, opt) {
    opt = opt || {};
    if (!rings || rings.length < 2) throw new Error('mindestens 2 Ringe nötig');
    const M0 = rings[0].pts.length;
    for (const r of rings) if (r.pts.length !== M0) throw new Error('alle Ringe brauchen dieselbe Punktzahl');
    rings = resampleZ(rings);
    rings = refineRings(rings, 0.05);   // glatter Loft überall < ~0,05 mm vom linearen Loft (Heißdraht/STL)
    rings = refineU(rings, 0.05);       // dito im Querschnitt (glatte Kurve vs. Profil-Polylinie)
    rings = dedupColumns(rings, 1e-4);
    if (rings[0].pts.length < 3) throw new Error('Querschnitt zu klein (nach Bereinigung)');
    if (opt.flip == null) opt = Object.assign({}, opt, { flip: signedVolume(rings) < 0 });   // Auto-Orientierung
    const w = new StepWriter();
    const shell = buildShell(w, rings, opt);
    return assemble(w, [shell], opt);
  }

  /* Ringe (gleiche Punktzahl M, Punkt i liegt in jedem Ring auf demselben Kurvenparameter:
   * Kosinus-Verteilung je Profilseite, Nase bei Index ceil(M/2)-1 — so tastet der Formenbau seine
   * B-Spline-Kurven ab) -> gemeinsames B-Spline-Kontrollnetz. Parameter s: Oberseite 0..0,5,
   * Unterseite 0,5..1, Knoten 0,5 dreifach (Nase = Kontrollpunkt). Endleistenpunkte und Nase
   * fest. Kleinste Quadrate über alle Ringe mit EINER Matrix; Knotenspannen werden halbiert,
   * solange irgendein Ringpunkt weiter als tol von seiner Kurve liegt. Ringe einer Formenbau-
   * Station liegen exakt im Spline-Raum, Zwischenringe (linear) ebenso; Aufmaß, Endleistendicke
   * oder V-Form-Schnitt werden auf tol angenähert. Rückgabe { rings (Kontrollpunkte), knots,
   * jNose, closed, dev, K }. */
  function fitRingNet(rings, tol, maxK, hint) {
    const M = rings[0].pts.length, Mu = Math.ceil(M / 2), Ml = M - Mu + 1, iLE = Mu - 1;
    const s = [];
    for (let i = 0; i < Mu; i++) s.push(0.25 * (1 - Math.cos(Math.PI * i / (Mu - 1))));
    for (let j = 1; j < Ml; j++) s.push(0.5 + 0.25 * (1 - Math.cos(Math.PI * j / (Ml - 1))));
    const G = rings.map(r => r.pts.map(p => [p.x, p.y, (p.z == null ? r.z : p.z)]));
    // Startknoten: je Seite ~20 innere Knoten an Quantilen der Parameter
    const quant = (a, b, n) => { const S = s.filter(v => v > a && v < b), out = []; for (let j = 1; j <= n; j++) out.push(S[Math.min(S.length - 1, Math.round(j * (S.length - 1) / (n + 1)))]); return out; };
    // Mit Knotenvorgabe (Knoten der Stationskurven): exakte Darstellung der Stationen und ihrer
    // linearen Zwischenringe; fast gleiche Knoten zusammenlegen (Kondition).
    let seed = hint && hint.length ? hint.slice() : quant(0, 0.5, 20).concat(quant(0.5, 1, 20));
    seed = seed.filter(v => v > 1e-5 && v < 1 - 1e-5 && Math.abs(v - 0.5) > 1e-5).sort((a, b) => a - b);
    const merged = []; for (const v of seed) if (!merged.length || v - merged[merged.length - 1] > 2e-5) merged.push(v);
    // Jede Knotenspanne braucht mindestens einen Ringpunkt (sonst singulär / schlecht konditioniert:
    // die Kurve trifft die Punkte, schwingt aber dazwischen aus). Knoten ohne Punkt davor entfallen.
    const between = (a, b) => { let c = 0; for (const v of s) if (v > a && v < b) c++; return c; };
    const kept = []; let last = 0;
    for (const v of merged) {
      const lim = v < 0.5 ? 0.5 : 1;
      if (last < 0.5 && v > 0.5) last = 0.5;
      if (between(last, v) >= 1 && between(v, lim) >= 1) { kept.push(v); last = v; }
    }
    let inner = kept.concat([0.5, 0.5, 0.5]).sort((a, b) => a - b);
    const dropped = merged.length - kept.length;
    tol = tol || 0.001; maxK = maxK || Math.min(400, M - 4);
    let res = null;
    for (let pass = 0; pass < 16; pass++) {
      const U = [0, 0, 0, 0].concat(inner, [1, 1, 1, 1]), K = U.length - 4, n = K - 1, jN = inner.filter(v => v < 0.5).length + 3;
      const rows = s.map(u => { const uu = Math.min(u, 1 - 1e-12), sp = findSpan(n, 3, uu, U); return { sp, N: basisFuns(sp, uu, 3, U) }; });
      rows[M - 1] = { sp: n, N: [0, 0, 0, 1] };
      rows[iLE] = { sp: jN, N: [0, 0, 0, 1] };   // u = 0,5 exakt -> Kontrollpunkt jN
      const fixed = new Set([0, jN, K - 1]), free = []; for (let j = 0; j < K; j++) if (!fixed.has(j)) free.push(j);
      const col = new Int32Array(K).fill(-1); free.forEach((j, k) => { col[j] = k; });
      const F = free.length, A = []; for (let i = 0; i < F; i++) A.push(new Float64Array(F));
      const Wd = 3 * G.length, B = []; for (let i = 0; i < F; i++) B.push(new Float64Array(Wd));
      const fixVal = (r, j) => j === 0 ? G[r][0] : j === K - 1 ? G[r][M - 1] : G[r][iLE];
      for (let i = 0; i < M; i++) {
        const { sp, N } = rows[i];
        for (let a = 0; a < 4; a++) {
          const ja = sp - 3 + a, ca = col[ja]; if (ca < 0 || !N[a]) continue;
          for (let b2 = 0; b2 < 4; b2++) { const jb = sp - 3 + b2, cb = col[jb]; if (cb >= 0 && N[b2]) A[ca][cb] += N[a] * N[b2]; }
          for (let r = 0; r < G.length; r++) {
            let px = G[r][i][0], py = G[r][i][1], pz = G[r][i][2];
            for (let b2 = 0; b2 < 4; b2++) { const jb = sp - 3 + b2; if (col[jb] < 0 && N[b2]) { const f = fixVal(r, jb); px -= N[b2] * f[0]; py -= N[b2] * f[1]; pz -= N[b2] * f[2]; } }
            B[ca][3 * r] += N[a] * px; B[ca][3 * r + 1] += N[a] * py; B[ca][3 * r + 2] += N[a] * pz;
          }
        }
      }
      // Stabilisierung: winzige Strafe auf zweite Differenzen (benachbarte freie Kontrollpunkte)
      let tr = 0; for (let i = 0; i < F; i++) tr += A[i][i];
      const eps = 1e-9 * tr / Math.max(1, F);
      for (let i = 1; i < F - 1; i++) { const w3 = [1, -2, 1]; for (let a = 0; a < 3; a++) for (let b2 = 0; b2 < 3; b2++) A[i - 1 + a][i - 1 + b2] += eps * w3[a] * w3[b2]; }
      solveBanded(A, B, 3);
      const net = G.map((P, r) => { const C = new Array(K); for (let j = 0; j < K; j++) C[j] = col[j] >= 0 ? [B[col[j]][3 * r], B[col[j]][3 * r + 1], B[col[j]][3 * r + 2]] : fixVal(r, j).slice(); return C; });
      // Restfehler je Ringpunkt; schlechte Spannen sammeln
      let dev = 0, worst = null; const bad = new Set();
      for (let r = 0; r < G.length; r++) for (let i = 0; i < M; i++) {
        const { sp, N } = rows[i]; let x = 0, y = 0, z = 0;
        for (let a = 0; a < 4; a++) { const c = net[r][sp - 3 + a]; x += N[a] * c[0]; y += N[a] * c[1]; z += N[a] * c[2]; }
        const d = Math.hypot(x - G[r][i][0], y - G[r][i][1], z - G[r][i][2]);
        if (d > dev) { dev = d; worst = { r, i }; }
        if (d > tol) { bad.add(sp); bad.add(sp - 1); bad.add(sp + 1); }   // Nachbarn mit: der Punkt liegt oft am Spannenrand
      }
      res = { net, knots: U, jNose: jN, K, dev, worst };
      if (!bad.size || K >= maxK) break;
      const add = [];
      for (const sp of bad) {
        if (sp < 3 || sp > n) continue;
        const a = U[sp], b = U[sp + 1], mid = (a + b) / 2; if (b - a < 1e-6) continue;
        let nl = 0, nr = 0; for (const v of s) { if (v > a && v < mid) nl++; else if (v >= mid && v < b) nr++; }
        if (nl && nr) add.push(mid);
      }
      if (!add.length || K + add.length > maxK) break;
      inner = inner.concat(add).sort((a, b) => a - b);
    }
    // Prüfung ZWISCHEN den Ringpunkten: Kurve in der Mitte jeder Punktlücke gegen die Sehnenmitte
    // (Sehnenfehler bei dichter Abtastung << 0,01 mm). Großer Wert = Ausschwingen -> Aufrufer fällt zurück.
    let devMid = 0;
    {
      const U = res.knots, n = res.K - 1;
      for (let i = 0; i < M - 1; i++) {
        const um = (s[i] + s[i + 1]) / 2, sp = findSpan(n, 3, um, U), N = basisFuns(sp, um, 3, U);
        for (let r = 0; r < G.length; r++) {
          let x = 0, y = 0, z = 0; for (let a = 0; a < 4; a++) { const c = res.net[r][sp - 3 + a]; x += N[a] * c[0]; y += N[a] * c[1]; z += N[a] * c[2]; }
          const A0 = G[r][i], B0 = G[r][i + 1], d = Math.hypot(x - (A0[0] + B0[0]) / 2, y - (A0[1] + B0[1]) / 2, z - (A0[2] + B0[2]) / 2);
          if (d > devMid) devMid = d;
        }
      }
    }
    // Ausreißende Kontrollpunkte (schlecht konditioniert): Abstand zum Hüllquader des Rings
    let ctrlOut = 0;
    res.net.forEach((C, r) => {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const P of G[r]) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], P[k]); mx[k] = Math.max(mx[k], P[k]); }
      for (const c of C) for (let k = 0; k < 3; k++) ctrlOut = Math.max(ctrlOut, mn[k] - c[k], c[k] - mx[k]);
    });
    let closed = true;
    for (const C of res.net) if (len(sub(C[0], C[C.length - 1])) > 1e-6) { closed = false; break; }
    return { rings: res.net.map((C, r) => ({ z: rings[r].z, pts: C.map(c => ({ x: c[0], y: c[1], z: c[2] })) })), knots: res.knots, jNose: res.jNose, closed, dev: res.dev, devMid, ctrlOut, K: res.K, worst: res.worst, dropped };
  }
  // Öffentliche API: Ringe -> STEP mit Querschnitten als B-Spline-Kurven (statt Bézier durch die Punkte).
  function ringsToStepSpline(rings, opt) {
    opt = opt || {};
    if (!rings || rings.length < 2) throw new Error('mindestens 2 Ringe nötig');
    const M0 = rings[0].pts.length;
    for (const r of rings) if (r.pts.length !== M0) throw new Error('alle Ringe brauchen dieselbe Punktzahl');
    const hint = opt.knotHint || rings.knotHint;
    rings = resampleZ(rings);
    rings = refineRings(rings, 0.05);
    const net = fitRingNet(rings, opt.tol || 0.001, null, hint);
    const NR = net.rings;
    if (opt.flip == null) opt = Object.assign({}, opt, { flip: signedVolume(NR) < 0 });
    const w = new StepWriter();
    const shell = buildShell(w, NR, Object.assign({}, opt, { uspline: { knots: net.knots, jNose: net.jNose, closed: net.closed }, holes: null }));
    const txt = assemble(w, [shell], opt);
    if (opt.info) Object.assign(opt.info, { dev: net.dev, devMid: net.devMid, ctrlOut: net.ctrlOut, K: net.K, rings: NR.length, closed: net.closed });
    return txt;
  }

  /* ------------------------------------------------ Schlanke Fläche (ringsToStepLean)
   * Gleiche Topologie wie ringsToStepSpline (Ober- und Unterseite je EINE Fläche, ggf. Endleisten-
   * fläche, ebene Deckel), aber in BEIDEN Richtungen mit wenigen Kontrollpunkten angenähert —
   * für CAD-Kerne, die große Netze ablehnen (z. B. SolidCraft: „zu viele Kontrollpunkte“):
   *  1. Profilrichtung, je Seite getrennt (Endleiste -> Nase, Nase -> Endleiste), Parameter
   *     t = √(Lage entlang Nase–Endleiste): an der runden Nase regulär (x ~ t², y ~ t), daher
   *     reichen gleichmäßige Knoten (mit dem Ringparameter des Formenbaus häufen sie sich an der
   *     Nase, rund doppelt so viele). Ein Knotenvektor je Seite für alle Ringe, Endleiste und Nase
   *     fest; Spannen mit Punkten außerhalb tolU werden halbiert. Zusammengesetzt: Nase =
   *     Kontrollpunkt (Knoten 0,5 dreifach) wie im Kurvennetz.
   *  2. Spannweite: die Kontrollpunktzeilen aller Ringe plus gemittelte Zwischenzeilen (gegen
   *     Überschwingen zwischen den Ringen) mit EINER kubischen B-Spline je Abschnitt angenähert
   *     (kleinste Quadrate, Sehnenlängen-Parameter). Abschnitte nur an echten Knickstellen quer zur
   *     Spannweite (Übergang Tragfläche -> hängender Randbogen); Wurzel-, Knick- und Spitzenzeile
   *     fest -> Deckel exakt eben, Abschnitte nahtlos. Knoten adaptiv: Spannen mit Zeilen außerhalb
   *     der Toleranz werden halbiert, wenn beide Hälften mindestens 2 Zeilen enthalten, sonst mit
   *     Zwischenzeilen verdichtet (sonst unbestimmt -> Fläche fällt zusammen).
   *  3. Nase G1: die Nachbar-Kontrollpunkte der Nase je Zeile auf eine Gerade (Winkelhalbierende).
   * Rückgabe { pieces [{ rows[Mv][K], knots, mult }], uknots, jNose, closed, dev (max. Abstand
   * Fläche–Ringpunkt), dev1 (Profilrichtung allein), devMid (zwischen den Ringen gegen den
   * linearen Loft), worstZ, K, Mv }. */
  function leanNet(rings, tol, opt) {
    opt = opt || {};
    tol = tol > 0 ? tol : 0.02;
    const m = rings.length, M = rings[0].pts.length, iLE = Math.ceil(M / 2) - 1;
    const G = rings.map(r => r.pts.map(p => [p.x, p.y, (p.z == null ? r.z : p.z)]));
    const tolU = opt.tolU || 0.35 * tol;
    const fairU = opt.fairU != null ? opt.fairU : 1e-9, fairV0 = opt.fairV != null ? opt.fairV : 1e-9;   // Glättung (2. Differenzen)
    const evalRow = (C, sp, N) => { let x = 0, y = 0, z = 0; for (let a = 0; a < 4; a++) { const c = C[sp - 3 + a], w = N[a]; x += w * c[0]; y += w * c[1]; z += w * c[2]; } return [x, y, z]; };
    const basisAt = (U, nn, u) => (u >= 1 ? { sp: nn, N: [0, 0, 0, 1] } : (() => { const uu = Math.max(0, u), sp = findSpan(nn, 3, uu, U); return { sp, N: basisFuns(sp, uu, 3, U) }; })());

    /* --- 1) Profilrichtung. Bögen des Querschnitts, Punkte je Bogen in Laufrichtung (erster und letzter
     * fest). Ohne opt.arcs: Profil = Oberseite (0..Nase) + Unterseite (Nase..Ende). Mit opt.arcs
     * (Indexlisten zwischen Ecken, z. B. Formhälfte: Kavität, Endleistenstufe, Flansch, Wände, Rücken)
     * wird jeder Bogen eine eigene Fläche; Parameter dort = Sehnenlänge je Bogen. */
    const AIR = !opt.arcs;
    const IDX = AIR ? [[], []] : opt.arcs.map(a => a.slice());
    if (AIR) { for (let i = 0; i <= iLE; i++) IDX[0].push(i); for (let i = iLE; i < M; i++) IDX[1].push(i); }
    const nA = IDX.length;
    /* Datenpunkte je Bogen und Ring. Kurze Bögen (gerade Wand, Flansch: 2–7 Punkte) werden linear
     * verdichtet, sonst hätte die kubische Ausgleichskurve weniger Stützstellen als Unbekannte. */
    const DENS = IDX.map(idx => (AIR || idx.length >= 8) ? 1 : Math.ceil(8 / Math.max(1, idx.length - 1)));
    const PTS = IDX.map((idx, a) => G.map(P => {
      const d = DENS[a]; if (d === 1) return idx.map(i => P[i]);
      const o = [];
      for (let k = 0; k < idx.length - 1; k++) { const A0 = P[idx[k]], A1 = P[idx[k + 1]]; for (let q = 0; q < d; q++) { const f = q / d; o.push([A0[0] + (A1[0] - A0[0]) * f, A0[1] + (A1[1] - A0[1]) * f, A0[2] + (A1[2] - A0[2]) * f]); } }
      o.push(P[idx[idx.length - 1]]); return o;
    }));
    /* Lage je Punkt: Projektion auf die Profilsehne an der Nase = Richtung Nase -> Endleistenmitte,
     * senkrecht zur Nasentangente gemacht (die Nase des Formenbaus ist der Profil-Nasenpunkt mit
     * Tangente senkrecht zur Sehne; die gerade Linie zur Endleiste steht bei Schränkung/Endleisten-
     * dicke leicht schief, dann ragen Punkte vor der Nase „hinter" sie). Je Seite auf die Endleiste
     * normiert. Ringe, die so kein Profil ergeben (nicht monoton), übernehmen die Parameter des
     * nächsten gültigen Rings (gleiche Abtastung je Index -> stetige Kontrollpunktzeilen). */
    const PAR = IDX.map(() => new Array(m)), valid = new Array(m).fill(false);
    let parCopied = 0;
    if (!AIR) for (let r = 0; r < m; r++) {   // Bögen zwischen Ecken: Sehnenlänge (Bogen ohne Länge -> Ring ungültig)
      const us = []; let ok = true;
      for (let a = 0; a < nA && ok; a++) {
        const D = PTS[a][r], n = D.length, u = new Float64Array(n); let acc = 0, gl = 0;
        const pm = DENS[a] > 1 ? 'chord' : (opt.arcPar || 'chord');
        for (let k = 1; k < n; k++) { const sl = len(sub(D[k], D[k - 1])); gl += sl; acc += pm === 'uniform' ? 1 : pm === 'centripetal' ? Math.sqrt(sl) : sl; u[k] = acc; }
        if (!(gl > 1e-9)) { ok = false; break; }
        for (let k = 1; k < n; k++) u[k] /= acc;
        u[0] = 0; u[n - 1] = 1; us.push(u);
      }
      if (ok) { for (let a = 0; a < nA; a++) PAR[a][r] = us[a]; valid[r] = true; }
    }
    if (AIR) for (let r = 0; r < m; r++) {
      const P = G[r], Nn = P[iLE], Tm = [(P[0][0] + P[M - 1][0]) / 2, (P[0][1] + P[M - 1][1]) / 2, (P[0][2] + P[M - 1][2]) / 2];
      let d = sub(Tm, Nn);
      for (let k = 1; k <= 3; k++) {   // Nasentangente aus den Nachbarpunkten (erste nicht entartete Sekante)
        const e = sub(P[iLE - k], P[iLE + k]), le = len(e);
        if (le > 1e-9) { const en = [e[0] / le, e[1] / le, e[2] / le], q = dot(d, en); d = [d[0] - q * en[0], d[1] - q * en[1], d[2] - q * en[2]]; break; }
      }
      let ok = dot(d, d) > 1e-12;
      const us = [null, null];
      for (let side = 0; side < 2 && ok; side++) {
        const idx = IDX[side], n = idx.length, u = new Float64Array(n);
        const sEnd = dot(sub(P[idx[side === 0 ? 0 : n - 1]], Nn), d);
        if (!(sEnd > 1e-12)) { ok = false; break; }
        let mx = 0, inv = 0;
        for (let k = 0; k < n; k++) {
          const sv = dot(sub(P[idx[k]], Nn), d) / sEnd, t = Math.sqrt(Math.min(1, Math.max(0, sv)));
          u[k] = side === 0 ? 1 - t : t;
          if (u[k] < mx - 0.01) inv++; if (u[k] > mx) mx = u[k];
        }
        if (inv > 0.02 * n) ok = false;
        u[0] = 0; u[n - 1] = 1; us[side] = u;
      }
      if (ok) { PAR[0][r] = us[0]; PAR[1][r] = us[1]; valid[r] = true; }
    }
    /* Parameter je Ring, aber an Stellen, wo er von Ring zu Ring springt (z. B. an der Spitze, wo dicke
     * Endleiste und winzige Tiefe die Sehnenrichtung verfälschen), gilt der Parameter eines stimmigen
     * Nachbarabschnitts — gleicher Index = gleiche Profilstelle, die Kontrollpunktspalten laufen dann
     * stetig weiter statt vor- und zurückzuspringen. Ringe werden an Sprüngen (> parJump gegenüber dem
     * Vorgänger) in Abschnitte geteilt; kurze Abschnitte (< 4 Ringe) übernehmen den Parameter des
     * nächstgelegenen Rings des LÄNGEREN benachbarten langen Abschnitts — unabhängig von der
     * Laufrichtung (gespiegelte Hälfte: Randbogen zuerst). */
    if (opt.parMode !== 'ring') {
      const jump = opt.parJump || 0.005, minLen = 4;
      const own = PAR.map(q => q.slice()), segs = [];
      let a0 = -1;
      for (let r = 0; r <= m; r++) {
        let cut = r === m || !valid[r];
        if (!cut && a0 >= 0) {
          let mx = 0; for (let side = 0; side < nA && mx <= jump; side++) { const a = own[side][r], b = own[side][r - 1]; for (let k = 0; k < a.length; k++) { const d = Math.abs(a[k] - b[k]); if (d > mx) { mx = d; if (mx > jump) break; } } }
          cut = mx > jump;
        }
        if (cut && a0 >= 0) { segs.push([a0, r - 1]); a0 = -1; }
        if (r < m && valid[r] && a0 < 0) a0 = r;
      }
      const isLong = sg => sg[1] - sg[0] + 1 >= minLen;
      for (let q = 0; q < segs.length; q++) {
        if (isLong(segs[q])) continue;
        let L = -1, Rr = -1;
        for (let k = q - 1; k >= 0 && L < 0; k--) if (isLong(segs[k])) L = k;
        for (let k = q + 1; k < segs.length && Rr < 0; k++) if (isLong(segs[k])) Rr = k;
        if (L < 0 && Rr < 0) continue;
        const useL = Rr < 0 || (L >= 0 && segs[L][1] - segs[L][0] >= segs[Rr][1] - segs[Rr][0]);
        const src = useL ? segs[L][1] : segs[Rr][0];
        for (let r = segs[q][0]; r <= segs[q][1]; r++) { for (let a = 0; a < nA; a++) PAR[a][r] = own[a][src]; parCopied++; }
      }
    }
    for (let r = 0; r < m; r++) if (!valid[r]) {
      let src = -1; for (let q = 1; q < m && src < 0; q++) { if (r - q >= 0 && valid[r - q]) src = r - q; else if (r + q < m && valid[r + q]) src = r + q; }
      for (let side = 0; side < nA; side++) {
        const D = PTS[side][r], n = D.length;
        if (src >= 0) { PAR[side][r] = PAR[side][src]; continue; }
        const u = new Float64Array(n); let acc = 0;   // gar kein Profil: Sehnenlänge
        for (let k = 1; k < n; k++) { acc += len(sub(D[k], D[k - 1])); u[k] = acc; }
        for (let k = 1; k < n; k++) u[k] = acc > 1e-12 ? u[k] / acc : k / (n - 1);
        u[0] = 0; u[n - 1] = 1; PAR[side][r] = u;
      }
    }
    // kleinster Knotenabstand in Profilrichtung; Bögen (Sehnenlänge) brauchen an der Nase der Kavität feinere Knoten
    const nU0 = opt.seedU || 12, maxKs = opt.maxKs || 160, minSpanU = opt.minSpanU != null ? opt.minSpanU : (AIR ? 0.01 : 0.002);
    const uni = n => { const a = []; for (let k = 1; k <= n; k++) a.push(k / (n + 1)); return a; };
    const CS = IDX.map(() => new Array(m));
    // Startknoten: Profil 12; kurze (verdichtete) Bögen ohne Innenknoten, sonst höchstens (n−4)/2
    const INs = IDX.map((idx, a) => uni(AIR ? nU0 : (DENS[a] > 1 ? 0 : Math.min(nU0, Math.max(0, Math.floor((PTS[a][0].length - 4) / 2))))));
    let dev1 = 0, smoothed = 0; const smoothedAt = [];
    // Läuft eine Punktkette zurück (zwei aufeinanderfolgende Schritte mit stumpfem Winkel > 90°)?
    const chainRev = C => { for (let j = 1; j < C.length - 1; j++) { const a = sub(C[j], C[j - 1]), b = sub(C[j + 1], C[j]); if (len(a) > 1e-9 && len(b) > 1e-9 && dot(a, b) < 0) return true; } return false; };
    // Ein Ring, eine Seite: kleinste Quadrate mit festen Endpunkten; Fehler je Knotenspanne in spanErr.
    function fitSide(side, r, Uk, Ks, spanErr, fair) {
      const D = PTS[side][r], n = D.length, u = PAR[side][r], nn = Ks - 1, F = Ks - 2;
      const P0 = D[0], P1 = D[n - 1];
      const A = []; for (let i = 0; i < F; i++) A.push(new Float64Array(F));
      const B = []; for (let i = 0; i < F; i++) B.push(new Float64Array(3));
      const SP = new Int32Array(n), NB = new Float64Array(4 * n);
      for (let k = 0; k < n; k++) {
        const { sp, N } = basisAt(Uk, nn, u[k]);
        SP[k] = sp; NB[4 * k] = N[0]; NB[4 * k + 1] = N[1]; NB[4 * k + 2] = N[2]; NB[4 * k + 3] = N[3];
        if (k === 0 || k === n - 1) continue;
        let f0 = 0, f1 = 0; for (let b = 0; b < 4; b++) { const jb = sp - 3 + b; if (jb === 0) f0 += N[b]; else if (jb === Ks - 1) f1 += N[b]; }
        const Q = D[k], rx = Q[0] - f0 * P0[0] - f1 * P1[0], ry = Q[1] - f0 * P0[1] - f1 * P1[1], rz = Q[2] - f0 * P0[2] - f1 * P1[2];
        for (let a = 0; a < 4; a++) {
          const ja = sp - 3 + a; if (ja < 1 || ja > Ks - 2 || !N[a]) continue;
          const Aa = A[ja - 1];
          for (let b = 0; b < 4; b++) { const jb = sp - 3 + b; if (jb >= 1 && jb <= Ks - 2) Aa[jb - 1] += N[a] * N[b]; }
          B[ja - 1][0] += N[a] * rx; B[ja - 1][1] += N[a] * ry; B[ja - 1][2] += N[a] * rz;
        }
      }
      let tr = 0; for (let i = 0; i < F; i++) tr += A[i][i];
      const eps = (fair != null ? fair : fairU) * tr / Math.max(1, F);
      for (let i = 1; i < F - 1; i++) { const w3 = [1, -2, 1]; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) A[i - 1 + a][i - 1 + b] += eps * w3[a] * w3[b]; }
      if (F > 0) solveBanded(A, B, 3);
      const C = new Array(Ks); C[0] = P0.slice(); C[Ks - 1] = P1.slice();
      for (let j = 1; j < Ks - 1; j++) C[j] = [B[j - 1][0], B[j - 1][1], B[j - 1][2]];
      let dv = 0;
      for (let k = 0; k < n; k++) {
        const sp = SP[k], Q = D[k]; let x = -Q[0], y = -Q[1], z = -Q[2];
        for (let a = 0; a < 4; a++) { const c = C[sp - 3 + a], w = NB[4 * k + a]; x += w * c[0]; y += w * c[1]; z += w * c[2]; }
        const e = Math.hypot(x, y, z); if (e > dv) dv = e; if (spanErr && e > spanErr[sp]) spanErr[sp] = e;
      }
      return { C, dv };
    }
    for (let side = 0; side < nA; side++) {
      // Knoten erst an einer Auswahl Ringe verfeinern (schnell), dann an allen prüfen
      const step = Math.max(1, Math.ceil(m / 60)), sub0 = [];
      for (let r = 0; r < m; r += step) sub0.push(r); if (sub0[sub0.length - 1] !== m - 1) sub0.push(m - 1);
      let active = sub0, full = false;
      for (let pass = 0; pass < 40; pass++) {
        const inner = INs[side], Uk = [0, 0, 0, 0].concat(inner, [1, 1, 1, 1]), Ks = Uk.length - 4;
        const spanErr = new Float64Array(Ks + 4); let dv = 0;
        for (const r of active) { const f = fitSide(side, r, Uk, Ks, spanErr); CS[side][r] = f.C; if (f.dv > dv) dv = f.dv; }
        const add = [];
        // kleinster Knotenabstand begrenzt: sonst jagen die Knoten Mikro-Knicken der Ringdaten nach
        // (z. B. ein einzelner versetzter Punkt) und das Kontrollnetz zackt (Kerne lehnen das ab).
        if (dv > tolU && Ks < maxKs) for (let sp = 3; sp < Ks; sp++) if (spanErr[sp] > tolU) { const a = Uk[sp], b = Uk[sp + 1]; if (b - a > 2 * minSpanU) add.push((a + b) / 2); }
        if (add.length) { INs[side] = inner.concat(add.slice(0, maxKs - Ks)).sort((a, b) => a - b); continue; }
        if (full) { if (dv > dev1) dev1 = dv; break; }
        full = true; active = []; for (let r = 0; r < m; r++) active.push(r);
      }
      /* Ringe mit Knick in den Daten (z. B. Anschlussring eines hängenden Randbogens) ergeben ein
       * zackendes Kontrollpolygon (läuft zurück) — Kerne wie SolidCraft lehnen das als Selbst-
       * durchdringung ab. Solche Ringe stärker glätten, bis das Polygon nicht mehr umkehrt. */
      const Uk = [0, 0, 0, 0].concat(INs[side], [1, 1, 1, 1]), Ks = Uk.length - 4;
      for (let r = 0; r < m; r++) {
        if (!chainRev(CS[side][r])) continue;
        for (const f of [1e-6, 1e-4, 1e-2, 1, 100]) {
          const g = fitSide(side, r, Uk, Ks, null, f); CS[side][r] = g.C;
          if (!chainRev(g.C)) { if (g.dv > dev1) dev1 = g.dv; break; }
        }
        smoothed++; smoothedAt.push(side ? -r : r);
      }
    }
    // Bogen a belegt [a/nA, (a+1)/nA] im gemeinsamen Knotenvektor (Übergänge dreifach = Ecke/Nase)
    const KS = INs.map(I => I.length + 4), OFF = [];
    { let o = 0; for (let a = 0; a < nA; a++) { OFF.push(o); o += KS[a] - 1; } }
    const K = OFF[nA - 1] + KS[nA - 1], jN = AIR ? OFF[1] : -1, Ku = KS[0], Kl = KS[nA - 1];
    const uOf = (a, t) => a / nA + t / nA;
    const UK = [0, 0, 0, 0];
    for (let a = 0; a < nA; a++) { for (const t of INs[a]) UK.push(uOf(a, t)); if (a < nA - 1) { const j = uOf(a + 1, 0); UK.push(j, j, j); } else UK.push(1, 1, 1, 1); }
    const nU = K - 1;
    const C1 = new Array(m); for (let r = 0; r < m; r++) { let row = CS[0][r]; for (let a = 1; a < nA; a++) row = row.concat(CS[a][r].slice(1)); C1[r] = row; }
    // Prüfraster in Profilrichtung (gleichmäßig in t je Bogen) für den Vergleich Kurve gegen Kurve
    const grid = []; { const nG = 120; for (let side = 0; side < nA; side++) for (let k = 0; k < nG; k++) { const u = k / (nG - 1); grid.push(basisAt(UK, nU, uOf(side, u))); } }

    // --- 2) Spannweite: Parameter v = Sehnenlänge über die Kontrollpunktzeilen
    const v = new Float64Array(m);
    for (let r = 1; r < m; r++) { let d = 0; for (let j = 0; j < K; j++) d += len(sub(C1[r][j], C1[r - 1][j])); v[r] = v[r - 1] + d / K; }
    if (v[m - 1] < 1e-12) for (let r = 0; r < m; r++) v[r] = r / (m - 1);
    else { const L = v[m - 1]; for (let r = 0; r < m; r++) v[r] /= L; }
    v[m - 1] = 1;
    /* opt.vByZ (gerade Züge längs z, z. B. Rumpfformen): v = Ringlage z. Sonst läuft z(v) nicht linear,
     * wenn sich nur ein Teil des Querschnitts ändert (Kavität wächst, Rücken/Flansch bleiben) — die
     * Fläche verschiebt die Querschnitte dann längs z, und die Knotensuche jagt dem nach. */
    if (opt.vByZ) { const z0 = G[0][0][2], Lz = G[m - 1][0][2] - z0; if (Lz > 1e-9) { for (let r = 0; r < m; r++) v[r] = (G[r][0][2] - z0) / Lz; v[0] = 0; v[m - 1] = 1; } }
    /* Knickstellen quer zur Spannweite (z. B. Übergang Tragfläche -> hängender Randbogen): dort biegen
     * die Kontrollpunktzeilen in fast allen Spalten scharf ab. Eine glatte Fläche würde die Kante
     * verrunden -> dort in Abschnitte teilen (eigene Flächen, gemeinsame Randkurve = genau der Ring). */
    /* Zusätzlich kleine, aber echte Knicke (V-Form-Knick an der Wurzel beidseitiger Teile, Segment-
     * übergänge mit anderer V-Form): der mittlere Knickwinkel der Spalten springt dort, während er
     * bei glatter Krümmung von Ring zu Ring nur langsam wechselt (Winkel ~ Ringabstand). */
    const KINK = Math.cos(35 * Math.PI / 180), brk = [0], TURN = new Float64Array(m), sharp = new Uint8Array(m);
    for (let r = 1; r < m - 1; r++) {
      let n = 0, c = 0; const ang = [];
      for (let j = 0; j < K; j++) {
        const a = sub(C1[r][j], C1[r - 1][j]), b = sub(C1[r + 1][j], C1[r][j]), la = len(a), lb = len(b);
        if (la < 1e-5 || lb < 1e-5) continue;
        const cs = dot(a, b) / (la * lb);
        n++; if (cs < KINK) c++; ang.push(Math.acos(Math.max(-1, Math.min(1, cs))) * 180 / Math.PI);
      }
      if (ang.length) { ang.sort((x, y) => x - y); TURN[r] = ang[ang.length >> 1]; }
      sharp[r] = n >= 4 && c >= 0.6 * n ? 1 : 0;
    }
    const kinkMin = opt.kinkDeg != null ? opt.kinkDeg : 1;
    for (let r = 1; r < m - 1; r++) {
      let nb = 0; for (let q = r - 2; q <= r + 2; q++) if (q !== r && q > 0 && q < m - 1) nb = Math.max(nb, TURN[q]);
      const spike = TURN[r] >= kinkMin && TURN[r] >= 4 * nb;
      if ((sharp[r] || spike) && r - brk[brk.length - 1] >= 2 && m - 1 - r >= 2) brk.push(r);
    }
    brk.push(m - 1);
    // opt.noBrk: keine Teilung an Formsprüngen (Rumpf, in den das Leitwerk eingesetzt wird: der Fuß muss auf EINER Fläche liegen)
    if (opt.noBrk) { brk.length = 0; brk.push(0, m - 1); }
    /* Datenzeilen, die in Spannweite zurücklaufen (Kontrollpunkt kehrt um), z. B. die fast ebene
     * Endwand einer elliptischen Spitze, wo die Ringe auf Hundertstel mm Spannweite von 5 auf 3 mm
     * Tiefe schrumpfen: dort einen geraden Abschnitt (Regelfläche) zwischen den Nachbarringen bauen —
     * eine glatte Fläche müsste mit ihrem Kontrollnetz zurücklaufen. */
    const revAt = r => { let c = 0; for (let j = 0; j < K; j++) { const a = sub(C1[r][j], C1[r - 1][j]), b = sub(C1[r + 1][j], C1[r][j]); if (len(a) > 1e-6 && len(b) > 1e-6 && dot(a, b) < 0) c++; } return c; };   // 1e-6: unveränderliche Bögen (Formrücken) rauschen nur numerisch
    const ruled = [], stepRing = new Set();
    /* opt.ruledZ = [[za, zb], …]: vorgegebene gerade Abschnitte zwischen zwei benachbarten Ringen (z. B. die
     * fast senkrechte Stirnwand einer Rumpfform an Nase/Heck: ebener Flanschring, 0,005 mm dahinter der
     * erste Kavitätsquerschnitt). Ränder dort fest teilen, dazwischen Regelfläche. */
    if (opt.ruledZ) {
      const zi = z => { for (let r = 0; r < m; r++) if (Math.abs(G[r][0][2] - z) < 1e-7) return r; return -1; };
      for (const q of opt.ruledZ) { const a = zi(q[0]), b = zi(q[1]); if (a >= 0 && b === a + 1) { if (!brk.includes(a)) brk.push(a); if (!brk.includes(b)) brk.push(b); ruled.push([a, b]); } }
      brk.sort((x, y) => x - y);
    }
    /* Stufe in einer Ebene (Bögen-Modus): zwei aufeinanderfolgende Ringe r, r+1 auf derselben ebenen Höhe
     * mit anderer Form (Formhälfte an der Flügelspitze: letzter Kavitätsquerschnitt mit Endleistenstufe,
     * direkt dahinter der Auslauf ohne). Eine ebene Stufenfläche zwischen genau diesen Ringen hätte keine
     * Höhe (die Kurven kreuzen sich in der Ebene -> gefaltete Fläche). Stattdessen gerader Abschnitt vom
     * Ring davor (r−1, Tausendstel mm davor) direkt zum Auslauf (r+1); der Stufenring r wird nicht
     * gefittet, seine Abweichung steht getrennt in stepDev. */
    if (!AIR) {
      const flatZ = r => { const z0 = G[r][0][2]; for (const P of G[r]) if (Math.abs(P[2] - z0) > 1e-9) return null; return z0; };
      const CORN = Array.from(new Set(IDX.map(i => i[0]).concat(IDX.map(i => i[i.length - 1])))), STEEP = Math.tan((opt.stepDeg || 1.2) * Math.PI / 180);
      const add = new Set(brk);
      for (let r = 0; r + 1 < m; r++) {
        const za = flatZ(r), zb = flatZ(r + 1);
        if (za == null || zb == null || Math.abs(za - zb) > 1e-9) continue;
        let diff = false; for (let i = 0; i < M && !diff; i++) if (len(sub(G[r][i], G[r + 1][i])) > 1e-6) diff = true;
        if (!diff) continue;
        if (r < 1) continue;
        /* Anfang des geraden Abschnitts so weit zurück, dass die Regellinien mindestens ~1,2° aus der
         * Stufenebene steigen — geprüft an den Eckspalten, wo die Flächen aneinanderstoßen (an der Ellipsenspitze laufen Nase und Endleiste fast in der Ebene — eine
         * zu flache Regelfläche hätte Ecken mit parallelen Tangenten). Höchstens 2 mm zurück. */
        const steep = r0 => { const dz = zb - flatZ(r0); if (!(dz > 0)) return false; for (const i of CORN) { const dxy = Math.hypot(G[r + 1][i][0] - G[r0][i][0], G[r + 1][i][1] - G[r0][i][1]); if (dxy > 1e-9 && dz < STEEP * dxy) return false; } return true; };
        let r0 = r - 1;
        while (r0 > 1 && flatZ(r0 - 1) != null && zb - flatZ(r0 - 1) <= 2 && !steep(r0)) r0--;
        if (!steep(r0)) r0 = r - 1;
        add.add(r0); add.add(r + 1); add.delete(r); ruled.push([r0, r + 1]);
        for (let q = r0 + 1; q <= r; q++) stepRing.add(q);   // Ringe im Übergangsstück: Abweichung getrennt (stepDev)
        for (let q = r0 + 1; q < r; q++) add.delete(q);
      }
      brk.length = 0; Array.from(add).sort((a, b) => a - b).forEach(r => brk.push(r));
    }
    if (!opt.noBrk) { const isB = new Set(brk);
      for (let r = 1; r < m - 1; r++) {
        if (isB.has(r) || stepRing.has(r) || !revAt(r)) continue;
        let b = r; while (b + 1 < m - 1 && !isB.has(b + 1) && revAt(b + 1)) b++;
        ruled.push([r - 1, b + 1]); r = b + 1;
      }
      for (const [a, b] of ruled) { isB.add(a); isB.add(b); }
      brk.length = 0; Array.from(isB).sort((a, b) => a - b).forEach(r => brk.push(r));
    }
    const isRuled = (a, b) => ruled.some(q => q[0] === a && q[1] === b);
    const tolV = Math.max(0.5 * tol, tol - dev1), maxMv = opt.maxMv || 400;
    const lerpRow = (A0, A1, f) => A0.map((c, j) => [c[0] + (A1[j][0] - c[0]) * f, c[1] + (A1[j][1] - c[1]) * f, c[2] + (A1[j][2] - c[2]) * f]);
    let dev2 = 0;
    /* Ein Abschnitt (Ringe ra..rb, Randzeilen fest): kleinste Quadrate über Ringe + Zwischenzeilen,
     * Knoten adaptiv. Liegt eine schlechte Spanne zu dünn mit Zeilen besetzt (Halbieren unmöglich),
     * wird sie mit weiteren Zwischenzeilen verdichtet (linear zwischen den Ringen = Heißdraht-Loft). */
    function fitPiece(ra, rb, fairV) {
      const v0 = v[ra], span = Math.max(1e-12, v[rb] - v0), nR = rb - ra + 1, W = 3 * K;
      const gi = nR < 24 ? Math.ceil(24 / Math.max(1, nR - 1)) : 1;
      let DV = [], DR = [];
      for (let r = ra; r <= rb; r++) {
        DV.push((v[r] - v0) / span); DR.push(C1[r]);
        if (r < rb) for (let q = 1; q <= gi; q++) { const f = q / (gi + 1); DV.push((v[r] + (v[r + 1] - v[r]) * f - v0) / span); DR.push(lerpRow(C1[r], C1[r + 1], f)); }
      }
      DV[0] = 0; DV[DV.length - 1] = 1;
      const between = (a, b) => { let c = 0; for (const t of DV) if (t > a && t < b) c++; return c; };
      const nV = Math.max(0, Math.min(Math.round(12 * (v[rb] - v0)) + 1, Math.floor(DV.length / 4)));
      let inner = [];
      for (let k = 1; k <= nV; k++) { const a = k / (nV + 1), rr = ra + Math.round(a * (nR - 1)); inner.push(0.5 * a + 0.5 * (v[rr] - v0) / span); }
      inner.sort((a, b) => a - b);
      { const kept = []; let last = 0; for (const t of inner) if (t - last > 1e-9 && between(last, t) >= 2 && between(t, 1) >= 2) { kept.push(t); last = t; } inner = kept; }
      let Q = null, UV = null, Mv = 0, dv2 = 0;
      for (let pass = 0; pass < 120; pass++) {
        UV = [0, 0, 0, 0].concat(inner, [1, 1, 1, 1]); Mv = UV.length - 4;
        const nV1 = Mv - 1, F = Mv - 2, nD = DV.length;
        const rowsV = DV.map(t => basisAt(UV, nV1, t));
        const A = []; for (let i = 0; i < F; i++) A.push(new Float64Array(F));
        const B = []; for (let i = 0; i < F; i++) B.push(new Float64Array(W));
        const D0 = DR[0], D1 = DR[nD - 1];
        for (let d = 1; d < nD - 1; d++) {
          const { sp, N } = rowsV[d], Dr = DR[d];
          let f0 = 0, f1 = 0; for (let b = 0; b < 4; b++) { const jb = sp - 3 + b; if (jb === 0) f0 += N[b]; else if (jb === Mv - 1) f1 += N[b]; }
          for (let a = 0; a < 4; a++) {
            const ja = sp - 3 + a; if (ja < 1 || ja > Mv - 2 || !N[a]) continue;
            const Aa = A[ja - 1], Bc = B[ja - 1], w = N[a];
            for (let b = 0; b < 4; b++) { const jb = sp - 3 + b; if (jb >= 1 && jb <= Mv - 2) Aa[jb - 1] += w * N[b]; }
            for (let j = 0; j < K; j++) {
              const P = Dr[j], P0 = D0[j], P1 = D1[j];
              Bc[3 * j] += w * (P[0] - f0 * P0[0] - f1 * P1[0]);
              Bc[3 * j + 1] += w * (P[1] - f0 * P0[1] - f1 * P1[1]);
              Bc[3 * j + 2] += w * (P[2] - f0 * P0[2] - f1 * P1[2]);
            }
          }
        }
        let tr = 0; for (let i = 0; i < F; i++) tr += A[i][i];
        const eps = fairV * tr / Math.max(1, F);
        for (let i = 1; i < F - 1; i++) { const w3 = [1, -2, 1]; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) A[i - 1 + a][i - 1 + b] += eps * w3[a] * w3[b]; }
        if (F > 0) solveBanded(A, B, 3);
        Q = new Array(Mv); Q[0] = D0.map(c => c.slice()); Q[Mv - 1] = D1.map(c => c.slice());
        for (let i = 0; i < F; i++) { const row = new Array(K), Bi = B[i]; for (let j = 0; j < K; j++) row[j] = [Bi[3 * j], Bi[3 * j + 1], Bi[3 * j + 2]]; Q[i + 1] = row; }
        // Abweichung je Datenzeile: Kurve aus der Flächenzeile gegen Kurve aus der Datenzeile (Raster)
        dv2 = 0; const bad = new Set();
        for (let d = 0; d < nD; d++) {
          const { sp, N } = rowsV[d], Dl = new Array(K);
          for (let j = 0; j < K; j++) {
            let x = -DR[d][j][0], y = -DR[d][j][1], z = -DR[d][j][2];
            for (let a = 0; a < 4; a++) { const c = Q[sp - 3 + a][j], w = N[a]; x += w * c[0]; y += w * c[1]; z += w * c[2]; }
            Dl[j] = [x, y, z];
          }
          let e = 0; for (const gr of grid) { const q = evalRow(Dl, gr.sp, gr.N), h = Math.hypot(q[0], q[1], q[2]); if (h > e) e = h; }
          if (e > dv2) dv2 = e;
          if (e > tolV) bad.add(sp);
        }
        if (!bad.size || Mv >= maxMv) break;
        const add = [], thin = [];
        for (const sp of bad) {
          let done = false;
          for (const s2 of [sp, sp - 1, sp + 1]) {   // Spanne selbst, sonst ein Nachbar (Zeile am Spannenrand)
            if (s2 < 3 || s2 > nV1) continue;
            const a = UV[s2], b = UV[s2 + 1], mid = (a + b) / 2;
            if (b - a < 1e-9) continue;
            if (add.indexOf(mid) >= 0) { done = true; break; }
            if (between(a, mid) >= 2 && between(mid, b) >= 2) { add.push(mid); done = true; break; }
          }
          if (!done) thin.push([UV[sp], UV[sp + 1]]);
        }
        let dens = false;
        if (thin.length && DV.length < 20000) {
          const NV = [DV[0]], NR = [DR[0]];
          for (let d = 1; d < DV.length; d++) {
            const a = DV[d - 1], b = DV[d];
            if (b - a > 1e-7 && thin.some(t => b > t[0] - 1e-12 && a < t[1] + 1e-12)) { NV.push((a + b) / 2); NR.push(lerpRow(DR[d - 1], DR[d], 0.5)); dens = true; }
            NV.push(b); NR.push(DR[d]);
          }
          DV = NV; DR = NR;
        }
        if (!add.length && !dens) break;
        if (add.length) inner = inner.concat(add.slice(0, Math.max(0, maxMv - Mv))).sort((a, b) => a - b);
      }
      return { rows: Q, UV, Mv, ra, rb, v0, span, dv2 };
    }
    const vRev = rows => {   // Umkehr im Netz: Spannweite je Spalte oder Profilrichtung je Zeile (Seiten getrennt)
      for (let j = 0; j < K; j++) if (chainRev(rows.map(r => r[j]))) return true;
      for (const row of rows) for (let a = 0; a < nA; a++) if (chainRev(row.slice(OFF[a], OFF[a] + KS[a]))) return true;
      return false;
    };
    const pieces = [];
    for (let k = 0; k + 1 < brk.length; k++) {
      const ra = brk[k], rb = brk[k + 1], v0 = v[ra], span = Math.max(1e-12, v[rb] - v0);
      if (isRuled(ra, rb)) {   // gerade zwischen den Randringen (kubisch dargestellt)
        const A0 = C1[ra], A1 = C1[rb];
        pieces.push({ rows: [A0.map(c => c.slice()), lerpRow(A0, A1, 1 / 3), lerpRow(A0, A1, 2 / 3), A1.map(c => c.slice())], UV: [0, 0, 0, 0, 1, 1, 1, 1], Mv: 4, ra, rb, v0, span, dv2: 0, ruled: true });
        continue;
      }
      let pc = null;   // Kontrollnetz kehrt um -> stärker glätten
      for (const f of [fairV0, 1e-6, 1e-4, 1e-2, 1]) { pc = fitPiece(ra, rb, f); if (!vRev(pc.rows)) break; }
      if (pc.dv2 > dev2) dev2 = pc.dv2;
      pieces.push(pc);
    }
    // --- 3) Nase G1: Nachbar-Kontrollpunkte auf die Winkelhalbierende der beiden Tangenten (nur Profil)
    if (AIR) for (const pc of pieces) for (const row of pc.rows) {
      const N0 = row[jN], A0 = row[jN - 1], B0 = row[jN + 1];
      const t1 = sub(N0, A0), t2 = sub(B0, N0), l1 = len(t1), l2 = len(t2);
      if (l1 < 1e-9 || l2 < 1e-9) continue;
      const bis = [t1[0] / l1 + t2[0] / l2, t1[1] / l1 + t2[1] / l2, t1[2] / l1 + t2[2] / l2];
      if (len(bis) < 0.5) continue;   // Umkehr (Spitze) -> nicht anfassen
      const dn = norm(bis);
      row[jN - 1] = [N0[0] - l1 * dn[0], N0[1] - l1 * dn[1], N0[2] - l1 * dn[2]];
      row[jN + 1] = [N0[0] + l2 * dn[0], N0[1] + l2 * dn[1], N0[2] + l2 * dn[2]];
    }
    // --- Endabweichung: Fläche gegen die Ringpunkte; zwischen den Ringen gegen den linearen Loft
    const rowAt = (pc, t) => { const { sp, N } = basisAt(pc.UV, pc.Mv - 1, t), row = new Array(K); for (let j = 0; j < K; j++) { let x = 0, y = 0, z = 0; for (let a = 0; a < 4; a++) { const c = pc.rows[sp - 3 + a][j], w = N[a]; x += w * c[0]; y += w * c[1]; z += w * c[2]; } row[j] = [x, y, z]; } return row; };
    const pieceOf = r => { for (const pc of pieces) if (r <= pc.rb) return pc; return pieces[pieces.length - 1]; };
    // Abstand Punkt–Fläche eines Abschnitts: vom Parameter (u0, t0) aus Gauß-Newton zum Lotfußpunkt
    // (für Regelabschnitte: dort sagt der Parametervergleich nichts über den echten Abstand).
    const surfAt = (pc, u, t) => { const row = rowAt(pc, t), { sp, N } = basisAt(UK, nU, u); return evalRow(row, sp, N); };
    const footDist = (pc, P, u0, t0, a) => {
      const lo = a / nA, hi = (a + 1) / nA, h = 1e-6;
      let u = u0, t = Math.min(1, Math.max(0, t0)), S = surfAt(pc, u, t);
      for (let it = 0; it < 8; it++) {
        const uh = Math.min(hi, u + h) === u + h ? h : -h, th = t + h <= 1 ? h : -h;
        const Su = sub(surfAt(pc, u + uh, t), S).map(c => c / uh), St = sub(surfAt(pc, u, t + th), S).map(c => c / th), Rr = sub(S, P);
        const a = dot(Su, Su), b = dot(Su, St), c = dot(St, St), d1 = -dot(Su, Rr), d2 = -dot(St, Rr), det = a * c - b * b;
        if (!(Math.abs(det) > 1e-30)) break;
        u = Math.min(hi, Math.max(lo, u + (c * d1 - b * d2) / det)); t = Math.min(1, Math.max(0, t + (a * d2 - b * d1) / det));
        S = surfAt(pc, u, t);
      }
      return len(sub(S, P));
    };
    const devR = new Float64Array(m), devMR = new Float64Array(m), devA = IDX.map(() => ({ d: 0, z: 0, k: 0 }));
    let dev = 0, devMid = 0, worst = 0, stepDev = 0;
    for (let r = 0; r < m; r++) {
      const pc = pieceOf(r), tr0 = (v[r] - pc.v0) / pc.span, row = rowAt(pc, tr0); let d = 0;
      const inner = pc.ruled && r > pc.ra && r < pc.rb;   // Zwischenring eines Regelabschnitts
      for (let a = 0; a < nA; a++) {
        const D = PTS[a][r], U = PAR[a][r];
        for (let k = 0; k < D.length; k++) {
          const uc = uOf(a, U[k]), { sp, N } = basisAt(UK, nU, uc), q = evalRow(row, sp, N), P = D[k];
          const e = inner ? footDist(pc, P, uc, tr0, a) : Math.hypot(q[0] - P[0], q[1] - P[1], q[2] - P[2]); if (e > d) d = e;
          if (e > devA[a].d && !stepRing.has(r)) devA[a] = { d: e, z: rings[r].z, k };
        }
      }
      devR[r] = d;
      if (stepRing.has(r)) { if (d > stepDev) stepDev = d; }
      else if (d > dev) { dev = d; worst = r; }
      if (r < m - 1 && v[r + 1] - v[r] > 1e-9) {
        const pm = pieceOf(r + 1), tm = ((v[r] + v[r + 1]) / 2 - pm.v0) / pm.span, rowm = rowAt(pm, tm); let dm = 0;
        for (let a = 0; a < nA; a++) {
          const D = PTS[a][r], D2 = PTS[a][r + 1], U = PAR[a][r], U2 = PAR[a][r + 1];
          for (let k = 0; k < D.length; k++) {
            const um = uOf(a, 0.5 * (U[k] + U2[k])), { sp, N } = basisAt(UK, nU, um), q = evalRow(rowm, sp, N), P = D[k], P2 = D2[k];
            const Pm = [(P[0] + P2[0]) / 2, (P[1] + P2[1]) / 2, (P[2] + P2[2]) / 2];
            const e = pm.ruled ? footDist(pm, Pm, um, tm, a) : Math.hypot(q[0] - Pm[0], q[1] - Pm[1], q[2] - Pm[2]); if (e > dm) dm = e;
          }
        }
        devMR[r] = dm; if (dm > devMid && !stepRing.has(r) && !stepRing.has(r + 1)) devMid = dm;
      }
    }
    let closed = true;
    for (const pc of pieces) for (const row of pc.rows) if (len(sub(row[0], row[K - 1])) > 1e-6) { closed = false; break; }
    if (closed) for (const pc of pieces) for (const row of pc.rows) row[K - 1] = row[0];
    // Abschnittsgrenzen exakt teilen (gleiche Zeile)
    for (let k = 1; k < pieces.length; k++) pieces[k].rows[0] = pieces[k - 1].rows[pieces[k - 1].Mv - 1];
    const out = pieces.map(pc => {
      const kn = [], mu = [];
      for (let i = 0; i < pc.UV.length;) { let j = i; while (j < pc.UV.length && Math.abs(pc.UV[j] - pc.UV[i]) < 1e-12) j++; kn.push(pc.UV[i]); mu.push(j - i); i = j; }
      return { rows: pc.rows, knots: kn, mult: mu, Mv: pc.Mv, z0: rings[pc.ra].z, z1: rings[pc.rb].z, ruled: !!pc.ruled };
    });
    const Mv = out.reduce((s2, pc) => s2 + pc.Mv, 0) - (out.length - 1);
    /* verbleibende Rückläufe im Kontrollnetz zählen (sollte 0 sein): Knick > 120° zwischen zwei
     * Schritten. SolidCraft liest Netze mit Knicken um 90–105° noch, lehnt echte Rückläufe (~180°)
     * aber als „Control Net doubles back on itself“ ab. Intern wird schon ab 90° nachgebessert. */
    const chainBack = C => { for (let j = 1; j < C.length - 1; j++) { const a = sub(C[j], C[j - 1]), b = sub(C[j + 1], C[j]), la = len(a), lb = len(b); if (la > 1e-9 && lb > 1e-9 && dot(a, b) < -0.5 * la * lb) return true; } return false; };
    let rev = 0;
    for (const pc of out) {
      for (let j = 0; j < K; j++) if (chainBack(pc.rows.map(r => r[j]))) rev++;
      for (const row of pc.rows) for (let a = 0; a < nA; a++) if (chainBack(row.slice(OFF[a], OFF[a] + KS[a]))) rev++;
    }
    const arcs = IDX.map((idx, a) => ({ c0: OFF[a], c1: OFF[a] + KS[a] - 1, u0: a / nA, u1: (a + 1) / nA, ring: idx }));
    return { pieces: out, uknots: UK, jNose: jN, arcs, devA, stepDev, steps: stepRing.size, closed, dev, dev1, dev2, devMid, worstZ: rings[worst].z, K, Ku, Kl, Mv, v, devR, devMR, C1, brk, valid, rev, smoothed, ruled: ruled.length, parCopied, smoothedAt, PAR };
  }

  /* Schale der schlanken Fläche: je Abschnitt (Knickstellen teilen) eine Fläche je Bogen (Profil:
   * Ober- und Unterseite; Formhälfte: Kavität, Stufe, Flansch, Wände, Rücken) und ggf. die
   * Endleistenfläche; Randkurven an Wurzel/Knick/Spitze und die Kanten zwischen den Bögen geteilt,
   * ebene Deckel an Wurzel und Spitze. HS (optional): Passbohrungen { holes, rings, arcs }. */
  /* Auswertung eines schlanken Netzes: Knotenvektoren je Bogen/Abschnitt, Flächenpunkt S(u, v) und Fußpunkt über
   * (x, z) im Ringrahmen (Newton). Von buildLeanShell (Passbohrungen) und leanSurfY (eingesetzte Anformung) genutzt. */
  function leanEval(L) {
    const UK = L.uknots;
    const kvUof = A => { const h = UK.filter(t => t > A.u0 + 1e-12 && t < A.u1 - 1e-12); return [A.u0, A.u0, A.u0, A.u0].concat(h, [A.u1, A.u1, A.u1, A.u1]); };
    const kvVof = pc => { const kv = []; pc.knots.forEach((k, i) => { for (let j = 0; j < pc.mult[i]; j++) kv.push(k); }); return kv; };
    function surfAt(pc, A, U, V, u, v) {
      const su = findSpan(A.c1 - A.c0, 3, u, U), sv = findSpan(pc.rows.length - 1, 3, v, V);
      const Nu = basisFuns(su, u, 3, U), Nv = basisFuns(sv, v, 3, V), o = [0, 0, 0];
      for (let b = 0; b <= 3; b++) {
        const row = pc.rows[sv - 3 + b];
        for (let a = 0; a <= 3; a++) { const P = row[A.c0 + su - 3 + a], f = Nv[b] * Nu[a]; o[0] += f * P[0]; o[1] += f * P[1]; o[2] += f * P[2]; }
      }
      return o;
    }
    function footXZ(pc, A, U, V, x, z, g) {
      const ulo = A.u0, uhi = A.u1, vlo = V[0], vhi = V[V.length - 1];
      let u, v;
      if (g) { u = g[0]; v = g[1]; }
      else {
        let best = Infinity;
        for (let i = 0; i <= 40; i++) for (let j = 0; j <= 80; j++) {
          const uu = ulo + (uhi - ulo) * i / 40, vv = vlo + (vhi - vlo) * j / 80, S = surfAt(pc, A, U, V, uu, vv), d = (S[0] - x) * (S[0] - x) + (S[2] - z) * (S[2] - z);
          if (d < best) { best = d; u = uu; v = vv; }
        }
      }
      const hu = 1e-7 * (uhi - ulo), hv = 1e-7 * (vhi - vlo);
      for (let it = 0; it < 60; it++) {
        const S = surfAt(pc, A, U, V, u, v), fx = S[0] - x, fz = S[2] - z;
        const du0 = u + hu <= uhi ? hu : -hu, dv0 = v + hv <= vhi ? hv : -hv;
        const Su = surfAt(pc, A, U, V, u + du0, v), Sv = surfAt(pc, A, U, V, u, v + dv0);
        const xu = (Su[0] - S[0]) / du0, zu = (Su[2] - S[2]) / du0, yu = (Su[1] - S[1]) / du0;
        const xv = (Sv[0] - S[0]) / dv0, zv = (Sv[2] - S[2]) / dv0, yv = (Sv[1] - S[1]) / dv0;
        const det = xu * zv - xv * zu; if (!(Math.abs(det) > 1e-14)) return null;
        if (Math.abs(fx) < 1e-9 && Math.abs(fz) < 1e-9) {
          if (u <= ulo + 1e-9 || u >= uhi - 1e-9 || v <= vlo + 1e-9 || v >= vhi - 1e-9) return null;
          // dy/dx, dy/dz auf der Fläche: (du,dv) = J^-1 (dx,dz)
          const ux = zv / det, vx = -zu / det, uz = -xv / det, vz = xu / det;
          return [u, v, S[1], yu * ux + yv * vx, yu * uz + yv * vz];
        }
        let du = -(fx * zv - fz * xv) / det, dv = -(xu * fz - zu * fx) / det;
        const lim = 0.25; du = Math.max(-lim * (uhi - ulo), Math.min(lim * (uhi - ulo), du)); dv = Math.max(-lim * (vhi - vlo), Math.min(lim * (vhi - vlo), dv));
        u = Math.max(ulo, Math.min(uhi, u + du)); v = Math.max(vlo, Math.min(vhi, v + dv));
      }
      return null;
    }
    return { kvUof, kvVof, surfAt, footXZ };
  }

  function buildLeanShell(w, L, flip, HS) {
    const K = L.K, closed = L.closed, UK = L.uknots, PC = L.pieces;
    const coincident = (a, b) => len(sub(a, b)) < 1e-6;
    const key = P => R(P[0]) + ',' + R(P[1]) + ',' + R(P[2]);
    const rng = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; };
    const kvOf = A => {   // Knoten des Bogens: Ausschnitt [u0, u1] des gemeinsamen Vektors, Enden vierfach
      const h = UK.filter(t => t > A.u0 + 1e-12 && t < A.u1 - 1e-12);
      const kv = [A.u0, A.u0, A.u0, A.u0].concat(h, [A.u1, A.u1, A.u1, A.u1]), kn = [], mu = [];
      for (let i = 0; i < kv.length;) { let j = i; while (j < kv.length && Math.abs(kv[j] - kv[i]) < 1e-12) j++; kn.push(kv[i]); mu.push(j - i); i = j; }
      return { pu: 3, uknots: realList(kn), umult: intList(mu) };
    };
    const arcs = L.arcs.map(A => Object.assign({ idx: rng(A.c0, A.c1) }, kvOf(A)));
    if (!closed) arcs.push({ idx: [K - 1, 0], pu: 1, uknots: realList([0, 1]), umult: intList([2, 2]) });
    const S = Array.from(new Set(L.arcs.map(A => A.c0).concat(L.arcs.map(A => A.c1)))).filter(c => !(closed && c === K - 1)).sort((a, b) => a - b);
    const bRows = PC.map(pc => pc.rows[0]).concat([PC[PC.length - 1].rows[PC[PC.length - 1].Mv - 1]]);
    const vmap = new Map();
    const vtx = bRows.map(row => {
      const o = {};
      for (const s of S) { const k = key(row[s]); if (!vmap.has(k)) vmap.set(k, w.add("VERTEX_POINT(''," + w.pt(row[s]) + ')')); o[s] = vmap.get(k); }
      if (closed) o[K - 1] = o[0];
      return o;
    });
    // Randkurven in Profilrichtung je Randzeile und Bogen (zwischen benachbarten Abschnitten geteilt)
    if (L.periodic) vtx[vtx.length - 1] = vtx[0];   // umlaufend: letzte Randzeile = erste
    /* L.pinch (gespiegelte Hälfte, vorn/hinten ganz in der Spiegelebene): an den Endzeilen ist der gespiegelte Bogen
     * derselbe Rand rückwärts -> dieselbe Kante, rückwärts durchlaufen (uR[b][ai] = true). */
    const uR = bRows.map(() => []);
    const uE = bRows.map((row, b) => L.periodic && b === bRows.length - 1 ? null : arcs.map((A, ai, all) => {
      const cps = A.idx.map(i => row[i]);
      let degen = true; for (let k = 1; k < cps.length; k++) if (!coincident(cps[0], cps[k])) { degen = false; break; }
      if (degen) return null;
      if (L.pinch && (b === 0 || b === bRows.length - 1)) for (let aj = 0; aj < ai; aj++) {
        const B = all[aj], nb = B.idx.length; if (nb !== cps.length) continue;
        let same = true; for (let k = 0; k < nb && same; k++) if (!coincident(cps[k], row[B.idx[nb - 1 - k]])) same = false;
        if (same) { uR[b][ai] = aj; return { twin: aj }; }
      }
      const crv = w.add("B_SPLINE_CURVE_WITH_KNOTS(''," + A.pu + ',(' + cps.map(c => w.pt(c)).join(',') + '),.UNSPECIFIED.,.F.,.F.,' + A.umult + ',' + A.uknots + ',.UNSPECIFIED.)');
      return w.add("EDGE_CURVE(''," + vtx[b][A.idx[0]] + ',' + vtx[b][A.idx[A.idx.length - 1]] + ',' + crv + ',.T.)');
    }));
    if (L.periodic) uE[uE.length - 1] = uE[0];
    for (const E of uE) if (E) E.forEach((e, ai) => { if (e && e.twin != null) E[ai] = E[e.twin]; });
    const rvE = (b, ai) => uR[b] && uR[b][ai] != null;
    /* L.pinch: Längskanten bekommen ihre Parameterkurven (u = konst.) mit — an den Polen (Haut/Boden laufen zu einem
     * Punkt) rechnen Kerne sie sonst nur ungenau nach („InvalidCurveOnSurface“). */
    let ctx2 = null;
    const pcurveV = (surf, u) => {
      if (!ctx2) ctx2 = w.add("( GEOMETRIC_REPRESENTATION_CONTEXT(2) PARAMETRIC_REPRESENTATION_CONTEXT() REPRESENTATION_CONTEXT('2D SPACE','') )");
      const ln = w.add("LINE(''," + w.add("CARTESIAN_POINT('',(" + R(u) + ",0.))") + ',' + w.add("VECTOR(''," + w.add("DIRECTION('',(0.,1.))") + ',1.)') + ')');
      return w.add("PCURVE(''," + surf + ',' + w.add("DEFINITIONAL_REPRESENTATION('',(" + ln + '),' + ctx2 + ')') + ')');
    };
    const faces = [], orient = flip ? '.F.' : '.T.', surfIds = [];
    const holeIn = {}, cylFaces = [];   // Passbohrungen: Innenränder je [Abschnitt][Bogen], Zylinderwände
    /* Punkt einer Abschnittsfläche (Bogen A im Abschnitt pc) und Fußpunkt über (x, z): S(u,v).x = x, S(u,v).z = z
     * per Newton (Jacobi aus Differenzen). Rückgabe [u, v, y, dy/dx, dy/dz] oder null (nicht im Inneren gefunden). */
    const { kvUof, kvVof, footXZ } = leanEval(L);
    /* Schnittkurve senkrechter Zylinder (Achse y durch cx, cz, Radius rr) ∩ Fläche: Punkte und Ableitungen
     * nach θ in 2·NH Schritten, θ = 0 bei +x, dann über −z (Richtung wie CIRCLE mit Achse +y, Bezug +x). */
    const NH = 64;   // Hermite-Fehler ~ θ-Schritt^4: bei r = 3 mm unter 1e-7 mm
    function holeCurve(pc, A, cx, cz, rr) {
      const U = kvUof(A), V = kvVof(pc), P = [], T = [];
      let g = null, ymin = Infinity, ymax = -Infinity, ysum = 0;
      for (let k = 0; k < 2 * NH; k++) {
        const th = Math.PI * k / NH, c = Math.cos(th), s = Math.sin(th), x = cx + rr * c, z = cz - rr * s;
        const f = footXZ(pc, A, U, V, x, z, g); if (!f) return null;
        g = [f[0], f[1]];
        const dx = -rr * s, dz = -rr * c;
        P.push([x, f[2], z]); T.push([dx, f[3] * dx + f[4] * dz, dz]);
        ymin = Math.min(ymin, f[2]); ymax = Math.max(ymax, f[2]); ysum += f[2];
      }
      P.push(P[0]); T.push(T[0]);
      return { P, T, flat: ymax - ymin <= 1e-7, cy: ysum / (2 * NH) };
    }
    // Kanten der Schnittkurve: zwei Hälften (θ 0..π und π..2π) mit Ecken bei ±x; eben -> exakter Kreis
    function holeEdges(C, cx, cz, rr) {
      const y0 = C.P[0][1], y1 = C.P[NH][1];
      const v0 = w.add("VERTEX_POINT(''," + w.pt(C.P[0]) + ')'), v1 = w.add("VERTEX_POINT(''," + w.pt(C.P[NH]) + ')');
      if (C.flat) {
        const ax = w.add("AXIS2_PLACEMENT_3D(''," + w.pt([cx, y0, cz]) + ',' + w.dir([0, 1, 0]) + ',' + w.dir([1, 0, 0]) + ')');
        const c = w.add("CIRCLE(''," + ax + ',' + R(rr) + ')');
        return { v0, v1, y0, y1, cy: C.cy, eA: w.add("EDGE_CURVE(''," + v0 + ',' + v1 + ',' + c + ',.T.)'), eB: w.add("EDGE_CURVE(''," + v1 + ',' + v0 + ',' + c + ',.T.)') };
      }
      const dt = Math.PI / NH;
      /* Stückweise kubisch nach Hermite (Punkte + Ableitungen, Knoten in θ). Gleich lange Stücke und
       * gemeinsame Tangente -> stetig differenzierbar: der innere Bézier-Punkt fällt weg (Knoten doppelt,
       * nicht dreifach — Kerne prüfen Kanten auf C1). */
      const half = (k0, va, vb) => {
        const cps = [C.P[k0]], kn = [], mu = [];
        for (let k = k0; k < k0 + NH; k++) {
          const a = C.P[k], b = C.P[k + 1], ta = C.T[k], tb = C.T[k + 1];
          cps.push([a[0] + ta[0] * dt / 3, a[1] + ta[1] * dt / 3, a[2] + ta[2] * dt / 3], [b[0] - tb[0] * dt / 3, b[1] - tb[1] * dt / 3, b[2] - tb[2] * dt / 3]);
        }
        cps.push(C.P[k0 + NH]);
        for (let k = 0; k <= NH; k++) { kn.push(k * dt); mu.push(k === 0 || k === NH ? 4 : 2); }
        const crv = w.add("B_SPLINE_CURVE_WITH_KNOTS('',3,(" + cps.map(c => w.pt(c)).join(',') + '),.UNSPECIFIED.,.F.,.F.,' + intList(mu) + ',' + realList(kn) + ',.UNSPECIFIED.)');
        return w.add("EDGE_CURVE(''," + va + ',' + vb + ',' + crv + ',.T.)');
      };
      return { v0, v1, y0, y1, cy: C.cy, eA: half(0, v0, v1), eB: half(NH, v1, v0) };
    }
    if (HS && HS.holes && HS.holes.list && HS.holes.list.length) leanHoles();
    // eingesetzte Fläche (Anformung): fertiger Innenrand auf Fläche [Abschnitt][Bogen]
    if (HS && HS.inner) for (const q of HS.inner) ((holeIn[q.p] = holeIn[q.p] || {})[q.ai] = holeIn[q.p][q.ai] || []).push(q.bound);
    function leanHoles() {
      /* Senkrechte Zylinder (Achse y) durch je zwei Bögen (Flansch und Rücken), wie die Bohrungen im STL.
       * Auf ebenen, waagrechten Flächen ist der Rand ein Kreis, auf schrägen/gewölbten die Schnittkurve.
       * Das Loch muss ganz in einem Abschnitt liegen. Material liegt zwischen den beiden Flächen: Der Kreis auf der oberen
       * Fläche läuft (von außen gesehen) im Uhrzeigersinn, auf der unteren umgekehrt. */
      const rings = HS.rings, RA = HS.arcs, m = rings.length, rr = HS.holes.r, mgn = Math.max(1, rr * 0.35);
      let made = 0;
      for (const Hh of HS.holes.list) {
        const cx = Hh.x, cz = Hh.z;
        let ja = -1, jb = -1; for (let j = 0; j < m; j++) if (rings[j].z <= cz - rr - mgn) ja = j; for (let j = m - 1; j >= 0; j--) if (rings[j].z >= cz + rr + mgn) jb = j;
        if (ja < 0 || jb < 0 || jb <= ja) continue;
        if (rings.slice(ja, jb + 1).some(r2 => r2.pts.some(pp => pp.z != null))) continue;   // geneigtes Band -> auslassen
        const p = PC.findIndex(pc => pc.z0 <= cz - rr - 0.2 && pc.z1 >= cz + rr + 0.2);   // Kreis ganz in einem Abschnitt
        if (p < 0) continue;
        /* Bögen, die den Lochkreis samt Rand in allen Ringen des Bands enthalten und dort über x eindeutig
         * sind (kein Überhang, nicht steiler als ~60°): Flansch und Rücken. Schräge oder gewölbte Flansche sind
         * erlaubt — die Bohrung bleibt senkrecht (wie im STL), ihr Rand ist dann die echte Schnittkurve. */
        const fit = [];
        RA.forEach((idx, ai) => {
          let ok = true;
          for (let j = ja; j <= jb && ok; j++) {
            const P = rings[j].pts;
            let lo = Infinity, hi = -Infinity;
            for (const s2 of idx) { lo = Math.min(lo, P[s2].x); hi = Math.max(hi, P[s2].x); }
            if (!(lo + mgn <= cx - rr && cx + rr <= hi - mgn)) { ok = false; break; }
            let dir = 0;
            for (let k = 0; k + 1 < idx.length; k++) {
              const a = P[idx[k]], b = P[idx[k + 1]], dx = b.x - a.x, dy = b.y - a.y;
              if (Math.max(a.x, b.x) < cx - rr - mgn || Math.min(a.x, b.x) > cx + rr + mgn) continue;
              if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) continue;
              if (Math.abs(dy) > 1.7 * Math.abs(dx)) { ok = false; break; }
              const sg = Math.sign(dx); if (dir && sg !== dir) { ok = false; break; } dir = sg;
            }
          }
          if (ok) fit.push({ ai });
        });
        if (fit.length !== 2) continue;
        const cur = fit.map(f => holeCurve(PC[p], L.arcs[f.ai], cx, cz, rr));
        if (cur.some(c => !c) || Math.abs(cur[0].cy - cur[1].cy) < 1e-6) continue;
        const A = holeEdges(cur[0], cx, cz, rr), Bc = holeEdges(cur[1], cx, cz, rr), top = A.cy > Bc.cy ? 0 : 1;
        // Kreis (gegen den Uhrzeigersinn um +y) als Innenrand: oben umgekehrt (.F.), unten wie gegeben (.T.)
        const innerLoop = (C, upper) => { const l = w.add("EDGE_LOOP('',(" + w.add("ORIENTED_EDGE('',*,*," + C.eA + ',.T.)') + ',' + w.add("ORIENTED_EDGE('',*,*," + C.eB + ',.T.)') + '))'); return w.add("FACE_BOUND(''," + l + ',' + (upper ? '.F.' : '.T.') + ')'); };
        [A, Bc].forEach((C, q) => { const ai = fit[q].ai; ((holeIn[p] = holeIn[p] || {})[ai] = holeIn[p][ai] || []).push(innerLoop(C, q === top)); });
        const line = (va, vb, Pa, Pb) => { const vec = w.add("VECTOR(''," + w.dir(sub(Pb, Pa)) + ',1.)'); return w.add("EDGE_CURVE(''," + va + ',' + vb + ',' + w.add("LINE(''," + w.pt(Pa) + ',' + vec + ')') + ',.T.)'); };
        const seam0 = line(A.v0, Bc.v0, [cx + rr, A.y0, cz], [cx + rr, Bc.y0, cz]);
        const seam1 = line(A.v1, Bc.v1, [cx - rr, A.y1, cz], [cx - rr, Bc.y1, cz]);
        const axc = w.add("AXIS2_PLACEMENT_3D(''," + w.pt([cx, A.cy, cz]) + ',' + w.dir([0, 1, 0]) + ',' + w.dir([1, 0, 0]) + ')');
        const cyl = w.add("CYLINDRICAL_SURFACE(''," + axc + ',' + R(rr) + ')');
        /* Wand zeigt zur Achse (ins Loch) -> same_sense .F.; die Schleife läuft um diese Normale gegen den
         * Uhrzeigersinn, wenn der erste Kreis oben liegt, sonst Rand umdrehen. */
        const bf = A.cy > Bc.cy ? '.T.' : '.F.';
        const half = oe => { const l = w.add("EDGE_LOOP('',(" + oe.join(',') + '))'); return w.add("ADVANCED_FACE('',(" + w.add("FACE_OUTER_BOUND(''," + l + ',' + bf + ')') + '),' + cyl + ',.F.)'); };
        const O = (e, sns) => w.add("ORIENTED_EDGE('',*,*," + e + ',' + sns + ')');
        cylFaces.push(half([O(A.eA, '.T.'), O(seam1, '.T.'), O(Bc.eA, '.F.'), O(seam0, '.F.')]));
        cylFaces.push(half([O(A.eB, '.T.'), O(seam0, '.T.'), O(Bc.eB, '.F.'), O(seam1, '.F.')]));
        made++;
      }
      if (HS.info) HS.info.holes = made;
    }
    PC.forEach((pc, p) => {
      const vmult = intList(pc.mult), vknot = realList(pc.knots), cs = {};
      const bsS = A => w.add("B_SPLINE_SURFACE_WITH_KNOTS(''," + A.pu + ',3,(' + A.idx.map(i => '(' + pc.rows.map(row => w.pt(row[i])).join(',') + ')').join(',') + '),.UNSPECIFIED.,.F.,.F.,.F.,' + A.umult + ',' + vmult + ',' + A.uknots + ',' + vknot + ',.UNSPECIFIED.)');
      const sIds = L.pinch ? arcs.map(bsS) : null;
      for (const s of S) {   // Kanten in Spannweite an Endleiste/Nase
        const co = pc.rows.map(row => row[s]);
        let degen = true; for (let r = 1; r < co.length; r++) if (!coincident(co[0], co[r])) { degen = false; break; }
        if (degen) { cs[s] = null; continue; }
        let geo = w.add("B_SPLINE_CURVE_WITH_KNOTS('',3,(" + co.map(c => w.pt(c)).join(',') + '),.UNSPECIFIED.,.F.,.F.,' + vmult + ',' + vknot + ',.UNSPECIFIED.)');
        if (L.pinch) {
          const pcs = [];
          L.arcs.forEach((A, ai) => { const u = A.c1 === s || (closed && s === 0 && A.c1 === K - 1) ? A.u1 : A.c0 === s ? A.u0 : null; if (u != null) pcs.push(pcurveV(sIds[ai], u)); });
          geo = w.add("SURFACE_CURVE(''," + geo + ',(' + pcs.join(',') + '),.CURVE_3D.)');
        }
        cs[s] = w.add("EDGE_CURVE(''," + vtx[p][s] + ',' + vtx[p + 1][s] + ',' + geo + ',.T.)');
      }
      if (closed) cs[K - 1] = cs[0];
      /* Bogen in diesem Abschnitt ganz zusammengefallen (z. B. Endleistenstufe im Auslauf hinter der
       * Flügelspitze): keine Fläche, seine beiden Längskanten sind dieselbe Kante der Nachbarflächen. */
      for (const A of L.arcs) {
        let deg = true;
        for (const row of pc.rows) { for (let c = A.c0 + 1; c <= A.c1 && deg; c++) if (!coincident(row[c], row[A.c0])) deg = false; if (!deg) break; }
        if (deg && cs[A.c0] !== undefined) cs[closed && A.c1 === K - 1 ? 0 : A.c1] = cs[A.c0];
      }
      arcs.forEach((A, ai) => {
        const a = A.idx[0], b = A.idx[A.idx.length - 1];
        const parts = [[uE[p][ai], rvE(p, ai) ? '.F.' : '.T.'], [cs[b], '.T.'], [uE[p + 1][ai], rvE(p + 1, ai) ? '.T.' : '.F.'], [cs[a], '.F.']].filter(e => e[0]);
        if (parts.length < (L.pinch ? 2 : 3)) return;   // L.pinch: Haut/Boden an den Enden zu einem Punkt -> Linse aus zwei Kanten
        /* Ebene Flächen als PLANE schreiben: zu einem Punkt zusammengefallener Rand (Dreieck, z. B. Endleisten-
         * stufe am Spitzenende — eine B-Spline-Fläche hätte dort eine Ecke ohne Tangente) und bei Formhälften
         * (Bogenmodus) alle ebenen Abschnitte wie Rückseite und Wände: Kreise der Passbohrungen liegen dann
         * exakt in der Fläche (auf einer ebenen B-Spline-Fläche rechnen Kerne die Parameterkurve nur genähert
         * nach -> „InvalidCurveOnSurface“). Normale = Su×Sv aus den vier Ecken, Orientierung bleibt gleich. */
        let surf = null;
        if (!L.pinch && (parts.length === 3 || L.jNose < 0)) {
          const cps = []; for (const i of A.idx) for (const row of pc.rows) cps.push(row[i]);
          const P0 = pc.rows[0][a], P1 = pc.rows[0][b], P2 = pc.rows[pc.rows.length - 1][b], P3 = pc.rows[pc.rows.length - 1][a];
          const poly = [P0, P1, P2, P3]; let nn = [0, 0, 0];
          for (let k = 0; k < 4; k++) { const p1 = poly[k], p2 = poly[(k + 1) % 4]; nn[0] += (p1[1] - p2[1]) * (p1[2] + p2[2]); nn[1] += (p1[2] - p2[2]) * (p1[0] + p2[0]); nn[2] += (p1[0] - p2[0]) * (p1[1] + p2[1]); }
          if (len(nn) > 1e-12) {
            nn = norm(nn); const c0 = cps[0]; let flat = true;
            for (const c of cps) if (Math.abs(dot(sub(c, c0), nn)) > 1e-7) { flat = false; break; }
            if (flat) {
              let ref = null; for (const c of cps) { const d = sub(c, c0), q = dot(d, nn), t = [d[0] - q * nn[0], d[1] - q * nn[1], d[2] - q * nn[2]]; if (len(t) > 1e-6) { ref = norm(t); break; } }
              if (ref) surf = w.add("PLANE(''," + w.add("AXIS2_PLACEMENT_3D(''," + w.pt(c0) + ',' + w.dir(nn) + ',' + w.dir(ref) + ')') + ')');
            }
          }
        }
        if (!surf && L.pinch) surf = sIds[ai];
        if (!surf) {
          const net = A.idx.map(i => '(' + pc.rows.map(row => w.pt(row[i])).join(',') + ')').join(',');
          surf = w.add("B_SPLINE_SURFACE_WITH_KNOTS(''," + A.pu + ',3,(' + net + '),.UNSPECIFIED.,.F.,.F.,.F.,' + A.umult + ',' + vmult + ',' + A.uknots + ',' + vknot + ',.UNSPECIFIED.)');
        }
        const oe = parts.map(e => w.add("ORIENTED_EDGE('',*,*," + e[0] + ',' + e[1] + ')'));
        const loop = w.add("EDGE_LOOP('',(" + oe.join(',') + '))');
        // Schleife läuft in (u, v) gegen den Uhrzeigersinn um Su×Sv; bei flip Fläche UND Schleife drehen
        const bound = w.add("FACE_OUTER_BOUND(''," + loop + ',' + orient + ')');
        const inner = (holeIn[p] && holeIn[p][ai]) || [];
        (surfIds[p] = surfIds[p] || [])[ai] = surf;
        faces.push(w.add("ADVANCED_FACE('',(" + [bound].concat(inner).join(',') + '),' + surf + ',' + orient + ')'));
      });
    });
    for (const f of cylFaces) faces.push(f);
    if (!L.periodic && !L.pinch) {
      const cap0 = HS && HS.noCap0 ? null : capArc(w, bRows[0], uE[0], true, flip, true); if (cap0) faces.push(cap0);
      const cap1 = capArc(w, bRows[bRows.length - 1], uE[uE.length - 1], false, flip, true); if (cap1) faces.push(cap1);
    }
    return { faces, uE0: uE[0], surfIds };
  }

  // Ecken im Querschnitt: Knick > 24° in (praktisch) allen nicht entarteten Ringen (wie buildShell)
  function ringCorners(rings) {
    const m = rings.length, M = rings[0].pts.length, TH = Math.cos(24 * Math.PI / 180), out = [];
    const G = rings.map(r => r.pts.map(p => [p.x, p.y, (p.z == null ? r.z : p.z)]));
    for (let i = 0; i < M; i++) {
      let sharp = 0, nonDeg = 0;
      for (let r = 0; r < m; r++) {
        const P = G[r], a = P[(i - 1 + M) % M], b = P[i], c = P[(i + 1) % M];
        const u = sub(b, a), v = sub(c, b), lu = len(u), lv = len(v);
        if (lu < 1e-6 || lv < 1e-6) continue;
        nonDeg++; if (dot(u, v) / (lu * lv) < TH) sharp++;
      }
      if (nonDeg > 0 && (nonDeg - sharp) <= Math.max(1, Math.floor(0.05 * nonDeg))) out.push(i);
    }
    return out;
  }

  // Index des Wurzelrings, wenn der Ringstapel spiegelgleich zu dessen Ebene ist (z' = 2·z0 − z), sonst -1
  function mirrorMid(rings, eps) {
    eps = eps || 1e-6;
    const m = rings.length;
    if (m < 5 || m % 2 === 0) return -1;
    const mid = (m - 1) / 2, z0 = rings[mid].z, zz = 2 * z0;
    for (const p of rings[mid].pts) if (p.z != null && Math.abs(p.z - z0) > eps) return -1;
    for (let i = 0; i < mid; i++) {
      const A = rings[i], B = rings[m - 1 - i];
      if (Math.abs(A.z + B.z - zz) > eps) return -1;
      for (let k = 0; k < A.pts.length; k++) {
        const a = A.pts[k], b = B.pts[k];
        if (Math.abs(a.x - b.x) > eps || Math.abs(a.y - b.y) > eps) return -1;
        if (Math.abs((a.z == null ? A.z : a.z) + (b.z == null ? B.z : b.z) - zz) > eps) return -1;
      }
    }
    return mid;
  }

  // Schlankes Netz einer Hälfte (beginnt am Wurzelring) an der Ebene z = zz/2 spiegeln und davorsetzen
  function mirrorLean(H, zz) {
    const K = H.K;
    const Mz = row => { const o = row.map(c => [c[0], c[1], zz - c[2]]); if (H.closed) o[K - 1] = o[0]; return o; };
    const mp = H.pieces.slice().reverse().map(pc => ({ rows: pc.rows.slice().reverse().map(Mz), knots: pc.knots.map(k => 1 - k).reverse(), mult: pc.mult.slice().reverse(), Mv: pc.Mv, z0: zz - pc.z1, z1: zz - pc.z0, ruled: pc.ruled }));
    for (let k = 1; k < mp.length; k++) mp[k].rows[0] = mp[k - 1].rows[mp[k - 1].Mv - 1];
    const last = mp[mp.length - 1]; last.rows[last.Mv - 1] = H.pieces[0].rows[0];   // Wurzelzeile gemeinsam
    return Object.assign({}, H, { pieces: mp.concat(H.pieces), Mv: 2 * H.Mv - 1, rev: 2 * H.rev, mirrored: true });
  }

  /* Ringe -> schlankes Netz (ohne zu schreiben): { L, rings, RA, opt, flip }. Von ringsToStepLean und
   * leanComposeStep genutzt. */
  function leanPrep(rings, opt) {
    opt = opt || {};
    if (!rings || rings.length < 2) throw new Error('mindestens 2 Ringe nötig');
    const M0 = rings[0].pts.length;
    for (const r of rings) if (r.pts.length !== M0) throw new Error('alle Ringe brauchen dieselbe Punktzahl');
    if (M0 < 16) throw new Error('Querschnitt zu klein');
    /* Formhälften u. ä. (opt.corners 'auto' oder Indexliste): Querschnitt an scharfen Ecken in Bögen
     * teilen (Kavität, Endleistenstufe, Flansch, Wände, Rücken), jeder Bogen eine eigene Fläche. */
    let RA = null;
    if (opt.corners) {
      rings = dedupColumns(rings, 1e-4);
      const M1 = rings[0].pts.length, S = (opt.corners === 'auto' ? ringCorners(rings) : opt.corners.slice()).filter(i => i >= 0 && i < M1).sort((a, b) => a - b);
      if (S.length < 2) throw new Error('Querschnitt ohne Ecken');
      RA = [];
      for (let k = 0; k < S.length; k++) { const a = S[k], b = S[(k + 1) % S.length], idx = [a]; let i = a; while (i !== b) { i = (i + 1) % M1; idx.push(i); } RA.push(idx); }
      opt = Object.assign({}, opt, { arcs: RA });
    }
    /* Gespiegelte Teile (beide Flügelhälften, Wurzelring in der Mitte): nur eine Hälfte fitten und
     * exakt spiegeln — linke und rechte Form sind dann identisch, und die Fläche hängt nicht davon ab,
     * in welcher Richtung der Fit durch die Spitzen läuft. */
    const mid = opt.noMirror ? -1 : mirrorMid(rings);
    let L;
    if (mid > 0) L = mirrorLean(leanNet(resampleZ(rings.slice(mid)), opt.tol || 0.02, opt), 2 * rings[mid].z);
    else L = leanNet(resampleZ(rings), opt.tol || 0.02, opt);
    rings = resampleZ(rings);
    /* Ebene Endringe: Randzeile des Netzes exakt in die Ringebene legen (der Fit lässt sie um ~1e-6 mm
     * schwanken, die ebene Deckfläche passt dann nicht mehr genau -> BOP „InvalidCurveOnSurface“). */
    const planar = R => R.pts.every(p => p.z == null || Math.abs(p.z - R.z) < 1e-9);
    const pc0 = L.pieces[0], pcN = L.pieces[L.pieces.length - 1];
    if (planar(rings[0])) pc0.rows[0].forEach(c => { c[2] = rings[0].z; });
    if (planar(rings[rings.length - 1])) pcN.rows[pcN.Mv - 1].forEach(c => { c[2] = rings[rings.length - 1].z; });
    const pseudo = [];
    L.pieces.forEach((pc, k) => pc.rows.forEach((row, r) => { if (k > 0 && r === 0) return; pseudo.push({ z: row[Math.max(0, L.jNose)][2], pts: row.map(c => ({ x: c[0], y: c[1], z: c[2] })) }); }));
    const flip = opt.flip != null ? !!opt.flip : signedVolume(pseudo) < 0;
    return { L, rings, RA, opt, flip };
  }

  // Öffentliche API: Ringe -> STEP mit schlanker Fläche (leanNet). opt.tol = Zieltoleranz (mm).
  function ringsToStepLean(rings, opt) {
    const Pp = leanPrep(rings, opt), L = Pp.L, RA = Pp.RA, flip = Pp.flip;
    rings = Pp.rings; opt = Pp.opt;
    const w = new StepWriter();
    if (opt.xform) w.xf = opt.xform;   // { M: 3×3 Drehung (det +1), o: Versatz } für Punkte und Richtungen
    const hinfo = {};
    const shell = buildLeanShell(w, L, flip, RA && opt.holes ? { holes: opt.holes, rings, arcs: RA, info: hinfo } : null);
    /* Datei-Toleranz 0,001 mm (sonst lesen Kerne mit Kantenprüfung die kurzen Spitzenkanten mit
     * Warnung), kleiner, wenn eine Endleistenkante an Wurzel/Knick/Spitze noch kürzer ist (fast
     * geschlossene Endleiste: SolidCraft verlangt Kanten ≥ Toleranz, liest sonst mit ¼ der Kante). */
    let unc = opt.uncertainty || 1e-3;
    if (!opt.uncertainty && !L.closed) {
      const K = L.K, bRows = L.pieces.map(pc => pc.rows[0]).concat([L.pieces[L.pieces.length - 1].rows[L.pieces[L.pieces.length - 1].Mv - 1]]);
      for (const row of bRows) { const g = len(sub(row[0], row[K - 1])); if (g > 1e-6) unc = Math.min(unc, Math.max(1e-7, 0.25 * g)); }
    }
    const txt = assemble(w, [shell], Object.assign({}, opt, { uncertainty: unc }));
    if (opt.info) Object.assign(opt.info, { dev: L.dev, dev1: L.dev1, devMid: L.devMid, worstZ: L.worstZ, K: L.K, Mv: L.Mv, ctrl: L.K * L.Mv, rev: L.rev, smoothed: L.smoothed, ruled: L.ruled, pieces: L.pieces.length, faces: shell.faces.length, rings: rings.length, closed: L.closed, arcs: L.arcs.length, holes: hinfo.holes || 0, devA: L.devA, stepDev: L.stepDev || 0, steps: L.steps || 0 });
    return txt;
  }

  /* Umlaufender Körper aus zwei spiegelgleichen Hälften (z. B. Haubenrahmen): rings = Querschnitte EINER Hälfte,
   * erster und letzter liegen in der Spiegelebene (Koordinate z = 0), dazwischen z > 0; ring.z = Laufparameter
   * (monoton), Punkte mit eigener 3D-Lage {x, y, z}. Querschnitt geschlossen, opt.corners = Eckindizes. Die
   * Hälfte wird schlank gefittet, an z = 0 gespiegelt und an BEIDEN Enden mit sich selbst verbunden — ein Ring
   * ohne Deckelflächen. */
  function sweepToStepLean(rings, opt) {
    opt = opt || {};
    if (!rings || rings.length < 4) throw new Error('mindestens 4 Querschnitte nötig');
    const M = rings[0].pts.length;
    for (const r of rings) if (r.pts.length !== M) throw new Error('alle Querschnitte brauchen dieselbe Punktzahl');
    const S = (opt.corners || []).filter(i => i >= 0 && i < M).sort((a, b) => a - b);
    if (S.length < 2) throw new Error('Querschnitt ohne Ecken');
    const RA = [];
    for (let k = 0; k < S.length; k++) { const a = S[k], b = S[(k + 1) % S.length], idx = [a]; let i = a; while (i !== b) { i = (i + 1) % M; idx.push(i); } RA.push(idx); }
    const o2 = Object.assign({}, opt, { arcs: RA }); delete o2.corners;
    const H = leanNet(resampleZ(rings), opt.tol || 0.02, o2);
    const p0 = H.pieces[0], pN = H.pieces[H.pieces.length - 1], rA = p0.rows[0], rB = pN.rows[pN.Mv - 1];
    for (const c of rA) c[2] = 0; for (const c of rB) c[2] = 0;   // Endzeilen exakt in die Spiegelebene
    const L = mirrorLean(H, 0);
    L.pieces[0].rows[0] = rB;   // gespiegelte Endzeile = Original (z = 0): Ring schließt
    L.periodic = true;
    // Orientierung: Volumen des Kontrollnetzes (Vierecke, Ring in beide Richtungen geschlossen)
    const rows = []; L.pieces.forEach((pc, k) => pc.rows.forEach((row, r) => { if (k > 0 && r === 0) return; rows.push(row); }));
    rows.pop();   // letzte = erste
    const K = L.K, Kc = L.closed ? K - 1 : K, nr = rows.length; let vol = 0;
    const tv = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    for (let r = 0; r < nr; r++) for (let j = 0; j < Kc; j++) {
      const A = rows[r][j], B = rows[(r + 1) % nr][j], C = rows[(r + 1) % nr][(j + 1) % Kc], D = rows[r][(j + 1) % Kc];
      vol += tv(A, B, C) + tv(A, C, D);
    }
    const flip = opt.flip != null ? !!opt.flip : vol > 0;
    const w = new StepWriter();
    if (opt.xform) w.xf = opt.xform;
    const shell = buildLeanShell(w, L, flip, null);
    const txt = assemble(w, [shell], Object.assign({}, opt, { uncertainty: opt.uncertainty || 1e-3 }));
    if (opt.info) Object.assign(opt.info, { dev: L.dev, dev1: L.dev1, devMid: L.devMid, K: L.K, Mv: L.Mv, ctrl: L.K * L.Mv, rev: L.rev, smoothed: L.smoothed, ruled: L.ruled, pieces: L.pieces.length, faces: shell.faces.length, flip, vol: vol / 6 });
    return txt;
  }

  /* Geschlossener Körper aus einer Hälfte (z >= 0), quer zu einer Linie in der Spiegelebene geschnitten (Urmodell der
   * Kabinenhaube): Halbquerschnitt offen, erste und letzte Stelle in der Spiegelebene z = 0 (Rücken, Bodenmitte),
   * opt.corners = Ecken inkl. erster und letzter Stelle. Die Endquerschnitte liegen ganz in der Spiegelebene; Bögen, die
   * dort keine Länge haben (Haut, Boden), laufen zu einem Punkt zusammen. Gefittet wird die Hälfte, die andere entsteht
   * durch exaktes Spiegeln in Profilrichtung (Naht in der Spiegelebene); vorn und hinten teilen sich die Hälften die Ränder. */
  function pinchToStepLean(rings, opt) {
    opt = opt || {};
    if (!rings || rings.length < 4) throw new Error('mindestens 4 Querschnitte nötig');
    const M = rings[0].pts.length;
    for (const r of rings) if (r.pts.length !== M) throw new Error('alle Querschnitte brauchen dieselbe Punktzahl');
    const S = Array.from(new Set((opt.corners || []).filter(i => i >= 0 && i < M))).sort((a, b) => a - b);
    if (S.length < 3 || S[0] !== 0 || S[S.length - 1] !== M - 1) throw new Error('Halbquerschnitt: Ecken fehlen');
    const RA = [];
    for (let k = 0; k + 1 < S.length; k++) { const idx = []; for (let i = S[k]; i <= S[k + 1]; i++) idx.push(i); RA.push(idx); }
    const o2 = Object.assign({}, opt, { arcs: RA }); delete o2.corners;
    const H = leanNet(resampleZ(rings), opt.tol || 0.02, o2);
    const Kh = H.K, nA = H.arcs.length, P0 = H.pieces[0], PN = H.pieces[H.pieces.length - 1];
    // Spiegelebene: erste und letzte Spalte, Endzeilen ganz; Bögen ohne Länge im Endquerschnitt exakt auf ihren Eckpunkt
    for (const pc of H.pieces) for (const row of pc.rows) { row[0][2] = 0; row[Kh - 1][2] = 0; }
    const ends = [[P0.rows[0], rings[0]], [PN.rows[PN.Mv - 1], rings[rings.length - 1]]];
    for (const [row, ring] of ends) {
      for (const c of row) c[2] = 0;
      H.arcs.forEach((A, a) => {
        const pts = RA[a].map(i => ring.pts[i]);
        if (pts.some(q => Math.hypot(q.x - pts[0].x, q.y - pts[0].y, (q.z || 0) - (pts[0].z || 0)) > 1e-6)) return;
        const P = row[a === 0 ? A.c1 : A.c0].slice();
        for (let c = A.c0; c <= A.c1; c++) row[c] = P.slice();
      });
    }
    /* Erster und letzter Bogen (Haut über den Rücken, Boden über die Mitte) werden mit ihrem Spiegelbild zu EINER Fläche:
     * Nähte in der Spiegelebene hätten an den Polen keine Geschwindigkeit (der Haubenrand trifft den Rücken quer), das
     * mögen strenge Kerne nicht. Tangente an der Spiegelebene waagrecht und Knotenabstände beidseits gleich: Der Punkt in
     * der Ebene ist dann genau die Mitte seiner Nachbarn und fällt mit einer Knotenkopie weg (doppelter Knoten, C1 —
     * ein dreifacher wäre formal nur C0, das lehnen Kerne für boolesche Operationen ab). */
    for (const pc of H.pieces) for (const row of pc.rows) {
      row[1][0] = row[0][0]; row[1][1] = row[0][1];
      row[Kh - 2][0] = row[Kh - 1][0]; row[Kh - 2][1] = row[Kh - 1][1];
    }
    const A0 = H.arcs[0], AN = H.arcs[nA - 1], cS = A0.c1, uS = A0.u1, cU = AN.c0, uU = AN.u0;
    const Kf = 2 * Kh - 3, mir = c => [c[0], c[1], 0 - c[2]], oB = Kh - 1 - cS, jB = i => oB + Kh - 2 - i;   // Ring ab dem Haubenrand (Ecke cS)
    const full = row => {
      const o = [];
      for (let i = cS; i < Kh - 1; i++) o.push(row[i]);
      for (let i = Kh - 2; i >= 1; i--) o.push(mir(row[i]));
      for (let i = 1; i <= cS; i++) o.push(row[i]);
      o[Kf - 1] = o[0]; return o;
    };
    const pieces = H.pieces.map(pc => Object.assign({}, pc, { rows: pc.rows.map(full) }));
    for (let k = 1; k < pieces.length; k++) pieces[k].rows[0] = pieces[k - 1].rows[pieces[k - 1].rows.length - 1];
    const fA1 = t => (t - uS) / 2, fB = t => (1 - uS) / 2 + (1 - t) / 2, fA2 = t => 1 - uS / 2 + t / 2;
    const inner = H.uknots.filter(t => H.arcs.some(A => t > A.u0 + 1e-12 && t < A.u1 - 1e-12));
    const UK = [];
    for (const t of inner) { if (t > uS) UK.push(fA1(t)); UK.push(fB(t)); if (t < uS) UK.push(fA2(t)); }
    for (let k = 0; k < 2; k++) UK.push(fB(1), fB(0));   // Spiegelebene: Bodenmitte, Rücken
    UK.sort((a, b) => a - b);
    const arcs = [];
    for (let a = 1; a < nA - 1; a++) { const A = H.arcs[a]; arcs.push({ c0: A.c0 - cS, c1: A.c1 - cS, u0: fA1(A.u0), u1: fA1(A.u1) }); }
    arcs.push({ c0: cU - cS, c1: jB(cU), u0: fA1(uU), u1: fB(uU) });   // Boden über die Mitte
    for (let a = nA - 2; a >= 1; a--) { const A = H.arcs[a]; arcs.push({ c0: jB(A.c1), c1: jB(A.c0), u0: fB(A.u1), u1: fB(A.u0) }); }
    arcs.push({ c0: jB(cS), c1: Kf - 1, u0: fB(uS), u1: 1 });   // Haut über den Rücken
    const L = Object.assign({}, H, { K: Kf, closed: true, uknots: UK, arcs, pieces, pinch: true, periodic: false, jNose: -1 });
    // Orientierung: Volumen des Kontrollnetzes (Ring geschlossen, Endzeilen flach in der Spiegelebene)
    const rows = []; pieces.forEach((pc, k) => pc.rows.forEach((row, r) => { if (k > 0 && r === 0) return; rows.push(row); }));
    const Kc = Kf - 1; let vol = 0;
    const tv = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    for (let r = 0; r + 1 < rows.length; r++) for (let j = 0; j < Kc; j++) {
      const A = rows[r][j], B = rows[r + 1][j], C = rows[r + 1][(j + 1) % Kc], D = rows[r][(j + 1) % Kc];
      vol += tv(A, B, C) + tv(A, C, D);
    }
    const flip = opt.flip != null ? !!opt.flip : vol > 0;
    const w = new StepWriter();
    if (opt.xform) w.xf = opt.xform;
    const shell = buildLeanShell(w, L, flip, null);
    const txt = assemble(w, [shell], Object.assign({}, opt, { uncertainty: opt.uncertainty || 1e-3 }));
    if (opt.info) Object.assign(opt.info, { dev: H.dev, dev1: H.dev1, devMid: H.devMid, K: Kf, Mv: H.Mv, ctrl: Kf * H.Mv, rev: H.rev, smoothed: H.smoothed, ruled: H.ruled, pieces: pieces.length, faces: shell.faces.length, flip, vol: vol / 6 });
    return txt;
  }

  /* Höhe y der Fläche eines vorbereiteten Netzes über (x, z) im Ringrahmen: alle Abschnitte mit z und alle Bögen,
   * die den Fußpunkt im Inneren haben; der höchste gewinnt (Rücken). Rückgabe { y, p, ai } oder null. */
  function leanSurfY(Pp, x, z, guess) {
    const L = Pp.L, E = Pp.ev || (Pp.ev = leanEval(L));
    // mit Vorgabe (letzter Treffer): erst dort nachsehen — Newton ab dem Nachbarpunkt; nur wenn er dort scheitert, alle Flächen
    if (guess && L.pieces[guess.p] && L.arcs[guess.ai]) {
      const pc = L.pieces[guess.p], A = L.arcs[guess.ai];
      if (z >= pc.z0 - 1e-6 && z <= pc.z1 + 1e-6) {
        const f = E.footXZ(pc, A, E.kvUof(A), E.kvVof(pc), x, z, [guess.u, guess.v]);
        if (f) return { y: f[2], p: guess.p, ai: guess.ai, u: f[0], v: f[1] };
      }
    }
    let best = null;
    L.pieces.forEach((pc, p) => {
      if (z < pc.z0 - 1e-6 || z > pc.z1 + 1e-6) return;
      const V = E.kvVof(pc);
      L.arcs.forEach((A, ai) => {
        const f = E.footXZ(pc, A, E.kvUof(A), V, x, z, null);
        if (f && (!best || f[2] > best.y)) best = { y: f[2], p, ai, u: f[0], v: f[1] };
      });
    });
    return best;
  }

  /* Knoten t in Profilrichtung eines schlanken Netzes einfügen (Boehm, kubisch; alle Zeilen aller Abschnitte): die Fläche
   * bleibt exakt gleich, der Bogen mit t bekommt eine Kontrollpunktspalte mehr. */
  function leanInsertU(L, t) {
    const A = L.arcs.find(a => t > a.u0 + 1e-12 && t < a.u1 - 1e-12); if (!A) return false;
    const h = L.uknots.filter(q => q > A.u0 + 1e-12 && q < A.u1 - 1e-12);
    const U = [A.u0, A.u0, A.u0, A.u0].concat(h, [A.u1, A.u1, A.u1, A.u1]), nn = A.c1 - A.c0, k = findSpan(nn, 3, t, U);
    const ins = row => {
      const P = i => row[A.c0 + i], Q = [];
      for (let i = 0; i <= k - 3; i++) Q.push(P(i));
      for (let i = k - 2; i <= k; i++) { const a = (t - U[i]) / (U[i + 3] - U[i]), p0 = P(i - 1), p1 = P(i); Q.push([(1 - a) * p0[0] + a * p1[0], (1 - a) * p0[1] + a * p1[1], (1 - a) * p0[2] + a * p1[2]]); }
      for (let i = k; i <= nn; i++) Q.push(P(i));
      return row.slice(0, A.c0).concat(Q, row.slice(A.c1 + 1));
    };
    for (const pc of L.pieces) pc.rows = pc.rows.map(ins);
    const c1 = A.c1;
    for (const a of L.arcs) { if (a === A) a.c1++; else if (a.c0 >= c1) { a.c0++; a.c1++; } }
    L.K++;
    if (L.jNose != null && L.jNose >= c1) L.jNose++;
    L.uknots = L.uknots.concat([t]).sort((a, b) => a - b);
    return true;
  }

  /* Körper B (vorbereitet mit leanPrep) mit eingesetzter Fläche F (z. B. Seitenleitwerk mit Anformung): Fs erste
   * Randzeile (Fuß) liegt auf einer Fläche von B; dort wird sie Innenrand, Fs Wurzeldeckel entfällt — eine
   * geschlossene Hülle ohne Verschneiden. opt.fMap: 3×3-Matrix, die Fs Kontrollpunkte in Bs Ringrahmen bringt
   * (det +1). opt.xform wie ringsToStepLean (für beide). */
  function leanComposeStep(B, F, opt) {
    opt = opt || {};
    const Mf = opt.fMap;
    if (Mf) {
      const done = new Set();
      F.L.pieces.forEach(pc => pc.rows.forEach(row => row.forEach(c => {
        if (done.has(c)) return; done.add(c);
        const x = c[0], y = c[1], z = c[2];
        c[0] = Mf[0][0] * x + Mf[0][1] * y + Mf[0][2] * z; c[1] = Mf[1][0] * x + Mf[1][1] * y + Mf[1][2] * z; c[2] = Mf[2][0] * x + Mf[2][1] * y + Mf[2][2] * z;
      })));
    }
    /* Fußkurve genau auf die Fläche von B legen: je Bogen die y-Koordinaten der Kontrollpunkte der ersten Randzeile so
     * ausgleichen, dass die Kurve (x, z fest) der Höhe von B folgt (Endpunkte exakt). Ohne das läge die gemeinsame Kante
     * bis zur Fit-Toleranz neben Bs Fläche (Kerne melden „InvalidCurveOnSurface“). Die Höhe längs der Kurve ist keine
     * kubische Funktion (Rumpfrücken quadratisch in der Seitenlage) — wo der Rest über 0,02 µm·1000 liegt, wird ein
     * Knoten in Fs Netz eingefügt (exakt, Fläche bleibt gleich) und neu ausgeglichen. */
    let footDev = 0, footAt = null, gq = null, nIns = 0;
    const yOn = (x, z) => { const h = leanSurfY(B, x, z, gq); if (!h) throw new Error('Fuß nicht auf der Fläche'); gq = h; return h.y; };
    const fitFoot = () => {
      const EF = leanEval(F.L), row0 = F.L.pieces[0].rows[0];
      let worst = { d: 0 }; const bad = [];
      F.L.arcs.forEach((A, ai) => {
        const U = EF.kvUof(A), nC = A.c1 - A.c0 + 1, P = i => row0[A.c0 + i];
        const ev = u => { const nn = nC - 1, sp = u >= A.u1 ? nn : findSpan(nn, 3, u, U), N = u >= A.u1 ? [0, 0, 0, 1] : basisFuns(sp, u, 3, U); let x = 0, y = 0, z = 0; for (let q = 0; q < 4; q++) { const c = P(sp - 3 + q); x += N[q] * c[0]; y += N[q] * c[1]; z += N[q] * c[2]; } return { sp, N, x, y, z }; };
        P(0)[1] = yOn(P(0)[0], P(0)[2]); P(nC - 1)[1] = yOn(P(nC - 1)[0], P(nC - 1)[2]);
        if (nC > 2) {
          // Abtastung je Knotenspanne gleich dicht (enge Spannen an den Enden bekommen so genug Punkte)
          const us = []; for (let k = 3; k < U.length - 4; k++) { const a0 = U[k], a1 = U[k + 1]; if (a1 - a0 < 1e-14) continue; for (let q = 0; q < 12; q++) us.push(a0 + (a1 - a0) * (q + 0.5) / 12); }
          const nU = nC - 2, ATA = Array.from({ length: nU }, () => new Float64Array(nU)), ATb = new Float64Array(nU);
          for (const u of us) {
            const q = ev(u), t = yOn(q.x, q.z);
            let rhs = t; const idx = [], wv = [];
            for (let c = 0; c < 4; c++) { const i = q.sp - 3 + c; if (i === 0 || i === nC - 1) rhs -= q.N[c] * P(i)[1]; else { idx.push(i - 1); wv.push(q.N[c]); } }
            for (let r = 0; r < idx.length; r++) { ATb[idx[r]] += wv[r] * rhs; for (let c2 = 0; c2 < idx.length; c2++) ATA[idx[r]][idx[c2]] += wv[r] * wv[c2]; }
          }
          for (let i = 0; i < nU; i++) ATA[i][i] += 1e-12;
          for (let i = 0; i < nU; i++) {   // Gauß (klein, dicht)
            let pv = i; for (let r = i + 1; r < nU; r++) if (Math.abs(ATA[r][i]) > Math.abs(ATA[pv][i])) pv = r;
            if (pv !== i) { const t1 = ATA[i]; ATA[i] = ATA[pv]; ATA[pv] = t1; const t2 = ATb[i]; ATb[i] = ATb[pv]; ATb[pv] = t2; }
            for (let r = i + 1; r < nU; r++) { const f = ATA[r][i] / ATA[i][i]; if (!f) continue; for (let c2 = i; c2 < nU; c2++) ATA[r][c2] -= f * ATA[i][c2]; ATb[r] -= f * ATb[i]; }
          }
          const y = new Float64Array(nU); for (let i = nU - 1; i >= 0; i--) { let sm = ATb[i]; for (let c2 = i + 1; c2 < nU; c2++) sm -= ATA[i][c2] * y[c2]; y[i] = sm / ATA[i][i]; }
          for (let i = 0; i < nU; i++) P(i + 1)[1] = y[i];
        }
        for (let k = 3; k < U.length - 4; k++) {
          const a0 = U[k], a1 = U[k + 1]; if (a1 - a0 < 1e-14) continue;
          let dm = 0;
          for (let q = 0; q <= 16; q++) { const u = a0 + (a1 - a0) * q / 16, e = ev(Math.min(u, A.u1)), d = Math.abs(e.y - yOn(e.x, e.z)); dm = Math.max(dm, d); if (d > worst.d) worst = { d, ai, a0, a1, at: [e.x, e.z] }; }
          if (dm > FOOT_TOL) bad.push((a0 + a1) / 2);
        }
      });
      worst.bad = bad; return worst;
    };
    /* Ziel weit unter der Kanten-Toleranz, die OpenCascade beim Einlesen selbst ansetzt (es misst mit wenigen Punkten und
     * landet knapp UNTER der wahren Abweichung — sonst meldet die strenge Prüfung „InvalidCurveOnSurface“). Je Runde
     * werden alle zu ungenauen Spannen halbiert. */
    const FOOT_TOL = 2e-5;
    for (let it = 0; it < 12; it++) {
      const wv = fitFoot(); footDev = wv.d; footAt = wv.at;
      if (!wv.bad.length || nIns + wv.bad.length > 400) break;
      for (const t of wv.bad) if (leanInsertU(F.L, t)) nIns++;
    }
    const row0 = F.L.pieces[0].rows[0], K = F.L.K, n0 = F.L.closed ? K - 1 : K;
    // Fuß ganz auf EINER Fläche von B (Abschnitt + Bogen, nicht am Rand): sonst geht das Einsetzen nicht
    let hit = null, gap = 0;
    for (let i = 0; i < n0; i++) {
      const c = row0[i], h = leanSurfY(B, c[0], c[2], hit);
      if (!h) throw new Error('Fuß nicht auf der Fläche');
      if (hit && (h.p !== hit.p || h.ai !== hit.ai)) throw new Error('Fuß über mehrere Flächen');
      hit = h; gap = Math.max(gap, Math.abs(h.y - c[1]));
    }
    // Umlaufsinn der Fußschleife gegen die Außennormale (vom Ringmittelpunkt bei z zum Fuß): Innenrand im Uhrzeigersinn
    let nn = [0, 0, 0], cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < n0; i++) { const a = row0[i], b = row0[(i + 1) % n0]; nn[0] += (a[1] - b[1]) * (a[2] + b[2]); nn[1] += (a[2] - b[2]) * (a[0] + b[0]); nn[2] += (a[0] - b[0]) * (a[1] + b[1]); cx += a[0]; cy += a[1]; cz += a[2]; }
    cx /= n0; cy /= n0; cz /= n0;
    let rb = B.rings[0]; for (const r of B.rings) if (Math.abs(r.z - cz) < Math.abs(rb.z - cz)) rb = r;
    let mx = 0, my = 0; for (const q of rb.pts) { mx += q.x; my += q.y; } mx /= rb.pts.length; my /= rb.pts.length;
    const outN = [cx - mx, cy - my, 0], inner = dot(nn, outN) > 0 ? '.F.' : '.T.';
    const w = new StepWriter();
    if (opt.xform) w.xf = opt.xform;
    const sF = buildLeanShell(w, F.L, F.flip, { noCap0: true });
    const oe = sF.uE0.filter(e => e).map(e => w.add("ORIENTED_EDGE('',*,*," + e + ',.T.)'));
    const bound = w.add("FACE_BOUND(''," + w.add("EDGE_LOOP('',(" + oe.join(',') + '))') + ',' + inner + ')');
    const sB = buildLeanShell(w, B.L, B.flip, { inner: [{ p: hit.p, ai: hit.ai, bound }] });
    /* Fußkanten mit Parameterkurven auf BEIDEN Flächen (SURFACE_CURVE): auf F die Randlinie v = v0 (exakt), auf B eine
     * ausgeglichene 2D-Kurve aus den Fußpunkten (u, v) — sonst nähern Kerne sie selbst und melden „InvalidCurveOnSurface“. */
    let pcDev = 0;
    {
      const EF = leanEval(F.L), EB = B.ev || (B.ev = leanEval(B.L)), pcB = B.L.pieces[hit.p], AB = B.L.arcs[hit.ai];
      const UB = EB.kvUof(AB), VB = EB.kvVof(pcB), row0 = F.L.pieces[0].rows[0], v0 = F.L.pieces[0].knots[0];
      const ctx2 = w.add("( GEOMETRIC_REPRESENTATION_CONTEXT(2) PARAMETRIC_REPRESENTATION_CONTEXT() REPRESENTATION_CONTEXT('2D SPACE','') )");
      const p2 = (a, b) => w.add("CARTESIAN_POINT('',(" + R(a) + ',' + R(b) + '))');
      let g = { u: hit.u, v: hit.v };
      F.L.arcs.forEach((A, ai) => {
        const e = sF.uE0[ai]; if (!e) return;
        const U = EF.kvUof(A), nC = A.c1 - A.c0 + 1, P = i => row0[A.c0 + i];
        const ev = u => { const nn = nC - 1, sp = u >= A.u1 ? nn : findSpan(nn, 3, u, U), N = u >= A.u1 ? [0, 0, 0, 1] : basisFuns(sp, u, 3, U); let x = 0, y = 0, z = 0; for (let q = 0; q < 4; q++) { const c = P(sp - 3 + q); x += N[q] * c[0]; y += N[q] * c[1]; z += N[q] * c[2]; } return [x, y, z]; };
        // 2D-Knoten: jede Spanne der 3D-Kurve halbiert; Daten: 16 Punkte je Spanne, Fußpunkt auf B
        const kin = []; for (let k = 3; k < U.length - 4; k++) { const a0 = U[k], a1 = U[k + 1]; if (a1 - a0 < 1e-14) continue; if (k > 3) kin.push(a0); kin.push((a0 + a1) / 2); }
        const K2 = [A.u0, A.u0, A.u0, A.u0].concat(kin, [A.u1, A.u1, A.u1, A.u1]), n2 = K2.length - 4;
        const ts = [], uv = [];
        for (let k = 3; k < K2.length - 4; k++) { const a0 = K2[k], a1 = K2[k + 1]; if (a1 - a0 < 1e-14) continue; for (let q = 0; q < 16; q++) ts.push(a0 + (a1 - a0) * q / 16); }
        ts.push(A.u1);
        for (const t of ts) { const c = ev(t), h = EB.footXZ(pcB, AB, UB, VB, c[0], c[2], [g.u, g.v]) || EB.footXZ(pcB, AB, UB, VB, c[0], c[2], null); if (!h) throw new Error('Fuß nicht auf der Fläche'); g = { u: h[0], v: h[1] }; uv.push([h[0], h[1]]); }
        // Ausgleich 2D (Endpunkte fest)
        const Q = new Array(n2); Q[0] = uv[0]; Q[n2 - 1] = uv[uv.length - 1];
        const nU = n2 - 2, ATA = Array.from({ length: nU }, () => new Float64Array(nU)), bu = new Float64Array(nU), bv = new Float64Array(nU);
        ts.forEach((t, j) => {
          const sp = t >= A.u1 ? n2 - 1 : findSpan(n2 - 1, 3, t, K2), N = t >= A.u1 ? [0, 0, 0, 1] : basisFuns(sp, t, 3, K2);
          let ru = uv[j][0], rv = uv[j][1]; const idx = [], wv = [];
          for (let c = 0; c < 4; c++) { const i = sp - 3 + c; if (i === 0 || i === n2 - 1) { ru -= N[c] * Q[i][0]; rv -= N[c] * Q[i][1]; } else { idx.push(i - 1); wv.push(N[c]); } }
          for (let r = 0; r < idx.length; r++) { bu[idx[r]] += wv[r] * ru; bv[idx[r]] += wv[r] * rv; for (let c2 = 0; c2 < idx.length; c2++) ATA[idx[r]][idx[c2]] += wv[r] * wv[c2]; }
        });
        for (let i = 0; i < nU; i++) ATA[i][i] += 1e-14;
        for (let i = 0; i < nU; i++) {
          let pv = i; for (let r = i + 1; r < nU; r++) if (Math.abs(ATA[r][i]) > Math.abs(ATA[pv][i])) pv = r;
          if (pv !== i) { const t1 = ATA[i]; ATA[i] = ATA[pv]; ATA[pv] = t1; let t2 = bu[i]; bu[i] = bu[pv]; bu[pv] = t2; t2 = bv[i]; bv[i] = bv[pv]; bv[pv] = t2; }
          for (let r = i + 1; r < nU; r++) { const f = ATA[r][i] / ATA[i][i]; if (!f) continue; for (let c2 = i; c2 < nU; c2++) ATA[r][c2] -= f * ATA[i][c2]; bu[r] -= f * bu[i]; bv[r] -= f * bv[i]; }
        }
        for (let i = nU - 1; i >= 0; i--) { let su = bu[i], sv = bv[i]; for (let c2 = i + 1; c2 < nU; c2++) { su -= ATA[i][c2] * Q[c2 + 1][0]; sv -= ATA[i][c2] * Q[c2 + 1][1]; } Q[i + 1] = [su / ATA[i][i], sv / ATA[i][i]]; }
        // Kontrolle in 3D: Fläche B an der 2D-Kurve gegen die Kante
        for (let j = 0; j < ts.length; j += 2) {
          const t = ts[j], sp = t >= A.u1 ? n2 - 1 : findSpan(n2 - 1, 3, t, K2), N = t >= A.u1 ? [0, 0, 0, 1] : basisFuns(sp, t, 3, K2);
          let u = 0, v = 0; for (let c = 0; c < 4; c++) { u += N[c] * Q[sp - 3 + c][0]; v += N[c] * Q[sp - 3 + c][1]; }
          const S = EB.surfAt(pcB, AB, UB, VB, Math.min(Math.max(u, AB.u0), AB.u1), Math.min(Math.max(v, VB[0]), VB[VB.length - 1])), c3 = ev(t);
          pcDev = Math.max(pcDev, len(sub(S, c3)));
        }
        const kn = [], mu = []; for (let i = 0; i < K2.length;) { let j = i; while (j < K2.length && Math.abs(K2[j] - K2[i]) < 1e-14) j++; kn.push(K2[i]); mu.push(j - i); i = j; }
        const c2d = w.add("B_SPLINE_CURVE_WITH_KNOTS('',3,(" + Q.map(q => p2(q[0], q[1])).join(',') + '),.UNSPECIFIED.,.F.,.F.,' + intList(mu) + ',' + realList(kn) + ',.UNSPECIFIED.)');
        const pB = w.add("PCURVE(''," + sB.surfIds[hit.p][hit.ai] + ',' + w.add("DEFINITIONAL_REPRESENTATION('',(" + c2d + '),' + ctx2 + ')') + ')');
        const ln = w.add("LINE(''," + p2(0, v0) + ',' + w.add("VECTOR(''," + w.add("DIRECTION('',(1.,0.))") + ',1.)') + ')');
        const pF = w.add("PCURVE(''," + sF.surfIds[0][ai] + ',' + w.add("DEFINITIONAL_REPRESENTATION('',(" + ln + '),' + ctx2 + ')') + ')');
        // Kante umhängen: EDGE_CURVE(…, Kurve) -> EDGE_CURVE(…, SURFACE_CURVE(Kurve, (pB, pF)))
        const li = +e.slice(1) - 1, m0 = /^(#\d+=EDGE_CURVE\('',#\d+,#\d+,)(#\d+)(,\.T\.\);)$/.exec(w.lines[li]);
        if (!m0) throw new Error('Fußkante nicht gefunden');
        const sc = w.add("SURFACE_CURVE(''," + m0[2] + ',(' + pB + ',' + pF + '),.CURVE_3D.)');
        w.lines[li] = m0[1] + sc + m0[3];
      });
    }

    const txt = assemble(w, [{ faces: sB.faces.concat(sF.faces) }], Object.assign({}, opt, { uncertainty: opt.uncertainty || 1e-3 }));
    if (opt.info) Object.assign(opt.info, { devB: B.L.dev, devF: F.L.dev, KB: B.L.K, MvB: B.L.Mv, KF: F.L.K, MvF: F.L.Mv, faces: sB.faces.length + sF.faces.length, footGap: gap, footDev, footAt, footKnots: nIns, pcDev });
    return txt;
  }

  const CORE = { leanPrep, leanSurfY, leanComposeStep, ringsToStep, ringsToStepSpline, ringsToStepLean, sweepToStepLean, pinchToStepLean, leanNet, fitRingNet, _R: R, _interp: commonKnots, _test: { ringCorners, resampleZ, dedupColumns, mirrorMid } };
  if (typeof module !== 'undefined' && module.exports) module.exports = CORE;
  if (typeof window !== 'undefined') { const App = (window.App = window.App || {}); App.stepExport = CORE; }
})();
