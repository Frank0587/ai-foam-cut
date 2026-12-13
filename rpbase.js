/*
 * rpbase.js — Grundkörper für den Reiter „Rumpf": ein Dreiecksnetz (aus der 3D-Bearbeitung) 1:1 als Rumpf.
 *
 * Das Netz bleibt die Referenz. Jeder Querschnitt wird an der Stelle x exakt aus dem Netz geschnitten (Halbschnitt
 * z ≥ 0 von der Oberkante zur Unterkante). Bearbeitungen sind Korrekturen relativ zum Original:
 *   – Umriss-Korrekturen: Ober-/Unterkante, halbe Breite und Dickenlinie je als Verschiebung Δ(x), gegeben durch
 *     Knoten mit Einflussbereich (ohne Knoten Δ = 0);
 *   – Spant-Korrekturen: an einer Stelle x Verschiebungen einzelner Punkte des Querschnitts (Lage s auf dem Umfang,
 *     0 = oben, 1 = unten), längs X zu benachbarten Spant-Korrekturen überblendet bzw. über den Einflussbereich
 *     ausgeblendet.
 * Ohne Korrektur ist die Abbildung die Identität — die Form bleibt exakt das Original.
 * Gitter: Punkte je Schnitt und Spalten längs werden so gewählt, dass das Gitter höchstens um die eingestellte
 * Genauigkeit vom Netz abweicht (gemessen in prepare(): Abtastfehler je Schnitt und Abweichung zwischen den Spalten).
 *
 * window.RproBase — reine Geometrie ohne Oberfläche (genutzt von rumpfpro.js).
 */
(function () {
  'use strict';
  const QU = 1000;   // Speicherauflösung: Koordinaten als Ganzzahlen in µm
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  // C2-Übergang 0 → 1 (erste und zweite Ableitung an beiden Enden 0)
  const S5 = u => u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (u * (6 * u - 15) + 10);
  let idSeq = 0;

  // ---------- Netz übernehmen --------------------------------------------------------------
  // local: Dreiecks-Liste in Rumpf-Koordinaten (x ab Nase, y hoch, z seitlich, Symmetrieebene z = 0).
  // Gespeichert wird nur die Hälfte side·z ≥ 0; Dreiecke an der Symmetrieebene werden exakt beschnitten, so liegen
  // die Schnittenden genau auf z = 0. Ecken auf 1 µm gerundet und verschweißt (indiziertes Netz).
  function create(local, opt) {
    opt = opt || {};
    const side = opt.side === -1 ? -1 : 1, out = [];
    const P = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], inn = [false, false, false];
    for (let t = 0; t + 8 < local.length; t += 9) {
      let n = 0;
      for (let k = 0; k < 3; k++) { P[k][0] = +local[t + 3 * k]; P[k][1] = +local[t + 3 * k + 1]; P[k][2] = side * local[t + 3 * k + 2]; inn[k] = P[k][2] >= 0; if (inn[k]) n++; }
      if (n === 0) continue;
      if (n === 3) { out.push(P[0].slice(), P[1].slice(), P[2].slice()); continue; }
      const poly = [];
      for (let k = 0; k < 3; k++) {
        const a = P[k], b = P[(k + 1) % 3], ia = inn[k], ib = inn[(k + 1) % 3];
        if (ia) poly.push(a.slice());
        if (ia !== ib) { const u = a[2] / (a[2] - b[2]); poly.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, 0]); }
      }
      for (let k = 1; k + 1 < poly.length; k++) out.push(poly[0], poly[k].slice(), poly[k + 1].slice());
    }
    const map = new Map(), V = [], F = [];
    const vid = p => {
      const x = Math.round(p[0] * QU), y = Math.round(p[1] * QU), z = Math.max(0, Math.round(p[2] * QU)), key = x + ',' + y + ',' + z;
      let i = map.get(key); if (i === undefined) { i = V.length / 3; map.set(key, i); V.push(x, y, z); } return i;
    };
    for (let i = 0; i + 2 < out.length; i += 3) {
      const a = vid(out[i]), b = vid(out[i + 1]), c = vid(out[i + 2]);
      if (a === b || b === c || a === c) continue;
      F.push(a, b, c);
    }
    if (!F.length) throw new Error('Keine Dreiecke auf der gewählten Seite der Symmetrieebene.');
    const st = { id: Date.now().toString(36) + '-' + (idSeq++).toString(36), name: opt.name || '', side, frame: opt.frame || null,
      V: Int32Array.from(V), F: Uint32Array.from(F) };
    return finish(st);
  }
  function finish(st) {
    st.nV = st.V.length / 3; st.nF = st.F.length / 3;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z1 = 0;
    for (let i = 0; i < st.V.length; i += 3) { const x = st.V[i], y = st.V[i + 1], z = st.V[i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z > z1) z1 = z; }
    Object.assign(st, { x0, x1, y0, y1, z1 });
    st._bins = null; st._prep = null; st._lru = new Map();
    return st;
  }
  // ---------- Speichern im Projekt ----------------------------------------------------------
  function b64(u8) { let s = ''; const CH = 0x8000; for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH)); return btoa(s); }
  function unb64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  function serialize(st) {
    if (!st) return null;
    return { v: 1, id: st.id, name: st.name, side: st.side, frame: st.frame || null,
      V: b64(new Uint8Array(st.V.buffer, st.V.byteOffset, st.V.byteLength)), F: b64(new Uint8Array(st.F.buffer, st.F.byteOffset, st.F.byteLength)) };
  }
  function deserialize(o) {
    if (!o || o.v !== 1 || typeof o.V !== 'string' || typeof o.F !== 'string') return null;
    const v = unb64(o.V), f = unb64(o.F);
    const st = { id: o.id || ('x' + (idSeq++)), name: o.name || '', side: o.side === -1 ? -1 : 1, frame: o.frame || null,
      V: new Int32Array(v.buffer, v.byteOffset, v.byteLength >> 2), F: new Uint32Array(f.buffer, f.byteOffset, f.byteLength >> 2) };
    if (!st.V.length || !st.F.length) return null;
    return finish(st);
  }

  // ---------- Schnitt bei x ----------------------------------------------------------------
  // Dreiecke nach X-Bereich in Fächer sortiert (CSR), ein Schnitt sieht nur die Dreiecke seines Fachs.
  function bins(st) {
    if (st._bins) return st._bins;
    const V = st.V, F = st.F, nF = st.nF, NB = clamp(Math.round(nF / 48), 16, 16384), w = Math.max(1, (st.x1 - st.x0) / NB);
    const lo = new Uint32Array(nF), hi = new Uint32Array(nF), off = new Uint32Array(NB + 1);
    for (let f = 0; f < nF; f++) {
      const a = V[3 * F[3 * f]], b = V[3 * F[3 * f + 1]], c = V[3 * F[3 * f + 2]];
      const i0 = clamp(Math.floor((Math.min(a, b, c) - st.x0) / w), 0, NB - 1), i1 = clamp(Math.floor((Math.max(a, b, c) - st.x0) / w), 0, NB - 1);
      lo[f] = i0; hi[f] = i1; for (let i = i0; i <= i1; i++) off[i + 1]++;
    }
    for (let i = 0; i < NB; i++) off[i + 1] += off[i];
    const idx = new Uint32Array(off[NB]), fill = off.slice(0, NB);
    for (let f = 0; f < nF; f++) for (let i = lo[f]; i <= hi[f]; i++) idx[fill[i]++] = f;
    return (st._bins = { NB, w, off, idx });
  }
  // Schnittstrecken als Züge: [{pts: [[y, z], …], closed}]. Die Schnittpunkte je Netzkante werden in fester
  // Kantenrichtung gerechnet (beide Nachbardreiecke liefern bitgleiche Punkte) und über die Kante verkettet.
  function sliceChains(st, x) {
    const B = bins(st), xs = x * QU, bi = Math.floor((xs - st.x0) / B.w);
    if (!(bi >= 0 && bi < B.NB) || xs < st.x0 || xs > st.x1) return [];
    const V = st.V, F = st.F, nV = st.nV;
    const K = [], Y = [], Z = [];   // je Strecke zwei Enden: Kantenschlüssel, y, z
    const e = [0, 0, 0], d = [0, 0, 0];
    for (let q = B.off[bi]; q < B.off[bi + 1]; q++) {
      const f = B.idx[q]; e[0] = F[3 * f]; e[1] = F[3 * f + 1]; e[2] = F[3 * f + 2];
      d[0] = V[3 * e[0]] - xs; d[1] = V[3 * e[1]] - xs; d[2] = V[3 * e[2]] - xs;
      if ((d[0] < 0 && d[1] < 0 && d[2] < 0) || (d[0] >= 0 && d[1] >= 0 && d[2] >= 0)) continue;
      let n = 0;
      for (let k = 0; k < 3 && n < 2; k++) {
        const m = (k + 1) % 3; if ((d[k] < 0) === (d[m] < 0)) continue;
        const lo = Math.min(e[k], e[m]), hi = Math.max(e[k], e[m]), xl = V[3 * lo], xh = V[3 * hi], t = (xs - xl) / (xh - xl);
        K.push(lo * nV + hi); Y.push((V[3 * lo + 1] + (V[3 * hi + 1] - V[3 * lo + 1]) * t) / QU); Z.push((V[3 * lo + 2] + (V[3 * hi + 2] - V[3 * lo + 2]) * t) / QU);
        n++;
      }
      if (n !== 2) { K.length -= n; Y.length -= n; Z.length -= n; }
    }
    const nS = K.length >> 1; if (!nS) return [];
    const map = new Map();
    for (let i = 0; i < K.length; i++) { const L = map.get(K[i]); if (L) L.push(i); else map.set(K[i], [i]); }
    const used = new Uint8Array(nS), chains = [];
    const walk = end0 => {   // end0 = Index eines Streckenendes (Strecke end0 >> 1), dort beginnt der Zug
      const pts = [[Y[end0], Z[end0]]]; let end = end0, closed = false;
      for (;;) {
        const s = end >> 1, o = end ^ 1; used[s] = 1; pts.push([Y[o], Z[o]]);
        const L = map.get(K[o]); let nx = -1;
        if (L) for (const j of L) if (j !== o && !used[j >> 1]) { nx = j; break; }
        if (nx < 0) { if (K[o] === K[end0] && pts.length > 3) { closed = true; pts.pop(); } break; }
        end = nx;
      }
      return { pts, closed };
    };
    for (const [, L] of map) if (L.length === 1 && !used[L[0] >> 1]) chains.push(walk(L[0]));
    for (let s = 0; s < nS; s++) if (!used[s]) chains.push(walk(2 * s));
    return chains;
  }

  // ---------- Polygone --------------------------------------------------------------------
  function area(P) { let a = 0; for (let i = 0, n = P.length; i < n; i++) { const p = P[i], q = P[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
  function bbox(P) { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of P) { if (p[0] < b[0]) b[0] = p[0]; if (p[1] < b[1]) b[1] = p[1]; if (p[0] > b[2]) b[2] = p[0]; if (p[1] > b[3]) b[3] = p[1]; } return b; }
  // Hüllen überlappen oder berühren sich (Toleranz e: CAD-Teile mit Spalt von Bruchteilen eines µm gelten als anliegend)
  const bbOver = (a, b, e) => { e = e || 0; return a[0] - e <= b[2] && b[0] - e <= a[2] && a[1] - e <= b[3] && b[1] - e <= a[3]; };
  function inside(p, P) {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[i], b = P[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  // Schnittpunkte der Kanten von A und B (Raster über B gegen quadratischen Aufwand).
  function crossings(A, B) {
    const bb = bbox(B), nB = B.length, G = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(nB / 2))));
    const cw = (bb[2] - bb[0]) / G || 1, ch = (bb[3] - bb[1]) / G || 1, cells = new Array(G * G);
    const ci = v => clamp(Math.floor((v - bb[0]) / cw), 0, G - 1), cj = v => clamp(Math.floor((v - bb[1]) / ch), 0, G - 1);
    for (let j = 0; j < nB; j++) {
      const p = B[j], q = B[(j + 1) % nB];
      for (let a = ci(Math.min(p[0], q[0])); a <= ci(Math.max(p[0], q[0])); a++) for (let b = cj(Math.min(p[1], q[1])); b <= cj(Math.max(p[1], q[1])); b++) { const k = a * G + b; (cells[k] || (cells[k] = [])).push(j); }
    }
    const out = [], seen = new Int32Array(nB).fill(-1);
    for (let i = 0, nA = A.length; i < nA; i++) {
      const p = A[i], q = A[(i + 1) % nA], r0 = q[0] - p[0], r1 = q[1] - p[1];
      if (Math.max(p[0], q[0]) < bb[0] || Math.min(p[0], q[0]) > bb[2] || Math.max(p[1], q[1]) < bb[1] || Math.min(p[1], q[1]) > bb[3]) continue;
      for (let a = ci(Math.min(p[0], q[0])); a <= ci(Math.max(p[0], q[0])); a++) for (let b = cj(Math.min(p[1], q[1])); b <= cj(Math.max(p[1], q[1])); b++) {
        const L = cells[a * G + b]; if (!L) continue;
        for (const j of L) {
          if (seen[j] === i) continue; seen[j] = i;
          const c = B[j], dd = B[(j + 1) % nB], s0 = dd[0] - c[0], s1 = dd[1] - c[1], den = r0 * s1 - r1 * s0;
          if (Math.abs(den) < 1e-18) continue;
          const t = ((c[0] - p[0]) * s1 - (c[1] - p[1]) * s0) / den, u = ((c[0] - p[0]) * r1 - (c[1] - p[1]) * r0) / den;
          if (t >= 0 && t < 1 && u >= 0 && u < 1) out.push({ i, t, j, u, p: [p[0] + r0 * t, p[1] + r1 * t] });
        }
      }
    }
    return out;
  }
  // Vereinigung zweier einfacher Polygone (gleicher Umlaufsinn): Rand von einem Eckpunkt außerhalb des anderen ablaufen,
  // an jedem Schnittpunkt auf das andere Polygon wechseln (Weiler-Atherton). Ergebnis: [eins] oder [A, B] (getrennt).
  // Entartete Lagen (Ecke genau auf einer Kante, deckungsgleiche Kanten — z. B. Haubenrand auf der Rumpfwand) lassen den
  // Umlauf scheitern: dann B um Bruchteile eines µm verschoben noch einmal. Erst wenn auch das scheitert, das größere.
  const uStat = { fail: 0, retry: 0, touch: 0 };
  // Berührende Teile (deckungsgleiche Kanten oder ein Spalt von Bruchteilen eines µm aus dem CAD, z. B. Leitwerkssockel flach
  // auf dem Heckkonus) bringen den Umlauf durcheinander: getrennt gemeldet oder eine Kontur mit Schlitz entlang der Fuge —
  // je Schnitt mal so, mal so (Scheinsprünge zwischen Nachbarschnitten). Verdächtig ist: getrennt trotz sich berührender
  // Hüllen, oder vereinigt ohne Umfangsverlust (ein Schlitz läuft beide Umrisse ganz ab). Dann B gestuft (0,2 µm, 2 µm,
  // 10 µm; zuerst quer zur Fuge in Y) gegen A verschoben: das zusammenhängende Ergebnis mit dem kürzesten Umfang gilt, die
  // kleinste Verschiebung, die die Fuge schließt. Wirklich getrennte Teile (Spalt größer) bleiben getrennt.
  const TOUCH_MAG = [2e-4, 2e-3, 1e-2], TOUCH_DIR = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  function perim(P) { let L = 0; for (let i = 0, n = P.length; i < n; i++) { const p = P[i], q = P[(i + 1) % n]; L += Math.hypot(q[0] - p[0], q[1] - p[1]); } return L; }
  function union2(A, B) {
    const r = union2i(A, B), ba = bbox(A), bb = bbox(B), e = 1e-3;
    // ein Ergebnis zählt nur, wenn es beide Teile umfasst (ein Umlauf, der ein Teil übergeht, hätte den kürzesten Umfang)
    const ok = R => { const c = bbox(R); return c[0] <= Math.min(ba[0], bb[0]) + e && c[1] <= Math.min(ba[1], bb[1]) + e && c[2] >= Math.max(ba[2], bb[2]) - e && c[3] >= Math.max(ba[3], bb[3]) - e; };
    let best = r && r.length === 1 && ok(r[0]) ? r : null, bL = best ? perim(best[0]) : Infinity;
    const pS = perim(A) + perim(B), near = ba[0] - 0.02 <= bb[2] && bb[0] - 0.02 <= ba[2] && ba[1] - 0.02 <= bb[3] && bb[1] - 0.02 <= ba[3];
    if (near && (!best || bL > pS - 0.05)) {
      for (const mg of TOUCH_MAG) {
        for (const [dy, dz] of TOUCH_DIR) {
          const r2 = union2i(A, B.map(q => [q[0] + dy * mg, q[1] + dz * mg]));
          if (r2 && r2.length === 1 && ok(r2[0])) { const L = perim(r2[0]); if (L < bL - 1e-3) { best = r2; bL = L; } }
        }
        if (best && bL <= pS - 0.05) break;
      }
    }
    if (best) { if (best !== r) uStat.touch++; return best; }
    if (r) return r;
    uStat.retry++;
    for (const [dy, dz] of [[1.3e-4, 0.7e-4], [-0.9e-4, 1.1e-4]]) { const r2 = union2i(A, B.map(q => [q[0] + dy, q[1] + dz])); if (r2) return r2; }
    uStat.fail++;
    return [Math.abs(area(A)) >= Math.abs(area(B)) ? A : B];
  }
  function union2i(A, B) {
    if (area(A) < 0) A = A.slice().reverse();
    if (area(B) < 0) B = B.slice().reverse();
    const X = crossings(A, B);
    if (!X.length) { if (inside(B[0], A)) return [A]; if (inside(A[0], B)) return [B]; return [A, B]; }
    const mk = (P, key, par) => {
      const nodes = [];
      const by = new Map(); for (const x of X) { const k = x[key]; (by.get(k) || by.set(k, []).get(k)).push(x); }
      for (let i = 0; i < P.length; i++) {
        nodes.push({ p: P[i], x: null });
        const L = by.get(i); if (L) { L.sort((a, b) => a[par] - b[par]); for (const x of L) nodes.push({ p: x.p, x }); }
      }
      for (let i = 0; i < nodes.length; i++) nodes[i].next = nodes[(i + 1) % nodes.length];
      return nodes;
    };
    const NA = mk(A, 'i', 't'), NB = mk(B, 'j', 'u'), tw = new Map();
    for (const n of NB) if (n.x) tw.set(n.x, n);
    for (const n of NA) if (n.x) { const m = tw.get(n.x); n.tw = m; m.tw = n; }
    // Start am höchsten Eckpunkt BEIDER Polygone (liegt immer auf dem Außenrand der Vereinigung). Nur in A gesucht, lag er
    // bei Haube auf Rumpf am Rand des Hohlraums zwischen Haube und Cockpitboden: der Umlauf lief um den Hohlraum, die
    // Vereinigung scheiterte, und die Haube fiel weg. So bleibt nur der Außenrand, eingeschlossene Hohlräume entfallen.
    let start = null;
    for (const [N, O] of [[NA, B], [NB, A]]) for (const n of N) if (!n.x && (!start || n.p[0] > start.p[0]) && !inside(n.p, O)) start = n;
    if (!start) return null;
    const out = [], lim = 4 * (NA.length + NB.length);
    let n = start, g = 0;
    do {
      out.push(n.p);
      n = n.x && n.tw ? n.tw.next : n.next;
      if (++g > lim) return null;
    } while (n !== start);
    const aU = Math.abs(area(out));
    if (aU + 1e-9 < Math.max(Math.abs(area(A)), Math.abs(area(B)))) return null;
    return [out];
  }
  // Polygon um e nach außen aufweiten (Eckpunkte entlang der Winkelhalbierenden, Gehrung begrenzt). Mehrteilige Schnitte:
  // anliegende CAD-Teile (deckungsgleiche Flächen oder Spalt von Bruchteilen eines µm) überlappen danach sicher — der
  // Umlauf der Vereinigung findet echte Schnittpunkte statt entarteter Lagen. e = 2 µm, weit unter der Genauigkeit.
  const DIL = 2e-3;
  function dilate(P, e) {
    const n = P.length, s = area(P) > 0 ? 1 : -1, nx = new Float64Array(n), ny = new Float64Array(n), ok = new Uint8Array(n), out = new Array(n);
    for (let i = 0; i < n; i++) { const p = P[i], q = P[(i + 1) % n], dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy); if (L > 1e-12) { nx[i] = s * dy / L; ny[i] = -s * dx / L; ok[i] = 1; } }
    for (let i = 0; i < n; i++) {
      let a = (i - 1 + n) % n, b = i, g = 0;
      while (!ok[a] && g++ < n) a = (a - 1 + n) % n;
      g = 0; while (!ok[b] && g++ < n) b = (b + 1) % n;
      const mx = nx[a] + nx[b], my = ny[a] + ny[b], ml = Math.hypot(mx, my), c = nx[a] * nx[b] + ny[a] * ny[b];
      const k = ml > 1e-9 ? Math.min(4, 1 / Math.sqrt(Math.max(0.0625, (1 + c) / 2))) * e / ml : 0;
      out[i] = [P[i][0] + mx * k, P[i][1] + my * k];
    }
    return out;
  }
  // Halbschnitt z ≥ 0 von der obersten zur untersten Achsenkreuzung eines Polygons (Symmetrie: beide Seiten gleich).
  function extractHalf(P) {
    const n = P.length, cr = [];
    for (let i = 0; i < n; i++) {
      const a = P[i], b = P[(i + 1) % n];
      if ((a[1] > 0) !== (b[1] > 0)) { const t = a[1] / (a[1] - b[1]); cr.push({ i, y: a[0] + (b[0] - a[0]) * t, into: b[1] > 0 }); }
    }
    if (cr.length < 2) return null;
    let top = cr[0], bot = cr[0]; for (const c of cr) { if (c.y > top.y) top = c; if (c.y < bot.y) bot = c; }
    // beide Wege zwischen oberster und unterster Kreuzung; es gilt der auf der Seite z > 0. Nicht nach der Richtung der
    // Kreuzung entscheiden: ein Zacken an der Achse (aufgeweitet knapp unter z = 0) kreuzt dort zweimal, die Richtung der
    // obersten Kreuzung kann dann falsch sein (der ganze Schnitt läge flach auf der Achse).
    const walk = dir => {
      const o = [[top.y, 0]]; let s = 0;
      if (dir > 0) { for (let k = (top.i + 1) % n, g = 0; g < n; k = (k + 1) % n, g++) { o.push([P[k][0], Math.max(0, P[k][1])]); s += P[k][1]; if (k === bot.i) break; } }
      else { for (let k = top.i, g = 0; g < n; k = (k - 1 + n) % n, g++) { o.push([P[k][0], Math.max(0, P[k][1])]); s += P[k][1]; if ((k - 1 + n) % n === bot.i) break; } }
      o.push([bot.y, 0]); return { o, s };
    };
    const f = walk(1), b = walk(-1);
    return (f.s >= b.s ? f : b).o;
  }
  // Außenkontur des Halbschnitts aus den Schnittzügen. Schnelle Regel: ein Zug von Achse zu Achse, übrige Züge liegen
  // innerhalb (Wandstärke, Einbauten) -> dieser Zug. Sonst: Züge zu symmetrischen Polygonen ergänzen, enthaltene
  // weglassen, überlappende vereinigen; Teile, die die Symmetrieebene kreuzen, von oben nach unten aneinanderhängen
  // (über die Symmetrieebene verbunden). Inseln ohne Achse (z. B. abgetrennte Flächenteile) zählen nicht.
  // Offene Schalen (Zug beginnt auf der Symmetrieebene und endet frei, z. B. Kabinenhaube ohne Unterseite auf dem Rumpf):
  // gespiegelt und quer über die freie Kante geschlossen — ein symmetrischer Bogen, der mit dem Rumpf vereinigt wird.
  // → { P: [[y, z], …] oben -> unten, islands } | null
  // Löcher im Netz (fehlende Dreiecke, Risse zwischen CAD-Flächen): offene Züge, deren freie Enden (nicht auf der
  // Symmetrieebene) näher als GAPJ beieinanderliegen, zu einem Zug verbinden (Loch gerade überbrückt) — sonst zerfällt ein
  // Teil in Schalenstücke, und die Kontur liefe je Schnitt anders (Scheinsprünge).
  const GAPJ = 2, ISL_MIN = 0.5, ISL_LEN = 0.5;   // ISL_MIN: abgetrennte Teile ab dieser Größe (mm) melden
  function stitch(chains, AX) {
    const open = [], rest = [];
    for (const c of chains) (!c.closed && c.pts.length >= 2 ? open : rest).push(c);
    if (open.length < 2) return chains;
    const P = open.map(c => c.pts);
    for (let guard = 0; guard < 200 && P.length > 1; guard++) {
      let best = null;
      for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
        const A = P[i], B = P[j];
        for (let ea = 0; ea < 2; ea++) for (let eb = 0; eb < 2; eb++) {
          const pa = ea ? A[A.length - 1] : A[0], pb = eb ? B[B.length - 1] : B[0];
          if (pa[1] <= AX || pb[1] <= AX) continue;
          const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]); if (d < GAPJ && (!best || d < best.d)) best = { i, j, ea, eb, d };
        }
      }
      if (!best) break;
      const A = P[best.i], B = P[best.j], a = best.ea ? A : A.slice().reverse(), b = best.eb ? B.slice().reverse() : B;   // a endet am Loch, b beginnt dort
      P[best.i] = a.concat(b); P.splice(best.j, 1);
    }
    return rest.concat(P.map(p => ({ pts: p, closed: false })));
  }
  function halfFrom(chains) {
    const AX = 1e-6, half = [], loops = [], shells = [];
    chains = stitch(chains, AX);
    for (const c of chains) {
      const p = c.pts; if (p.length < 2) continue;
      if (!c.closed) {
        const a = p[0], b = p[p.length - 1], ia = a[1] <= AX, ib = b[1] <= AX;
        if (ia && ib && Math.abs(a[0] - b[0]) > 1e-9) { half.push(a[0] >= b[0] ? p : p.slice().reverse()); continue; }
        if (ia !== ib) { shells.push(ia ? p : p.slice().reverse()); continue; }
      }
      if (p.length >= 3) loops.push(p);   // geschlossen (oder offenes Netz ohne Achse: implizit geschlossen)
    }
    if (!half.length && !shells.length && !loops.some(L => L.some(q => q[1] <= AX))) return null;
    if (half.length === 1 && !shells.length) {
      const H = half[0], poly = H.concat([[H[H.length - 1][0], 0], [H[0][0], 0]]);
      if (loops.every(L => inside(L[0], poly) || L.every(q => inside(q, poly)))) return { P: H.map(q => [q[0], q[1] > 0 ? q[1] : 0]), islands: 0 };
    }
    const mir = (H, k0) => { const m = []; for (let k = H.length - k0; k >= 1; k--) m.push([H[k][0], -H[k][1]]); return H.concat(m); };
    let polys = half.map(H => mir(H, 2)).concat(shells.map(H => mir(H, 1)), loops);
    polys = polys.filter(P => P.length >= 3 && Math.abs(area(P)) > 1e-12).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
    const bbs = polys.map(bbox);
    polys = polys.filter((P, i) => !polys.some((Q, j) => j < i && bbs[j][0] <= bbs[i][0] && bbs[j][2] >= bbs[i][2] && bbs[j][1] <= bbs[i][1] && bbs[j][3] >= bbs[i][3] && inside(P[0], Q)));
    if (polys.length > 1) polys = polys.map(P => dilate(P, DIL));   // mehrteilig: anliegende Teile sicher überlappen lassen
    let U = [];
    for (const p0 of polys) {
      let cur = p0, merged = true;
      while (merged) {
        merged = false;
        const bc = bbox(cur);
        for (let i = 0; i < U.length; i++) {
          if (!bbOver(bc, bbox(U[i]), 0.02)) continue;
          const r = union2(U[i], cur);
          if (r.length === 1) { cur = r[0]; U.splice(i, 1); merged = true; break; }
        }
      }
      U.push(cur);
    }
    if (polys.length > 1) U = U.map(P => closeGaps(P, GAPC));   // nur zusammengesetzte Schnitte; einteilige Netze bleiben genau
    const ax = [], isl = [];
    // abgetrennte Teile melden nur, wenn sie mehr als Splitter sind (Schnittreste an Formsprüngen, Bruchteile eines mm)
    for (const P of U) { let lo = Infinity, hi = -Infinity; for (const q of P) { if (q[1] < lo) lo = q[1]; if (q[1] > hi) hi = q[1]; } if (lo < -AX && hi > AX) ax.push(P); else { const b = bbox(P); if (Math.max(b[2] - b[0], b[3] - b[1]) > ISL_MIN) isl.push(P); } }
    if (!ax.length) return null;
    const hs = ax.map(extractHalf).filter(Boolean).sort((a, b) => b[0][0] - a[0][0]);
    if (!hs.length) return null;
    let P = hs[0]; for (let i = 1; i < hs.length; i++) P = bridgeHalves(P, hs[i]);
    return { P, islands: isl.length };
  }
  // Schmale Einschnitte der Außenkontur schließen (nur bei zusammengesetzten Schnitten): Der Haubenfuß auf der Rumpfauflage
  // lässt feine Spalte (Zehntel mm), durch die der Hohlraum unter der Haube nach außen offen ist — die Außenkontur liefe
  // hinein, je Schnitt anders tief (Scheinsprünge, unnötig viele Querschnitte). Zwei Randpunkte näher als g, deren Randweg
  // dazwischen viel länger ist und eine Tasche Außenraum umschließt, werden direkt verbunden; Vorsprünge (Material) bleiben.
  // Ebenso Falten ohne Breite: Hin-und-her-Zacken von Hundertstel mm an der Berührlinie (Vereinigung fast deckungsgleicher
  // Flächen) verschieben sonst die Punktverteilung des ganzen Schnitts, und an scharfen Kanten wirkt das wie ein Formsprung.
  const GAPC = 1;
  function closeGaps(P, g) {
    const n = P.length; if (n < 8) return P;
    let k0 = 0; for (let i = 1; i < n; i++) if (P[i][0] > P[k0][0]) k0 = i;   // Start am höchsten Punkt: liegt nie in einer Tasche
    if (k0) P = P.slice(k0).concat(P.slice(0, k0));
    const sg = area(P) > 0 ? 1 : -1, c = new Float64Array(n + 1), S = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) { const p = P[i], q = P[(i + 1) % n]; c[i + 1] = c[i] + Math.hypot(q[0] - p[0], q[1] - p[1]); S[i + 1] = S[i] + (p[0] * q[1] - q[0] * p[1]); }
    const grid = new Map(), ky = (a, b) => a * 1000003 + b;
    for (let i = 0; i < n; i++) { const k = ky(Math.floor(P[i][0] / g), Math.floor(P[i][1] / g)); const L = grid.get(k); if (L) L.push(i); else grid.set(k, [i]); }
    const cand = [], same = [];
    for (let i = 0; i < n; i++) {
      const gx = Math.floor(P[i][0] / g), gy = Math.floor(P[i][1] / g);
      for (let a = gx - 1; a <= gx + 1; a++) for (let b = gy - 1; b <= gy + 1; b++) {
        const L = grid.get(ky(a, b)); if (!L) continue;
        for (const j of L) {
          if (j <= i + 1) continue;
          const d = Math.hypot(P[j][0] - P[i][0], P[j][1] - P[i][1]), len = c[j] - c[i];
          if (d >= g || len <= 3 * d + 0.05) continue;
          const A = (S[j] - S[i] + (P[j][0] * P[i][1] - P[i][0] * P[j][1])) / 2;   // Fläche der Schleife i … j
          // Tasche Außenraum, oder Falte ohne Breite (Hin-und-her-Zacken an der Berührlinie zweier Teile, im Mittel unter 0,04 mm)
          if (sg * A < -1e-9 || Math.abs(A) < 0.02 * len) cand.push([i, j, len]);
          else if (len < 0.5 * c[n]) same.push([i, j, len]);
        }
      }
    }
    // Schleife gleichen Umlaufs, die im übrigen Schnitt liegt (doppelt bedeckt, z. B. Haubenkante als Achterschleife an einem
    // Berührpunkt der Vereinigung): ebenfalls innen. Sie tauchte nur in einzelnen Schnitten auf, ihre Drehung (±360°) zog die
    // Punkte dahinter um bis zu 90 mm weiter — Formsprünge im Abstand von Hundertstel mm. Prüfpunkt: tiefster Punkt der Schleife.
    same.sort((p, q) => q[2] - p[2]);
    for (let t = 0; t < same.length && t < 64; t++) {
      const [i, j, len] = same[t];
      if (cand.some(([a, b]) => a <= i && j <= b)) continue;
      const ax = P[i][0], ay = P[i][1], bx = P[j][0] - ax, by = P[j][1] - ay, bl = Math.hypot(bx, by);
      let m = i + 1, dm = -1;
      for (let k = i + 1; k < j; k++) { const qx = P[k][0] - ax, qy = P[k][1] - ay, dd = bl > 1e-9 ? Math.abs(qx * by - qy * bx) / bl : Math.hypot(qx, qy); if (dd > dm) { dm = dd; m = k; } }
      if (inside(P[m], P.slice(0, i + 1).concat(P.slice(j)))) cand.push([i, j, len]);
    }
    if (!cand.length) return P;
    cand.sort((p, q) => q[2] - p[2]);
    const acc = [];
    for (const [i, j] of cand) if (acc.every(([a, b]) => j <= a || i >= b)) acc.push([i, j]);
    const drop = new Uint8Array(n);
    for (const [i, j] of acc) for (let k = i + 1; k < j; k++) drop[k] = 1;
    return P.filter((_, k) => !drop[k]);
  }
  // Zwei übereinanderliegende, getrennte Teile (z. B. Haube mit Luft über dem Rumpfrücken): nur die äußere Grenze — oberes
  // Teil von oben bis zum Berührpunkt der äußeren Tangente, gerade hinüber, unteres Teil ab seinem Berührpunkt. Unterseite des
  // oberen und Oberseite des unteren Teils liegen dann innen und fallen weg (früher: Steg ohne Dicke auf der Symmetrieebene,
  // die Haubenunterseite wurde Teil der Außenhaut). U, L: Halbschnitte oben -> unten, U liegt oben.
  function bridgeHalves(U, L) {
    if (U.length < 2 || L.length < 2 || U[U.length - 1][0] < L[0][0] - 1e-9) return U.concat(L);   // greifen ineinander: wie bisher
    // q liegt außerhalb der Geraden a -> b (Seite z > 0, da die Brücke von oben nach unten läuft)
    const out = (a, b, q) => (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) < -1e-12;
    let ia = 0, ib = 0;
    for (let i = 1; i < U.length; i++) if (U[i][1] > U[ia][1]) ia = i;
    for (let i = 1; i < L.length; i++) if (L[i][1] > L[ib][1]) ib = i;
    for (let it = 0; it < 20; it++) {
      const a0 = ia, b0 = ib;
      for (let i = 0; i < L.length; i++) if (out(U[ia], L[ib], L[i])) ib = i;
      for (let i = 0; i < U.length; i++) if (out(U[ia], L[ib], U[i])) ia = i;
      if (ia === a0 && ib === b0) break;
    }
    return U.slice(0, ia + 1).concat(L.slice(ib));
  }
  // Exakter Halbschnitt bei x (Polylinie oben -> unten) | null
  // clip { y, x0, x1 }: im Bereich x0…x1 nur der Teil unterhalb y (Leitwerk vom Rumpf getrennt, Grundform + Feinform)
  function exactAt(st, x, clip) {
    const h = halfFrom(sliceChains(st, x)); if (!h || h.P.length < 2) return null;
    let P = [h.P[0]]; for (let i = 1; i < h.P.length; i++) { const q = h.P[i], p = P[P.length - 1]; if (Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) > 1e-9) P.push(q); }
    if (clip && x >= clip.x0 && x <= clip.x1) { P = clipHalfY(P, clip.y); if (!P) return null; }
    if (P.length < 2) P.push(P[0].slice());
    P[0][1] = 0; P[P.length - 1][1] = 0;
    return { P, islands: h.islands };
  }
  // Halbschnitt (oben -> unten, Enden auf z = 0) auf y ≤ yc beschneiden: geschlossen gedacht (Achse z = 0 zurück), Teile
  // oberhalb fallen weg, die Schnittkante läuft waagrecht auf y = yc. Ganz oberhalb -> null.
  function clipHalfY(P, yc) {
    const n = P.length; if (P[0][0] <= yc && P.every(q => q[0] <= yc)) return P;
    const out = []; let prevIn = P[0][0] <= yc;
    if (prevIn) out.push(P[0]); else out.push([yc, 0]);
    for (let i = 1; i < n; i++) {
      const a = P[i - 1], b = P[i], bin = b[0] <= yc;
      if (bin !== prevIn) { const t = (yc - a[0]) / (b[0] - a[0]); out.push([yc, a[1] + (b[1] - a[1]) * t]); }
      if (bin) out.push(b);
      prevIn = bin;
    }
    if (!prevIn) out.push([yc, 0]);
    const Q = [out[0]]; for (let i = 1; i < out.length; i++) { const q = out[i], p = Q[Q.length - 1]; if (Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) > 1e-9) Q.push(q); }
    return Q.length >= 2 && Q.some(q => q[1] > 1e-9) ? Q : null;
  }
  // Dreiecke im Quader b { x0, x1, y0, y1 } (Rumpf-mm) -> Liste der Dreiecksnummern (für waagrechte Schnitte durchs Leitwerk)
  function facesIn(st, b) {
    const V = st.V, F = st.F, out = [], X0 = b.x0 * QU, X1 = b.x1 * QU, Y0 = b.y0 * QU, Y1 = b.y1 * QU;
    for (let f = 0; f < st.nF; f++) {
      const i = 3 * F[3 * f], j = 3 * F[3 * f + 1], k = 3 * F[3 * f + 2];
      if (Math.max(V[i], V[j], V[k]) < X0 || Math.min(V[i], V[j], V[k]) > X1) continue;
      if (Math.max(V[i + 1], V[j + 1], V[k + 1]) < Y0 || Math.min(V[i + 1], V[j + 1], V[k + 1]) > Y1) continue;
      out.push(f);
    }
    return Uint32Array.from(out);
  }
  // Waagrechter Schnitt (Ebene y) durch die Dreiecke fl -> Züge [{pts: [[x, z], …], closed}] (wie sliceChains, Achse y)
  function sliceY(st, y, fl) {
    const V = st.V, F = st.F, nV = st.nV, ys = y * QU, K = [], X = [], Z = [], e = [0, 0, 0], d = [0, 0, 0];
    for (let q = 0; q < fl.length; q++) {
      const f = fl[q]; e[0] = F[3 * f]; e[1] = F[3 * f + 1]; e[2] = F[3 * f + 2];
      d[0] = V[3 * e[0] + 1] - ys; d[1] = V[3 * e[1] + 1] - ys; d[2] = V[3 * e[2] + 1] - ys;
      if ((d[0] < 0 && d[1] < 0 && d[2] < 0) || (d[0] >= 0 && d[1] >= 0 && d[2] >= 0)) continue;
      let n = 0;
      for (let k = 0; k < 3 && n < 2; k++) {
        const m = (k + 1) % 3; if ((d[k] < 0) === (d[m] < 0)) continue;
        const lo = Math.min(e[k], e[m]), hi = Math.max(e[k], e[m]), yl = V[3 * lo + 1], yh = V[3 * hi + 1], t = (ys - yl) / (yh - yl);
        K.push(lo * nV + hi); X.push((V[3 * lo] + (V[3 * hi] - V[3 * lo]) * t) / QU); Z.push((V[3 * lo + 2] + (V[3 * hi + 2] - V[3 * lo + 2]) * t) / QU);
        n++;
      }
      if (n !== 2) { K.length -= n; X.length -= n; Z.length -= n; }
    }
    const nS = K.length >> 1; if (!nS) return [];
    const map = new Map();
    for (let i = 0; i < K.length; i++) { const L = map.get(K[i]); if (L) L.push(i); else map.set(K[i], [i]); }
    const used = new Uint8Array(nS), chains = [];
    const walk = end0 => {
      const pts = [[X[end0], Z[end0]]]; let end = end0, closed = false;
      for (;;) {
        const s = end >> 1, o = end ^ 1; used[s] = 1; pts.push([X[o], Z[o]]);
        const L = map.get(K[o]); let nx = -1;
        if (L) for (const j of L) if (j !== o && !used[j >> 1]) { nx = j; break; }
        if (nx < 0) { if (K[o] === K[end0] && pts.length > 3) { closed = true; pts.pop(); } break; }
        end = nx;
      }
      return { pts, closed };
    };
    for (const [, L] of map) if (L.length === 1 && !used[L[0] >> 1]) chains.push(walk(L[0]));
    for (let s = 0; s < nS; s++) if (!used[s]) chains.push(walk(2 * s));
    return chains;
  }

  // ---------- Abtasten ---------------------------------------------------------------------
  // Drehung je Punkt (rad), gegen Netzrauschen gefiltert. Splitterdreiecke an Flächennähten feiner Netze ergeben im Schnitt
  // Zickzack aus µm-Strecken (abwechselnd ±0,3 rad): Es dreht hin und zurück, zählte aber voll — in manchen Schnitten
  // da, im Nachbarschnitt nicht, und die Punkte nach Bogenlänge + Drehung verrutschten um Millimeter (Dellen, Scheinsprünge).
  // Je Punkt zählt nur der Anteil der Nettodrehung im Umkreis TURN_WIN/2 (Bogenlänge): echte Ecken und Rundungen voll,
  // Hin-und-zurück auf kleinstem Raum nicht. seg[i] = Länge Strecke i-1 -> i. → { t: Drehung roh (mit Vorzeichen), a: |gefiltert| }
  // Fenster 1 mm, Gewicht zum Rand hin linear auf 0 (Dreieck): Facetten-Zickzack grob vernetzter Hauben (±5° im Wechsel,
  // Abstände 0,15/0,35 mm) hebt sich auf, und ein Punkt, der über den Fensterrand rutscht, ändert nichts sprunghaft. Mit hartem
  // Fenster von 0,05/0,3 mm zählte dasselbe Zickzack im einen Schnitt voll, 0,03 mm weiter nicht (Abstände knapp über/unter
  // der Fenstergrenze): +240° Drehung, die Punkte verrutschten um bis zu 90 mm — Formsprünge im Abstand von Hundertstel mm.
  // Drehung nur zwischen Punkten, die mindestens TURN_MIN auseinanderliegen: Splitterdreiecke ergeben im Schnitt Schleifen
  // aus Strecken unter 1 µm, deren Richtungen Rauschen sind — eine solche Schleife dreht 360° auf einmal und zog alle Punkte
  // dahinter um bis zu 50 mm weiter (Formsprung zwischen Schnitten 0,002 mm auseinander).
  const TURN_WIN = 1, TURN_MIN = 0.01;
  function turnsOf(P, seg) {
    const n = P.length, t = new Float64Array(n), a = new Float64Array(n), g = new Float64Array(n);
    for (let i = 1; i < n; i++) g[i] = g[i - 1] + seg[i];
    const kp = [0], far = (i, j) => Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]) >= TURN_MIN;
    for (let i = 1; i + 1 < n; i++) if (far(i, kp[kp.length - 1])) kp.push(i);
    while (kp.length > 1 && !far(n - 1, kp[kp.length - 1])) kp.pop();
    if (n > 1) kp.push(n - 1);
    for (let m = 1; m + 1 < kp.length; m++) {
      const h = kp[m - 1], i = kp[m], j = kp[m + 1];
      const u0 = P[i][0] - P[h][0], u1 = P[i][1] - P[h][1], v0 = P[j][0] - P[i][0], v1 = P[j][1] - P[i][1];
      t[i] = Math.atan2(u0 * v1 - u1 * v0, u0 * v0 + u1 * v1);
    }
    const h = TURN_WIN / 2;
    // Umkehr (über 150°): bei ±180° ist das Vorzeichen Zufall. Falten aus Splitterdreiecken (Z-Falte, Nadel hin und zurück)
    // zählten so je nach µm-Versatz 0° oder 360° — Punkte verrutschten zwischen Nachbarschnitten um bis zu 60 mm. Gezählt wird
    // die Umkehr in der Richtung (t oder t ∓ 360°), die mit der Umgebung (gewichtet wie unten) die kleinere Nettodrehung ergibt —
    // am Umschaltpunkt sind beide gleich, nichts springt. Allein stehende Umkehr (Endleiste): Gewicht unten ≈ |t| in beiden Fällen.
    for (let m = 1; m + 1 < kp.length; m++) {
      const i = kp[m]; if (Math.abs(t[i]) < 2.6) continue;
      let so = 0;
      for (let q = m - 1; q >= 1 && g[i] - g[kp[q]] < h; q--) so += (1 - (g[i] - g[kp[q]]) / h) * t[kp[q]];
      for (let q = m + 1; q + 1 < kp.length && g[kp[q]] - g[i] < h; q++) so += (1 - (g[kp[q]] - g[i]) / h) * t[kp[q]];
      const alt = t[i] > 0 ? t[i] - 2 * Math.PI : t[i] + 2 * Math.PI;
      if (Math.abs(so + alt) < Math.abs(so + t[i])) t[i] = alt;
    }
    let lo = 1, hi = 1;   // Fenster: Punkte lo … hi-1 (|g - g[i]| < h)
    for (let i = 1; i + 1 < n; i++) {
      if (!t[i]) continue;
      if (hi <= i) hi = i + 1;
      while (hi < n - 1 && g[hi] - g[i] < h) hi++;
      while (lo < i && g[i] - g[lo] >= h) lo++;
      let s = 0, sa = 0;
      for (let k = lo; k < hi; k++) { if (!t[k]) continue; const w = 1 - Math.abs(g[k] - g[i]) / h; if (w > 0) { s += w * t[k]; sa += w * Math.abs(t[k]); } }
      a[i] = sa > 1e-12 ? Math.abs(t[i]) * Math.min(1, Math.abs(s) / sa) : 0;
    }
    return { t, a };
  }
  function segsOf(P) { const n = P.length, seg = new Float64Array(n); for (let i = 1; i < n; i++) seg[i] = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); return seg; }
  // Gesamtdrehung einer Polylinie (rad), gefiltert wie beim Abtasten
  function turnOf(P) { const a = turnsOf(P, segsOf(P)).a; let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; }
  function lenOf(P) { let L = 0; for (let i = 1; i < P.length; i++) L += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); return L; }
  // K Punkte: gleich verteilt nach Bogenlänge + lam·Drehung. Die Drehung zählt AM Eckpunkt (Sprung im Maß): an scharfen
  // Kanten landen Punkte genau auf der Ecke (Kante bleibt scharf statt angefast). → { R: Float64Array 2K, s: Float64Array K
  // (Lage auf dem Umfang nach reiner Bogenlänge, 0 … 1) }
  function resample(P, K, lam) {
    const n = P.length, R = new Float64Array(2 * K), s = new Float64Array(K);
    const seg = new Float64Array(n), jmp = new Float64Array(n);   // Länge Strecke i-1 -> i, Sprung am Punkt i
    let L = 0;
    for (let i = 1; i < n; i++) { seg[i] = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); L += seg[i]; }
    const snap = [];
    if (lam > 0) {
      const tr = turnsOf(P, seg), t = tr.t;
      for (let i = 1; i + 1 < n; i++) jmp[i] = lam * tr.a[i];
      // Stufe = zwei direkt aufeinanderfolgende scharfe Ecken mit Gegendrehung (z. B. Haubenrand µm neben der Rumpfhaut).
      // Sie zählt nur mit ihrer Summe: Beim Auftauchen einer Mini-Stufe (+2 rad, −2 rad) verschöben sich sonst alle
      // folgenden Punkte (Schein-Formsprünge, verdrehte Streifen). Damit die Ecken trotzdem exakt bleiben, rastet unten
      // je ein Punkt auf sie ein (nur örtliche Verschiebung).
      for (let i = 1; i + 2 < n; i++) {
        const a = t[i], b = t[i + 1];
        if (a * b < 0 && Math.abs(a) >= 0.7 && Math.abs(b) >= 0.7 && seg[i + 1] < 1) {   // Stufe bis 0,1 mm voll, bis 1 mm auslaufend
          const fn = Math.abs(a + b) / (Math.abs(a) + Math.abs(b)), f = fn + (1 - fn) * S5((seg[i + 1] - 0.1) / 0.9);
          jmp[i] *= f; jmp[i + 1] *= f; snap.push(i, i + 1); i++;
        }
      }
    }
    let W = L; for (let i = 0; i < n; i++) W += jmp[i];
    if (!(W > 1e-12)) { for (let k = 0; k < K; k++) { R[2 * k] = P[0][0]; R[2 * k + 1] = P[0][1]; } return { R, s }; }
    let i = 0, w = 0, g = 0;   // w: Maß bis Punkt i (vor seinem Sprung), g: Bogenlänge bis Punkt i
    for (let k = 0; k < K; k++) {
      const target = k === K - 1 ? W : W * k / (K - 1);
      for (;;) {
        if (target <= w + jmp[i] || i >= n - 1) { R[2 * k] = P[i][0]; R[2 * k + 1] = P[i][1]; s[k] = L > 0 ? g / L : 0; break; }
        const w1 = w + jmp[i] + seg[i + 1];
        if (target <= w1) {
          const t = seg[i + 1] > 1e-12 ? (target - w - jmp[i]) / seg[i + 1] : 0;
          R[2 * k] = P[i][0] + (P[i + 1][0] - P[i][0]) * t; R[2 * k + 1] = P[i][1] + (P[i + 1][1] - P[i][1]) * t; s[k] = L > 0 ? (g + seg[i + 1] * t) / L : 0; break;
        }
        w = w1; g += seg[i + 1]; i++;
      }
    }
    if (snap.length && L > 0) {   // Punkt auf jede Stufenecke: nächster freier Punkt, Reihenfolge bleibt erhalten
      let g = 0, i = 0, last = 0;
      for (const v of snap) {
        while (i < v) { i++; g += seg[i]; }
        const u = g / L; let kb = -1, db = Infinity;
        for (let k = last + 1; k < K - 1; k++) { const d = Math.abs(s[k] - u); if (d < db) { db = d; kb = k; } else if (s[k] > u) break; }
        if (kb < 0) break;
        R[2 * kb] = P[v][0]; R[2 * kb + 1] = P[v][1]; s[kb] = u; last = kb;
      }
    }
    R[1] = 0; R[2 * K - 1] = 0;
    return { R, s };
  }
  // Abstand Punkt -> Strecke
  function dSeg(px, py, ax, ay, bx, by) {
    const ux = bx - ax, uy = by - ay, L2 = ux * ux + uy * uy;
    const t = L2 > 1e-24 ? clamp(((px - ax) * ux + (py - ay) * uy) / L2, 0, 1) : 0;
    return Math.hypot(ax + ux * t - px, ay + uy * t - py);
  }
  // Raster über die Strecken einer Polylinie Q (flach, nQ Punkte) für die exakte Nächste-Strecke-Suche
  function segGrid(Q, nQ) {
    const n = nQ - 1; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < nQ; k++) { const x = Q[2 * k], y = Q[2 * k + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const G = clamp(Math.ceil(Math.sqrt(n)), 1, 128), cw = (x1 - x0) / G || 1, ch = (y1 - y0) / G || 1;
    const cx = v => clamp(Math.floor((v - x0) / cw), 0, G - 1), cy = v => clamp(Math.floor((v - y0) / ch), 0, G - 1);
    const off = new Uint32Array(G * G + 1);
    const each = (k, f) => { const a = Q[2 * k], b = Q[2 * k + 1], c = Q[2 * k + 2], d = Q[2 * k + 3];
      for (let i = cx(Math.min(a, c)), i1 = cx(Math.max(a, c)); i <= i1; i++) for (let j = cy(Math.min(b, d)), j1 = cy(Math.max(b, d)); j <= j1; j++) f(i * G + j); };
    for (let k = 0; k < n; k++) each(k, c => off[c + 1]++);
    for (let c = 0; c < G * G; c++) off[c + 1] += off[c];
    const idx = new Uint32Array(off[G * G]), fill = off.slice(0, G * G);
    for (let k = 0; k < n; k++) each(k, c => { idx[fill[c]++] = k; });
    return { G, cx, cy, off, idx, stamp: new Uint32Array(n), tick: 0 };
  }
  // größter Abstand der Punkte pts (flach [y,z,…] oder [[y,z],…]) von der Polylinie Q (flach), beide oben -> unten.
  // Erst um einen mitlaufenden Zeiger suchen; nur wenn der Punkt dort weiter weg liegt als das bisherige Maximum, exakt
  // über das Raster nachsehen (alle Strecken im Quadrat ± bisher bester Abstand) — das Ergebnis ist exakt.
  function maxDist(pts, flat, Q, nQ) {
    const np = flat ? pts.length >> 1 : pts.length;
    if (nQ < 2) { let mx = 0; for (let i = 0; i < np; i++) { const px = flat ? pts[2 * i] : pts[i][0], py = flat ? pts[2 * i + 1] : pts[i][1]; mx = Math.max(mx, Math.hypot(px - Q[0], py - Q[1])); } return mx; }
    let j = 0, mx = 0, R = null;
    for (let i = 0; i < np; i++) {
      const px = flat ? pts[2 * i] : pts[i][0], py = flat ? pts[2 * i + 1] : pts[i][1];
      const d = k => dSeg(px, py, Q[2 * k], Q[2 * k + 1], Q[2 * k + 2], Q[2 * k + 3]);
      let best = d(j), bj = j;
      for (let k = j + 1; k < nQ - 1 && k <= bj + 24; k++) { const v = d(k); if (v < best) { best = v; bj = k; } }
      for (let k = j - 1; k >= 0 && k >= bj - 4; k--) { const v = d(k); if (v < best) { best = v; bj = k; } }
      if (best > mx) {
        if (!R) R = segGrid(Q, nQ);
        const t = ++R.tick;
        for (let a = R.cx(px - best), a1 = R.cx(px + best); a <= a1; a++) for (let b = R.cy(py - best), b1 = R.cy(py + best); b <= b1; b++) {
          const c = a * R.G + b;
          for (let q = R.off[c]; q < R.off[c + 1]; q++) { const k = R.idx[q]; if (R.stamp[k] === t) continue; R.stamp[k] = t; const v = d(k); if (v < best) { best = v; bj = k; } }
        }
      }
      j = bj; if (best > mx) mx = best;
    }
    return mx;
  }
  const flatOf = P => { const f = new Float64Array(2 * P.length); for (let i = 0; i < P.length; i++) { f[2 * i] = P[i][0]; f[2 * i + 1] = P[i][1]; } return f; };
  // Gitter vorbereiten: Punkte je Schnitt K, Gewicht lam der Drehung, Spalten xs (dicht, wo zwischen zwei Spalten die
  // lineare Überblendung mehr als tol vom Netz abweicht) und Bezugslinien (Ober-/Unterkante, halbe Breite, Dickenlinie).
  // Spaltengrenze für den Reiter „Rumpf“ (bis 2026-12-06: 1500). Netze mit vielen abrupt einsetzenden Kanten (Libelle mit
  // Haube: Haubenrand, Ruder) brauchen bei 0,05 mm rund 2100 Spalten; mit 1500 blieben 0,16–0,18 mm Abweichung.
  const COL_MAX = 3000;
  function prepare(st, opt) {
    opt = opt || {};
    const tol = clamp(+opt.tol || 0.02, 0.002, 5), kMax = clamp(Math.round(+opt.kMax || 768), 32, 2048), colMax = clamp(Math.round(+opt.colMax || COL_MAX), 40, 8000);
    const clip = opt.clip && isFinite(+opt.clip.y) && +opt.clip.x1 > +opt.clip.x0 ? { y: +opt.clip.y, x0: +opt.clip.x0, x1: +opt.clip.x1 } : null;
    const key = tol + '|' + kMax + '|' + colMax + (clip ? '|' + clip.y + ',' + clip.x0 + ',' + clip.x1 : '');
    // mehrere Stände je Netz (Grundkörper ohne, Feinform mit Leitwerks-Trennung): die letzten zwei bleiben
    if (st._prep && st._prep.key === key) return st._prep;
    if (st._prep2 && st._prep2.key === key) { const p = st._prep2; st._prep2 = st._prep; st._prep = p; st._lru = new Map(); return p; }
    const X0 = st.x0 / QU, X1 = st.x1 / QU, Lx = X1 - X0, eps = Math.max(1e-3, Lx * 1e-6), xa = X0 + eps, xb = X1 - eps;
    const islAt = new Map();
    const raw = x => { const h = exactAt(st, x, clip); if (h && h.islands) islAt.set(x, h.islands); return h ? h.P : null; };
    // Punkte je Schnitt: kleinstes K, das an Probeschnitten den Abtastfehler unter tol/2 hält
    const probes = []; for (let k = 0; k <= 40; k++) { const u = k / 40, x = xa + (xb - xa) * (0.5 * u + 0.25 * (1 - Math.cos(Math.PI * u))); const P = raw(x); if (P && P.length >= 2) probes.push(P); }
    if (!probes.length) throw new Error('Das Netz schneidet die Symmetrieebene nicht — Achsen/Seite prüfen.');
    const med = a => { const b = a.slice().sort((p, q) => p - q); return b[b.length >> 1] || 0; };
    const Lm = med(probes.map(lenOf)), Tm = med(probes.map(turnOf));
    const lam = 0.5 * Lm / Math.max(Tm, 0.5);
    const resErr = (P, K) => { const r = resample(P, K, lam); return maxDist(P, false, r.R, K); };
    const KS = [32, 48, 64, 96, 128, 160, 192, 256, 320, 384, 512, 640, 768, 1024, 1280, 1536, 2048].filter(k => k <= kMax);
    let K = KS[KS.length - 1], errRes = 0;
    for (const k of KS) { let e = 0; for (const P of probes) { e = Math.max(e, resErr(P, k)); if (e > tol / 2) break; } if (e <= tol / 2) { K = k; break; } }
    for (const P of probes) errRes = Math.max(errRes, resErr(P, K));
    // Spalten
    const cols = new Map();
    const col = x => {
      let c = cols.get(x); if (c) return c;
      const P = raw(x);
      if (P) { const r = resample(P, K, lam); c = { x, P: flatOf(P), nP: P.length, R: r.R, s: r.s }; }
      else c = { x, P: null, nP: 0, R: null, s: null };
      cols.set(x, c); return c;
    };
    const ivErr = (a, b) => {   // Abweichung der Überblendung a–b vom Netz in der Mitte
      const xm = (a.x + b.x) / 2, m = col(xm);
      if (!a.R || !b.R || !m.R) return (a.R ? 1 : 0) + (b.R ? 1 : 0) + (m.R ? 1 : 0) === 0 ? 0 : 1e9;
      const I = new Float64Array(2 * K); for (let i = 0; i < 2 * K; i++) I[i] = (a.R[i] + b.R[i]) / 2;
      return Math.max(maxDist(I, true, m.P, m.nP), maxDist(m.P, true, I, K));
    };
    const N0 = 96, start = [];
    for (let k = 0; k <= N0; k++) { const u = k / N0; start.push(xa + (xb - xa) * (0.5 * u + 0.25 * (1 - Math.cos(Math.PI * u)))); }
    // Reihenfolge der Teilung: Abweichung × Länge des Abschnitts (nicht die Abweichung allein). Formsprünge (ein Teil
    // beginnt abrupt, Querbohrung, Sockelnase) behalten ihre Abweichung bis hinunter auf µm-Abstand — nach der Abweichung
    // allein verbrauchten sie das ganze Spaltenbudget, und der glatte Rumpf bliebe grob (Dellen zwischen weiten Spalten).
    // So wird überall gleichmäßig verfeinert; nur Abschnitte über tol kommen in die Warteschlange.
    const PKL = Math.max(1, Lx * 0.01), pk = it => it.e * Math.min(it.b.x - it.a.x, PKL);
    let errOk = 0; const fins = [];
    const heap = [], push = it => {
      if (it.fin) { fins.push(it); return; }
      if (it.e <= tol) { errOk = Math.max(errOk, it.e); return; }
      it.k = pk(it); heap.push(it); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p].k >= heap[i].k) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
    };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l].k > heap[m].k) m = l; if (r < heap.length && heap[r].k > heap[m].k) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const xsSet = new Set(start);
    for (let k = 0; k < N0; k++) { const a = col(start[k]), b = col(start[k + 1]); push({ a, b, e: ivErr(a, b) }); }
    const minGap = Math.max(0.02, Lx * 2e-6);
    // Knick zwischen zwei Spalten genau an einer Netzreihe: Spalten knapp vor/hinter die Netzpunkte (±0,5 µm, nie genau
    // auf einen Punkt) — dazwischen ändert sich der Schnitt nur linear. Was danach noch abweicht, ist ein Formsprung
    // (Teil beginnt/endet abrupt) und zählt getrennt.
    let VX = null;
    const vxIn = (a, b) => {
      if (!VX) { const t = new Int32Array(st.nV); for (let i = 0; i < st.nV; i++) t[i] = st.V[3 * i]; t.sort(); let m = 0; for (let i = 0; i < t.length; i++) if (!m || t[i] !== t[m - 1]) t[m++] = t[i]; VX = t.subarray(0, m); }
      const A = a * QU, B = b * QU; let lo = 0, hi = VX.length; while (lo < hi) { const md = (lo + hi) >> 1; if (VX[md] <= A) lo = md + 1; else hi = md; }
      const r = []; for (let i = lo; i < VX.length && VX[i] < B && r.length < 6; i++) r.push(VX[i] / QU);
      return r;
    };
    let err = 0, errJump = 0, jumps = 0;
    // Formsprung = mehr als JT (Teil beginnt/endet abrupt); kleinere Reste auf kürzestem Abstand liegen an Verschneidungskanten
    // (zwei Flächen treffen sich, Lage ändert sich wurzelartig) und zählen getrennt.
    const JT = Math.max(0.1, 5 * tol); let errEdge = 0, edges = 0;
    const jx = [], jump = it => { if (it.e <= JT) { edges++; errEdge = Math.max(errEdge, it.e); return; } jumps++; errJump = Math.max(errJump, it.e); jx.push([(it.a.x + it.b.x) / 2, it.e]); };
    while (heap.length) {
      if (xsSet.size >= colMax) break;
      const it = pop();
      if (it.b.x - it.a.x < 2 * minGap) {
        const d = 0.5 / QU, cut = [it.a];
        for (const v of vxIn(it.a.x, it.b.x)) for (const x of [v - d, v + d]) if (x > cut[cut.length - 1].x + 1e-9 && x < it.b.x - 1e-9) { cut.push(col(x)); xsSet.add(x); }
        cut.push(it.b);
        for (let i = 0; i + 1 < cut.length; i++) push({ a: cut[i], b: cut[i + 1], e: ivErr(cut[i], cut[i + 1]), fin: true });
        continue;
      }
      const xm = (it.a.x + it.b.x) / 2, m = col(xm); xsSet.add(xm);
      push({ a: it.a, b: m, e: ivErr(it.a, m) }); push({ a: m, b: it.b, e: ivErr(m, it.b) });
    }
    for (const it of fins) if (it.e > tol) jump(it);
    // Spaltengrenze erreicht: Abschnitte unter PJ mit mehr als JT Abweichung sind Formsprünge, die nur nicht mehr bis auf
    // 2·minGap eingegrenzt wurden (glatte Fläche weicht auf 0,25 mm nicht um 0,1 mm von der Geraden ab) — nicht als
    // „Abweichung zum Netz 0,7 mm“ melden (Libelle mit Haube, tol 0,02: 9 Haubenrand-/Ruder-Einsätze)
    const PJ = Math.max(0.25, 4 * minGap);
    let jLen = 2 * minGap;
    err = errOk; for (const it of heap) { if (it.e > JT && it.b.x - it.a.x < PJ) { jump(it); jLen = Math.max(jLen, it.b.x - it.a.x); } else err = Math.max(err, it.e); }
    // Formsprünge zu Stellen zusammenfassen (Sprünge im Abstand bis 0,2 % der Länge, mind. 1 mm, sind eine Stelle)
    const jumpAt = []; jx.sort((p, q) => p[0] - q[0]);
    for (const [x, e] of jx) { const L = jumpAt[jumpAt.length - 1]; if (L && x - L.x1 <= Math.max(1, 2e-3 * Lx)) { L.x1 = x; L.e = Math.max(L.e, e); } else jumpAt.push({ x0: x, x1: x, e }); }
    const xs = Array.from(xsSet).sort((p, q) => p - q), C = xs.map(col);
    // abgetrennte Teile nur melden, wenn sie über ISL_LEN der Länge bestehen — nicht Splitter in den µm-dichten Spalten an
    // einem Formsprung (Seitenruder setzt ein: 4 Spalten innerhalb 0,003 mm meldeten „Teile nicht übernommen“)
    let islands = 0;
    for (let i = 0; i < xs.length;) {
      if (!islAt.has(xs[i])) { i++; continue; }
      let j = i, mx = 0; while (j < xs.length && islAt.has(xs[j])) { mx = Math.max(mx, islAt.get(xs[j])); j++; }
      const a = i > 0 ? (xs[i - 1] + xs[i]) / 2 : xs[i], b = j < xs.length ? (xs[j - 1] + xs[j]) / 2 : xs[j - 1];
      if (b - a >= ISL_LEN) islands = Math.max(islands, mx);
      i = j;
    }
    // Lücken (kein Schnitt) mit dem Nachbarn füllen
    for (let i = 0; i < C.length; i++) if (!C[i].R) {
      const nb = C.slice(i + 1).find(c => c.R) || C.slice(0, i).reverse().find(c => c.R);
      if (!nb) throw new Error('Keine Querschnitte gefunden.');
      const y = nb.R[0] * 0.5 + nb.R[2 * K - 2] * 0.5, R = new Float64Array(2 * K); for (let k = 0; k < K; k++) R[2 * k] = y;
      C[i] = { x: C[i].x, P: null, nP: 0, R, s: nb.s, gap: true };
    }
    // Bezugslinien je Spalte; Dickenlinie = Mitte des Bands größter Breite, über die Länge geglättet (Median, Gauß)
    const n = C.length, top = new Float64Array(n), bot = new Float64Array(n), w = new Float64Array(n), yw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const R = C[i].R; let wz = 0; for (let k = 0; k < K; k++) if (R[2 * k + 1] > wz) wz = R[2 * k + 1];
      let ya = Infinity, yb = -Infinity; const band = Math.max(0.02, wz * 0.003);
      for (let k = 0; k < K; k++) if (R[2 * k + 1] >= wz - band) { ya = Math.min(ya, R[2 * k]); yb = Math.max(yb, R[2 * k]); }
      top[i] = R[0]; bot[i] = R[2 * K - 2]; w[i] = wz; yw[i] = isFinite(ya) ? (ya + yb) / 2 : (R[0] + R[2 * K - 2]) / 2;
    }
    const ywS = new Float64Array(n), sg = 0.01 * Lx, tmp = new Float64Array(n);
    for (let i = 0; i < n; i++) { const v = []; for (let j = i; j >= 0 && xs[i] - xs[j] <= 0.015 * Lx; j--) v.push(yw[j]); for (let j = i + 1; j < n && xs[j] - xs[i] <= 0.015 * Lx; j++) v.push(yw[j]); tmp[i] = med(v); }
    for (let i = 0; i < n; i++) {
      let a = 0, b = 0;
      for (let j = i; j >= 0; j--) { const d = (xs[i] - xs[j]) / sg; if (d > 3) break; const g = Math.exp(-0.5 * d * d); a += g * tmp[j]; b += g; }
      for (let j = i + 1; j < n; j++) { const d = (xs[j] - xs[i]) / sg; if (d > 3) break; const g = Math.exp(-0.5 * d * d); a += g * tmp[j]; b += g; }
      ywS[i] = clamp(b > 0 ? a / b : yw[i], bot[i], top[i]);
    }
    const pr = { key, tol, K, lam, clip, x0: xa, x1: xb, xs: Float64Array.from(xs), R: C.map(c => c.R), S: C.map(c => c.s), top, bot, w, yw, ywS, err, errRes, errJump, jumps: jumpAt.length, jumpN: jumps, jumpAt, jumpLen: jLen, errEdge, edges, islands, colsHit: xs.length >= colMax };
    if (st._prep) st._prep2 = st._prep;
    st._prep = pr; st._lru = new Map();
    return pr;
  }
  // abgetasteter Schnitt (K Punkte) an beliebigem x: Spalte, sonst exakt geschnitten (kleiner Zwischenspeicher)
  function sampledAt(st, pr, x) {
    const xs = pr.xs; let lo = 0, hi = xs.length - 1;
    if (x <= xs[0] + 1e-9) return { R: pr.R[0], s: pr.S[0] };
    if (x >= xs[hi] - 1e-9) return { R: pr.R[hi], s: pr.S[hi] };
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
    if (Math.abs(xs[lo] - x) < 1e-9) return { R: pr.R[lo], s: pr.S[lo] };
    if (Math.abs(xs[hi] - x) < 1e-9) return { R: pr.R[hi], s: pr.S[hi] };
    const key = Math.round(x * 1e6), lru = pr._lru || (pr._lru = new Map()); let r = lru.get(key);   // je Stand (mit/ohne Trennung) eigener Zwischenspeicher
    if (r) { lru.delete(key); lru.set(key, r); return r; }
    const h = exactAt(st, x, pr.clip);
    if (h) r = resample(h.P, pr.K, pr.lam);
    else {   // keine Kontur (Lücke): lineare Überblendung der Nachbarspalten
      const t = (x - xs[lo]) / (xs[hi] - xs[lo]), A = pr.R[lo], B = pr.R[hi], R = new Float64Array(A.length);
      for (let i = 0; i < R.length; i++) R[i] = A[i] + (B[i] - A[i]) * t; r = { R, s: pr.S[lo] };
    }
    lru.set(key, r); if (lru.size > 400) lru.delete(lru.keys().next().value);
    return r;
  }
  // Bezugswert (linear zwischen den Spalten)
  function refAt(pr, arr, x) {
    const xs = pr.xs, n = xs.length;
    if (x <= xs[0]) return arr[0]; if (x >= xs[n - 1]) return arr[n - 1];
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
    const t = (x - xs[lo]) / ((xs[hi] - xs[lo]) || 1); return arr[lo] + (arr[hi] - arr[lo]) * t;
  }

  // ---------- Korrekturen ------------------------------------------------------------------
  // Knoten [{t, rl, rr}] (aufsteigend). Wert bei t = Σ c_k·v_k (linear in den Knotenwerten):
  //  – Knoten, deren Einflussbereiche sich überdecken, sind verbunden: quintische Hermite-Kurve dazwischen, Steigung
  //    an inneren Knoten wie Catmull-Rom, am Kettenende 0, zweite Ableitung überall 0 (C2);
  //  – sonst klingt jeder Knoten über seinen Bereich mit S5 auf 0 ab (C2). Außerhalb aller Bereiche: 0.
  function coefAt(T, t) {
    const n = T.length; if (!n) return [];
    const conn = i => i >= 0 && i + 1 < n && (T[i + 1].t - T[i].t) <= T[i].rr + T[i + 1].rl + 1e-12;
    const slope = i => {
      if (i > 0 && i < n - 1 && conn(i - 1) && conn(i)) { const D = T[i + 1].t - T[i - 1].t; if (D > 1e-12) return [[i + 1, 1 / D], [i - 1, -1 / D]]; }
      return [];
    };
    if (t <= T[0].t) { const d = T[0].t - t, r = T[0].rl; return d >= r ? [] : [[0, 1 - S5(d / r)]]; }
    if (t >= T[n - 1].t) { const d = t - T[n - 1].t, r = T[n - 1].rr; return d >= r ? [] : [[n - 1, 1 - S5(d / r)]]; }
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m].t <= t) lo = m; else hi = m; }
    const a = T[lo], b = T[hi], D = b.t - a.t;
    if (conn(lo)) {
      const u = D > 1e-12 ? (t - a.t) / D : 0, u3 = u * u * u, u4 = u3 * u, u5 = u4 * u;
      const h0 = 1 - 10 * u3 + 15 * u4 - 6 * u5, h1 = u - 6 * u3 + 8 * u4 - 3 * u5, h4 = -4 * u3 + 7 * u4 - 3 * u5, h5 = 10 * u3 - 15 * u4 + 6 * u5;
      const out = [[lo, h0], [hi, h5]];
      for (const [k, c] of slope(lo)) out.push([k, c * h1 * D]);
      for (const [k, c] of slope(hi)) out.push([k, c * h4 * D]);
      return out;
    }
    const out = [];
    { const d = t - a.t; if (d < a.rr) out.push([lo, 1 - S5(d / a.rr)]); }
    { const d = b.t - t; if (d < b.rl) out.push([hi, 1 - S5(d / b.rl)]); }
    return out;
  }
  const knotsOf = L => (Array.isArray(L) ? L : []).filter(k => k && isFinite(+k.x) && isFinite(+k.d))
    .map(k => ({ t: +k.x, v: +k.d, rl: Math.max(1e-3, +k.rl || 0), rr: Math.max(1e-3, +k.rr || 0) })).sort((a, b) => a.t - b.t);
  function knotVal(T, t) { let v = 0; for (const [k, c] of coefAt(T, t)) v += c * T[k].v; return v; }
  // Punkte eines Spants längs des Umfangs, an der Symmetrieebene gespiegelt (dz ungerade, dy gerade) — so bleibt der
  // Schnitt an Ober-/Unterkante waagrecht und auf z = 0.
  function sKnots(pts) {
    const A = [];
    for (const p of (Array.isArray(pts) ? pts : [])) {
      if (!p || !isFinite(+p.s)) continue;
      const s = clamp(+p.s, 0, 1), r = Math.max(1e-3, +p.r || 0.1), dy = +p.dy || 0, dz = +p.dz || 0;
      if (s < 1e-6) { A.push({ t: 0, v: [dy, 0], rl: r, rr: r }); continue; }
      if (s > 1 - 1e-6) { A.push({ t: 1, v: [dy, 0], rl: r, rr: r }); continue; }
      A.push({ t: s, v: [dy, dz], rl: r, rr: r }, { t: -s, v: [dy, -dz], rl: r, rr: r }, { t: 2 - s, v: [dy, -dz], rl: r, rr: r });
    }
    return A.sort((a, b) => a.t - b.t);
  }
  function sVal(A, s) { let y = 0, z = 0; for (const [k, c] of coefAt(A, s)) { y += c * A[k].v[0]; z += c * A[k].v[1]; } return [y, z]; }

  // Korrigierter Rumpf: Bezug pr (prepare), Korrekturen ed = { out: {top, bot, w, yw: [{x, d, rl, rr}]},
  // fr: [{x, rl, rr, pts: [{s, dy, dz, r}]}], scale: {x, y, z} }. Längen in Rumpf-mm (nach Maßstab).
  function deformer(st, pr, ed) {
    ed = ed || {};
    const sc = ed.scale || {}, sx = +sc.x > 0 ? +sc.x : 1, sy = +sc.y > 0 ? +sc.y : 1, sz = +sc.z > 0 ? +sc.z : 1;
    const out = ed.out || {}, KN = {};
    for (const k of ['top', 'bot', 'w', 'yw']) KN[k] = knotsOf(out[k]);
    const K = pr.K;
    const ref = x => { const xb = x / sx; return { top: refAt(pr, pr.top, xb) * sy, bot: refAt(pr, pr.bot, xb) * sy, w: refAt(pr, pr.w, xb) * sz, yw: refAt(pr, pr.ywS, xb) * sy }; };
    const d = (line, x) => knotVal(KN[line], x);
    const box = x => { const r = ref(x), dT = d('top', x), dB = d('bot', x), dW = d('w', x), dY = d('yw', x); return { top: r.top + dT, bot: r.bot + dB, w: Math.max(0, r.w + dW), yw: r.yw + dY, r, dT, dB, dW, dY }; };
    // Spant-Korrekturen (Lage x aufsteigend), Verschiebungen normiert auf Höhe/Breite an ihrer Stelle
    const FR = (Array.isArray(ed.fr) ? ed.fr : []).map((f, i) => ({ i, t: +f.x, rl: Math.max(1e-3, +f.rl || 0), rr: Math.max(1e-3, +f.rr || 0), A: sKnots(f.pts) }))
      .filter(f => isFinite(f.t)).sort((a, b) => a.t - b.t);
    for (const f of FR) { const b = box(f.t); f.he = Math.max(1e-6, b.top - b.bot); f.we = Math.max(1e-6, b.w); }
    const base = x => { const r = sampledAt(st, pr, x / sx), R = new Float64Array(2 * K); for (let k = 0; k < K; k++) { R[2 * k] = r.R[2 * k] * sy; R[2 * k + 1] = r.R[2 * k + 1] * sz; } return { R, s: r.s }; };
    // Umriss-Korrektur auf einen Schnitt anwenden (Punktlage R, Umfangslage s), ohne Spant-Korrekturen
    const outline = (x, R) => {
      const b = box(x), r = b.r, tr = r.top, br = r.bot, h = tr - br, out2 = new Float64Array(R.length);
      const yw = h > 1e-9 ? clamp(r.yw, br + 0.02 * h, tr - 0.02 * h) : (tr + br) / 2;
      const szf = r.w > 0.05 ? Math.max(0, r.w + b.dW) / r.w : 1;
      const Dy = y => h <= 1e-9 ? (b.dT + b.dB) / 2 : y <= br ? b.dB : y >= tr ? b.dT : y < yw ? b.dB + (b.dY - b.dB) * S5((y - br) / (yw - br)) : b.dY + (b.dT - b.dY) * S5((y - yw) / (tr - yw));
      for (let k = 0; k < R.length; k += 2) { const y = R[k]; out2[k] = y + Dy(y); out2[k + 1] = R[k + 1] * szf; }
      return { R: out2, b };
    };
    // Spant-Korrekturen bei x: Koeffizienten je Spant (Überblendung längs X)
    const frAt = (x, R, s, b) => {
      const co = coefAt(FR, x); if (!co.length) return;
      const he = Math.max(0, b.top - b.bot), we = b.w;
      for (let k = 0; k < K; k++) {
        let ny = 0, nz = 0;
        for (const [i, c] of co) { const f = FR[i], v = sVal(f.A, s[k]); ny += c * v[0] / f.he; nz += c * v[1] / f.we; }
        R[2 * k] += ny * he; R[2 * k + 1] += nz * we;
      }
    };
    const ring = x => {
      const bs = base(x), o = outline(x, bs.R), R = o.R;
      frAt(x, R, bs.s, o.b);
      for (let k = 1; k < 2 * K; k += 2) if (R[k] < 0) R[k] = 0;
      R[1] = 0; R[2 * K - 1] = 0;
      return { R, s: bs.s, base: bs.R };
    };
    // nur Umriss-Korrektur (für das Ziehen eines Spant-Punkts: Lage ohne Spant-Korrektur)
    const ringOutline = x => { const bs = base(x), o = outline(x, bs.R); return { R: o.R, s: bs.s }; };
    return { K, sx, sy, sz, x0: pr.x0 * sx, x1: pr.x1 * sx, xs: Array.from(pr.xs, x => x * sx), ref, d, box, base, ring, ringOutline, FR, KN,
      frDisp: (f, s) => sVal(sKnots(f.pts), s) };
  }

  window.RproBase = { uStat, create, serialize, deserialize, exactAt, clipHalfY, facesIn, sliceY, sliceChains, halfFrom, union2, resample, prepare, sampledAt, deformer, coefAt, knotVal, sKnots, sVal, maxDist, lenOf, turnsOf, closeGaps, S5, QU };
})();
