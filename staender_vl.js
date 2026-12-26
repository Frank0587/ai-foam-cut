/* staender_vl.js — Zusatz zum Reiter „Tragflächenständer“ (Feature „staender“): Stützen zum Ausrichten eines V-Leitwerks.
 *
 *   Beim Einkleben müssen beide Leitwerkshälften unter dem richtigen V-Winkel und mit der richtigen EWD zur Tragfläche
 *   liegen. Je Stelle eine senkrechte Platte links und rechts: Die Oberkante ist der echte Schnitt der (um den V-Winkel
 *   geneigten) Leitwerksunterseite mit der Plattenebene, beide Plattenseiten für sich gerechnet → die Auflage steht schräg
 *   und legt den V-Winkel fest, ihr Profil den Anstellwinkel. Eine gemeinsame Grundplatte hält links und rechts auf Abstand.
 *   Lage: wie staender.js (X nach hinten, Y über dem Tisch, Z quer). Leitwerk örtlich (dx nach hinten, h senkrecht zur
 *   Hälfte, t längs der Spannweite ab Rumpfmitte) → V-Winkel → Neigung gegen den Tisch → Lage der Nase in der Rumpfmitte.
 *   Bezug: Anstellwinkel und Höhe der Tragfläche auf dem Tisch (Staender.tableRef) minus EWD; Lage zum Tragflächenanschluss.
 *   Plattenform, Haken, Trapez, Anschlag, Fuß und Löcher gelten wie bei den Tragflächenstützen (Staender.kit.standGeo).
 *   Daten: state.cfg.vtStand (projektweit, nicht je Tragfläche).
 */
(function () {
  'use strict';
  const App = (window.App = window.App || {});
  const T = s => (window.I18N ? window.I18N.t(s) : s);
  const KEY = 'vtStand', RAD = Math.PI / 180;
  const num = (v, d) => { if (v == null || v === '') return d; v = +v; return isFinite(v) ? v : d; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmt = v => String(Math.round(v * 10) / 10).replace('.', ',');
  const fmt2 = v => String(Math.round(v * 100) / 100).replace('.', ',');
  const DEF = {
    on: false, src: 'naca',     // 'naca' | 'fus' (aus „Rumpf“ übernommenes Profil) | 'w<Nr>' Tragfläche des Projekts
    cr: 140, ct: 95, b: 330, sw: 25, thk: 9, t0: 20,
    dih: 35, ewd: 1.5, meas: 'side',   // EWD gemessen: 'side' Seitenansicht | 'panel' senkrecht zur Leitwerkshälfte (wie „Rumpf“)
    hMode: 'rel', dx: 800, dy: 20, iW: 0, hAbs: 90,
    st: [{ z: 70 }, { z: 200 }], base: true, bM: 12, win: true, split: false, splitClr: 0.1, prof: null
  };
  const ST = () => App.state;
  function C() {
    const cfg = ST().cfg; let c = cfg[KEY]; if (!c || typeof c !== 'object') c = cfg[KEY] = {};
    // zwei Stützen je Seite sind die Vorgabe; Altstände mit einer bekommen einmalig eine zweite weiter außen
    if (!c.st2) { if (Array.isArray(c.st) && c.st.length === 1) c.st.push({ z: num(c.st[0] && c.st[0].z, 70) + 80 }); c.st2 = true; }
    for (const k in DEF) if (!(k in c)) c[k] = DEF[k] && typeof DEF[k] === 'object' ? JSON.parse(JSON.stringify(DEF[k])) : DEF[k];
    if (!Array.isArray(c.st)) c.st = [{ z: 70 }, { z: 200 }];
    return c;
  }
  const on = () => { const c = ST().cfg[KEY]; return !!(c && c.on); };
  const kit = () => window.Staender.kit;
  function params(c) {
    const p = { src: String(c.src || 'naca'), meas: c.meas === 'panel' ? 'panel' : 'side', hMode: c.hMode === 'abs' ? 'abs' : 'rel', base: c.base !== false, split: !!c.split, win: c.win !== false, prof: c.prof };
    const L = { cr: [10, 3000], ct: [5, 3000], b: [20, 6000], sw: [-2000, 3000], thk: [2, 30], t0: [0, 1000], dih: [-60, 60], ewd: [-15, 15], dx: [-10000, 10000], dy: [-3000, 3000], iW: [-15, 15], hAbs: [0, 3000], bM: [4, 200], splitClr: [0, 1] };
    for (const k in L) p[k] = clamp(num(c[k], DEF[k]), L[k][0], L[k][1]);
    p.st = c.st.map(s => ({ z: Math.max(0, num(s && s.z, 120)) }));
    return p;
  }

  // ---- Profil: obere/untere Kurve über N Kosinus-Stützstellen (gleiche Punktzahl in allen Schnitten) -----------------
  const N = 70, US = Array.from({ length: N + 1 }, (_, i) => (1 - Math.cos(Math.PI * i / N)) / 2);
  // Ergebnis { x0, y0, c, up[], lo[] } absolut im Tragflächensystem
  function fromPoly(P) {
    let a = P[0], b = P[0]; P.forEach(q => { if (q[0] < a[0]) a = q; if (q[0] > b[0]) b = q; });
    const ch = b[0] - a[0], K = kit(), up = [], lo = [];
    US.forEach((u, i) => { const v = i === 0 ? [a[1], a[1]] : K.vcut(P, i === N ? b[0] - 1e-6 * ch : a[0] + u * ch) || [b[1], b[1]]; lo.push(v[0]); up.push(v[1]); });
    return { x: a[0], y: a[1], c: ch, up, lo };
  }
  function naca(t) { return { hu: US.map(u => 5 * t * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1036 * u * u * u * u)) }; }
  const loop = (x0, c, up, lo) => US.map((u, i) => [x0 + u * c, up[i]]).concat(US.map((u, i) => [x0 + u * c, lo[i]]).reverse());
  // Schnitte des Leitwerks: [{ t (längs der Hälfte ab Rumpfmitte), P: [[dx, h], …] geschlossen (oben Nase→Endleiste, unten zurück) }]
  function sections(p) {
    if (/^w\d+$/.test(p.src)) {
      const i = +p.src.slice(1), nW = App.wingList ? App.wingList().length : 0;
      if (i >= nW) return { err: T('Die gewählte Tragfläche gibt es im Projekt nicht mehr.') };
      const run = () => {
        const G = kit().geo(); if (!G) return null;
        const S = []; let x0 = null;
        G.segs.forEach(s => [0, 1].forEach(e => {
          const q = fromPoly(kit().profSeg(s, e)); if (x0 == null) x0 = q.x;
          S.push({ t: p.t0 + (e ? s.z1 : s.z0), P: loop(q.x - x0, q.c, q.up.map(y => y - q.y), q.lo.map(y => y - q.y)), c: q.c });   // V-Form des Designs zählt nicht, der V-Winkel gilt
        }));
        return S;
      };
      let S = null; try { S = i === (ST().activeWing || 0) || !App.withWing ? run() : App.withWing(i, run); } catch (e) { console.error('V-Leitwerk-Stützen', e); }
      return S && S.length ? { S } : { err: T('Die gewählte Tragfläche hat keine Geometrie.') };
    }
    let U, Lo;
    if (p.src === 'fus' && p.prof && Array.isArray(p.prof.up) && p.prof.up.length === N + 1) { U = p.prof.up; Lo = p.prof.lo; }
    else { const n = naca(p.thk / 100); U = n.hu; Lo = U.map(v => -v); }
    const mk = (t, x0, c) => ({ t, c, P: loop(x0, c, U.map(v => v * c), Lo.map(v => v * c)) });
    return { S: [mk(p.t0, 0, p.cr), mk(p.t0 + p.b, p.sw, p.ct)] };
  }

  // ---- Lage auf dem Tisch -------------------------------------------------------------------------------------------
  function frame(p, ref) {
    const A = ref.alpha - p.ewd, th = ref.alpha - p.iW, iH = p.iW - p.ewd;   // Sehne gegen Tisch, Rumpfachse gegen Tisch, Leitwerk gegen Rumpf
    const G = p.dih * RAD, sG = Math.sin(G), cG = Math.cos(G), rot = a => { const c = Math.cos(a * RAD), s = Math.sin(a * RAD); return (x, y) => [x * c + y * s, -x * s + y * c]; };
    const Rp = rot(p.meas === 'panel' ? iH : 0), Rz = rot(p.meas === 'panel' ? th : A), Rt = rot(th), N0 = Rt(p.dx, p.dy);
    const X0 = p.hMode === 'rel' ? ref.x + N0[0] : 0, Y0 = p.hMode === 'rel' ? ref.h + N0[1] : p.hAbs;
    const W = (dx, h, t) => { const a = Rp(dx, h), q = Rz(a[0], t * sG + a[1] * cG); return [X0 + q[0], Y0 + q[1], t * cG - a[1] * sG]; };
    return { W, X0, Y0, A, th, iH, G };
  }
  // Schnitt mit der senkrechten Ebene Z = z: je Profilpunkt entlang seiner Mantellinie (Z wächst linear mit t)
  function cutAt(R, z) {
    const n = R[0].length, o = [];
    for (let i = 0; i < n; i++) {
      let k = 0; while (k + 2 < R.length && R[k + 1][i][2] < z) k++;
      const a = R[k][i], b = R[k + 1][i], d = b[2] - a[2], u = d > 1e-9 ? clamp((z - a[2]) / d, 0, 1) : 0;
      o.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
    }
    return o;
  }

  // „Alles aus dem Rumpf“ (F = Staender.link): V-Leitwerk- bzw. Höhenleitwerksanschluss, Lage gegenüber der Rumpfachse.
  // Rechnung wie „Rumpf“: Einstellwinkel iH um die Nase, beim V-Leitwerk senkrecht zur Hälfte.
  function linked(p, F) {
    const v = F.vt, h = F.hl, q = Object.assign({}, p, { hMode: 'rel', meas: 'panel', iW: 0 }), g = v || h; if (!g) return null;
    const iH = Math.atan(g.tanA) / RAD; q.ewd = -iH; q.ewdShow = F.w ? F.iW - iH : null; q.kind = F.tail; q.dx = g.xLE - F.xr;
    if (v) { q.dy = v.yLE - F.yr; q.dih = v.G / RAD; q.t0 = v.tE; if (!/^w\d+$/.test(p.src)) { q.src = 'fus'; q.cr = v.chord; q.prof = profOf(v.pf); } return { p: q, sec: sections(q), chord: v.chord }; }
    q.dy = h.y - F.yr; q.dih = 0; let S;
    if (h.wp) { const r0 = h.wp.sec[0], fl = h.wp.flip; S = h.wp.sec.map((s, k) => { const o = fromPoly(s.pts.map(a => [a.x, (a.y + s.yRise) * fl])); return { t: h.pl[k].z, c: o.c, P: loop(o.x - r0.le, o.c, o.up.map(y => y - r0.yN), o.lo.map(y => y - r0.yN)) }; }); }
    else { const f = profOf(h.pf); S = h.pl.map(s => ({ t: s.z, c: s.c, P: loop(s.le - h.xLE, s.c, f.up.map(y => y * s.c), f.lo.map(y => y * s.c)) })); }
    return { p: q, sec: { S } };
  }
  const profOf = pf => ({ up: US.map(u => pf.up(u)), lo: US.map(u => pf.lo(u)) });
  function build(M) {
    const c = C(), F0 = M.p.F && M.p.F.linked ? M.p.F : null, warn = []; let p = params(c), ref = window.Staender.tableRef(M), sec = null;
    if (F0) {
      const q = linked(p, F0); if (!q) return { ok: false, p, stands: [], warn: [T('Im Reiter „Rumpf“ ist kein V- oder Höhenleitwerk eingeschaltet.')] };
      p = q.p; sec = q.sec; ref = { alpha: F0.tilt, x: 0, h: F0.H };
      if (q.chord && !sec.err && Math.abs(sec.S[0].c - q.chord) > 1) warn.push(T('Wurzeltiefe verschieden') + ': ' + T('Leitwerk') + ' ' + fmt(sec.S[0].c) + ' mm, ' + T('Anschluss am Rumpf') + ' ' + fmt(q.chord) + ' mm.');
    } else sec = sections(p);
    if (sec.err) return { ok: false, p, stands: [], warn: [sec.err] };
    const S = sec.S.filter((s, i, A) => !i || s.t - A[i - 1].t > 1e-6 || i === A.length - 1), F = frame(p, ref);
    const R = sec.S.map(s => s.P.map(q => F.W(q[0], q[1], s.t)));
    // doppelte Schnitte an Segmentstößen: der äußere gilt (Sprung zwischen zwei Profilen bleibt in cutAt erhalten)
    const RR = R.filter((r, i) => i === 0 || i === R.length - 1 || sec.S[i].t - sec.S[i - 1].t > 1e-9 || sec.S[i + 1].t - sec.S[i].t > 1e-9);
    const zR = Math.max(...R[0].map(q => q[2])), zT = Math.min(...R[R.length - 1].map(q => q[2])), sp = Object.assign({}, M.p);
    sp.alpha = 0; sp.pad = M.p.pad / Math.cos(F.G); sp.stands = p.st; if (p.base) sp.foot = true;
    const stands = p.st.map((s, i) => {
      const nm = T('Leitwerksstütze') + ' ' + (i + 1) + ': ';
      if (s.z < zR - 1e-6) { warn.push(nm + T('liegt innerhalb der Leitwerkswurzel, mindestens') + ' ' + fmt(zR + 0.05) + ' mm.'); return { ok: false, i, z: s.z, warn: [] }; }
      if (s.z + sp.t > zT + 1e-6) { warn.push(nm + T('ragt über die Leitwerksspitze, höchstens') + ' ' + fmt(zT - sp.t - 0.05) + ' mm.'); return { ok: false, i, z: s.z, warn: [] }; }
      const G = { L: 1e9, xLE0: 0, yLE0: 0, at: z => cutAt(RR, z) }, q = kit().standGeo(G, sp, i, 0, T('Leitwerksstütze'));
      warn.push(...q.warn); if (q.ok) q.dIn = 2 * s.z; return q;
    });
    const ok = stands.filter(s => s.ok); let base = null;
    const zs = ok.map(s => s.z).sort((a, b) => a - b); zs.forEach((z, i) => { if (i && z - zs[i - 1] < sp.t + 3) warn.push(T('Zwei Leitwerksstützen liegen zu dicht nebeneinander.')); });
    if (p.base && ok.length) base = baseGeo(p, sp, ok, warn);
    return { ok: true, p, sp, F, R, S, stands, base, warn, ref, zR, zT };
  }
  // Gemeinsame Grundplatte mit Schlitzen links/rechts, Kerben in der Rumpfmitte und Fenstern beiderseits der Mittelleiste
  function baseGeo(p, sp, ok, warn) {
    const K = kit(), xs = [], zMax = Math.max(...ok.map(s => s.z + sp.t)), HW = zMax + sp.footClr + p.bM;
    ok.forEach(s => xs.push(s.foot.x0, s.foot.x1)); const x0 = Math.min(...xs), x1 = Math.max(...xs), outer = { bot: [[x0, -HW], [x1, -HW]], top: [[x0, HW], [x1, HW]] }, holes = [];
    ok.forEach(s => { const h = s.foot.holes[0], mv = (Cn, f) => Cn.map(q => [q[0], f(q[1])]); holes.push({ bot: mv(h.bot, y => s.zm + y), top: mv(h.top, y => s.zm + y) }, { bot: mv(h.top, y => -s.zm - y), top: mv(h.bot, y => -s.zm - y) }); });
    const k = 3; holes.push({ bot: [[x0, -k / 2], [x0 + k, 0]], top: [[x0, k / 2], [x0 + k, 0]] }, { bot: [[x1 - k, 0], [x1, -k / 2]], top: [[x1 - k, 0], [x1, k / 2]] });
    const zi = Math.min(...ok.map(s => s.z)) - sp.footClr - Math.max(8, p.bM), za = 7; let win = false;
    if (p.win && zi - za > 12 && x1 - x0 > 50) { win = true; const a = x0 + 15, b = x1 - 15; holes.push({ bot: [[a, za], [b, za]], top: [[a, zi], [b, zi]] }, { bot: [[a, -zi], [b, -zi]], top: [[a, -za], [b, -za]] }); }
    const halves = p.split ? splitBase(p, sp, ok, { x0, x1, HW }) : null; if (p.split && !halves) warn.push(T('Grundplatte nicht teilbar: zu wenig Platz für die Passung zwischen den inneren Stützen – Stützen weiter nach außen setzen.'));
    return { x0, x1, HW, win, mesh: K.prism(outer, holes, sp.footT), halves };
  }
  // Geteilte Grundplatte: Fuge in der Rumpfmitte, je Hälfte ein Schwalbenschwanz und eine Tasche (vorne/hinten getauscht). Die
  // Stirnflächen stoßen an der Fuge aneinander → Abstand links–rechts exakt. Gerechnet je Hälfte mit z ≥ 0 nach außen, Ketten
  // über z (dort ist der Umriss samt Hinterschnitt eindeutig), danach getauscht; die linke Hälfte ist gespiegelt.
  function splitBase(p, sp, ok, b) {
    const K = kit(), L = b.x1 - b.x0, c = p.splitClr, free = Math.min(...ok.map(s => s.z)) - sp.footClr - 5, d = Math.min(12, free - c), w = Math.min(10, L * 0.09), wd = 0.45 * d;
    if (!(d >= 6) || !(L >= 60)) return null;
    const xm = (b.x0 + b.x1) / 2, q = L * 0.27, sw = P => K.envChains(P.map(a => [a[1], a[0]])), dove = (xc, r, len) => ({ bot: [[0, xc - w - r], [len, xc - w - wd * len / d - r]], top: [[0, xc + w + r], [len, xc + w + wd * len / d + r]] });
    // Spiel senkrecht zur schrägen Flanke
    const r = c * Math.hypot(1, wd / d), half = sg => {
      const xt = xm + sg * q, xs = xm - sg * q, t = dove(xt, 0, d), n = Cn => Cn.map(a => [-a[0], a[1]]).reverse();
      const outer = { bot: n(t.bot).concat([[0, b.x0], [b.HW, b.x0]]), top: n(t.top).concat([[0, b.x1], [b.HW, b.x1]]) }, holes = [dove(xs, r, d + c)];
      ok.forEach(s => { const h = s.foot.holes[0]; holes.push(sw(h.bot.concat(h.top.slice().reverse()).map(a => [a[0], s.zm + a[1]]))); });
      const zi = Math.min(...ok.map(s => s.z)) - sp.footClr - Math.max(8, p.bM), za = d + c + 7;
      if (p.win && zi - za > 12 && L > 50) holes.push({ bot: [[za, b.x0 + 15], [zi, b.x0 + 15]], top: [[za, b.x1 - 15], [zi, b.x1 - 15]] });
      return K.prism(outer, holes, sp.footT);
    };
    const back = (m, k) => ({ tris: K.mapTris(m.tris, a => [a[1], k * a[0], a[2]], k > 0), tri2: K.mapTris(m.tri2, a => [a[1], k * a[0]], k > 0) });
    return [back(half(1), 1), back(half(-1), -1)];
  }

  // ---- Ansicht, Dateien, DXF ----------------------------------------------------------------------------------------
  function scene(V) {
    if (!V || !V.ok) return [];
    const K = kit(), it = [], tr = [], n = V.R[0].length, t = V.sp.t, add = (tris, col) => it.push({ grp: 'vl', tris, col });
    for (let k = 0; k + 1 < V.R.length; k++) for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = V.R[k][i], b = V.R[k][j], c = V.R[k + 1][j], d = V.R[k + 1][i]; tr.push([a, b, c], [a, c, d]); }
    [V.R[0], V.R[V.R.length - 1]].forEach(r => { for (let i = 0; i + 1 < n / 2; i++) tr.push([r[i], r[i + 1], r[n - 2 - i]], [r[i], r[n - 2 - i], r[n - 1 - i]]); });
    add(tr, [150, 176, 160]); add(K.mapTris(tr, q => [q[0], q[1], -q[2]], true), [150, 176, 160]);
    V.stands.forEach(s => { if (!s.ok) return; [1, -1].forEach(sd => { add(K.mapTris(s.mesh.tris, q => [q[0], q[1], sd * (s.zm - t / 2 + q[2])], sd < 0), [214, 176, 72]); if (!V.base && s.foot) add(K.mapTris(s.foot.mesh.tris, q => [q[0], q[2], sd * (s.zm + q[1])], sd > 0), [150, 128, 74]); }); });
    if (V.base) (V.base.halves || [V.base.mesh]).forEach((m, i) => add(K.mapTris(m.tris, q => [q[0], q[2], q[1]], true), i ? [118, 116, 92] : [150, 128, 74]));
    return it;
  }
  function files(V) {
    if (!V || !V.ok) return []; const K = kit(), L = [], b = 'vleitwerk_';
    // Die Auflage ist schräg: links und rechts sind Spiegelteile
    V.stands.forEach(s => { if (!s.ok) return; const n = b + 'stuetze' + (s.i + 1); L.push({ name: n + '_a.stl', tris: s.mesh.tris }, { name: n + '_b.stl', tris: K.mapTris(s.mesh.tris, q => [q[0], q[1], -q[2]], true) }); if (!V.base && s.foot) L.push({ name: n + '_fuss_a.stl', tris: s.foot.mesh.tris }, { name: n + '_fuss_b.stl', tris: K.mapTris(s.foot.mesh.tris, q => [q[0], -q[1], q[2]], true) }); });
    if (V.base) (V.base.halves || [V.base.mesh]).forEach((m, i, A) => L.push({ name: b + 'grundplatte' + (A.length > 1 ? '_' + 'ab'[i] : '') + '.stl', tris: m.tris }));
    return K.lineUp(L);
  }
  function layers(V, put) {
    if (!V || !V.ok) return; const B = kit().boundaryLoops;
    V.stands.forEach(s => { if (!s.ok) return; put('LEITWERK_STUETZE_' + (s.i + 1), 40, B(s.mesh.tri2)); if (!V.base && s.foot) put('LEITWERK_FUSS_' + (s.i + 1), 43, B(s.foot.mesh.tri2)); });
    if (V.base) (V.base.halves || [V.base.mesh]).forEach((m, i, A) => put('LEITWERK_GRUNDPLATTE' + (A.length > 1 ? '_' + 'AB'[i] : ''), 45, B(m.tri2)));
  }
  function info(V) {
    if (!V) return ''; let h = '<br><b>' + T(V.p && V.p.kind === 'hl' || V.p && Math.abs(V.p.dih) < 1e-6 ? 'Höhenleitwerk' : 'V-Leitwerk') + '</b>';
    if (V.ok) {
      const p = V.p, F = V.F;
      h += ' · ' + T('V-Winkel je Seite') + ' ' + fmt(p.dih) + '° (' + T('zwischen den Hälften') + ' ' + fmt(180 - 2 * p.dih) + '°)' + (p.ewdShow === null ? '' : ' · EWD ' + fmt2(p.ewdShow !== undefined ? p.ewdShow : p.ewd) + '°') + ' → ' + T('Leitwerk gegen den Tisch') + ' ' + fmt2(p.meas === 'panel' ? F.th + Math.atan(Math.tan(F.iH * RAD) * Math.cos(F.G)) / RAD : F.A) + '° ' + T('(Seitenansicht)')
        + '<br>' + T('Nase in der Rumpfmitte') + ': ' + fmt(F.Y0) + ' mm ' + T('über dem Tisch') + (p.hMode === 'rel' ? ', ' + fmt(F.X0 - V.ref.x) + ' mm ' + T('hinter der Tragflächennase') : '') + '<br>';
      V.stands.forEach(s => { if (s.ok) h += T('Leitwerksstütze') + ' ' + (s.i + 1) + ': <b>' + T('Innenkanten links–rechts') + ' ' + fmt(s.dIn) + ' mm</b>, ' + fmt(s.len) + ' × ' + fmt(s.hMax) + ' mm<br>'; });
      if (V.stands.filter(s => s.ok).length === 1) h += '<span style="color:#ffb454">' + T('Nur eine Stütze je Seite: Der V-Winkel ist damit nicht sicher festgelegt, besser zwei.') + '</span><br>';
      if (V.base) h += T('Gemeinsame Grundplatte') + ' ' + fmt(V.base.x1 - V.base.x0) + ' × ' + fmt(2 * V.base.HW) + ' × ' + fmt(V.sp.footT) + ' mm' + (V.base.halves ? ' (' + T('in der Mitte geteilt, mit Passung') + ')' : '');
    }
    V.warn.forEach(w => { h += '<br><span style="color:#ffb454">' + w + '</span>'; }); return h;
  }
  // Maße, Profil und Lage einmalig aus dem Reiter „Rumpf“ (V-Leitwerk-Anschluss und Tragflächenanschluss)
  function fromFuselage(c) {
    let A = null; try { A = window.RumpfPro && RumpfPro.api && RumpfPro.api(); } catch (e) { /* kein Rumpf */ }
    const m = A && A.model, v = m && m.vt, w = m && m.wing; if (!v) return T('Im Reiter „Rumpf“ ist kein V-Leitwerk-Anschluss eingeschaltet.');
    const r = x => Math.round(x * 100) / 100;
    c.prof = profOf(v.pf); c.src = 'fus'; const f = v.chord / Math.max(1, num(c.cr, DEF.cr)); c.cr = r(v.chord); c.ct = r(num(c.ct, DEF.ct) * f);
    c.dih = r(v.G / RAD); c.t0 = r(v.tE); c.meas = 'panel'; const iH = Math.atan(v.tanA) / RAD;
    if (!w) { c.ewd = r(num(c.iW, 0) - iH); return T('Übernommen. Ohne Tragflächenanschluss im Rumpf bitte Abstand und Höhe zur Tragfläche selbst eintragen.'); }
    c.iW = r(Math.atan(w.tanA) / RAD); c.ewd = r(c.iW - iH); const no = window.Staender.noseOff(); c.dx = r(v.xLE - w.xLE - no[0]); c.dy = r(v.yLE - w.yLE - no[1]); c.hMode = 'rel';
    return T('Übernommen: Profil, Wurzeltiefe, V-Winkel, EWD und Lage. Außentiefe, Länge und Pfeilung bitte prüfen, sie stehen nicht im Rumpf.');
  }
  // Beim Einschalten von „Alles aus dem Rumpf“: Leitwerksstützen dazunehmen und ihre Lage in die Spannweite legen
  function linkOn() {
    const F = window.Staender.link(); if (!F || !F.tail) return; const c = C(); c.on = true; if (F.vt && !/^w\d+$/.test(c.src)) fromFuselage(c);
    const V = window.Staender._test.build().vl; if (!V || V.zR == null) return; const t = V.sp.t, a = V.zR + 1, b = V.zT - t - 1; if (!(b > a)) return;
    if (c.st.some(s => s.z < a || s.z > b)) c.st.forEach((s, i, L) => { s.z = Math.round(a + (b - a) * (L.length > 1 ? 0.25 + 0.6 * i / (L.length - 1) : 0.45)); });
  }
  let msg = '';
  // Gruppe in der Seitenleiste; H = Helfer aus staender.js { RD, RB, button }
  function sidebar(TAB, H) {
    const { grp, hint, numRow, boolRow, selectRow, subhead } = App, c = C(), RB = H.RB;
    const LK = window.Staender.link(), kd = LK ? LK.tail : '';
    const g = grp('Leitwerk ausrichten', !!c.on, TAB, { key: 'tfstVl' }), b = g.body;
    hint(b, LK ? 'Lage, V-Winkel, Einstellwinkel und Profil des Leitwerks kommen aus dem Reiter „Rumpf“ („Lage der Tragfläche“ → „Alles aus dem Rumpf übernehmen“).' : 'Stützen, auf denen beide Leitwerkshälften beim Einkleben mit richtigem V-Winkel und richtiger EWD liegen. Anstellwinkel und Höhe der Tragfläche kommen aus „Lage der Tragfläche“; Plattendicke, Spiel, Haken, Trapezform und Löcher aus den Gruppen der Tragflächenstützen.');
    boolRow(b, 'Stützen für das Leitwerk', () => !!c.on, v => { c.on = v; RB(); }); if (!c.on) return g;
    const Nn = (l, k, o) => numRow(b, l, () => c[k], v => { c[k] = v; msg = ''; H.RD(); }, Object.assign({ step: 1, norender: true }, o || {}));
    const wl = App.wingList ? App.wingList() : [], own = !/^w\d+$/.test(c.src), opts = [['naca', 'Eigene Maße (NACA symmetrisch)']]; if (c.prof) opts.push(['fus', 'Eigene Maße, Profil aus dem Rumpf']);
    wl.forEach((w, i) => opts.push(['w' + i, T('Tragfläche') + ': ' + (App.wingName ? App.wingName(i) : i + 1)]));
    if (LK && !kd) hint(b, 'Im Reiter „Rumpf“ ist kein V- oder Höhenleitwerk eingeschaltet.');
    if (LK && kd === 'hl') hint(b, 'Höhenleitwerk mit Maßen aus dem Reiter „Rumpf“.');
    if (!LK || kd === 'vt') selectRow(b, 'Leitwerk', opts, () => String(c.src), v => { c.src = v; msg = ''; RB(); }, 'Ist das Leitwerk als eigene Tragfläche im Projekt angelegt, kommen Profile, Tiefen und Pfeilung von dort (dessen V-Form zählt nicht, es gilt der V-Winkel hier).');
    if (!LK && window.RumpfPro) { H.button(b, 'Aus dem Rumpf übernehmen', () => { msg = fromFuselage(c); RB(); }, 'Profil, Wurzeltiefe, V-Winkel, EWD und Lage einmalig aus dem V-Leitwerk- und Tragflächenanschluss im Reiter „Rumpf“. Danach frei änderbar.'); if (msg) hint(b, msg); }
    if (own && (!LK || kd === 'vt')) { if (LK) hint(b, 'Außentiefe, Länge und Pfeilung stehen nicht im Rumpf und werden hier eingetragen.'); else Nn('Tiefe an der Wurzel (mm)', 'cr', { min: 10 }); Nn('Tiefe außen (mm)', 'ct', { min: 5 }); Nn('Länge einer Hälfte (mm)', 'b', { min: 20, step: 5 }); Nn('Nase außen zurück (mm)', 'sw'); if (!LK && c.src !== 'fus') Nn('Profildicke (%)', 'thk', { step: 0.5, min: 2 }); }
    if (!LK) {
    Nn('Wurzel ab Rumpfmitte, längs der Hälfte (mm)', 't0', { min: 0 });
    subhead(b, 'Winkel'); Nn('V-Winkel je Seite gegen die Waagrechte (°)', 'dih', { step: 0.5, min: -60, max: 60 }); Nn('EWD (°)', 'ewd', { step: 0.1, hint: 'Einstellwinkeldifferenz: Anstellwinkel der Tragfläche minus Anstellwinkel des Leitwerks. + = die Tragfläche steht steiler.' });
    selectRow(b, 'EWD gemessen', [['side', 'in der Seitenansicht'], ['panel', 'senkrecht zur Leitwerkshälfte']], () => c.meas, v => { c.meas = v; H.RD(); }, 'Seitenansicht: das ganze V-Leitwerk wird gekippt, die Wurzelsehnen bleiben parallel zur Rumpfmitte. Senkrecht zur Hälfte: jede Hälfte wird um ihre Nase gedreht, so rechnet auch der Anschluss im Reiter „Rumpf“.');
    subhead(b, 'Lage'); selectRow(b, 'Höhe', [['rel', 'aus der Lage zur Tragfläche'], ['abs', 'frei über dem Tisch']], () => c.hMode, v => { c.hMode = v; RB(); });
    if (c.hMode === 'abs') Nn('Leitwerksnase in der Rumpfmitte über dem Tisch (mm)', 'hAbs', { min: 0 });
    else { Nn('Leitwerksnase hinter der Tragflächennase (mm)', 'dx', { step: 5, hint: 'Längs der Rumpfachse, von Wurzelnase zu Wurzelnase (Leitwerk in der Rumpfmitte gemessen).' }); Nn('Leitwerksnase über der Tragflächennase (mm)', 'dy', { hint: 'Senkrecht zur Rumpfachse, Leitwerk in der Rumpfmitte gemessen (Schnittpunkt beider Hälften).' }); Nn('Einstellwinkel der Tragfläche zur Rumpfachse (°)', 'iW', { step: 0.1, hint: 'Legt fest, wie der Rumpf auf dem Tisch geneigt ist: Anstellwinkel der Tragfläche minus dieser Wert.' }); }
    }
    subhead(b, 'Stützen'); c.st.forEach((s, i) => numRow(b, T('Leitwerksstütze') + ' ' + (i + 1) + ': ' + T('Innenkante ab Rumpfmitte (mm)'), () => s.z, v => { s.z = Math.max(0, v); H.RD(); }, { step: 5, min: 0, norender: true, hint: i ? undefined : 'Waagrecht gemessen. Zwei Stützen je Seite, innen und außen, legen den V-Winkel sicher fest: Die Hälfte liegt auf beiden Auflagen, ohne kippeln zu können.' }));
    H.button(b, '+ Leitwerksstütze', () => { const l = c.st[c.st.length - 1]; c.st.push({ z: Math.round((l ? num(l.z, 60) : 40) + 80) }); RB(); }); if (c.st.length > 1) H.button(b, 'Letzte Leitwerksstütze entfernen', () => { c.st.pop(); RB(); });
    boolRow(b, 'Gemeinsame Grundplatte', () => c.base !== false, v => { c.base = v; RB(); }, 'Hält linke und rechte Stütze auf Abstand; Kerben vorne und hinten zeigen die Rumpfmitte. Passt sie nicht aufs Druckbett, als DXF aus Sperrholz schneiden.');
    if (c.base !== false) { Nn('Rand außen (mm)', 'bM', { min: 4 }); boolRow(b, 'Fenster in der Grundplatte', () => c.win !== false, v => { c.win = v; H.RD(); });
      boolRow(b, 'Grundplatte in der Mitte teilbar (mit Passung)', () => !!c.split, v => { c.split = v; RB(); }, 'Eine gemeinsame Platte, in der Rumpfmitte getrennt. Zwei Schwalbenschwänze richten beide Hälften zueinander aus: von oben ineinanderlegen und an der Fuge zusammenschieben. So passt die Platte auf kleinere Druckbetten.'); if (c.split) Nn('Spiel der Passung je Seite (mm)', 'splitClr', { step: 0.05, min: 0, max: 1, hint: 'Luft je Seite an den Schwalbenschwänzen. Klemmt es, etwas mehr; wackelt es, etwas weniger.' }); }
    H.button(b, 'Leitwerksstützen als STL …', () => H.save(), 'Links und rechts sind Spiegelteile, weil die Auflage im V-Winkel schräg steht.');
    return g;
  }
  window.StaenderVL = { on, build, scene, files, layers, info, sidebar, fromFuselage, linkOn, _test: { DEF, C, params, sections, frame, cutAt } };
})();
