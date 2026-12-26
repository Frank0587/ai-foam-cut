/* ruderhebel.js — Zusatzmenü „Ruderhebel (Platte)“ im Reiter „Flächenservos“ (Feature servos)
 *
 * Ruderhörner als ebene Platte (GFK/CFK gefräst oder gedruckt), hochkant in das Ruder geklebt. Der Fuß passt
 * zwischen die Schalen: Unterkante auf der Innenseite der gegenüberliegenden Schale, der Kopf mit dem Hornloch
 * kommt durch einen Schlitz in der Schale auf der Hornseite heraus. Vorbild sind die bemaßten Ruderhebel von
 * Sport Klemm (Art. 1060–1065); sie sind als Vorlagen hinterlegt.
 *
 * Plattenkoordinaten: u entlang der Unterkante ab der hinteren Fußspitze nach vorne, v senkrecht zur Hornseite.
 * Daten je Servo in sv.hp, Lage des Hornlochs aus der Anlenkung (K.hole aus servos.js srvLink).
 */
(function () {
  'use strict';
  const App = (window.App = window.App || {});
  if (!App.StegApi) return;
  const { section, shellOf, f1, fl1, clamp } = App.StegApi;
  const T = s => (window.I18N ? window.I18N.t(s) : s);
  const SHAPES = [['hook', 'Haken (Fuß ganz zwischen den Schalen)'], ['plain', 'Gerade (schräge Oberkante)'], ['foot', 'Zapfen mit Schultern auf der Schale']];
  // Maße aus den Zeichnungen in der Zubehör-Preisliste von Sport Klemm. Dort nicht bemaßt und aus dem Bild abgegriffen:
  // tb beim QA 145, Bohrungen und Schulterlage beim A85/103.
  const PRESETS = [
    ['M115', 'Mittelteil M115 (Art. 1061)', { shape: 'plain', L: 44.5, H: 14, B: 36.5, hn: 4, tb: 0 }],
    ['M147', 'Mittelteil M147 (Art. 1062)', { shape: 'plain', L: 50, H: 15.5, B: 40, hn: 3.5, tb: 0 }],
    ['M116', 'Mittelteil ML116 / MR118 innen (Art. 1060)', { shape: 'plain', L: 53.5, H: 18, B: 43, hn: 5, tb: 0 }],
    ['QA145', 'Außenflügel A145, Querruder außen (Art. 1063)', { shape: 'hook', L: 28, H: 13, B: 21, hn: 2.5, tb: 1.9, bh: 8.5 }],
    ['QI145', 'Außenflügel A145, Querruder innen (Art. 1064)', { shape: 'plain', L: 30, H: 11, B: 24, hn: 3.5, tb: 0 }],
    ['A85', 'Außenflügel A85/103, Querruder innen (Art. 1065)', { shape: 'foot', L: 20, H: 18.5, B: 12, u0: 4, a: 5, b: 9.5, sR: 17.5, dg: 3 }]
  ];
  const num = (v, d) => (v != null && isFinite(+v) ? +v : d);
  const data = sv => (sv.hp && typeof sv.hp === 'object' ? sv.hp : (sv.hp = {}));
  const isOn = sv => !!(sv && sv.lkOn && sv.hp && sv.hp.on);

  // ---------- Kontur ----------
  // Ecke mit Radius r ausrunden (r begrenzt durch die Kantenlängen)
  function roundPts(P) {
    const out = [], n = P.length;
    P.forEach((p, i) => {
      const r0 = p[2] || 0; if (!(r0 > 0)) { out.push([p[0], p[1]]); return; }
      const a = P[(i + n - 1) % n], b = P[(i + 1) % n], la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
      if (la < 1e-6 || lb < 1e-6) { out.push([p[0], p[1]]); return; }
      const ua = [(a[0] - p[0]) / la, (a[1] - p[1]) / la], ub = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb];
      const w = Math.acos(clamp(ua[0] * ub[0] + ua[1] * ub[1], -1, 1)); if (w > Math.PI - 0.02 || w < 0.02) { out.push([p[0], p[1]]); return; }
      const t = Math.min(r0 / Math.tan(w / 2), la * 0.49, lb * 0.49), r = t * Math.tan(w / 2), bl = Math.hypot(ua[0] + ub[0], ua[1] + ub[1]), h = r / Math.sin(w / 2);
      const c = [p[0] + (ua[0] + ub[0]) / bl * h, p[1] + (ua[1] + ub[1]) / bl * h];
      const a0 = Math.atan2(p[1] + ua[1] * t - c[1], p[0] + ua[0] * t - c[0]); let da = Math.atan2(p[1] + ub[1] * t - c[1], p[0] + ub[0] * t - c[0]) - a0;
      while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      for (let k = 0; k <= 8; k++) out.push([c[0] + r * Math.cos(a0 + da * k / 8), c[1] + r * Math.sin(a0 + da * k / 8)]);
    });
    return out;
  }
  // s: { shape, hu, hv (Hornloch), R, d, B, hn, tb, bh, u0, a, b, sR, dg, rf } → { out (gegen den Uhrzeigersinn), holes, shape } oder null
  function outline(s) {
    const C = [s.hu, s.hv], R = s.R;
    const tan = (p, sgn) => { const dx = p[0] - C[0], dy = p[1] - C[1], d = Math.hypot(dx, dy); return d > R + 1e-6 ? Math.atan2(dy, dx) + sgn * Math.acos(R / d) : null; };
    const arc = (a0, a1) => { while (a1 < a0) a1 += 2 * Math.PI; const n = Math.max(6, Math.ceil((a1 - a0) / (Math.PI / 24))), P = []; for (let k = 0; k <= n; k++) { const a = a0 + (a1 - a0) * k / n; P.push([C[0] + R * Math.cos(a), C[1] + R * Math.sin(a)]); } return P; };
    const holes = [{ c: C, d: s.d }], rt = Math.min(1, s.hn / 2.2 || 1);
    if (s.shape === 'foot') {
      const sh = u => s.a + (s.b - s.a) * u / s.sR, u1 = s.u0 + s.B, w = clamp((s.B - 2 * R) / 2, 0, 1.5), e = Math.max(1, Math.min(3, sh(s.u0) * 0.45));
      const ar = tan([s.sR, s.b], 1), al = tan([0, s.a], -1); if (ar == null || al == null || s.hv - R < Math.min(s.a, s.b) - 1e-6 || sh(s.u0) < 1 || sh(u1) < 1) return null;
      if (s.dg > 0) {
        const v = Math.min(sh(s.u0), sh(u1)) / 2, k = s.B >= 2 * s.dg + 4 ? [0.22, 0.78] : [0.5], d = Math.min(s.dg, 2 * v - 1.6);
        if (d > 0.5) k.forEach(q => holes.push({ c: [s.u0 + s.B * q, v], d }));
      }
      // Hals unter den Schultern eingezogen: So bleibt der Fräserradius neben der Auflage
      const P = [[s.u0, 0, 0.6], [u1, 0, 0.6], [u1, sh(u1) - e], [u1 - w, sh(u1 - w), s.rf / 2], [s.sR, s.b]].concat(arc(ar, al), [[0, s.a], [s.u0 + w, sh(s.u0 + w), s.rf / 2], [s.u0, sh(s.u0) - e]]);
      return { out: roundPts(P), holes, shape: 'foot' };
    }
    const heel = [s.B, 0], toe = [0, s.tb + s.hn], ar = tan(heel, 1); if (ar == null || s.hv < R * 0.5 || s.hu < R + 1) return null;
    if (s.shape === 'hook') {
      // Hals nie schmaler als der Kopf: Läuft die Vorderkante nach hinten unten, geht die Rückseite parallel mit, sonst senkrecht
      const nu = s.hu - R, m = (s.bh - toe[1]) / nu, aL = Math.PI + Math.min(0, ar), q = [C[0] + R * Math.cos(aL), C[1] + R * Math.sin(aL)], dir = [Math.sin(aL), -Math.cos(aL)];
      const e = dir[1] > 0 ? -1 : 1, dx = dir[0] * e, dy = dir[1] * e, k = (toe[1] + m * q[0] - q[1]) / (dy - m * dx), J = [q[0] + k * dx, q[1] + k * dy];
      const low = J[0] > s.B ? s.hv * (J[0] - s.B) / Math.max(1e-6, s.hu - s.B) : 0;
      if (k > 0.3 && J[0] > 1 && J[1] > low + 1.5) return { out: roundPts([[0, s.tb, rt], [s.B, 0]].concat(arc(ar, aL), [[J[0], J[1], s.rf], [0, toe[1], rt]])), holes, shape: 'hook' };
    }
    const al = tan(toe, -1); if (al == null) return null;
    return { out: roundPts([[0, s.tb, rt], [s.B, 0]].concat(arc(ar, al), [[toe[0], toe[1], rt]])), holes, shape: 'plain' };
  }
  const dense = P => { const o = []; P.forEach((p, i) => { const q = P[(i + 1) % P.length], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.25)); for (let k = 0; k < n; k++) o.push([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]); }); return o; };

  // ---------- Lage im Ruder ----------
  // seat: eigene Maße auf die Gegenschale setzen und die dazu passende Lage des Hornlochs liefern
  function design(G, c, sv, R, seat) {
    const K = R && R.lk; if (!K || !R.arm) return null;
    const hp = data(sv), z = clamp(R.arm.z0, 0, G.L), xh = K.Ru.xh, up = K.hornUp, sg = up ? 1 : -1, warn = [];
    const sec = x => { const s = section(G, x, z); return s ? (up ? { lo: s.bot, hi: s.top } : { lo: -s.top, hi: -s.bot }) : null; };
    const own = hp.mode === 'own', sh = Math.max(0, num(hp.sh, shellOf(c))), gap = Math.max(0, num(hp.gap, 0.1)), off = Math.max(0, num(hp.off, 2)), xHeel = xh + off;
    const room = x => { const s = sec(x); return s ? s.hi - s.lo - 2 * sh - 2 * gap : -1; };
    let shape = own ? (hp.own && hp.own.shape) || 'plain' : hp.shape || 'hook';
    // größte Fußlänge: hinten müssen zwischen den Schalen noch 1,5 mm bleiben
    let maxB = 0; for (let b = 0.5; b < 400; b += 0.5) { if (room(xHeel + b) < 1.5) break; maxB = b; }
    if (maxB < 4) return { fail: T('Kein Platz zwischen den Schalen: Schalenstärke oder Fußbeginn prüfen.') };
    const base = { shape, R: Math.max(0.5, num(hp.R, 2.5)), d: Math.max(0.2, num(hp.d, 1.6)), rf: Math.max(0, num(hp.rf, 1)), tb: 0, hn: 0, dg: 0 };
    const autoB = shape === 'foot' ? Math.min(12, maxB * 0.6) : Math.min(36, maxB * 0.75);
    const s = own ? Object.assign(base, hp.own) : Object.assign(base, { B: Math.max(shape === 'foot' ? 2 * base.R : 3, num(hp.B, Math.round(autoB * 2) / 2)) });
    if (!own && s.shape === 'foot') { s.u0 = 3; s.sR = s.u0 + s.B + 2; s.dg = Math.max(0, num(hp.dg, 3)); }
    if (s.B > maxB + 1e-6) warn.push(T('Fuß zu lang: zwischen den Schalen ist Platz für') + ' ' + fl1(maxB) + ' mm');
    const uh = s.shape === 'foot' ? s.u0 + s.B : s.B, xTab = xHeel + s.B, S0 = sec(xHeel), S1 = sec(xTab);
    if (!S0 || !S1) return { fail: T('Fuß ragt über die Endleiste hinaus.') };
    // Unterkante: Gerade über der Innenseite der Gegenschale, überall mindestens mit Klebespalt
    let y0 = S0.lo + sh + gap, y1 = S1.lo + sh + gap, lift = 0;
    for (let k = 1; k < 20; k++) { const q = sec(xHeel + s.B * k / 20); if (q) lift = Math.max(lift, q.lo + sh + gap - (y0 + (y1 - y0) * k / 20)); }
    y0 += lift; y1 += lift;
    const ln = Math.hypot(xTab - xHeel, y1 - y0), eu = [(xHeel - xTab) / ln, (y0 - y1) / ln], ev = [eu[1], -eu[0]], dot = (p, e) => p[0] * e[0] + p[1] * e[1];
    let O = [xHeel - uh * eu[0], y0 - uh * eu[1]], hole = [K.hole[0], sg * K.hole[1]];
    const loc = p => [dot([p[0] - O[0], p[1] - O[1]], eu), dot([p[0] - O[0], p[1] - O[1]], ev)];
    if (own) {
      s.hu = s.L - s.R; s.hv = s.H - s.R;
      if (seat) return { hole: [O[0] + s.hu * eu[0] + s.hv * ev[0], sg * (O[1] + s.hu * eu[1] + s.hv * ev[1])] };
      O = [hole[0] - s.hu * eu[0] - s.hv * ev[0], hole[1] - s.hu * eu[1] - s.hv * ev[1]];
    } else {
      const h = loc(hole); s.hu = h[0]; s.hv = h[1];
      const inner = x => { const q = sec(x); return q ? loc([x, q.hi - sh - gap])[1] : 0; }, outer = x => { const q = sec(x); return q ? loc([x, q.hi])[1] : 0; };
      if (s.shape === 'foot') { s.a = outer(xTab + s.u0); s.b = outer(Math.max(xh, xHeel - 2)); }
      else {
        const av = inner(xTab); s.hn = hp.hn > 0 ? Math.min(hp.hn, av) : (s.shape === 'plain' ? Math.min(4, av) : av);
        // Rücken des Fußes höchstens an der Innenseite der Hornschale, gerade Linie ab der Fußspitze
        const nu = Math.max(1, s.hu - s.R), xn = O[0] + nu * eu[0], x9 = Math.max(xn, xHeel);
        let k = Infinity; for (let i = 1; i <= 20; i++) { const x = xTab + (x9 - xTab) * i / 20, p = loc([x, 0])[0]; if (p > 0.2) k = Math.min(k, (inner(x) - s.hn) / p); }
        s.bh = s.hn + (isFinite(k) ? k : 0) * nu;
      }
    }
    const o = outline(s); if (!o) return { fail: T('Mit diesen Maßen ergibt sich keine Kontur: Hornhöhe, Hornlage oder Fuß ändern.') };
    if (s.shape === 'hook' && o.shape !== 'hook') warn.push(T('Horn zu niedrig für die Hakenform: gerade Form verwendet.'));
    const W = p => [O[0] + p[0] * eu[0] + p[1] * ev[0], sg * (O[1] + p[0] * eu[1] + p[1] * ev[1])];
    const D = { s, o, warn, W, sh, gap, maxB, own, up, t: Math.max(0.2, num(hp.t, 3)), n: clamp(Math.round(num(hp.n, 2)), 1, 50) };
    // Prüfen: Gegenschale, Hornschale (Schlitz), Freiraum vor dem Scharnier
    let dig = 0, far = Infinity, x0 = Infinity, x1 = -Infinity;
    const den = dense(o.out);
    den.forEach(p => {
      const w = W(p), q = sec(w[0]), y = sg * w[1]; if (!q) return;
      if (w[0] >= xh) { dig = Math.max(dig, q.lo + sh - y); far = Math.min(far, y - q.lo - sh); }
      if (y >= q.hi - sh - 1e-6 && y <= q.hi + 1e-6) { x0 = Math.min(x0, w[0]); x1 = Math.max(x1, w[0]); }
    });
    if (s.shape === 'foot') { x0 = Math.min(W([s.u0 + s.B, 0])[0], x0 === Infinity ? 1e9 : W([s.u0 + s.B, 0])[0]); x1 = W([s.u0, 0])[0]; }
    x0 = Math.max(x0, xh);   // vor dem Scharnier ist keine Ruderschale: Schlitz dort nach vorne offen
    D.far = isFinite(far) ? far : null; D.slot = x1 > x0 ? [x0 - xh, x1 - x0] : null;
    if (dig > 0.02) warn.push(T('Fuß schneidet in die gegenüberliegende Schale:') + ' ' + fl1(dig) + ' mm');
    else if (own && far > 0.5 + gap) warn.push(T('Fuß liegt nicht an der gegenüberliegenden Schale an, Abstand') + ' ' + fl1(far) + ' mm');
    if (s.shape !== 'foot') { const w = W([0, s.tb + s.hn]), q = sec(w[0]); if (!q || sg * w[1] > q.hi - sh + 0.02) warn.push(T('Fußspitze passt nicht zwischen die Schalen.')); }
    let fr = 0; [K.pts[0], [0, 0], K.pts[K.pts.length - 1]].forEach(q => den.forEach(p => { const w = K.rot(W(p), K.H, q[1]); if (w[0] >= xh) return; const v = section(G, w[0], z); if (v && w[1] > v.bot && w[1] < v.top) fr = Math.max(fr, xh - w[0]); }));
    D.front = fr;
    if (s.R - s.d / 2 < 1) warn.push(T('Zu wenig Material um das Hornloch.'));
    const us = o.out.map(p => p[0]), vs = o.out.map(p => p[1]); D.box = [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
    return D;
  }

  // ---------- Menü ----------
  function menu(body, sv, ctx) {
    const { numRow, selectRow, hint, boolRow } = App, hp = data(sv), { upd, rebuild, get, NR } = ctx, GR = Object.assign({}, NR, { step: 0.1 });
    boolRow(body, 'Ruderhebel als Platte', () => !!hp.on, v => { hp.on = v; rebuild(); });
    if (!hp.on) return;
    hint(body, 'Ebene Platte aus GFK oder CFK, hochkant ins Ruder geklebt. Der Fuß passt zwischen die Schalen, der Kopf kommt auf der Hornseite durch einen Schlitz heraus.');
    const row = (l, g, s, o) => numRow(body, l, g, v => { s(v); upd(); }, o || GR), own = hp.mode === 'own';
    row('Schalenstärke des Ruders (mm)', () => num(hp.sh, Math.round(shellOf(ctx.c) * 100) / 100), v => { hp.sh = Math.max(0, v); }, Object.assign({}, GR, { step: 0.05 }));
    hint(body, T('Schale mit Stützstoff und Innenlage. Vorbelegt aus den Steghöhen:') + ' ' + fl1(shellOf(ctx.c)) + ' mm');
    row('Klebespalt je Seite (mm)', () => num(hp.gap, 0.1), v => { hp.gap = Math.max(0, v); }, Object.assign({}, GR, { step: 0.05 }));
    row('Fuß beginnt hinter der Scharnierlinie (mm)', () => num(hp.off, 2), v => { hp.off = Math.max(0, v); });
    selectRow(body, 'Maße', [['auto', 'Automatisch aus Ruder und Anlenkung'], ['own', 'Eigene Maße / Vorlage']], () => hp.mode || 'auto', v => {
      if (v === 'own') { const D = get(); if (D && D.s) { const r = x => Math.round(x * 10) / 10, s = D.s; hp.own = { shape: D.o.shape, L: r(s.hu + s.R), H: r(s.hv + s.R), B: r(s.B), hn: r(s.hn), tb: 0, bh: r(s.bh || 0), u0: r(s.u0 || 4), a: r(s.a || 5), b: r(s.b || 9.5), sR: r(s.sR || 17.5), dg: s.dg || 0 }; } else if (!hp.own) hp.own = Object.assign({}, PRESETS[0][2]); }
      hp.mode = v; rebuild();
    });
    if (own) {
      const o = hp.own || (hp.own = Object.assign({}, PRESETS[0][2])), F = (l, k, d) => row(l, () => num(o[k], d), v => { o[k] = Math.max(0, v); hp.pre = ''; });
      selectRow(body, 'Vorlage Sport Klemm', [['', '—']].concat(PRESETS.map(p => [p[0], T(p[1])])), () => hp.pre || '', v => { const p = PRESETS.find(q => q[0] === v); hp.pre = v; if (p) { hp.own = Object.assign({}, p[2]); hp.R = 2.5; hp.d = 1.6; hp.t = 3; } rebuild(); });
      selectRow(body, 'Form', SHAPES, () => o.shape, v => { o.shape = v; hp.pre = ''; if (v === 'hook' && !(o.bh > 0)) o.bh = Math.round(o.H * 6) / 10; if (v === 'foot' && !(o.sR > 0)) Object.assign(o, { u0: 4, a: 5, b: 9.5, B: 12, sR: 17.5, dg: 3 }); if (v !== 'foot' && !(o.hn > 0)) o.hn = 3; rebuild(); });
      F('Gesamtlänge (mm)', 'L', 40); F('Gesamthöhe (mm)', 'H', 14);
      F(o.shape === 'foot' ? 'Zapfenbreite (mm)' : 'Fußlänge an der Unterkante (mm)', 'B', 30);
      if (o.shape === 'foot') { F('Zapfen beginnt ab Spitze (mm)', 'u0', 4); F('Schulterhöhe hinten (mm)', 'a', 5); F('Schulterhöhe vorne (mm)', 'b', 9.5); F('Schulterlänge (mm)', 'sR', 17.5); F('Klebebohrungen Ø (mm, 0 = keine)', 'dg', 3); }
      else { F('Höhe der Fußspitze (mm)', 'hn', 4); F('Unterkante hinten angehoben (mm)', 'tb', 0); if (o.shape === 'hook') F('Fußhöhe am Hals (mm)', 'bh', 8); }
      const b = document.createElement('button'); b.textContent = T('Horn passend ins Ruder setzen'); b.title = T('Setzt Hornhöhe und Hornlage so, dass der Fuß an der gegenüberliegenden Schale anliegt. Die Kinematik ändert sich mit.');
      b.onclick = () => ctx.seat(); body.appendChild(b);
    } else {
      selectRow(body, 'Form', SHAPES, () => hp.shape || 'hook', v => { hp.shape = v; hp.B = null; rebuild(); });
      row(hp.shape === 'foot' ? 'Zapfenbreite (mm)' : 'Fußlänge an der Unterkante (mm)', () => { if (hp.B != null) return hp.B; const D = get(); return D && D.s ? D.s.B : 0; }, v => { hp.B = v > 0 ? v : null; });
      if (hp.shape === 'foot') row('Klebebohrungen Ø (mm, 0 = keine)', () => num(hp.dg, 3), v => { hp.dg = Math.max(0, v); });
      else row('Höhe der Fußspitze (mm, 0 = automatisch)', () => hp.hn || 0, v => { hp.hn = Math.max(0, v); });
    }
    row('Radius am Hornloch (mm)', () => num(hp.R, 2.5), v => { hp.R = Math.max(0.5, v); });
    row('Hornloch Ø (mm)', () => num(hp.d, 1.6), v => { hp.d = Math.max(0.2, v); });
    row('Innenradius (mm)', () => num(hp.rf, 1), v => { hp.rf = Math.max(0, v); });
    row('Plattenstärke (mm)', () => num(hp.t, 3), v => { hp.t = Math.max(0.2, v); });
    row('Stück (links + rechts = 2)', () => num(hp.n, 2), v => { hp.n = clamp(Math.round(v), 1, 50); }, Object.assign({}, NR, { step: 1, min: 1, max: 50 }));
  }
  // Ergebniszeilen in der Seitenleiste
  function report(D, line) {
    if (!D) return;
    if (D.fail) { line(T('Ruderhebel') + ': ' + D.fail, '#ff6b6b'); return; }
    line(T('Ruderhebel') + ' ' + f1(D.box[2] - D.box[0]) + ' × ' + f1(D.box[3] - D.box[1]) + ' × ' + f1(D.t) + ' mm', '#ffd27a');
    if (D.slot) line(T('Schlitz in der Schale') + ' ' + f1(D.slot[1]) + ' × ' + f1(D.t + 2 * D.gap) + ' mm, ' + T('ab') + ' ' + f1(D.slot[0]) + ' mm ' + T('hinter der Scharnierlinie'));
    if (D.front > 0.05) line(T('Freiraum im Flügel vor dem Scharnier nötig:') + ' ' + f1(D.front) + ' mm');
    D.warn.forEach(w => line(w, '#ffb454'));
  }

  // ---------- Zeichnen ----------
  const ring = (h, n) => { const P = []; for (let k = 0; k < n; k++) P.push([h.c[0] + h.d / 2 * Math.cos(2 * Math.PI * k / n), h.c[1] + h.d / 2 * Math.sin(2 * Math.PI * k / n)]); return P; };
  // Im Schnitt durch die Anlenkung, dreht mit dem Ruder
  function overlay(g, P, K, D, ph) {
    if (!D || D.fail) return;
    g.beginPath();
    [D.o.out].concat(D.o.holes.map(h => ring(h, 24))).forEach(L => { L.forEach((p, i) => { const u = P(K.rot(D.W(p), K.H, ph)); if (i) g.lineTo(u[0], u[1]); else g.moveTo(u[0], u[1]); }); g.closePath(); });
    g.fillStyle = 'rgba(255,210,122,.35)'; g.fill('evenodd'); g.strokeStyle = '#ffd27a'; g.lineWidth = 1.3; g.stroke();
  }
  // Bemaßte Einzelzeichnung
  function sketch(cv, D) {
    const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, w = r.width, h = r.height; if (w < 2 || h < 2) return;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#10141a'; g.fillRect(0, 0, w, h); g.font = '11px sans-serif';
    if (!D || D.fail) { g.fillStyle = '#9aa7b8'; g.fillText(T('Keine Kontur'), 10, 20); return; }
    const [u0, v0, u1, v1] = D.box, s = Math.min((w - 120) / (u1 - u0), (h - 90) / (v1 - v0)), ox = 62 - u0 * s + (w - 120 - (u1 - u0) * s) / 2, oy = h - 52 + v0 * s - (h - 90 - (v1 - v0) * s) / 2, X = u => ox + u * s, Y = v => oy - v * s;
    g.beginPath(); [D.o.out].concat(D.o.holes.map(q => ring(q, 40))).forEach(L => { L.forEach((p, i) => { if (i) g.lineTo(X(p[0]), Y(p[1])); else g.moveTo(X(p[0]), Y(p[1])); }); g.closePath(); });
    g.fillStyle = 'rgba(255,210,122,.25)'; g.fill('evenodd'); g.strokeStyle = '#ffd27a'; g.lineWidth = 1.5; g.stroke();
    g.strokeStyle = '#ff7b7b'; g.fillStyle = '#ff9d9d'; g.lineWidth = 1;
    const L = (a, b, c, d) => { g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); };
    const dimH = (a, b, y, from) => { L(X(a), Y(from), X(a), y + 3); L(X(b), Y(from), X(b), y + 3); L(X(a), y, X(b), y); [a, b].forEach(q => L(X(q) - 3, y + 3, X(q) + 3, y - 3)); const t = f1(b - a); g.fillText(t, (X(a) + X(b) - g.measureText(t).width) / 2, y - 3); };
    const dimV = (a, b, x, from) => { L(X(from), Y(a), x - 3, Y(a)); L(X(from), Y(b), x - 3, Y(b)); L(x, Y(a), x, Y(b)); [a, b].forEach(q => L(x - 3, Y(q) + 3, x + 3, Y(q) - 3)); const t = f1(b - a); g.fillText(t, x - 4 - g.measureText(t).width, (Y(a) + Y(b)) / 2 + 4); };
    const S = D.s, foot = D.o.shape === 'foot', yb = Y(v0);
    if (foot) dimH(S.u0, S.u0 + S.B, yb + 18, 0); else dimH(0, S.B, yb + 18, 0);
    dimH(u0, u1, yb + 36, v0); dimV(v0, v1, X(u0) - 34, u0);
    if (foot) dimV(0, S.a, X(u0) - 8, u0); else dimV(S.tb, S.tb + S.hn, X(u0) - 8, u0);
    const t = 'Ø' + f1(S.d) + ' / R' + f1(S.R); g.fillText(t, clamp(X(S.hu) - g.measureText(t).width / 2, 2, w - g.measureText(t).width - 2), Math.max(12, Y(v1) - 8));
  }

  // ---------- Export ----------
  const circ = h => ring(h, 72);
  function plateDxf(list) {
    if (!window.Dxf) return null;
    const out = [], hol = []; let x = 0, y = 0, rowH = 0;
    list.forEach(D => { for (let k = 0; k < D.n; k++) {
      const w = D.box[2] - D.box[0], h = D.box[3] - D.box[1]; if (x > 0 && x + w > 250) { x = 0; y += rowH + 6; rowH = 0; }
      const M = p => ({ x: p[0] - D.box[0] + x, y: p[1] - D.box[1] + y });
      out.push({ closed: true, pts: D.o.out.map(M) }); D.o.holes.forEach(q => hol.push({ closed: true, pts: circ(q).map(M) })); x += w + 6; rowH = Math.max(rowH, h);
    } });
    return out.length ? Dxf.write([{ name: 'BOHRUNGEN', color: 1, polys: hol }, { name: 'UMRISS', color: 7, polys: out }], { precision: 3 }) : null;
  }
  function solid(D) {
    const P = D.o.out.filter((p, i, A) => { const q = A[(i + A.length - 1) % A.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-5; });
    const rings = [P].concat(D.o.holes.map(h => ring(h, 48).reverse())), tr = App.earcut(rings.map(r => r.map(p => ({ x: p[0], y: p[1] })))), v = [], t = D.t;
    tr.tris.forEach(q => { let [a, b, c] = q.map(i => tr.V[i]); if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) { const m = b; b = c; c = m; } v.push(a[0], a[1], t, b[0], b[1], t, c[0], c[1], t, a[0], a[1], 0, c[0], c[1], 0, b[0], b[1], 0); });
    rings.forEach(r => r.forEach((a, i) => { const b = r[(i + 1) % r.length]; v.push(a[0], a[1], 0, b[0], b[1], 0, b[0], b[1], t, a[0], a[1], 0, b[0], b[1], t, a[0], a[1], t); }));
    return v;
  }
  const no = () => { if (App.toast) App.toast(T('Kein Ruderhebel vorhanden.')); };
  // list: [{ i, D }]
  function saveDxf(list) { const t = plateDxf(list.map(q => q.D)); if (!t) { no(); return; } if (App.exportViaPicker) App.exportViaPicker('Ruderhebel' + (list.length === 1 ? '_S' + (list[0].i + 1) : '') + '.dxf', t, 'application/dxf', 'svDxf'); }
  function toCad(list) { const t = plateDxf(list.map(q => q.D)); if (!t || !App.cadImportDxfText) { no(); return; } App.cadImportDxfText(t, T('Ruderhebel')); if (App.switchView && document.getElementById('cadView')) App.switchView('cad'); }
  async function saveStl(list) {
    const L = []; list.forEach(q => { const v = solid(q.D); for (let k = 0; k < q.D.n; k++) L.push({ name: 'Ruderhebel_S' + (q.i + 1) + (q.D.n > 1 ? '_' + (k + 1) : '') + '.stl', v }); });
    if (!L.length) { no(); return; }
    if (App.stlSaveMany) await App.stlSaveMany(L, 'svStl', { name: 'Ruderhebel.3mf' });
    else if (App.download && App.stlBinary) for (const it of L) await App.download(it.name, App.stlBinary(it.v), 'model/stl', 'svStl');
  }
  // Zeichnung mit Knöpfen neben dem Schnitt; one()/all() liefern die Listen für den Export
  function card(row, one, all) {
    const w = document.createElement('div'); w.style.cssText = 'flex:0 1 330px;min-width:260px';
    const h = document.createElement('div'); h.style.cssText = 'font-size:11px;color:#9aa7b8;margin-bottom:2px'; h.textContent = T('Ruderhebel');
    const bar = document.createElement('div'); bar.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:3px;font-size:12px';
    const btn = (t, tip, fn) => { const b = document.createElement('button'); b.textContent = T(t); b.title = T(tip); b.style.padding = '2px 7px'; b.onclick = fn; bar.appendChild(b); };
    btn('DXF', 'Kontur und Bohrungen in der eingestellten Stückzahl als DXF', () => saveDxf(one()));
    btn('STL / 3MF', 'Platte als STL oder 3MF speichern (mit Vorschau)', () => saveStl(one()));
    if (App.cadImportDxfText) btn('In CAD', 'Kontur in die CAD-Bearbeitung laden (ersetzt deren Inhalt nach Rückfrage)', () => toCad(one()));
    btn('Alle als DXF', 'Ruderhebel aller Servos in einer DXF-Datei', () => saveDxf(all()));
    const cv = document.createElement('canvas'); cv.style.cssText = 'width:100%;height:230px;display:block;background:#10141a;border-radius:4px';
    w.append(h, bar, cv); row.appendChild(w); return cv;
  }
  window.Ruderhebel = { isOn, menu, design, report, overlay, sketch, card, _test: { outline, solid, plateDxf, PRESETS } };
})();
