/* rproAntrieb.js — Reiter „Rumpf": Antrieb und Akkus einpassen (Feature „rproAntrieb", benötigt „rumpfpro").
 *
 * Parametrische Einbauteile, NUR zur Kontrolle, ob alles in den Rumpf passt (der Rumpf selbst ändert sich nicht):
 *   - Brushless-Motor: Innenläufer (Zylinder) oder Außenläufer (Motorträger + drehende Glocke mit Freiraum), wahlweise
 *     mit Planetengetriebe davor (Getriebeantrieb wie im E-Segler), Welle, Spinner und Motorkabel (Abgang axial hinten oder
 *     seitlich/radial, Überstand einstellbar).
 *   - Motorspant: Lage als Abstand von der Rumpfspitze, Dicke, Kontur = Rumpfquerschnitt um die Wandstärke nach innen;
 *     Motorsturz/Seitenzug kippen Spant und Achse. Einbau hinter dem Spant (Segler: Getriebe/Motor im Rumpf, Spinner davor)
 *     oder vor dem Spant (Brandschott beim Motormodell: Motorträger, Motor außen, Kabel nach hinten durch den Spant).
 *   - Akkus und Einbauteile frei verschiebbar: LiPo (Quader mit gerundeten Kanten), Rundzellen (Stange/flach/Block),
 *     Quader (Regler, Empfänger …); Lage Vorderkante ab Rumpfspitze, Höhe/seitlich der Mitte, Neigung.
 * Passprüfung: jedes Teil ist ein Gitter; je Gitterpunkt Abstand zur Rumpfhaut (Querschnitt bodyHalf an dieser X-Lage,
 * gespiegelt) minus Wandstärke (minus Freiraum bei drehenden Teilen). Rot = stößt an / außerhalb, orange = enger als der
 * Mindestabstand. Zusätzlich Teile untereinander (Akku gegen Motor/Kabel/Spant, Akkus gegeneinander).
 *
 * Einhängepunkte in rumpfpro.js (dort alles geschützt über window.RproAntrieb): App.rproDrvHost() liefert den aktuellen
 * Rumpf (model, bodyHalf, meshFromGrid, draw, commit …); hier: Seitenleistengruppe, Umrisse in Seiten-/Draufsicht,
 * Schnitte (Spant-, Schnittansicht, freie Ebenen), Netze fürs 3D (Tag 8, mesh.col, mesh.cv = Status), Griffe zum Ziehen.
 * Daten: state.cfg.rproDrv (Projekt, Rückgängig über den Verlauf des Rumpf-Reiters).
 * Koordinaten wie rumpfpro: X Nase -> Heck, Y hoch, Z seitlich (in Flugrichtung rechts = −Z).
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

  // ---------- Vorlagen (Anhaltswerte aus Hersteller-/Händlerangaben, Stand 12/2026 — mit dem eigenen Teil nachmessen) ----------
  // Rundzellen: [Ø, Länge] nach Norm
  const CELLS = { AAA: [10.5, 44.5, 'AAA (Micro)'], AA: [14.5, 50.5, 'AA (Mignon)'], SUBC: [23, 43, 'Sub-C'], '18650': [18.4, 65.2, '18650 (Li-Ion)'], '21700': [21.2, 70.2, '21700 (Li-Ion)'] };
  const MOT_PRE = [
    ['b20', 'Innenläufer Ø 20 + Getriebe 4:1 (z. B. Hacker B20 L)', { type: 'in', gear: true, mount: 'back', D: 20, L: 36, Dg: 20, Lg: 20, ratio: 4, shaftD: 4, shaftL: 15, cab: { d: 2.2, len: 25 } }],
    ['kira', 'Innenläufer Ø 28 + Getriebe 5,2:1 (z. B. Kontronik Kira 480 + KPG25)', { type: 'in', gear: true, mount: 'back', D: 28, L: 49, Dg: 28, Lg: 30, ratio: 5.2, shaftD: 5, shaftL: 20, cab: { d: 3, len: 30 } }],
    ['b50', 'Innenläufer Ø 37 + Getriebe 6,7:1 (z. B. Hacker B50 S)', { type: 'in', gear: true, mount: 'back', D: 37, L: 52, Dg: 37, Lg: 32, ratio: 6.7, shaftD: 6, shaftL: 25, cab: { d: 3.5, len: 35 } }],
    ['a20g', 'Außenläufer Ø 28 + Getriebe 4,4:1 (z. B. Hacker A20 XL EVO)', { type: 'out', gear: true, mount: 'back', D: 28, L: 36, Dg: 26, Lg: 29, ratio: 4.4, shaftD: 4, shaftL: 15, rot: 1, cab: { d: 2.2, len: 25 } }],
    ['a30', 'Außenläufer Ø 37 direkt, Frontmontage (z. B. Hacker A30 XL LN)', { type: 'out', gear: false, mount: 'back', D: 37.2, L: 55, shaftD: 5, shaftL: 25, rot: 1, cab: { d: 3, len: 30 } }],
    ['front42', 'Außenläufer Ø 42 vor dem Brandschott (Motormodell)', { type: 'out', gear: false, mount: 'front', D: 42, L: 38, shaftD: 5, shaftL: 22, tM: 3, rot: 1, cab: { d: 3, len: 40 } }]
  ];
  const BAT_PRE = [
    ['l2s2200k', 'LiPo 2S 2200 mAh kurz', { kind: 'lipo', L: 75, W: 33, H: 19, r: 2 }],
    ['l3s1300', 'LiPo 3S 1300 mAh', { kind: 'lipo', L: 72, W: 35, H: 21, r: 2 }],
    ['l3s2200', 'LiPo 3S 2200 mAh', { kind: 'lipo', L: 106, W: 34, H: 25, r: 2 }],
    ['l3s2200k', 'LiPo 3S 2200 mAh kurz', { kind: 'lipo', L: 78, W: 34, H: 26, r: 2 }],
    ['l4s2200', 'LiPo 4S 2200 mAh', { kind: 'lipo', L: 106, W: 34, H: 33, r: 2 }],
    ['rx4aa', 'Empfängerakku 4 × AA als Stange', { kind: 'cells', cell: 'AA', n: 4, arr: 'stick' }],
    ['rx4aaf', 'Empfängerakku 4 × AA flach', { kind: 'cells', cell: 'AA', n: 4, arr: 'side' }],
    ['li2x18650', 'Li-Ion 2 × 18650 als Stange', { kind: 'cells', cell: '18650', n: 2, arr: 'stick' }],
    ['esc40', 'Regler (etwa 40 A)', { kind: 'box', L: 50, W: 26, H: 12, r: 1 }],
    ['rx', 'Empfänger', { kind: 'box', L: 40, W: 24, H: 12, r: 1 }]
  ];
  const MOT_DEF = { on: true, type: 'in', gear: true, mount: 'back', xS: 25, tS: 3, yAuto: true, y: 0, dz: 0, down: 0, right: 0,
    D: 28, L: 49, rot: 1, Dg: 28, Lg: 30, ratio: 5.2, shaftD: 5, shaftL: 20, tM: 3,
    cab: { n: 3, d: 3, len: 30, exit: 'axial', ang: 90, at: 5 },
    spin: { on: true, D: 0, L: 32, gap: 0.5 } };
  const BAT_DEF = { name: '', kind: 'lipo', L: 78, W: 34, H: 26, r: 2, x: 120, y: 0, z: 0, ang: 0, cell: 'AA', n: 4, arr: 'stick' };
  const TOP_DEF = { on: true, wall: 1.5, gap: 1, xray: true, mot: MOT_DEF, bat: [] };
  const COL = { spant: '#c9a46e', motor: '#b9c1cc', bell: '#a9b9cf', mount: '#7f8894', gear: '#8e98a6', shaft: '#dfe3e8', spin: '#eef0f2',
    cab: ['#d84a3a', '#6b7180', '#e2bf3a', '#3a8fd8', '#4caf50', '#b062c8'], lipo: '#4f86d9', cell: '#5fae62', box: '#a77bd0' };

  function deepFill(o, d) {
    for (const k in d) {
      const dv = d[k], isObj = dv && typeof dv === 'object' && !Array.isArray(dv);
      if (o[k] == null) o[k] = dv && typeof dv === 'object' ? JSON.parse(JSON.stringify(dv)) : dv;
      else if (isObj && typeof o[k] === 'object') deepFill(o[k], dv);
    }
    return o;
  }
  function cfg() {
    const st = App.state, c = st && st.cfg && st.cfg.rproDrv;
    if (!c || typeof c !== 'object') return null;
    deepFill(c, TOP_DEF); if (!Array.isArray(c.bat)) c.bat = [];
    c.bat.forEach(b => deepFill(b, BAT_DEF));
    return c;
  }

  // ---------- Vektoren / Rahmen ----------
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => { const L = Math.hypot(a[0], a[1], a[2]); return L > 1e-12 ? [a[0] / L, a[1] / L, a[2] / L] : [1, 0, 0]; };
  function frameOf(b) {
    b = unit(b);
    const ref = Math.abs(b[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], d = dot(ref, b);
    const e1 = unit([ref[0] - d * b[0], ref[1] - d * b[1], ref[2] - d * b[2]]);
    return { b, e1, e2: cross(b, e1) };
  }
  const at = (O, F, s, u, v) => [O[0] + F.b[0] * s + F.e1[0] * u + F.e2[0] * v, O[1] + F.b[1] * s + F.e1[1] * u + F.e2[1] * v, O[2] + F.b[2] * s + F.e1[2] * u + F.e2[2] * v];
  const loc = (p, O, F) => { const d = [p[0] - O[0], p[1] - O[1], p[2] - O[2]]; return [dot(d, F.b), dot(d, F.e1), dot(d, F.e2)]; };

  // ---------- Rumpfquerschnitte (Cache je Modell, 0,25-mm-Raster) ----------
  let secC = { m: null, map: new Map() };
  function sec(Hs, x) {
    const m = Hs.model; if (secC.m !== m || secC.map.size > 8000) secC = { m, map: new Map() };
    const k = Math.round(x * 4); if (secC.map.has(k)) return secC.map.get(k);
    let s = null;
    const xx = k / 4;
    if (xx >= m.x0 && xx <= m.x1) {
      try {
        const P = Hs.bodyHalf(xx);
        if (P && P.length >= 2) {
          const n = P.length, Y = [], Z = [];
          for (let i = 0; i < n; i++) { Y.push(P[i][0]); Z.push(Math.max(0, P[i][1])); }
          for (let i = n - 2; i >= 1; i--) { Y.push(P[i][0]); Z.push(-Math.max(0, P[i][1])); }
          let y0 = Infinity, y1 = -Infinity, zM = 0;
          for (let i = 0; i < Y.length; i++) { if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i]; if (Z[i] > zM) zM = Z[i]; }
          s = { y: Float64Array.from(Y), z: Float64Array.from(Z), y0, y1, zM, x: xx };
        }
      } catch (e) { s = null; }
    }
    secC.map.set(k, s); return s;
  }
  // Abstand zur Rumpfhaut im Querschnitt: + innen, − außen
  function sdist(S, y, z) {
    const Y = S.y, Z = S.z, n = Y.length; let inside = false, d2 = Infinity;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = Y[i], zi = Z[i], yj = Y[j], zj = Z[j];
      if ((zi > z) !== (zj > z) && y < (yj - yi) * (z - zi) / (zj - zi) + yi) inside = !inside;
      const dy = yj - yi, dz = zj - zi, L2 = dy * dy + dz * dz;
      let t = L2 > 0 ? ((y - yi) * dy + (z - zi) * dz) / L2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ey = yi + t * dy - y, ez = zi + t * dz - z, e = ey * ey + ez * ez; if (e < d2) d2 = e;
    }
    const d = Math.sqrt(d2); return inside ? d : -d;
  }
  // Innenkontur (Haut um die Wandstärke nach innen versetzt), geschlossen [[y, z], …] — null, wenn zu klein
  function innerLoop(S, wall) {
    if (!S || S.y1 - S.y0 < 2 * wall + 0.5 || S.zM < wall + 0.25) return null;
    const Y = S.y, Z = S.z, n = Y.length; let A = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; A += Y[i] * Z[j] - Y[j] * Z[i]; }
    const sg = A > 0 ? 1 : -1, out = [];
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n; let ty = Y[b] - Y[a], tz = Z[b] - Z[a]; const L = Math.hypot(ty, tz) || 1; ty /= L; tz /= L;
      out.push([Y[i] - sg * tz * wall, Z[i] + sg * ty * wall]);
    }
    return out;
  }

  // ---------- Teile ----------
  // Profil [[s, r], …] längs der Achse -> Rotationskörper (Gitter G[Umfang][Profil], geschlossen); Spalten ≤ dS mm
  function revPart(O, F, prof, o) {
    const N = (o && o.N) || 28, dS = (o && o.dS) || 4, cols = [];
    for (let i = 0; i < prof.length; i++) {
      if (i) {
        const p = prof[i - 1], q = prof[i], n = Math.max(1, Math.ceil(Math.abs(q[0] - p[0]) / dS));
        for (let k = 1; k < n; k++) cols.push([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]);
      }
      cols.push(prof[i]);
    }
    const G = [];
    for (let a = 0; a <= N; a++) { const th = 2 * Math.PI * (a % N) / N, c = Math.cos(th), sn = Math.sin(th); G.push(cols.map(q => at(O, F, q[0], q[1] * c, q[1] * sn))); }
    let s0 = Infinity, s1 = -Infinity, rM = 0; for (const q of prof) { s0 = Math.min(s0, q[0]); s1 = Math.max(s1, q[0]); rM = Math.max(rM, q[1]); }
    const p = Object.assign({ G, O, F, s0, s1, rM, shape: 'rev' }, o || {});
    p.inside = (pt, mg) => { const l = loc(pt, O, F); return l[0] >= s0 - mg && l[0] <= s1 + mg && Math.hypot(l[1], l[2]) <= rM + mg; };
    return p;
  }
  // Zylinderprofil s0 … s1 mit Fasen c0 (vorn) / c1 (hinten)
  function cylProf(s0, s1, r, c0, c1) {
    c0 = Math.min(c0, r * 0.45, (s1 - s0) * 0.45); c1 = Math.min(c1, r * 0.45, (s1 - s0) * 0.45);
    return [[s0, 0], [s0, r - c0], [s0 + c0, r], [s1 - c1, r], [s1, r - c1], [s1, 0]];
  }
  // Umfang eines gerundeten Rechtecks (u längs e1 = Höhe H, v längs e2 = Breite W), Kanten in Schritten ≤ ds
  function rrect(W, H, r, ds) {
    const a = H / 2 - r, b = W / 2 - r, out = [];
    const cs = [[a, b, 0], [-a, b, Math.PI / 2], [-a, -b, Math.PI], [a, -b, 1.5 * Math.PI]];
    for (let k = 0; k < 4; k++) {
      const [cu, cv, t0] = cs[k], nA = r > 0.05 ? 5 : 1;
      for (let i = 0; i < nA; i++) { const t = t0 + (Math.PI / 2) * (nA > 1 ? i / (nA - 1) : 0.5); out.push([cu + r * Math.cos(t), cv + r * Math.sin(t)]); }
      const [nu, nv, t1] = cs[(k + 1) % 4], p = out[out.length - 1], q = [nu + r * Math.cos(nA > 1 ? t1 : t1 + Math.PI / 4), nv + r * Math.sin(nA > 1 ? t1 : t1 + Math.PI / 4)];
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.ceil(L / ds));
      for (let i = 1; i < n; i++) out.push([p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n]);
    }
    return out;
  }
  function boxPart(O, F, L, W, H, r, o) {
    r = clamp(r, 0, Math.min(W, H) / 2 - 0.01);
    const ring = rrect(W, H, r, 3.5), n = Math.max(1, Math.ceil(L / 4)), ss = [];
    for (let k = 0; k <= n; k++) ss.push(L * k / n);
    const G = ring.map(q => ss.map(s => at(O, F, s, q[0], q[1]))); G.push(G[0]);
    const p = Object.assign({ G, O, F, shape: 'box', L, W, H }, o || {});
    p.inside = (pt, mg) => { const l = loc(pt, O, F); return l[0] >= -mg && l[0] <= L + mg && Math.abs(l[1]) <= H / 2 + mg && Math.abs(l[2]) <= W / 2 + mg; };
    return p;
  }

  // ---------- Motor + Spant ----------
  function motorParts(Hs, c, parts) {
    const m = Hs.model, M = c.mot, x0 = m.x0, wall = Math.max(0, fin(c.wall, 1.5));
    const xS = x0 + Math.max(0, fin(M.xS, 0)), tS = Math.max(0.3, fin(M.tS, 3)), back = M.mount !== 'front', out = M.type === 'out';
    const S = sec(Hs, clamp(xS, m.x0 + 0.01, m.x1 - 0.01));
    const yA = M.yAuto !== false && S ? (S.y0 + S.y1) / 2 : fin(M.y, 0), zA = fin(M.dz, 0);
    const dn = clamp(fin(M.down, 0), -20, 20) * RAD, rt = clamp(fin(M.right, 0), -20, 20) * RAD;
    const F = frameOf([Math.cos(dn) * Math.cos(rt), Math.sin(dn), Math.cos(dn) * Math.sin(rt)]);   // b = −Flugrichtung (Sturz: Achse vorn nach unten, Seitenzug: nach rechts = −Z)
    const O = [xS, yA, zA], info = { O, F, tS, back, xS, yA, zA, warn: [] };
    // Spant: Innenkontur am Spant, in die gekippte Ebene gelegt (s = 0 vorn, s = tS hinten)
    const IL = innerLoop(S, wall);
    if (IL) {
      const toX = (y, z, s) => xS + (s - (y - yA) * F.b[1] - (z - zA) * F.b[2]) / F.b[0];
      const G = IL.map(q => [[toX(q[0], q[1], 0), q[0], q[1]], [toX(q[0], q[1], tS), q[0], q[1]]]); G.push(G[0]);
      const sp = { G, unit: 'spant', label: T('Motorspant'), col: COL.spant, chk: 'none', grp: 'drv', shape: 'grid' };
      sp.inside = (pt, mg) => { const l = loc(pt, O, F); return l[0] <= tS + mg; };   // alles vor der Spant-Rückseite gehört dem Antrieb
      parts.push(sp);
      let hi0 = Infinity, hi1 = -Infinity, wi = 0; for (const q of IL) { hi0 = Math.min(hi0, q[0]); hi1 = Math.max(hi1, q[0]); wi = Math.max(wi, Math.abs(q[1])); }
      info.inner = [hi1 - hi0, 2 * wi];
    } else info.warn.push(T('Am Motorspant ist kein Rumpfquerschnitt (Lage außerhalb oder Rumpf dort zu dünn).'));
    if (S) info.outer = [S.y1 - S.y0, 2 * S.zM];
    const D = Math.max(1, fin(M.D, 28)), Lm = Math.max(1, fin(M.L, 40)), R = D / 2, gear = !!M.gear;
    const Dg = Math.max(1, fin(M.Dg, D)), Lg = Math.max(1, fin(M.Lg, 25)), Rg = Dg / 2, rot = out ? Math.max(0, fin(M.rot, 1)) : 0;
    const ch = r => Math.min(1.2, r * 0.12), lp = Math.min(Lm * 0.35, Math.max(3, Lm * 0.12));
    const P = (prof, o) => parts.push(revPart(O, F, prof, Object.assign({ grp: 'drv' }, o)));
    const motLabel = (out ? T('Außenläufer') : T('Innenläufer')) + ' Ø ' + r1(D) + ' × ' + r1(Lm), gearLabel = T('Getriebe') + ' ' + r1(fin(M.ratio, 0)) + ':1';
    let sF, sR, sMin, sMax;
    if (back) {
      let s = tS;
      if (gear) { P(cylProf(s, s + Lg, Rg, ch(Rg), 0.6), { unit: 'gear', label: gearLabel, col: COL.gear, chk: 'behind' }); s += Lg; }
      if (out) {
        P(cylProf(s, s + lp, R * 0.72, 0.5, 0.3), { unit: 'mot', label: motLabel, col: COL.mount, chk: 'behind' });
        P(cylProf(s + lp, s + Lm, R, 0.8, ch(R) * 1.5), { unit: 'mot', label: motLabel, col: COL.bell, chk: 'behind', rot });
      } else P(cylProf(s, s + Lm, R, ch(R), ch(R)), { unit: 'mot', label: motLabel, col: COL.motor, chk: 'behind' });
      sF = tS; sR = s + Lm;
    } else {
      const tM = Math.max(0, fin(M.tM, 3)); let s = -tM;
      if (tM > 0) P(cylProf(-tM, 0, Math.max(R, Rg) * 0.95, 0.3, 0.3), { unit: 'mount', label: T('Motorträger'), col: COL.mount, chk: 'none' });
      if (out) {
        P(cylProf(s - lp, s, R * 0.72, 0.3, 0.5), { unit: 'mot', label: motLabel, col: COL.mount, chk: 'none' });
        P(cylProf(s - Lm, s - lp, R, ch(R) * 1.5, 0.8), { unit: 'mot', label: motLabel, col: COL.bell, chk: 'none', rot });
      } else P(cylProf(s - Lm, s, R, ch(R), ch(R)), { unit: 'mot', label: motLabel, col: COL.motor, chk: 'none' });
      s -= Lm;
      if (gear) { P(cylProf(s - Lg, s, Rg, ch(Rg), 0.6), { unit: 'gear', label: gearLabel, col: COL.gear, chk: 'none' }); s -= Lg; }
      sF = s; sR = -tM;
    }
    sMin = sF; sMax = sR;
    // Welle
    const shD = Math.max(0.5, fin(M.shaftD, 5)), shL = Math.max(0, fin(M.shaftL, 15));
    if (shL > 0) { const a = (back ? 0 : sF) - shL, b = back ? tS : sF; P(cylProf(a, b, shD / 2, 0.3, 0), { unit: 'shaft', label: T('Welle'), col: COL.shaft, chk: 'none', N: 14 }); sMin = Math.min(sMin, a); }
    // Spinner: Rückseite um den Spalt vor dem Spant (Segler) bzw. vor der Motorstirn
    const sp = M.spin;
    if (sp.on) {
      const Dsp = fin(sp.D, 0) > 0 ? fin(sp.D, 0) : (S ? Math.min(S.y1 - S.y0, 2 * S.zM) : D + 4), Rs = Dsp / 2, Ls = Math.max(2, fin(sp.L, 30));
      const sb = (back ? 0 : sF) - Math.max(0, fin(sp.gap, 0.5)), prof = [];
      for (let i = 16; i >= 0; i--) { const u = i / 16, r = u < 0.12 ? Rs : Rs * Math.sqrt(Math.max(0, 1 - Math.pow((u - 0.12) / 0.88, 2))); prof.push([sb - u * Ls, r]); }
      prof.push([sb, 0]);
      P(prof, { unit: 'spin', label: T('Spinner') + ' Ø ' + r1(Dsp), col: COL.spin, chk: 'none', N: 32 });
      info.spD = Dsp; sMin = Math.min(sMin, sb - Ls);
      if (S && Dsp > Math.min(S.y1 - S.y0, 2 * S.zM) + 0.3) info.warn.push(T('Spinner ist größer als der Rumpf am Motorspant.'));
      if (back && fin(M.xS, 0) > 0.5) info.nose = fin(M.xS, 0);
    }
    if (!back && fin(M.xS, 0) > 0.5) info.nose = fin(M.xS, 0);   // Brandschott: Motor, Spinner und Kabel davor werden nicht geprüft
    // Motorkabel: axial hinten (Reihe quer) oder seitlich/radial (Reihe längs, Lage am Umfang)
    const cb = M.cab, n = clamp(Math.round(fin(cb.n, 3)), 0, 6), d = Math.max(0.5, fin(cb.d, 3)), len = Math.max(0, fin(cb.len, 30));
    if (n && len > 0) {
      if (cb.exit === 'radial') {
        const a = fin(cb.ang, 90) * RAD, dir = [0, 1, 2].map(k => Math.cos(a) * F.e1[k] - Math.sin(a) * F.e2[k]), Fc = frameOf(dir);
        const sc0 = clamp(sR - Math.max(0, fin(cb.at, 5)), Math.min(sF, sR), Math.max(sF, sR));   // ab dem hinteren (heckseitigen) Motorende
        const Rr = (back ? (gear && sc0 < tS + Lg ? Rg : R) : R);
        for (let i = 0; i < n; i++) {
          const s = sc0 + (i - (n - 1) / 2) * d * 1.15, base = at(O, F, s, 0, 0);
          parts.push(revPart(base, Fc, cylProf(Rr * 0.4, Rr + len, d / 2, 0.2, d * 0.25), { unit: 'cab', label: T('Motorkabel'), col: COL.cab[i % COL.cab.length], chk: 'behind', grp: 'drv', N: 10, dS: 3 }));
        }
        info.cabEnd = Rr + len;
      } else {
        for (let i = 0; i < n; i++) {
          const v = (i - (n - 1) / 2) * d * 1.12, base = at(O, F, 0, 0, v);
          parts.push(revPart(base, F, cylProf(sR - 2, sR + len, d / 2, 0, d * 0.25), { unit: 'cab', label: T('Motorkabel'), col: COL.cab[i % COL.cab.length], chk: 'behind', grp: 'drv', N: 10, dS: 4 }));
        }
        sMax = Math.max(sMax, sR + len);
      }
    }
    info.sMin = sMin; info.sMax = sMax; info.axis = [at(O, F, sMin - 6, 0, 0), at(O, F, sMax + 6, 0, 0)];
    return info;
  }

  // ---------- Akkus / Einbauteile ----------
  function batParts(Hs, B, i, parts) {
    const x0 = Hs.model.x0, a = clamp(fin(B.ang, 0), -60, 60) * RAD, F = frameOf([Math.cos(a), -Math.sin(a), 0]);
    const O = [x0 + fin(B.x, 0), fin(B.y, 0), fin(B.z, 0)], unitId = 'b' + i, label = (B.name && String(B.name).trim()) || T(B.kind === 'box' ? 'Bauteil' : 'Akku') + ' ' + (i + 1);
    let L, W, H;
    if (B.kind === 'cells') {
      const ce = CELLS[B.cell] || CELLS.AA, d = ce[0], l = ce[1], n = clamp(Math.round(fin(B.n, 4)), 1, 24), list = [];
      if (B.arr === 'side') { for (let k = 0; k < n; k++) list.push([0, (k - (n - 1) / 2) * d]); L = l; W = n * d; }
      else if (B.arr === 'block') { for (let k = 0; k < n; k++) list.push([Math.floor(k / 2) * l, n > 1 ? ((k % 2) - 0.5) * d : 0]); L = Math.ceil(n / 2) * l; W = n > 1 ? 2 * d : d; }
      else { for (let k = 0; k < n; k++) list.push([k * l, 0]); L = n * l; W = d; }
      H = d;
      for (const [s0, v] of list) parts.push(revPart(at(O, F, 0, 0, v), F, cylProf(s0, s0 + l, d / 2, 0.8, 0.8), { unit: unitId, label, col: COL.cell, chk: 'all', grp: unitId, N: 20 }));
    } else {
      L = Math.max(1, fin(B.L, 50)); W = Math.max(1, fin(B.W, 30)); H = Math.max(1, fin(B.H, 20));
      parts.push(boxPart(O, F, L, W, H, Math.max(0, fin(B.r, 0)), { unit: unitId, label, col: B.kind === 'box' ? COL.box : COL.lipo, chk: 'all', grp: unitId }));
    }
    return { O, F, L, W, H, label, cen: at(O, F, L / 2, 0, 0) };
  }

  // ---------- Prüfung ----------
  function evaluate(Hs, c, parts, mot) {
    const m = Hs.model, wall = Math.max(0, fin(c.wall, 1.5)), gap = Math.max(0, fin(c.gap, 1)), units = new Map();
    const U = p => { let u = units.get(p.unit); if (!u) units.set(p.unit, (u = { id: p.unit, label: p.label, min: Infinity, out: false, with: new Set(), chk: false, st: 'ext' })); return u; };
    for (const p of parts) {
      const u = U(p), K = p.G.length; p.CV = p.G.map(row => new Float32Array(row.length));
      if (p.chk === 'none') continue;
      u.chk = true;
      for (let a = 0; a < K; a++) {
        const row = p.G[a];
        if (a === K - 1 && (row === p.G[0] || K > 1)) { p.CV[a] = p.CV[0]; continue; }   // geschlossen: letzte Reihe = erste
        for (let b = 0; b < row.length; b++) {
          const q = row[b];
          if (p.chk === 'behind' && mot && loc(q, mot.O, mot.F)[0] < mot.tS - 0.01) continue;
          let cl;
          if (q[0] < m.x0 || q[0] > m.x1) { cl = -Infinity; u.out = true; }
          else { const S = sec(Hs, q[0]); if (S) cl = sdist(S, q[1], q[2]) - wall - (p.rot || 0); else { cl = -Infinity; u.out = true; } }
          if (cl < u.min) u.min = cl;
          u.n = (u.n || 0) + 1;
          p.CV[a][b] = cl < 0 ? 1 : cl < gap ? 0.5 : 0;
        }
      }
    }
    // Teile untereinander: Antrieb (Motor, Getriebe, Kabel, Spant) gegen Akkus, Akkus gegeneinander
    const bb = p => { if (p.bb) return p.bb; const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (const row of p.G) for (const q of row) for (let k = 0; k < 3; k++) { if (q[k] < mn[k]) mn[k] = q[k]; if (q[k] > mx[k]) mx[k] = q[k]; } return (p.bb = { mn, mx }); };
    const obst = parts.filter(q => q.inside && (q.chk !== 'none' || q.unit === 'spant'));
    for (const p of parts) {
      if (p.chk === 'none') continue;
      const pb = bb(p);
      for (const q of obst) {
        if (q.grp === p.grp || !q.inside) continue;
        if (q.unit !== 'spant') { const qb = bb(q); if ([0, 1, 2].some(k => pb.mx[k] < qb.mn[k] - 0.1 || pb.mn[k] > qb.mx[k] + 0.1)) continue; }
        const mg = -0.05 + (q.rot || 0) + (p.rot || 0);
        let hit = false;
        for (let a = 0; a < p.G.length; a++) for (let b = 0; b < p.G[a].length; b++) if (q.inside(p.G[a][b], mg)) { p.CV[a][b] = 1; hit = true; }
        if (hit) U(p).with.add(q.label);
      }
    }
    for (const u of units.values()) {
      if (!u.chk || (!u.n && !u.with.size)) { u.st = 'ext'; u.chk = false; continue; }   // nichts im Rumpf zu prüfen (z. B. Kabel vor dem Brandschott)
      u.st = u.min < 0 || u.out || u.with.size ? 'hit' : u.min < gap ? 'tight' : 'ok';
    }
    return units;
  }

  // ---------- Geometrie (Cache je Rumpfmodell + Einstellungen) ----------
  let cache = { m: null, key: '', g: null };
  function geo(Hs) {
    Hs = Hs || HOST(); const c = cfg();
    if (!Hs || !c || !c.on) return null;
    const m = Hs.model; if (!m || m.err || !(m.x1 > m.x0)) return null;
    const key = JSON.stringify(c); if (cache.m === m && cache.key === key) return cache.g;
    let g;
    try {
      const parts = [], bats = [];
      const mot = c.mot.on ? motorParts(Hs, c, parts) : null;
      c.bat.forEach((B, i) => bats.push(batParts(Hs, B, i, parts)));
      const units = evaluate(Hs, c, parts, mot);
      const meshes = [];
      for (const p of parts) {
        const ms = Hs.meshFromGrid(p.G, { closedU: true, tagAll: 8, cv: p.CV });
        ms.col = p.col; ms.drv = true; ms.unit = p.unit; const u = units.get(p.unit); ms.hit = !!(u && u.st === 'hit'); ms.st = u ? u.st : 'ext';
        meshes.push(ms);
      }
      g = { c, parts, bats, mot, units, meshes };
    } catch (e) { console.warn('Rumpf/Antrieb:', e); g = { c, parts: [], bats: [], mot: null, units: new Map(), meshes: [], err: e.message }; }
    cache = { m, key, g }; return g;
  }

  // ---------- Anlegen / automatisch setzen ----------
  function autoSpant(Hs, c) {
    const m = Hs.model, M = c.mot, wall = Math.max(0, fin(c.wall, 1.5)), need = Math.max(fin(M.D, 28), M.gear ? fin(M.Dg, 28) : 0) + 2 * Math.max(0.5, fin(c.gap, 1)), Lf = m.x1 - m.x0;
    for (let x = m.x0 + 1; x <= m.x0 + 0.35 * Lf; x += 0.5) { const S = sec(Hs, x); if (S && Math.min(S.y1 - S.y0, 2 * S.zM) - 2 * wall >= need) { M.xS = r1(x - m.x0); return true; } }
    M.xS = r1(0.05 * Lf); return false;
  }
  function centerBat(Hs, B) {
    const m = Hs.model, g = geo(Hs), i = cfgIdx(B), bb = g && g.bats[i]; if (!bb) return;
    const S = sec(Hs, clamp(bb.cen[0], m.x0 + 0.01, m.x1 - 0.01)); if (!S) return;
    B.y = r1((S.y0 + S.y1) / 2 + (B.y - bb.cen[1])); B.z = 0;
  }
  const cfgIdx = B => { const c = cfg(); return c ? c.bat.indexOf(B) : -1; };
  function addBat(Hs, pre, after) {
    const c = cfg(); if (!c || !Hs || !Hs.model) return;
    const B = deepFill(Object.assign({}, (BAT_PRE.find(p => p[0] === pre) || BAT_PRE[3])[2]), BAT_DEF);
    const m = Hs.model, g = geo(Hs);
    let x = 0.15 * (m.x1 - m.x0);
    if (after) x = after.x + fin(after.L, 50) + 10;
    else if (g && g.bats.length) { const last = g.bats[g.bats.length - 1]; x = last.cen[0] + last.L / 2 + 10 - m.x0; }
    else if (g && g.mot) { const e = at(g.mot.O, g.mot.F, g.mot.sMax, 0, 0); x = Math.max(0, e[0] - m.x0 + 10); }
    B.x = r1(x); c.bat.push(B);
    cache.key = ''; centerBat(Hs, B);
    return B;
  }
  function create(Hs) {
    const c = JSON.parse(JSON.stringify(TOP_DEF));
    App.state.cfg.rproDrv = c;
    Object.assign(c.mot, JSON.parse(JSON.stringify(MOT_PRE[1][2]))); c.mot.pre = MOT_PRE[1][0];
    deepFill(c.mot, MOT_DEF);
    if (Hs && Hs.model && !Hs.model.err) { autoSpant(Hs, c); cache.key = ''; addBat(Hs, 'l3s2200k'); }
    return c;
  }

  // ---------- Zeichnen 2D ----------
  function hexRGB(h) { const m = /^#([0-9a-f]{6})$/i.exec(h || ''); return m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)] : [150, 160, 180]; }
  const rgba = (c, a) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  const ST_COL = { hit: '#ff4d4d', tight: '#ffb020' };
  function hull(P) {
    if (P.length < 3) return P.slice();
    const p = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    lo.pop(); up.pop(); return lo.concat(up);
  }
  // Innenwand gestrichelt in Seiten-/Draufsicht (Cache je Modell + Wandstärke)
  let ilC = { m: null, w: null, v: null };
  function innerLines(Hs, wall) {
    const m = Hs.model; if (ilC.m === m && ilC.w === wall) return ilC.v;
    const top = [], bot = [], w = [], N = 240;
    for (let i = 0; i <= N; i++) {
      const x = m.x0 + (m.x1 - m.x0) * i / N, S = sec(Hs, x);
      if (!S || S.y1 - S.y0 < 2 * wall || S.zM < wall) { top.push(null); bot.push(null); w.push(null); continue; }
      top.push([x, S.y1 - wall]); bot.push([x, S.y0 + wall]); w.push([x, S.zM - wall]);
    }
    ilC = { m, w: wall, v: { top, bot, w } }; return ilC.v;
  }
  function draw2d(kind, ctx, P) {
    const Hs = HOST(), g = geo(Hs); if (!g || g.err || (kind !== 'side' && kind !== 'top')) return;
    const iv = kind === 'side' ? 1 : 2;
    ctx.save(); ctx.setLineDash([]);
    // Innenwand (Prüfmaß)
    const IL = innerLines(Hs, Math.max(0, fin(g.c.wall, 1.5)));
    const pl = pts => { ctx.beginPath(); let pen = false; for (const q of pts) { if (!q) { pen = false; continue; } const s = P(q[0], q[1]); if (pen) ctx.lineTo(s.x, s.y); else ctx.moveTo(s.x, s.y); pen = true; } ctx.stroke(); };
    ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
    if (kind === 'side') { pl(IL.top); pl(IL.bot); } else { pl(IL.w); pl(IL.w.map(q => q && [q[0], -q[1]])); }
    ctx.setLineDash([]);
    // Teile als Umriss (konvexe Hülle der Gitterpunkte)
    const ub = new Map();
    for (const p of g.parts) {
      const pts = []; for (const row of p.G) for (const q of row) { const s = P(q[0], q[iv]); pts.push([s.x, s.y]); }
      const h = hull(pts); if (h.length < 3) continue;
      const u = g.units.get(p.unit), st = u ? u.st : 'ext', c = hexRGB(p.col);
      ctx.beginPath(); h.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath();
      ctx.fillStyle = rgba(c, p.unit === 'spin' ? 0.22 : 0.4); ctx.fill();
      ctx.strokeStyle = ST_COL[st] || rgba(c, 0.95); ctx.lineWidth = ST_COL[st] ? 2 : 1.2; ctx.stroke();
      let b = ub.get(p.unit); if (!b) ub.set(p.unit, (b = { x0: Infinity, x1: -Infinity, y0: Infinity, label: u ? u.label : p.label, st }));
      for (const q of h) { b.x0 = Math.min(b.x0, q[0]); b.x1 = Math.max(b.x1, q[0]); b.y0 = Math.min(b.y0, q[1]); }
    }
    // Motorachse
    if (g.mot) {
      const a = P(g.mot.axis[0][0], g.mot.axis[0][iv]), b = P(g.mot.axis[1][0], g.mot.axis[1][iv]);
      ctx.strokeStyle = 'rgba(255,220,150,.75)'; ctx.lineWidth = 1; ctx.setLineDash([10, 3, 2, 3]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
    }
    // Berührpunkte
    ctx.fillStyle = '#ff3b3b'; let nd = 0;
    for (const p of g.parts) { if (!p.CV) continue; for (let a = 0; a < p.G.length && nd < 900; a++) for (let b = 0; b < p.G[a].length; b++) if (p.CV[a][b] >= 1) { const q = p.G[a][b], s = P(q[0], q[iv]); ctx.fillRect(s.x - 1.5, s.y - 1.5, 3, 3); nd++; } }
    // Beschriftung: über dem Teil; überlappende Schilder weichen nach oben aus (dann mit Hinweisstrich)
    ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const labs = [];
    for (const [id, b] of ub) {
      if (id === 'shaft' || id === 'mount' || id === 'cab' || !isFinite(b.x0)) continue;
      const u = g.units.get(id), txt = b.label + (u && u.chk && isFinite(u.min) ? ' · ' + (u.min >= 0 ? u.min.toFixed(1) + ' mm' : T('stößt an')) : u && u.chk && u.out ? ' · ' + T('außerhalb') : '');
      labs.push({ txt, st: b.st, x: (b.x0 + b.x1) / 2, y0: b.y0 - 5, w: ctx.measureText(txt).width });
    }
    labs.sort((a, b) => b.y0 - a.y0 || a.x - b.x);
    const placed = [];
    for (const L of labs) {
      let y = L.y0;
      for (let k = 0; k < 20 && placed.some(p => Math.abs(p.x - L.x) < (p.w + L.w) / 2 + 6 && Math.abs(p.y - y) < 13); k++) y -= 13;
      placed.push({ x: L.x, y, w: L.w });
      if (y < L.y0 - 1) { ctx.strokeStyle = 'rgba(230,236,245,.45)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(L.x, y + 2); ctx.lineTo(L.x, L.y0 + 4); ctx.stroke(); }
      ctx.fillStyle = 'rgba(15,18,22,.72)'; ctx.fillRect(L.x - L.w / 2 - 3, y - 10, L.w + 6, 13);
      ctx.fillStyle = ST_COL[L.st] || 'rgba(230,236,245,.95)'; ctx.fillText(L.txt, L.x, y);
    }
    ctx.restore();
  }
  // Schnitt der Teile mit einer Ebene { n, d, U, W } (2D-Koordinaten U/W -> Bild über P); x != null: Innenwand am Spantschnitt
  function slice(V, pl) {
    const n = pl.n, U = pl.U, W = pl.W, segs = [];
    for (let i = 0; i < V.length; i += 9) {
      const d = [0, 3, 6].map(o => n[0] * V[i + o] + n[1] * V[i + o + 1] + n[2] * V[i + o + 2] - pl.d), Q = [];
      for (let e = 0; e < 3; e++) {
        const a = e, b = (e + 1) % 3; if ((d[a] < 0) === (d[b] < 0)) continue;
        const t = d[a] / (d[a] - d[b]), ia = i + a * 3, ib = i + b * 3, x = V[ia] + (V[ib] - V[ia]) * t, y = V[ia + 1] + (V[ib + 1] - V[ia + 1]) * t, z = V[ia + 2] + (V[ib + 2] - V[ia + 2]) * t;
        Q.push([x * U[0] + y * U[1] + z * U[2], x * W[0] + y * W[1] + z * W[2]]);
      }
      if (Q.length === 2) segs.push(Q);
    }
    return segs;
  }
  function chain(segs) {
    const key = p => Math.round(p[0] * 500) + ',' + Math.round(p[1] * 500), adj = new Map();
    segs.forEach((sg, i) => { for (const e of [0, 1]) { const q = key(sg[e]); let l = adj.get(q); if (!l) adj.set(q, (l = [])); l.push(i); } });
    const used = new Uint8Array(segs.length), loops = [];
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue; used[i] = 1;
      const L = [segs[i][0], segs[i][1]]; let cur = key(segs[i][1]);
      for (;;) { const j = (adj.get(cur) || []).find(q => !used[q]); if (j == null) break; used[j] = 1; const sg = segs[j], nx = key(sg[0]) === cur ? sg[1] : sg[0]; L.push(nx); cur = key(nx); }
      loops.push(L);
    }
    return loops;
  }
  function drawSection(ctx, pl, P, x) {
    const Hs = HOST(), g = geo(Hs); if (!g || g.err) return;
    ctx.save(); ctx.setLineDash([]);
    if (x != null) {
      const L = innerLoop(sec(Hs, x), Math.max(0, fin(g.c.wall, 1.5)));
      if (L) { ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1; ctx.setLineDash([3, 4]); ctx.beginPath(); L.forEach((q, i) => { const s = P(q[1], q[0]); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); }); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]); }
    }
    for (const ms of g.meshes) {
      const segs = slice(ms.v, pl); if (!segs.length) continue;
      const c = hexRGB(ms.col);
      ctx.beginPath(); for (const L of chain(segs)) L.forEach((q, i) => { const s = P(q[0], q[1]); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); });
      ctx.fillStyle = rgba(c, ms.unit === 'spant' ? 0.3 : 0.5); ctx.fill('evenodd');
      ctx.strokeStyle = ST_COL[ms.st] || rgba(c, 1); ctx.lineWidth = ST_COL[ms.st] ? 2 : 1.3; ctx.stroke();
    }
    ctx.restore();
  }

  // ---------- Griffe ----------
  function handles(kind) {
    const Hs = HOST(), g = geo(Hs); if (!g || g.err || (kind !== 'side' && kind !== 'top')) return [];
    const iv = kind === 'side' ? 1 : 2, out = [];
    if (g.mot) out.push({ t: 'drv', k: 'sp', u: g.mot.O[0], v: g.mot.O[iv], col: '#e8b46a' });
    g.bats.forEach((b, i) => out.push({ t: 'drv', k: 'b' + i, u: b.cen[0], v: b.cen[iv], col: '#8fc0ff' }));
    return out;
  }
  // Griff ziehen: Spant längs X; Akku am Mittelpunkt (Seite: X/Y, Draufsicht: X/Z; Strg = nur längs)
  function apply(h, u, v, ctrl, kind) {
    const Hs = HOST(), c = cfg(); if (!Hs || !c || !Hs.model) return;
    const x0 = Hs.model.x0;
    if (h.k === 'sp') { c.mot.xS = r1(Math.max(0, u - x0)); return; }
    const i = +String(h.k).slice(1), B = c.bat[i], g = geo(Hs), bb = g && g.bats[i]; if (!B || !bb) return;
    const dx = bb.cen[0] - (x0 + fin(B.x, 0)), dy = bb.cen[1] - fin(B.y, 0), dz = bb.cen[2] - fin(B.z, 0);
    B.x = r1(u - dx - x0);
    if (!ctrl) { if (kind === 'side') B.y = r1(v - dy); else if (kind === 'top') B.z = r1(v - dz); }
  }

  // ---------- Text ----------
  function unitLine(u, gap) {
    if (!u.chk) return '';
    const icon = u.st === 'hit' ? '<span style="color:#ff6b6b">✖</span>' : u.st === 'tight' ? '<span style="color:#ffb020">⚠</span>' : '<span style="color:#7cdb8a">✔</span>';
    let t = icon + ' ' + u.label + ': ';
    if (u.out && !isFinite(u.min)) t += T('liegt außerhalb des Rumpfs');
    else if (!isFinite(u.min)) t += T('außerhalb des Rumpfs (Wand nicht geprüft)');
    else if (u.min < 0) t += T('stößt an die Wand') + ' (' + (-u.min).toFixed(1) + ' mm ' + T('zu groß') + ')' + (u.out ? ', ' + T('teils außerhalb des Rumpfs') : '');
    else t += u.min.toFixed(1) + ' mm ' + T('Luft zur Wand') + (u.st === 'tight' ? ' (' + T('unter') + ' ' + gap + ' mm)' : '');
    if (u.with.size) t += ' · ' + T('berührt') + ' ' + [...u.with].join(', ');
    return t;
  }
  function statusHtml() {
    const Hs = HOST(), g = geo(Hs); if (!g) return '';
    if (g.err) return '⚠ ' + g.err;
    const gap = fin(g.c.gap, 1), L = [], x0 = Hs.model.x0;
    for (const u of g.units.values()) { const s = unitLine(u, gap); if (s) L.push(s); }
    if (!L.length) L.push(T('Keine Teile zu prüfen.'));
    if (g.mot) {
      const mo = g.mot, end = at(mo.O, mo.F, mo.sMax, 0, 0);
      if (mo.outer) L.push(T('Rumpf am Motorspant') + ': ' + T('außen') + ' ' + mo.outer[0].toFixed(1) + ' × ' + mo.outer[1].toFixed(1) + (mo.inner ? ', ' + T('innen') + ' ' + mo.inner[0].toFixed(1) + ' × ' + mo.inner[1].toFixed(1) : '') + ' mm (' + T('Höhe × Breite') + ')');
      if (mo.spD) L.push(T('Spinner') + ' Ø ' + mo.spD.toFixed(1) + ' mm');
      L.push(T('Antrieb reicht bis') + ' ' + (end[0] - x0).toFixed(0) + ' mm ' + T('ab Rumpfspitze') + (mo.back ? ' (' + T('mit Kabeln') + ')' : ''));
      if (mo.nose) L.push(T('Die Rumpfnase reicht') + ' ' + mo.nose.toFixed(0) + ' mm ' + (mo.back ? T('vor den Motorspant — dort sitzt der Spinner (Nase beim Bau abtrennen).') : T('vor das Brandschott — Motor, Spinner und Kabel davor werden nicht gegen die Rumpfwand geprüft.')));
      for (const w of mo.warn) L.push('⚠ ' + w);
    }
    g.bats.forEach((b, i) => L.push(b.label + ': ' + r1(b.L) + ' × ' + r1(b.W) + ' × ' + r1(b.H) + ' mm · ' + T('Mitte bei') + ' ' + (b.cen[0] - x0).toFixed(0) + ' mm ' + T('ab Rumpfspitze')));
    return L.join('<br>');
  }
  // Kurzinfo für die 3D-Ansicht
  function info() {
    const g = geo(); if (!g || g.err) return '';
    const bad = [], tight = []; let mn = Infinity;
    for (const u of g.units.values()) { if (!u.chk) continue; if (u.st === 'hit') bad.push(u.label); else if (u.st === 'tight') tight.push(u.label); if (u.min < mn) mn = u.min; }
    if (bad.length) return '<span style="color:#ff7b7b">' + T('Antrieb/Akkus: stößt an') + ' — ' + bad.join(', ') + '</span>';
    if (tight.length) return '<span style="color:#ffc04a">' + T('Antrieb/Akkus: eng') + ' — ' + tight.join(', ') + '</span>';
    return isFinite(mn) ? T('Antrieb/Akkus passen') + ' (' + T('kleinster Abstand zur Wand') + ' ' + mn.toFixed(1) + ' mm)' : '';
  }

  // ---------- Seitenleiste ----------
  const ui = { body: null, live: [] };
  function rowEl(body, label) { const row = document.createElement('div'); row.className = 'row'; const l = document.createElement('label'); l.textContent = T(label); row.appendChild(l); body.appendChild(row); return row; }
  function chk(body, label, get, set, h) { if (h) App.hint(body, h); const row = rowEl(body, label), i = document.createElement('input'); i.type = 'checkbox'; i.checked = !!get(); i.onchange = () => set(i.checked); row.appendChild(i); return i; }
  function sel(body, label, opts, get, set, h) {
    if (h) App.hint(body, h);
    const row = rowEl(body, label), s = document.createElement('select');
    opts.forEach(o => { const e = document.createElement('option'); e.value = o[0]; e.textContent = T(o[1]); s.appendChild(e); });
    s.value = get(); s.onchange = () => set(s.value); row.appendChild(s); return s;
  }
  function nr(body, label, obj, key, opt) {
    opt = opt || {};
    const f = App.numRowEnter || App.numRow;
    return f(body, label, () => obj[key], v => {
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
    const g = App.grp('Antrieb & Akkus', false, 'rpro', { key: 'rproDrvGrp' });
    ui.body = g.body; fill(); return g.g;
  }
  function refreshSidebar() { if (ui.body && ui.body.isConnected) fill(); }
  function fill() {
    const body = ui.body; if (!body) return;
    body.innerHTML = ''; ui.live = [];
    const Hs = HOST(), c = cfg();
    chk(body, 'Antrieb und Akkus einblenden', () => !!(c && c.on), v => { if (v && !c) create(Hs); else if (c) c.on = v; changed(true); },
      'Brushless-Motor (Innen- oder Außenläufer, auch mit Getriebe), Spinner und Motorkabel am Motorspant, dazu frei verschiebbare Akkus, Regler und Empfänger — nur zum Prüfen, ob alles in den Rumpf passt. Der Rumpf selbst ändert sich nicht. Gezeigt in allen Ansichten (Seite, Draufsicht, Spant, Schnitt, 3D).');
    if (!c || !c.on) return;
    nr(body, 'Wandstärke Rumpf (mm)', c, 'wall', { step: 0.5, min: 0, hint: 'Prüfmaß: alle Teile müssen innerhalb der um diese Stärke nach innen versetzten Rumpfhaut liegen (Seiten-/Draufsicht und Schnitte: gestrichelte Linie).' });
    nr(body, 'Mindestabstand zur Wand (mm)', c, 'gap', { step: 0.5, min: 0, hint: 'Darunter wird ein Teil orange markiert (eng), bei Berührung rot.' });
    chk(body, 'Rumpf im 3D durchsichtig', () => c.xray !== false, v => { c.xray = v; changed(); });
    const st = document.createElement('div'); st.className = 'hint'; st.style.cssText = 'white-space:normal;line-height:1.5;opacity:1'; body.appendChild(st);
    const upd = () => { st.innerHTML = statusHtml(); }; upd(); ui.live.push(upd);
    const vb = bar(body);
    btn(vb, 'Seitenansicht', () => Hs && Hs.view('side')); btn(vb, 'Draufsicht', () => Hs && Hs.view('top')); btn(vb, '3D', () => Hs && Hs.view('3d'));

    // --- Motor ---
    App.subhead(body, 'Motor am Motorspant');
    const M = c.mot;
    chk(body, 'Motor einbauen', () => !!M.on, v => { M.on = v; changed(true); });
    if (M.on) {
      sel(body, 'Vorlage', [['', '— Vorlage wählen —']].concat(MOT_PRE.map(p => [p[0], p[1]])), () => '', v => {
        const p = MOT_PRE.find(q => q[0] === v); if (!p) return;
        const keep = { xS: M.xS, tS: M.tS, yAuto: M.yAuto, y: M.y, dz: M.dz, down: M.down, right: M.right, spin: M.spin, cab: Object.assign({}, M.cab) };
        Object.assign(M, JSON.parse(JSON.stringify(p[2])), { xS: keep.xS, tS: keep.tS, yAuto: keep.yAuto, y: keep.y, dz: keep.dz, down: keep.down, right: keep.right, spin: keep.spin });
        M.cab = Object.assign(keep.cab, p[2].cab || {}); if (!p[2].gear) M.gear = false; M.pre = v; deepFill(M, MOT_DEF); changed(true);
      }, 'Anhaltswerte aus Hersteller- und Händlerangaben — Maße mit dem eigenen Motor nachmessen. Lage, Sturz/Seitenzug und Spinner bleiben erhalten.');
      sel(body, 'Motorbauart', [['in', 'Innenläufer'], ['out', 'Außenläufer (drehende Glocke)']], () => M.type, v => { M.type = v; changed(true); });
      chk(body, 'mit Planetengetriebe (Getriebeantrieb)', () => !!M.gear, v => { M.gear = v; changed(true); });
      sel(body, 'Einbau', [['back', 'hinter dem Motorspant (im Rumpf, Segler)'], ['front', 'vor dem Motorspant (Brandschott, Motormodell)']], () => M.mount, v => { M.mount = v; changed(true); });
      nr(body, 'Motorspant: Abstand von der Rumpfspitze (mm)', M, 'xS', { step: 1, min: 0, hint: 'Vorderseite des Motorspants. In Seiten- und Draufsicht am Griff auf der Motorachse verschiebbar.' });
      btn(bar(body), 'Spant an die Stelle, wo Motor/Getriebe gerade hineinpassen', () => { if (Hs && Hs.model) { autoSpant(Hs, c); changed(true); } });
      nr(body, 'Spantdicke (mm)', M, 'tS', { step: 0.5, min: 0.3 });
      chk(body, 'Achse in der Mitte des Rumpfquerschnitts', () => M.yAuto !== false, v => { M.yAuto = v; if (!v) { const g = geo(Hs); if (g && g.mot) M.y = r1(g.mot.yA); } changed(true); });
      if (M.yAuto === false) nr(body, 'Achshöhe Y (mm)', M, 'y', { step: 0.5 });
      nr(body, 'Achse seitlich versetzt Z (mm)', M, 'dz', { step: 0.5 });
      nr(body, 'Motorsturz (°, + = Achse vorn nach unten)', M, 'down', { step: 0.5, min: -20, max: 20 });
      nr(body, 'Seitenzug (°, + = nach rechts)', M, 'right', { step: 0.5, min: -20, max: 20 });
      App.subhead(body, M.type === 'out' ? 'Außenläufer' : 'Innenläufer');
      nr(body, 'Motor-Ø (mm)', M, 'D', { step: 0.5, min: 1 });
      nr(body, 'Motorlänge ohne Welle (mm)', M, 'L', { step: 0.5, min: 1 });
      if (M.type === 'out') nr(body, 'Freiraum um die Glocke (mm)', M, 'rot', { step: 0.5, min: 0, hint: 'Die Glocke dreht sich: zusätzlicher Abstand zu Rumpfwand und Teilen.' });
      if (M.mount === 'front') nr(body, 'Motorträger (Kreuz) Dicke (mm)', M, 'tM', { step: 0.5, min: 0 });
      if (M.gear) {
        App.subhead(body, 'Getriebe');
        nr(body, 'Getriebe-Ø (mm)', M, 'Dg', { step: 0.5, min: 1 });
        nr(body, 'Getriebelänge (mm)', M, 'Lg', { step: 0.5, min: 1 });
        nr(body, 'Untersetzung (… : 1)', M, 'ratio', { step: 0.1, min: 1 });
      }
      App.subhead(body, 'Welle und Spinner');
      nr(body, 'Wellen-Ø (mm)', M, 'shaftD', { step: 0.5, min: 0.5 });
      nr(body, M.mount === 'front' ? 'Welle steht vor der Motorstirn vor (mm)' : 'Welle steht vor dem Spant vor (mm)', M, 'shaftL', { step: 1, min: 0 });
      const sp = M.spin;
      chk(body, 'Spinner zeigen', () => !!sp.on, v => { sp.on = v; changed(true); });
      if (sp.on) {
        nr(body, 'Spinner-Ø (mm, 0 = Rumpf am Spant)', sp, 'D', { step: 0.5, min: 0 });
        nr(body, 'Spinnerlänge (mm)', sp, 'L', { step: 1, min: 2 });
        nr(body, 'Spalt Spinner–Spant (mm)', sp, 'gap', { step: 0.1, min: 0 });
      }
      App.subhead(body, 'Motorkabel');
      const cb = M.cab;
      nr(body, 'Anzahl Kabel', cb, 'n', { int: true, min: 0, max: 6 });
      nr(body, 'Kabel-Ø mit Isolierung (mm)', cb, 'd', { step: 0.1, min: 0.5 });
      sel(body, 'Kabelabgang', [['axial', 'hinten, in Achsrichtung'], ['radial', 'seitlich (radial)']], () => cb.exit, v => { cb.exit = v; changed(true); });
      nr(body, cb.exit === 'radial' ? 'Kabel steht seitlich über den Motor hinaus (mm)' : 'Kabel steht hinten aus dem Motor heraus (mm)', cb, 'len', { step: 1, min: 0, hint: 'Gerader, steifer Teil bis zur ersten Biegung (Lötstelle, Schrumpfschlauch, Stecker) — braucht Platz im Rumpf.' });
      if (cb.exit === 'radial') {
        nr(body, 'Lage am Umfang (°, 0 = oben, 90 = rechts, 180 = unten)', cb, 'ang', { step: 15 });
        nr(body, 'Abstand vom hinteren Motorende (mm)', cb, 'at', { step: 1, min: 0, hint: 'Gemessen vom heckseitigen Motorende. Außenläufer mit Frontmontage im Segler: die Kabel kommen oft vorn am Motorträger heraus (Wert ≈ Motorlänge).' });
      }
    }

    // --- Akkus und Einbauteile ---
    App.subhead(body, 'Akkus und Einbauteile');
    App.hint(body, 'Frei verschiebbar: in Seiten- und Draufsicht den blauen Griff (Mitte des Teils) ziehen, Strg = nur längs. Lage = Vorderkante ab Rumpfspitze, Mitte in Höhe und seitlich.');
    c.bat.forEach((B, i) => {
      const card = document.createElement('div'); card.style.cssText = 'border:1px solid var(--line,#445);border-radius:6px;padding:4px 6px;margin:4px 0;display:grid;gap:2px'; body.appendChild(card);
      const hd = document.createElement('div'); hd.style.cssText = 'display:flex;gap:4px;align-items:center'; card.appendChild(hd);
      const nm = document.createElement('input'); nm.type = 'text'; nm.value = B.name || ''; nm.placeholder = T(B.kind === 'box' ? 'Bauteil' : 'Akku') + ' ' + (i + 1); nm.style.cssText = 'flex:1;min-width:0';
      nm.oninput = () => { B.name = nm.value; changed(); }; hd.appendChild(nm);
      btn(hd, '⧉', () => { const o = JSON.parse(JSON.stringify(B)); o.name = ''; c.bat.splice(i + 1, 0, o); o.x = r1(fin(B.x, 0) + (B.kind === 'cells' ? 30 : fin(B.L, 50)) + 5); changed(true); }, 'Kopie dahinter anlegen');
      btn(hd, '✕', () => { c.bat.splice(i, 1); changed(true); }, 'Entfernen');
      sel(card, 'Vorlage', [['', '— Vorlage wählen —']].concat(BAT_PRE.map(p => [p[0], p[1]])), () => '', v => { const p = BAT_PRE.find(q => q[0] === v); if (!p) return; Object.assign(B, JSON.parse(JSON.stringify(p[2]))); changed(true); });
      sel(card, 'Art', [['lipo', 'LiPo (Quader, Kanten gerundet)'], ['cells', 'Rundzellen (NiMH, Li-Ion)'], ['box', 'Quader (Regler, Empfänger …)']], () => B.kind, v => { B.kind = v; changed(true); });
      if (B.kind === 'cells') {
        sel(card, 'Zelle', Object.keys(CELLS).map(k => [k, CELLS[k][2] + ' (Ø ' + CELLS[k][0] + ' × ' + CELLS[k][1] + ')']), () => B.cell, v => { B.cell = v; changed(); });
        nr(card, 'Anzahl Zellen', B, 'n', { int: true, min: 1, max: 24 });
        sel(card, 'Anordnung', [['stick', 'Stange (hintereinander)'], ['side', 'flach (nebeneinander)'], ['block', 'Block (2 nebeneinander)']], () => B.arr, v => { B.arr = v; changed(); });
      } else {
        nr(card, 'Länge (mm)', B, 'L', { step: 1, min: 1 });
        nr(card, 'Breite (mm)', B, 'W', { step: 1, min: 1 });
        nr(card, 'Höhe (mm)', B, 'H', { step: 1, min: 1 });
        nr(card, 'Kantenradius (mm)', B, 'r', { step: 0.5, min: 0 });
      }
      nr(card, 'Vorderkante ab Rumpfspitze (mm)', B, 'x', { step: 5 });
      nr(card, 'Mitte Höhe Y (mm)', B, 'y', { step: 1 });
      nr(card, 'Mitte seitlich Z (mm)', B, 'z', { step: 1 });
      nr(card, 'Neigung (°, + = vorne hoch)', B, 'ang', { step: 1, min: -60, max: 60 });
      const b2 = bar(card);
      btn(b2, 'mittig in den Rumpf', () => { if (Hs) { centerBat(Hs, B); changed(true); } }, 'Höhe auf die Mitte des Rumpfquerschnitts an der Mitte des Teils, seitlich auf 0.');
      btn(b2, 'Schnitt hier', () => { const g = geo(Hs), bb = g && g.bats[i]; if (bb && Hs) Hs.cutAt(bb.cen[0]); }, 'Schnittansicht quer durch die Mitte des Teils.');
    });
    const ab = bar(body);
    btn(ab, '+ LiPo', () => { addBat(Hs, 'l3s2200k'); changed(true); });
    btn(ab, '+ Rundzellen', () => { addBat(Hs, 'rx4aa'); changed(true); });
    btn(ab, '+ Regler', () => { const B = addBat(Hs, 'esc40'); if (B) B.name = T('Motorregler'); changed(true); });
    btn(ab, '+ Empfänger', () => { const B = addBat(Hs, 'rx'); if (B) B.name = T('Empfänger'); changed(true); });
    if (M.on) btn(ab, 'Schnitt am Motorspant', () => { const g = geo(Hs); if (g && g.mot && Hs) Hs.cutAt(g.mot.xS + fin(M.tS, 3) + 0.5); });
  }

  // Rumpf maßstäblich skaliert (Reiter „Rumpf“, scaleUniform): Lagen wandern mit, Kaufteile (Motor, Getriebe, Akkus, Kabel)
  // und Spantdicke behalten ihre Maße.
  function scaleBy(f) {
    const c = cfg(); if (!c || !(f > 0)) return false;
    const s = v => r1(fin(v, 0) * f), M = c.mot;
    M.xS = s(M.xS); M.y = s(M.y); M.dz = s(M.dz);
    for (const B of c.bat) { B.x = s(B.x); B.y = s(B.y); B.z = s(B.z); }
    return true;
  }

  window.RproAntrieb = { geo, cfg, handles, apply, draw2d, drawSection, sidebar, refreshSidebar, info, scaleBy, on: () => { const c = cfg(); return !!(c && c.on); },
    _test: { sec, sdist, innerLoop, hull, rrect, autoSpant, statusHtml, MOT_PRE, BAT_PRE, CELLS } };
})();
