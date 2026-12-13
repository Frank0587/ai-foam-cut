/* ribs.js — Rippendesigner, Nasenschablone, Rippen als STL  (@@split-module, ausgelagert aus app.js)
 * Namen aus früher geladenen Dateien werden unten aus window.App gebunden;
 * Namen aus app.js (lädt später) laufen als App.<name>. */
(function () {
  'use strict';
  const App = (window.App = window.App || {});
  const { T, applyView, dashFor, deloopPoly, parseNum, polyArea, sparAppliesTo, sparFromLE, sparOnProfile, sparPolys } = App;
  const { sparRange, sparSize, sparYc, state, stationLE, stationZ, surfaceAtX } = App;
  // Demo-Build: Rippen ansehen und maßlich prüfen ja, STL-Export nein.
  const DEMO = App.demoFeature('rib', 'Demo-Version: Der STL-Export des Rippendesigners ist in dieser Ausgabe nicht enthalten.');
  // ---------- Rippendesigner (rib) -------------------------------------
  // Leitet aus dem bestehenden Tragflächendesign an mehreren Spannweiten-
  // positionen Rippen (Querschnitte) ab. Die Kontur an einer Station ist die
  // lineare Überblendung von Wurzel- und Außenprofil des zugehörigen Schnitt-
  // paneels (wing.cuts) — genau die Fläche, die auch geschnitten würde. Vorerst
  // nur Vorschau; Export folgt.
  function ribCfg() {
    const c = state.cfg;
    if (!c.rib) c.rib = {};
    const r = c.rib;
    if (r.mode == null) r.mode = 'perSeg';       // 'perSeg' = Anzahl je Segment, 'spacing' = Abstand mm
    if (r.perSeg == null) r.perSeg = 3;
    if (r.spacing == null) r.spacing = 100;
    if (r.atJoints == null) r.atJoints = true;   // Rippe an Wurzel, Segmentstößen und Rand erzwingen
    if (r.sheetMode == null) r.sheetMode = 'wing'; // 'wing' | 'global' | 'perRib'
    if (r.sheet == null) r.sheet = 2;            // globale Beplankungsdicke (mm)
    if (r.showCore == null) r.showCore = true;   // Kernlinie (nach Beplankungsabzug) zeigen
    if (r.coreTe == null) r.coreTe = 'blunt';     // Kernende bei stumpfer Endleiste: 'blunt' (senkrecht) | 'sharp' (spitz)
    if (!r.sheetPer) r.sheetPer = {};            // je-Rippe-Werte, Schlüssel = Stationsindex
    if (!Array.isArray(r.manualZ)) r.manualZ = null;  // Positionen (mm) im Modus 'manual'
    if (r.showSpars == null) r.showSpars = true;      // Holmausschnitte in den Rippen zeigen
    if (!r.sparHide) r.sparHide = {};                 // ausgeblendete Holme (Index -> true)
    if (!r.tpl) r.tpl = {};                           // Nasenschablone (Schleifhilfe)
    const t = r.tpl;
    if (t.front == null) t.front = 12;   // Überstand vor der Nase (mm)
    if (t.back == null) t.back = 25;     // Tiefe über die Rippe nach hinten ab Nase (mm)
    if (t.height == null) t.height = 40; // Höhe des Rechtecks (mm)
    if (t.thick == null) t.thick = 8;    // Dicke der Schablone / Extrusion (mm)
    if (t.numDepth == null) t.numDepth = 1; // Tiefe der eingelassenen Nummer (mm)
    if (t.numSize == null) t.numSize = 8;   // Ziffernhöhe (mm)
    // Nur die Tiefe nach hinten wahlweise in % der Profillänge ('mm' | 'pct');
    // Überstand, Höhe und Ziffernhöhe sind immer mm. Bis 2026-11-28 schaltete
    // sizeMode alle vier Maße gemeinsam um — alte 'pct'-Stände werden einmalig
    // übernommen: Tiefe bleibt in %, die übrigen drei werden mit der Sehne der
    // Wurzelrippe in mm umgerechnet (ohne Tragfläche: Standardwerte).
    if (t.backMode == null) {
      t.backMode = t.sizeMode === 'pct' ? 'pct' : 'mm';
      if (t.sizeMode === 'pct') {
        const ch = ribRefChord(), mm = (v, d) => ch ? Math.round((v || 0) / 100 * ch * 10) / 10 : d;
        t.front = mm(t.front, 12); t.height = mm(t.height, 40); t.numSize = mm(t.numSize, 8);
      }
    }
    delete t.sizeMode;
    if (t.show == null) t.show = true;   // Umriss in der Rippen-Galerie zeigen
    // Rib-eigene Profil-Einstellungen (gelten NUR im Rippendesigner):
    if (r.points == null) r.points = 160;   // Profilpunkte je Rippe
    if (r.teThk == null) r.teThk = 0;       // Endleistendicke (mm), 0 = spitz
    if (r.stlThick == null) r.stlThick = 3; // Dicke der Rippe beim STL-Export (mm)
    if (r.stlSpars == null) r.stlSpars = true; // Holmausschnitte als Löcher im STL
    // Halbrippen: Teil vorne/hinten entlang senkrechter Schnitte.
    if (!r.half) r.half = {};
    const hf = r.half;
    if (hf.mode == null) hf.mode = 'full';   // 'full' | 'front' | 'rear' | 'both'
    if (hf.posMode == null) hf.posMode = 'pct'; // 'pct' (ab Nase) | 'mm'
    if (hf.frontPos == null) hf.frontPos = 30;  // Trennung vorderer Teil
    if (hf.rearPos == null) hf.rearPos = 60;    // Trennung hinterer Teil
    // Schräge Wurzelrippe des ersten Segments (z. B. Rumpf mit Einschnürung):
    // Winkel im Grundriss (°, + = Nase nach außen, − = Endleiste nach außen). Die Schräge geht
    // immer zu Lasten des Werkstücks: das hintere bzw. vordere Ende bleibt an der Wurzel stehen.
    if (r.rootSkew == null) r.rootSkew = 0;
    if (r.rootShift == null) r.rootShift = 0;   // Wurzelrippe parallel nach außen eingerückt (mm, Spannweite)
    if (r.useStege == null) r.useStege = false; // Rippen an den Stegen aus dem Reiter Steghöhen stutzen
    if (r.noseBar == null) r.noseBar = true;    // Nasenabschnitt aus dem Kerndesign übernehmen (falls dort an)
    return r;
  }
  // Nasenabschnitt aus dem Kerndesign (nasenleiste.js: Vierkant-Tasche bzw. gerader
  // Abschnitt) für eine Rippe; null = aus bzw. Segment ohne Gruppe. Kantenlänge/Tiefe
  // nach Lage in Tragfläche/Segmentgruppe wie beim Kernschnitt (schräge Wurzelrippe:
  // Lage der Parallelverschiebung). Bezug = Außenprofil o.pts.
  function ribNoseBar(st, o) {
    if (!App.noseBarRib || ribCfg().noseBar === false || !o || !o.pts) return null;
    return App.noseBarRib(o.pts, st.seg, o.skew ? (o.skew.span ? o.skew.shift / o.skew.span : 0) : st.t);
  }
  // Rippenkontur (Außen- oder Kernkontur) mit dem Nasenabschnitt; ohne Treffer unverändert
  // (nb.miss zählt dann für den Hinweis in der Vorschau).
  function ribNoseClip(nb, poly) {
    if (!nb || !poly) return poly;
    const r = nb.clip(poly);
    if (!r) { nb.miss = true; return poly; }
    return r;
  }
  // Das eigentliche Rippenteil einer Station (STL, CAD, Fräse): bei Beplankung IMMER die
  // innere Kontur (Profil minus Beplankung, Kernende nach rc.coreTe), mit Nasenabschnitt.
  // outer = Außenkontur (mit Nasenabschnitt) nur als Bezug, sheeted = Beplankung da.
  function ribPart(st, o, idx) {
    const rc = ribCfg(), sh = ribSheet(st, idx), sheeted = !!(sh && (sh.top || sh.bot));
    const inner = sheeted ? (ribInset(o.pts, sh.top, sh.bot, rc.coreTe === 'sharp', sh.dbox) || o.pts) : o.pts;
    const nb = ribNoseBar(st, o);
    return { body: ribNoseClip(nb, inner), outer: ribNoseClip(nb, o.pts), sheeted, sh };
  }
  // Setzt die Handpositionen aus den aktuell berechneten Stationen (beim ersten
  // Wechsel in den Modus „von Hand"), damit man von einer sinnvollen Verteilung
  // aus weiterarbeitet statt bei null.
  function ribSeedManual(fromMode) {
    const rc = ribCfg();
    if (Array.isArray(rc.manualZ) && rc.manualZ.length) return;
    ribReseedManual(fromMode);
  }
  // Positionen aus einer gleichmäßigen Verteilung (Standard: perSeg) übernehmen —
  // überschreibt vorhandene Handwerte.
  function ribReseedManual(fromMode) {
    const rc = ribCfg();
    const prev = rc.mode;
    rc.mode = (fromMode && fromMode !== 'manual') ? fromMode : 'perSeg';
    const st = ribStations(); rc.mode = prev;
    rc.manualZ = st.list.map(s => Math.round(s.z * 10) / 10);
  }
  // Stationen (absolute Spannweite z, Segment und lokaler Anteil t) der Rippen.
  function ribStations() {
    const rc = ribCfg(), segs = state.segments;
    const z0 = []; let acc = 0;
    segs.forEach(s => { z0.push(acc); acc += (s.span || 0); });
    const total = acc;
    const locate = z => {
      for (let i = 0; i < segs.length; i++) {
        const a = z0[i], sp = segs[i].span || 0;
        if (z <= a + sp + 1e-6) return { seg: i, t: sp ? Math.max(0, Math.min(1, (z - a) / sp)) : 0 };
      }
      const li = Math.max(0, segs.length - 1); return { seg: li, t: 1 };
    };
    let zs = [];
    if (rc.mode === 'manual') {
      zs = (rc.manualZ || []).slice();
    } else if (rc.mode === 'spacing') {
      const sp = Math.max(5, rc.spacing || 100);
      for (let z = 0; z <= total + 1e-6; z += sp) zs.push(z);
      if (!zs.length || zs[zs.length - 1] < total - 1e-6) zs.push(total);
    } else {
      const n = Math.max(2, Math.round(rc.perSeg || 3));
      segs.forEach((s, i) => { const sp = s.span || 0; for (let k = 0; k < n; k++) zs.push(z0[i] + sp * k / (n - 1)); });
    }
    if (rc.atJoints && rc.mode !== 'manual') { zs.push(0); z0.forEach((z, i) => { if (i > 0) zs.push(z); }); zs.push(total); }
    zs = zs.filter(z => z >= -1e-6 && z <= total + 1e-6).sort((a, b) => a - b);
    const out = [];
    zs.forEach(z => { if (!out.length || Math.abs(z - out[out.length - 1].z) > 1.0) out.push(Object.assign({ z }, locate(z))); });
    return { list: out, total };
  }
  // Rippenkontur (mm) an einer Station: punktweise Überblendung Wurzel/Außen,
  // danach rib-eigene Endleistendicke und Profilpunktzahl angewandt.
  function ribOutline(st) {
    const cut = App.wing.cuts[Math.min(st.seg, App.wing.cuts.length - 1)];
    const r = cut.root.pts, tp = cut.tip.pts, N = Math.min(r.length, tp.length);
    const sk = ribRootSkew(st);
    if (sk) {
      // Schräger Schnitt durch das (geradlinige) Paneel des ersten Segments.
      // Je Profilpunkt i liegt die Fläche auf der Geraden r_i → tp_i; die Rippen-
      // ebene im Grundriss ist z = -(x - xP)·tanα. Beides linear in t → exakt
      // auflösbar (t ≥ 0, die Rippe liegt im Werkstück).
      // x der Rippe = wahre Länge in der Rippenebene (nicht gestreckt).
      let pts = [];
      for (let i = 0; i < N; i++) {
        const t = sk.tAt(r[i].x, tp[i].x - r[i].x);
        pts.push({ x: (r[i].x + (tp[i].x - r[i].x) * t - sk.xP) / sk.cb, y: r[i].y + (tp[i].y - r[i].y) * t });
      }
      pts = ribProcessOutline(pts);
      const xs = pts.map(p => p.x);
      return { pts, chord: Math.max.apply(null, xs) - Math.min.apply(null, xs), skew: sk };
    }
    let pts = [];
    for (let i = 0; i < N; i++) pts.push({ x: r[i].x + (tp[i].x - r[i].x) * st.t, y: r[i].y + (tp[i].y - r[i].y) * st.t });
    const chord = cut.root.chord + (cut.tip.chord - cut.root.chord) * st.t;
    pts = ribProcessOutline(pts);
    return { pts, chord };
  }
  // Drehpunkt der schrägen Wurzelrippe (Anteil der Sehne ab Nase): das Ende, das an der
  // Wurzel bleibt, damit die Rippe ganz im Werkstück liegt (+ → Endleiste, − → Nase).
  function ribRootSkewRef(a) { return a > 0 ? 1 : 0; }
  // Parallelverschiebung der Wurzelrippe nach außen (mm), höchstens 90 % des ersten Segments.
  function ribRootShift() {
    const span = (state.segments[0] && state.segments[0].span) || 0;
    return Math.max(0, Math.min(0.9 * span, +ribCfg().rootShift || 0));
  }
  // Schrägstellung/Einrückung der Wurzelrippe (nur Station an der Wurzel des ersten Segments).
  // Rippenebene im Grundriss: z = zS − (x − xP)·tanα, zS = Parallelverschiebung, xP = Drehpunkt
  // auf der Sehne bei zS (lokale Paneel-x). tAt(x0, dx) = Paneel-Parameter t, an dem die
  // Gerade x0 + dx·t die Rippenebene trifft.
  function ribRootSkew(st) {
    const rc = ribCfg(), a = +rc.rootSkew || 0;
    if (st.seg !== 0 || st.z > 0.5 || !App.wing || !App.wing.cuts.length) return null;
    const cut = App.wing.cuts[0], span = (state.segments[0] && state.segments[0].span) || 0;
    if (!(span > 0)) return null;
    const zS = ribRootShift();
    if (!a && !zS) return null;
    const ext = pts => { const xs = pts.map(p => p.x); return [Math.min.apply(null, xs), Math.max.apply(null, xs)]; };
    const [leR, teR] = ext(cut.root.pts), [leT, teT] = ext(cut.tip.pts), tS = zS / span;
    const le = leR + (leT - leR) * tS, te = teR + (teT - teR) * tS;
    const f = ribRootSkewRef(a);
    const k = Math.tan(a * Math.PI / 180), cb = Math.cos(a * Math.PI / 180), xP = le + f * (te - le);
    const tAt = (x0, dx) => { const den = span + dx * k; return Math.abs(den) > 1e-6 ? (zS - (x0 - xP) * k) / den : tS; };
    return { angle: a, shift: zS, k, cb, xP, span, tAt };
  }
  // Holmlage ab Nase (mm) in der Rippe. Bei schräger Wurzelrippe dort, wo die
  // Rippenebene die Holmachse schneidet, als wahre Länge in der Rippenebene.
  function ribSparFL(sp, st, o) {
    const fr = sparFromLE(sp, st.seg, 'root'), ft = sparFromLE(sp, st.seg, 'tip');
    const sk = o && o.skew;
    if (!sk) return fr + (ft - fr) * st.t;
    const cut = App.wing.cuts[0];
    const leR = Math.min.apply(null, cut.root.pts.map(p => p.x)), leT = Math.min.apply(null, cut.tip.pts.map(p => p.x));
    const x0 = leR + fr, dx = (leT - leR) + (ft - fr), t = sk.tAt(x0, dx);
    const u = (x0 + dx * t - sk.xP) / sk.cb;
    return u - Math.min.apply(null, o.pts.map(p => p.x));
  }
  // Endleistendicke (stumpfe EL) + Neuabtastung mit rib-eigener Profilpunktzahl.
  // Beides gilt NUR im Rippendesigner (ändert die Tragfläche nicht).
  //
  // Damit die Endleiste GENAU wie im Tragflächendesigner aussieht, wird exakt
  // dieselbe Methode wie im Profil-Editor benutzt: erst auf die rib-eigene
  // Punktzahl neu abtasten, dann thickenTE() — Ober- und Unterseite werden um
  // die Nase gedreht, bis die Endleiste um teThk aufklafft (Ober +½ hoch, Unter
  // −½ runter). Die Nase und die Mitte der Endleiste bleiben dabei fest, sodass
  // das Profil normiert bleibt (Sehnenlinie unverändert).
  function ribProcessOutline(pts) {
    const rc = ribCfg();
    const teThk = Math.max(0, rc.teThk || 0);
    const Npts = Math.max(20, Math.round(rc.points || 160));
    let rs = Airfoil.resample(pts, Npts);
    // targetFrac von thickenTE ist der senkrechte EL-Spalt in denselben
    // Einheiten wie die Punkte (hier mm) — also direkt die Endleistendicke.
    if (teThk > 0) { const t = App.thickenTE(rs, teThk); t.name = rs.name; rs = t; }
    return ribTeVertical(rs);
  }
  // Endleiste der Rippe IMMER senkrecht: Manche (v. a. DXF-)Profile enden oben
  // und unten bei verschiedenem x (z. B. 1.0027 / 0.9973). Ohne Aufdickung ist das
  // ein flacher Zipfel, mit Aufdickung (Drehung um die Nase) eine SCHRÄGE
  // Endleiste. Daher werden Ober- und Unterseite am vorderen der beiden Enden
  // senkrecht abgeschnitten (Punkt 0 = Ende oben, letzter Punkt = Ende unten).
  function ribTeVertical(p) {
    const N = p.length; if (N < 4) return p;
    let iLE = 0; for (let i = 1; i < N; i++) if (p[i].x < p[iLE].x) iLE = i;
    const xc = Math.min(p[0].x, p[N - 1].x);
    if (Math.abs(p[0].x - p[N - 1].x) < 1e-6) return p;
    let j = 0; while (j < iLE && p[j].x > xc + 1e-9) j++;
    let k = N - 1; while (k > iLE && p[k].x > xc + 1e-9) k--;
    const at = (a, b) => { const t = (xc - a.x) / ((b.x - a.x) || 1e-9); return { x: xc, y: a.y + t * (b.y - a.y) }; };
    const out = [];
    if (j > 0) out.push(at(p[j - 1], p[j]));
    for (let i = j; i <= k; i++) out.push(p[i]);
    if (k < N - 1) out.push(at(p[k + 1], p[k]));
    out.name = p.name;
    return out;
  }
  // Polygon an einer senkrechten Linie x=xc abschneiden (Sutherland-Hodgman).
  // keepFront=true behält x<=xc (vorderer Teil), sonst x>=xc (hinterer Teil).
  function clipHalfX(poly, xc, keepFront) {
    if (!poly || poly.length < 3) return null;
    const inside = p => keepFront ? p.x <= xc + 1e-9 : p.x >= xc - 1e-9;
    const isec = (a, b) => { const t = (xc - a.x) / ((b.x - a.x) || 1e-9); return { x: xc, y: a.y + t * (b.y - a.y) }; };
    const out = [], n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n], ai = inside(a), bi = inside(b);
      if (ai) { out.push(a); if (!bi) out.push(isec(a, b)); }
      else if (bi) out.push(isec(a, b));
    }
    return out.length >= 3 ? out : null;
  }
  // Trennstelle (absolutes x) aus %-/mm-Angabe ab Nasenleiste, für eine Rippe.
  function ribCutX(pts, chord, posMode, pos) {
    const leX = Math.min.apply(null, pts.map(p => p.x));
    return leX + (posMode === 'mm' ? (pos || 0) : (pos || 0) / 100 * chord);
  }
  // Halbrippen-Stücke einer Rippe: liefert Liste von Klipp-Spezifikationen.
  // Jede Spezifikation = Array von {xc, front}. Leeres Array = ganze Rippe.
  // Mit st und o (Station, ribOutline) werden die Stücke zusätzlich an den Stegen getrennt.
  function ribHalfSpecs(pts, chord, st, o) {
    const hf = ribCfg().half, m = hf.mode || 'full';
    let base;
    if (m === 'full') base = [[]];
    else {
      const xf = ribCutX(pts, chord, hf.posMode, hf.frontPos);
      const xr = ribCutX(pts, chord, hf.posMode, hf.rearPos);
      if (m === 'front') base = [[{ xc: xf, front: true }]];
      else if (m === 'rear') base = [[{ xc: xr, front: false }]];
      // both: vorderes Stück (bis xf) UND hinteres Stück (ab xr)
      else base = [[{ xc: xf, front: true }], [{ xc: xr, front: false }]];
    }
    const iv = st ? ribStegIntervals(pts, st, o) : null;
    if (!iv) return base;
    return base.flatMap(spec => iv.map(q => spec.concat(q)));   // q = Liste von {xc, front}
  }
  // Stege aus dem Reiter Steghöhen, solange Tragfläche und Angaben gleich bleiben.
  let ribStegCache = null;
  function ribStegeData() {
    if (!App.StegApi || !ribCfg().useStege || !App.wing) return null;
    const A = App.StegApi, G = A.geo(); if (!G) return null;
    const c = A.cfg(), key = JSON.stringify(c);
    if (!ribStegCache || ribStegCache.wing !== App.wing || ribStegCache.key !== key)
      ribStegCache = { wing: App.wing, key, G, list: A.allStege(G, c) };
    return ribStegCache;
  }
  // Bänder der Stege in der Rippe, [lo, hi] in Rippen-x. Die Stegbreite zählt in Sehnenrichtung.
  function ribStegBands(st, o) {
    const D = ribStegeData(); if (!D) return [];
    const q = D.G.segs[Math.min(st.seg, D.G.segs.length - 1)], sk = o && o.skew, out = [];
    D.list.forEach(d => {
      const w = App.StegApi.webOf(d.st, d.kind);
      if (!(w > 0) || !(d.b > d.a)) return;
      if (sk) {
        // Schräge Wurzelrippe: dort, wo die Rippenebene die Stegbahn im ersten Segment trifft
        const f = p => p.z - sk.shift + (p.x - sk.xP) * sk.k;
        for (let i = 1; i < d.path.length; i++) {
          const p0 = d.path[i - 1], p1 = d.path[i], f0 = f(p0), f1 = f(p1);
          if (p0.z > q.z1 || f0 * f1 > 0) continue;
          const x = p0.x + (p1.x - p0.x) * (f0 !== f1 ? f0 / (f0 - f1) : 0), u = (x - sk.xP) / sk.cb;
          out.push([u - w / 2 / sk.cb, u + w / 2 / sk.cb]);
          break;
        }
        return;
      }
      const z = q.z0 + (q.z1 - q.z0) * st.t;
      if (z < d.a - 1e-6 || z > d.b + 1e-6) return;
      const x = d.at(z, 0).x - q.le0;
      out.push([x - w / 2, x + w / 2]);
    });
    return out;
  }
  // Was von der Rippe zwischen den Stegen bleibt, als Klipp-Spezifikationen; null = kein Steg in der Rippe.
  function ribStegIntervals(pts, st, o) {
    const xs = pts.map(p => p.x), x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    const bands = ribStegBands(st, o).filter(b => b[1] > x0 && b[0] < x1).sort((a, b) => a[0] - b[0]);
    if (!bands.length) return null;
    const out = []; let lo = x0;
    bands.concat([[x1, x1]]).forEach(b => {
      if (b[0] - lo >= 1) {   // Reste unter 1 mm lassen sich nicht bauen
        const spec = [];
        if (lo > x0) spec.push({ xc: lo, front: false });
        if (b[0] < x1) spec.push({ xc: b[0], front: true });
        out.push(spec);
      }
      lo = Math.max(lo, b[1]);
    });
    return out;
  }
  function applyHalfSpec(poly, spec) {
    let p = poly;
    for (const c of spec) { p = clipHalfX(p, c.xc, c.front); if (!p) return null; }
    return p;
  }
  // Wirksame Beplankung (oben/unten, mm) einer Rippe je nach Quelle.
  function ribSheet(st, idx) {
    const rc = ribCfg();
    if (rc.sheetMode === 'global') return { top: rc.sheet || 0, bot: rc.sheet || 0 };
    if (rc.sheetMode === 'perRib') { const g = rc.sheet || 0, v = rc.sheetPer[idx]; const t = (v == null ? g : v); return { top: t, bot: t }; }
    const sf = App.sheetFor(state.segments[st.seg]);   // 'wing' — aus dem Tragflächendesign
    const r = { top: sf.root.top + (sf.tip.top - sf.root.top) * st.t, bot: sf.root.bot + (sf.tip.bot - sf.root.bot) * st.t };
    // „Nur D-Box" aus dem Tragflächendesign mitnehmen (Länge zwischen Wurzel/Rand interpoliert).
    if (sf.root.dbox > 0) r.dbox = sf.root.dbox + ((sf.tip.dbox || sf.root.dbox) - sf.root.dbox) * st.t;
    return r;
  }
  // Kernlinie (Kontur nach Beplankungsabzug): echter, senkrechter (normalen-)
  // Versatz der Profilkontur nach innen — Oberseite um `top`, Unterseite um `bot`,
  // um die Nase stetig überblendet. Dadurch bleibt die NASE RUND (die frühere
  // Spalten-Abtastung erzeugte dort eine gerade Linie). Wo die Restdicke ≤ 0 wird
  // (dünne/spitze Endleiste, spitze Nase), kreuzt sich der Versatz — deloopPoly
  // schneidet das sauber heraus, sodass der Kern dort schlüssig endet.
  function ribInset(pts, top, bot, sharp, dbox) {
    if (!(top > 0) && !(bot > 0)) return null;
    // „Nur D-Box": Kern über denselben Versatz wie der Kernschnitt (Stufe senkrecht zum Profil).
    if (dbox > 0 && dbox < 1 && App.sparCoreFromSheet) {
      const c = App.sparCoreFromSheet(pts, { top, bot, dbox });
      if (c && c.length > 2) return c;
    }
    const n = pts.length; if (n < 3) return null;
    const s = polyArea(pts) > 0 ? 1 : -1;
    // Lokale Beplankungsdicke an einem Punkt: unten `bot`, oben `top`, dazwischen
    // (um die Nase) linear über die senkrechte Lage im Profil überblendet.
    const thickAt = p => {
      const su = surfaceAtX(pts, p.x);
      let w = 0.5;
      if (su && su.top - su.bot > 1e-6) w = Math.max(0, Math.min(1, (p.y - su.bot) / (su.top - su.bot)));
      return bot + (top - bot) * w;
    };
    const nrm = (a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1; return { x: s * (-dy) / l, y: s * (dx) / l }; };
    // Je Kante um die (gemittelte) lokale Dicke nach innen versetzen.
    const E = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n], no = nrm(a, b), d = (thickAt(a) + thickAt(b)) * 0.5;
      E.push({ px: a.x + no.x * d, py: a.y + no.y * d, dx: b.x - a.x, dy: b.y - a.y });
    }
    let off = [];
    for (let i = 0; i < n; i++) {
      const e1 = E[(i - 1 + n) % n], e2 = E[i], den = e1.dx * e2.dy - e1.dy * e2.dx;
      if (Math.abs(den) > 1e-9) {
        const t = ((e2.px - e1.px) * e2.dy - (e2.py - e1.py) * e2.dx) / den;
        off.push({ x: e1.px + t * e1.dx, y: e1.py + t * e1.dy });
      } else {
        const n1 = nrm(pts[(i - 1 + n) % n], pts[i]), n2 = nrm(pts[i], pts[(i + 1) % n]);
        let nx = n1.x + n2.x, ny = n1.y + n2.y; const l = Math.hypot(nx, ny) || 1, d = thickAt(pts[i]);
        off.push({ x: pts[i].x + nx / l * d, y: pts[i].y + ny / l * d });
      }
    }
    // Gültigkeits-Filter (robust bei kleinen Rippen / dünner Endleiste): Ein
    // Versatzpunkt ist nur gültig, wenn er zu JEDER Originalkante mindestens den
    // lokalen Abzug (der Kante) Abstand hält. Wo die Restdicke ≤ 0 wird, „stülpt"
    // sich der Versatz um und die Punkte liegen zu nah an der Gegenseite — sie
    // werden entfernt; die verbleibenden Ober-/Unterketten schließen sich direkt.
    // Erst danach räumt deloopPoly kleine Restkreuzungen auf (vorher konnte es bei
    // mehrfach überlappenden Schleifen das falsche Stück behalten).
    const segDist = (p, a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
      let t = L2 > 1e-12 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    };
    const tol = Math.max(0.01, 0.03 * Math.max(top, bot));
    const inside = q => {                       // Punkt im Originalprofil (Strahltest)
      let c = false;
      for (let k = 0, m = n - 1; k < n; m = k++) {
        const a = pts[k], b = pts[m];
        if ((a.y > q.y) !== (b.y > q.y) && q.x < (b.x - a.x) * (q.y - a.y) / (b.y - a.y) + a.x) c = !c;
      }
      return c;
    };
    const valid = off.filter(q => {
      if (!inside(q)) return false;            // Ausreißer (fast parallele Kanten → Schnittpunkt weit weg)
      for (let k = 0; k < n; k++) {
        const a = pts[k], b = pts[(k + 1) % n];
        const dk = (thickAt(a) + thickAt(b)) * 0.5;
        if (segDist(q, a, b) < dk - tol) return false;
      }
      return true;
    });
    if (valid.length < 3) return null;
    off = deloopPoly(valid);
    if (!off || off.length < 3) return null;
    // Kernende (Endleiste des Kerns), wählbar:
    //   sharp = Ober- und Unterseite bis zu ihrem Schnittpunkt verlängern → spitz
    //           (bei stumpfer Endleiste ggf. über die Profil-Endleiste hinaus);
    //   blunt = senkrecht abschneiden am vorderen der beiden Kettenenden.
    // Hintergrund: Läuft die Restdicke vor der Endleiste auf 0, enden Ober- und
    // Unterkette an verschiedenen x — die schließende Kante wäre sonst schräg.
    {
      const m = off.length; let k = 0;
      for (let i = 1; i < m; i++) if (off[i].x > off[k].x) k = i;
      const wOf = p => { const su = surfaceAtX(pts, p.x); return (su && su.top - su.bot > 1e-6) ? (p.y - su.bot) / (su.top - su.bot) : 0.5; };
      const ia = (k - 1 + m) % m, ib = (k + 1) % m, wk = wOf(off[k]);
      const acrossPrev = Math.abs(wOf(off[ia]) - wk) > Math.abs(wOf(off[ib]) - wk);
      // A = off[k] (Kettenende 1), B = Nachbar auf der Gegenseite (Kettenende 2),
      // A2/B2 = jeweils der Punkt davor auf der eigenen Kette.
      const iB = acrossPrev ? ia : ib, iA2 = acrossPrev ? ib : ia, iB2 = acrossPrev ? (ia - 1 + m) % m : (ib + 1) % m;
      const A = off[k], B = off[iB], A2 = off[iA2], B2 = off[iB2];
      const vert = Math.abs(B.x - A.x) <= 1e-6;
      if (sharp) {
        const d1x = A.x - A2.x, d1y = A.y - A2.y, d2x = B.x - B2.x, d2y = B.y - B2.y;
        const den = d1x * d2y - d1y * d2x;
        let X = null;
        if (Math.abs(den) > 1e-12) {
          const t = ((B.x - A.x) * d2y - (B.y - A.y) * d2x) / den;
          X = { x: A.x + t * d1x, y: A.y + t * d1y };
        }
        if (X && X.x >= A.x - 1e-6 && isFinite(X.x) && isFinite(X.y)) {
          const res = [];
          const iIns = acrossPrev ? iB : k;              // X folgt auf diesen Punkt (Reihenfolge B,X,A bzw. A,X,B)
          for (let i = 0; i < m; i++) {
            if (!(vert && (i === k || i === iB))) res.push(off[i]);   // senkrechte Schlusskante entfällt
            if (i === iIns) res.push(X);
          }
          off = res;
        } else if (!vert) { const cut = clipHalfX(off, B.x, true); if (cut && cut.length >= 3) off = cut; }
      } else if (!vert) {
        const cut = clipHalfX(off, B.x, true); if (cut && cut.length >= 3) off = cut;
      }
    }
    off.closed = true;
    return off;
  }
  function ribModeLabel(m) { return T(({ wing: 'aus Tragfläche', global: 'global', perRib: 'je Rippe' })[m] || m); }

  // ===== Nasenschablone (Schleifhilfe) =================================
  // 2D-Negativ der Nase: ein Rechteck über die Rippe (Überstand vorne,
  // Tiefe nach hinten, Höhe) mit ausgeschnittener Profilnase; als extrudierte
  // STL mit eingelassener, aufsteigender Nummer.
  //
  // Triangulierung (earcut mit Löchern) liegt im Kern: earcut.js → App.earcut.
  function triangulate(rings) { return App.earcut(rings); }

  // --- 7-Segment-Ziffern als Rechtecke (für die eingelassene Nummer) ----
  const SEG7 = { '0': 'ABCDEF', '1': 'BC', '2': 'ABGED', '3': 'ABGCD', '4': 'FGBC', '5': 'AFGCD', '6': 'AFGEDC', '7': 'ABC', '8': 'ABCDEFG', '9': 'ABCFGD' };
  function digitRects(ch, ox, oy, dw, dh) {
    const s = Math.min(dw, dh) * 0.18, e = s * 0.16;   // Strichstärke, Trennspalt
    const R = (x0, y0, x1, y1) => [{ x: x0 + e, y: y0 + e }, { x: x1 - e, y: y0 + e }, { x: x1 - e, y: y1 - e }, { x: x0 + e, y: y1 - e }];
    const seg = {
      A: [ox + s, oy + dh - s, ox + dw - s, oy + dh], B: [ox + dw - s, oy + dh / 2, ox + dw, oy + dh - s],
      C: [ox + dw - s, oy + s, ox + dw, oy + dh / 2], D: [ox + s, oy, ox + dw - s, oy + s],
      E: [ox, oy + s, ox + s, oy + dh / 2], F: [ox, oy + dh / 2, ox + s, oy + dh - s],
      G: [ox + s, oy + dh / 2 - s / 2, ox + dw - s, oy + dh / 2 + s / 2]
    };
    return (SEG7[ch] || '').split('').map(k => R.apply(null, seg[k]));
  }
  // Ziffern-Rechtecke einer Zahl, zentriert in region {x0,y0,x1,y1}.
  function numberRects(num, region) {
    const str = String(num), n = str.length;
    const availH = region.y1 - region.y0, availW = region.x1 - region.x0;
    // Höhe = frei gewählte Ziffernhöhe (mm, ggf. aus % aufgelöst in region.numH).
    // Nur ein Sicherheits-Clamp an die Regionhöhe, damit die Vertiefung im Material bleibt.
    const wantH = region.numH != null ? region.numH : Math.max(1, ribCfg().tpl.numSize);
    const dh = Math.min(wantH, availH - 1.5);
    let dw = dh * 0.62, gap = dw * 0.32;
    let totW = n * dw + (n - 1) * gap;
    // Bei Platzmangel NUR die Breite stauchen — die Höhe bleibt wie gewählt.
    if (totW > availW - 1.5) { const k = (availW - 1.5) / totW; dw *= k; gap *= k; totW = n * dw + (n - 1) * gap; }
    let ox = (region.x0 + region.x1) / 2 - totW / 2;
    const oy = (region.y0 + region.y1) / 2 - dh / 2;
    let rects = [];
    for (let i = 0; i < n; i++) { rects = rects.concat(digitRects(str[i], ox, oy, dw, dh)); ox += dw + gap; }
    return rects;
  }

  // Sehne der Wurzelrippe (mm) für das Umrechnen mm ↔ % der Tiefe nach hinten;
  // 0, solange keine Tragfläche berechnet ist. Ruft ribCfg() NICHT auf (wird
  // aus dessen Altstand-Übernahme heraus benutzt).
  function ribRefChord() {
    try {
      const c = App.wing && App.wing.cuts && App.wing.cuts[0], p = c && c.root && c.root.pts;
      if (!p || p.length < 3) return 0;
      let lo = Infinity, hi = -Infinity;
      p.forEach(q => { if (q.x < lo) lo = q.x; if (q.x > hi) hi = q.x; });
      return hi > lo ? hi - lo : 0;
    } catch (e) { return 0; }
  }

  // --- 2D-Negativ der Nase (in Rippen-mm, LE-Bereich) ------------------
  function ribTemplate2D(pts) {
    const tp = ribCfg().tpl;
    // Nase FEIN auflösen: Kontur auf hohe Punktzahl bringen (Airfoil.resample
    // clustert per Kosinus dicht an der Nasenleiste). Der Nasenbogen wird dann
    // direkt aus diesen echten Konturpunkten gebaut — nicht mehr grob in x
    // abgetastet (dort war die Nase, wo x kaum variiert, viel zu grob).
    const fine = (Airfoil.resample(pts, 400)) || pts;
    const xs = fine.map(p => p.x), leX = Math.min.apply(null, xs), teX = Math.max.apply(null, xs);
    const chord = (teX - leX) || 1;
    // Tiefe nach hinten wahlweise in % der Profillänge (Sehne dieser Rippe),
    // alle übrigen Maße in mm.
    const back = tp.backMode === 'pct' ? (tp.back || 0) / 100 * chord : (tp.back || 0);
    const xF = leX - Math.max(0, tp.front || 0), xR = leX + Math.max(1, back);
    const sR = surfaceAtX(fine, xR); if (!sR) return { ok: false };
    const yc = (sR.top + sR.bot) / 2;
    let H = Math.max(1, tp.height || 0); const need = (sR.top - sR.bot) + 6; if (H < need) H = need;
    const numH = Math.max(1, tp.numSize || 0);   // Ziffernhöhe (mm)
    const yB = yc - H / 2, yT = yc + H / 2;
    // Nasenbogen = alle Konturpunkte mit x<=xR (inkl. exakter Kreuzungen bei xR),
    // in Kontur-Reihenfolge: obere Kreuzung -> Nase -> untere Kreuzung.
    const arc = [], n = fine.length;
    for (let i = 0; i < n; i++) {
      const a = fine[i], b = fine[(i + 1) % n], ai = a.x <= xR, bi = b.x <= xR;
      if (ai) arc.push({ x: a.x, y: a.y });
      if (ai !== bi) { const t = (xR - a.x) / ((b.x - a.x) || 1e-9); arc.push({ x: xR, y: a.y + t * (b.y - a.y) }); }
    }
    if (arc.length < 3) return { ok: false };
    const yUR = arc[0].y, yLR = arc[arc.length - 1].y;
    const ring = [];
    const push = p => { const q = ring[ring.length - 1]; if (!q || Math.hypot(q.x - p.x, q.y - p.y) > 1e-4) ring.push(p); };
    push({ x: xF, y: yB }); push({ x: xR, y: yB });
    for (let i = arc.length - 1; i >= 0; i--) push(arc[i]);   // untere Kreuzung -> Nase -> obere Kreuzung
    push({ x: xR, y: yT }); push({ x: xF, y: yT });
    // Nummer-Bereich: VOR der Rippe, im vorderen Überstand (solider Block vor der
    // Nasenleiste). Ist der Überstand zu schmal, Rückfall auf die obere Leiste
    // über der Nase.
    let region;
    if ((leX - 1) - (xF + 1.5) >= 6)
      region = { x0: xF + 1.5, y0: yB + 1.5, x1: leX - 1, y1: yT - 1.5, numH };
    else
      region = { x0: leX + 2, y0: yUR + 1.5, x1: xR - 1.5, y1: yT - 1.5, numH };
    return { ok: true, ring, region, rect: { xF, xR, yB, yT }, xLE: leX };
  }

  // --- STL: Umriss (ggf. mit Nummer-Taschen) extrudieren ---------------
  // Dreiecks-Array [[A,B,C],…] → Eckpunktfeld (für App.stlSaveMany)
  function trisToVerts(F) {
    const v = new Float32Array(F.length * 9); let o = 0;
    for (const t of F) for (const P of t) { v[o++] = P[0]; v[o++] = P[1]; v[o++] = P[2]; }
    return v;
  }
  function stlFacet(A, B, C) {
    let nx = (B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]);
    let ny = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
    let nz = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    const L = Math.hypot(nx, ny, nz) || 1; nx /= L; ny /= L; nz /= L;
    const f = v => v.map(n => (Math.abs(n) < 1e-9 ? 0 : n).toFixed(4)).join(' ');
    return `facet normal ${f([nx, ny, nz])}\nouter loop\nvertex ${f(A)}\nvertex ${f(B)}\nvertex ${f(C)}\nendloop\nendfacet\n`;
  }
  // Ein Schablonen-Volumen als Dreiecks-Array [[A,B,C],…] (A/B/C = [x,y,z]).
  // yOff verschiebt in Y (Aufreihung). Wird für STL UND 3D-Vorschau genutzt.
  function templateTris(tpl, T, depth, yOff) {
    const F = [];
    const ring = tpl.ring, holes = tpl.holes || [];
    const off = p => [p.x, p.y + yOff];
    const capTop = triangulate([ring].concat(holes));
    const capBot = triangulate([ring]);
    const emitCap = (tr, z, up) => tr.tris.forEach(t => {
      let a = tr.V[t[0]], b = tr.V[t[1]], c = tr.V[t[2]];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if ((up && cross < 0) || (!up && cross > 0)) { const tmp = b; b = c; c = tmp; }
      F.push([[a[0], a[1] + yOff, z], [b[0], b[1] + yOff, z], [c[0], c[1] + yOff, z]]);
    });
    emitCap(capBot, 0, false);       // Unterseite z=0
    emitCap(capTop, T, true);        // Oberseite z=T (mit Löchern)
    const wall = (loop, zLo, zHi) => {
      for (let i = 0; i < loop.length; i++) {
        const p = loop[i], q = loop[(i + 1) % loop.length];
        const P = off(p), Q = off(q);
        F.push([[P[0], P[1], zLo], [Q[0], Q[1], zLo], [Q[0], Q[1], zHi]]);
        F.push([[P[0], P[1], zLo], [Q[0], Q[1], zHi], [P[0], P[1], zHi]]);
      }
    };
    wall(ring, 0, T);
    holes.forEach(hl => {
      const fl = triangulate([hl]);
      fl.tris.forEach(t => { const a = fl.V[t[0]], b = fl.V[t[1]], c = fl.V[t[2]]; F.push([[a[0], a[1] + yOff, T - depth], [b[0], b[1] + yOff, T - depth], [c[0], c[1] + yOff, T - depth]]); });
      wall(hl, T - depth, T);
    });
    return F;
  }
  // Alle Schablonen als ein Dreiecks-Array (mit Y-Aufreihung wie im Export).
  function ribTemplateTris(templates) {
    const tp = ribCfg().tpl, T = Math.max(1, tp.thick), depth = Math.min(tp.numDepth, T - 0.5);
    let all = [], yOff = 0;
    templates.forEach(tpl => { all = all.concat(templateTris(tpl, T, depth, yOff)); yOff += (tpl.rect.yT - tpl.rect.yB) + 15; });
    return all;
  }
  function ribTemplateSTL(templates) {
    let body = '';
    ribTemplateTris(templates).forEach(t => { body += stlFacet(t[0], t[1], t[2]); });
    return 'solid nasenschablonen\n' + body + 'endsolid nasenschablonen\n';
  }
  // Schablonen für die aktuelle Rippenliste erzeugen (mit Nummern).
  function ribCollectTemplates() {
    if (!App.wing || !App.wing.cuts || !App.wing.cuts.length) return [];
    const { list } = ribStations(), templates = [];
    list.forEach((st, i) => {
      const o = ribOutline(st), tpl = ribTemplate2D(o.pts);
      if (!tpl.ok) return;
      tpl.holes = numberRects(i + 1, tpl.region);
      templates.push(tpl);
    });
    return templates;
  }
  // fmt: 'stl' (Standard) oder '3mf' — eine 3MF-Datei, jede Schablone ein eigenes
  // Objekt (im Slicer einzeln verschiebbar), auch bei nur einer Schablone. Das
  // Format ist in der Vorschau vorgewählt und dort noch umschaltbar.
  function exportRibTemplates(fmt) {
    fmt = fmt === '3mf' ? '3mf' : 'stl';
    if (DEMO.blocked()) return;
    if (!App.wing || !App.wing.cuts || !App.wing.cuts.length) { alert(T('Keine Tragfläche.')); return; }
    const templates = ribCollectTemplates();
    if (!templates.length) { alert(T('Keine gültige Nasenschablone erzeugt (Höhe/Tiefe prüfen).')); return; }
    // Wie „Projekt speichern": immer der Windows-Explorer-Dialog zur Wahl des
    // Speicherorts (nicht still in einen gemerkten Ordner schreiben).
    const wt = App.wingFileTag ? App.wingFileTag() : '';   // mehrere Tragflächen: Name voranstellen
    const nm = (wt ? wt + '_' : '') + 'nasenschablonen';
    if (App.stlSaveMany && (templates.length > 1 || fmt === '3mf')) {   // je Schablone ein eigenes Teil (3MF oder STL je Teil)
      const tp = ribCfg().tpl, Tt = Math.max(1, tp.thick), depth = Math.min(tp.numDepth, Tt - 0.5);
      let yOff = 0;
      const list = templates.map((tpl, i) => { const v = trisToVerts(templateTris(tpl, Tt, depth, yOff)); yOff += (tpl.rect.yT - tpl.rect.yB) + 15; return { name: nm + '_' + String(i + 1).padStart(2, '0') + '.stl', v }; });
      App.stlSaveMany(list, 'save', { name: nm, fmt }); return;
    }
    App.exportViaPicker(nm + '.stl', ribTemplateSTL(templates), 'model/stl', 'save');
  }

  // ===== Rippen als STL (Volumenkörper) ================================
  // Jede Rippe (bzw. Halbrippen-Stück) wird als Außenkontur auf die gewählte
  // Dicke extrudiert; Holmausschnitte werden als durchgehende Löcher ausgespart.
  // Ein Körper als Dreiecks-Array; outer/holes bereits auf den lokalen Ursprung
  // geschoben. yOff reiht in Y auf (STL + Vorschau).
  function ribBodyTris(outer, holes, T, yOff) {
    const F = [];
    const cap = triangulate([outer].concat(holes));
    const emitCap = (z, up) => cap.tris.forEach(t => {
      let a = cap.V[t[0]], b = cap.V[t[1]], c = cap.V[t[2]];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if ((up && cross < 0) || (!up && cross > 0)) { const tmp = b; b = c; c = tmp; }
      F.push([[a[0], a[1] + yOff, z], [b[0], b[1] + yOff, z], [c[0], c[1] + yOff, z]]);
    });
    emitCap(0, false);   // Unterseite z=0
    emitCap(T, true);    // Oberseite z=T
    const wall = loop => {
      for (let i = 0; i < loop.length; i++) {
        const p = loop[i], q = loop[(i + 1) % loop.length];
        F.push([[p.x, p.y + yOff, 0], [q.x, q.y + yOff, 0], [q.x, q.y + yOff, T]]);
        F.push([[p.x, p.y + yOff, 0], [q.x, q.y + yOff, T], [p.x, p.y + yOff, T]]);
      }
    };
    wall(outer); holes.forEach(wall);
    return F;
  }
  // Rippenkörper der aktuellen Rippenliste sammeln (Außenkontur + Holmlöcher),
  // je Halbrippen-Stück ein eigener Körper — wie in der Vorschau.
  function ribCollectBodies() {
    if (!App.wing || !App.wing.cuts || !App.wing.cuts.length) return [];
    const rc = ribCfg(), { list } = ribStations(), bodies = [];
    list.forEach(st => {
      const o = ribOutline(st);
      const sparFull = [];
      if (rc.stlSpars) (state.spars || []).forEach((sp, j) => {
        if (rc.sparHide[j] || !sparAppliesTo(sp, st.seg)) return;
        const fl = ribSparFL(sp, st, o);
        const g = sparOnProfile(sp, o.pts, null, fl, sparYc(sp), st.t < 0.5 ? 'root' : 'tip', App.sparCoreFromSheet(o.pts, ribSheet(st, list.indexOf(st))));
        sparPolys(g).forEach(pl => sparFull.push(pl));
      });
      // Beplankte Rippe: der Rippenkörper ist die INNERE Kontur (Profil minus Beplankung).
      const body = ribPart(st, o, list.indexOf(st)).body;   // innere Kontur + Nasenabschnitt
      ribHalfSpecs(o.pts, o.chord, st, o).forEach(spec => {
        const outer = applyHalfSpec(body, spec); if (!outer || outer.length < 3) return;
        const holes = sparFull.map(sp => applyHalfSpec(sp, spec)).filter(h => h && h.length >= 3);
        const xs = outer.map(p => p.x), ys = outer.map(p => p.y);
        const minx = Math.min.apply(null, xs), maxx = Math.max.apply(null, xs);
        const miny = Math.min.apply(null, ys), maxy = Math.max.apply(null, ys);
        bodies.push({ outer, holes, minx, miny, w: maxx - minx, h: maxy - miny });
      });
    });
    return bodies;
  }
  // Alle Rippenkörper als ein Dreiecks-Array (Y-Aufreihung wie beim Export).
  function ribBodyTrisAll(bodies, T) {
    let all = [], yOff = 0;
    bodies.forEach(b => {
      const outer = b.outer.map(p => ({ x: p.x - b.minx, y: p.y - b.miny }));
      const holes = b.holes.map(h => h.map(p => ({ x: p.x - b.minx, y: p.y - b.miny })));
      all = all.concat(ribBodyTris(outer, holes, T, yOff));
      yOff += b.h + 15;
    });
    return all;
  }
  function ribBodySTL(bodies, T) {
    let body = '';
    ribBodyTrisAll(bodies, T).forEach(t => { body += stlFacet(t[0], t[1], t[2]); });
    return 'solid rippen\n' + body + 'endsolid rippen\n';
  }
  // fmt: 'stl' (Standard) oder '3mf' — wie bei den Nasenschablonen: eine 3MF-Datei,
  // jede Rippe (Halbrippe) ein eigenes Objekt, auch bei nur einer Rippe.
  function exportRibBodies(fmt) {
    fmt = fmt === '3mf' ? '3mf' : 'stl';
    if (DEMO.blocked()) return;
    if (!App.wing || !App.wing.cuts || !App.wing.cuts.length) { alert(T('Keine Tragfläche.')); return; }
    const bodies = ribCollectBodies();
    if (!bodies.length) { alert(T('Keine Rippen.')); return; }
    const Tk = Math.max(0.5, ribCfg().stlThick || 3);
    const wt = App.wingFileTag ? App.wingFileTag() : '', nm = (wt ? wt + '_' : '') + 'rippen';
    if (App.stlSaveMany && (bodies.length > 1 || fmt === '3mf')) {   // je Rippe ein eigenes Teil (3MF oder STL je Teil)
      let yOff = 0;
      const list = bodies.map((b, i) => {
        const outer = b.outer.map(p => ({ x: p.x - b.minx, y: p.y - b.miny })), holes = b.holes.map(h => h.map(p => ({ x: p.x - b.minx, y: p.y - b.miny })));
        const v = trisToVerts(ribBodyTris(outer, holes, Tk, yOff)); yOff += b.h + 15;
        return { name: nm + '_' + (b.name || String(i + 1).padStart(2, '0')) + '.stl', v };
      });
      App.stlSaveMany(list, 'save', { name: nm, fmt }); return;
    }
    App.exportViaPicker(nm + '.stl', ribBodySTL(bodies, Tk), 'model/stl', 'save');
  }
  // 3D-Vorschau der Rippen-STL (nutzt denselben Mini-Renderer/Modal).
  function ribBodyPreviewOpen() {
    const bodies = ribCollectBodies();
    if (!bodies.length) { alert(T('Keine Rippen.')); return; }
    const Tk = Math.max(0.5, ribCfg().stlThick || 3);
    stlView.tris = ribBodyTrisAll(bodies, Tk);
    let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    stlView.tris.forEach(t => t.forEach(p => { for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); } }));
    stlView.center = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
    stlView.mc = stlView.center.slice(); stlView.pivot = null;   // Modellmitte / eigener Drehpunkt
    stlView.size = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1;
    stlView.rx = -1.05; stlView.ry = 0.6; stlView.zoom = 1; stlView.ox = 0; stlView.oy = 0;
    document.getElementById('ribStlModal').classList.add('open');
    requestAnimationFrame(renderStlPreview);
  }

  // ---- 3D-Vorschau der Schablonen-STL (eigener Mini-Renderer) ---------
  const stlView = { rx: -1.05, ry: 0.6, zoom: 1, ox: 0, oy: 0, tris: null, drag: null };
  function ribStlPreviewOpen() {
    const templates = ribCollectTemplates();
    if (!templates.length) { alert(T('Keine gültige Nasenschablone erzeugt (Höhe/Tiefe prüfen).')); return; }
    stlView.tris = ribTemplateTris(templates);
    // Auf Ursprung zentrieren (Mittelpunkt der Bounding-Box).
    let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    stlView.tris.forEach(t => t.forEach(p => { for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); } }));
    stlView.center = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
    stlView.mc = stlView.center.slice(); stlView.pivot = null;   // Modellmitte / eigener Drehpunkt
    stlView.size = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1;
    stlView.rx = -1.05; stlView.ry = 0.6; stlView.zoom = 1; stlView.ox = 0; stlView.oy = 0;
    document.getElementById('ribStlModal').classList.add('open');
    requestAnimationFrame(renderStlPreview);
  }
  function ribStlPreviewClose() { document.getElementById('ribStlModal').classList.remove('open'); }
  function renderStlPreview() {
    const cv = document.getElementById('cRibStl'); if (!cv || !stlView.tris) return;
    const { ctx, w, h } = App.fitCanvas(cv);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0b0e12'; ctx.fillRect(0, 0, w, h);
    const cx = stlView.center, sr = Math.sin(stlView.rx), cr = Math.cos(stlView.rx), sy = Math.sin(stlView.ry), cy = Math.cos(stlView.ry);
    const scale = (Math.min(w, h) / (stlView.size * 1.5)) * stlView.zoom;
    // Rotation Y dann X; orthographische Projektion. Lichtrichtung fest.
    const rot = p => {
      let x = p[0] - cx[0], y = p[1] - cx[1], z = p[2] - cx[2];
      let x1 = x * cy + z * sy, z1 = -x * sy + z * cy;      // um Y
      let y2 = y * cr - z1 * sr, z2 = y * sr + z1 * cr;     // um X
      return [x1, y2, z2];
    };
    const L = (() => { const v = [0.4, 0.5, 0.75], m = Math.hypot(v[0], v[1], v[2]); return [v[0] / m, v[1] / m, v[2] / m]; })();
    const faces = stlView.tris.map(t => {
      const A = rot(t[0]), B = rot(t[1]), C = rot(t[2]);
      const nx = (B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]);
      const ny = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
      const nz = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      const nl = Math.hypot(nx, ny, nz) || 1;
      const lit = Math.max(0.12, Math.abs((nx * L[0] + ny * L[1] + nz * L[2]) / nl));
      const depth = (A[2] + B[2] + C[2]) / 3;
      return { A, B, C, t, lit, depth };
    });
    faces.sort((a, b) => a.depth - b.depth);   // Painter (hinten zuerst)
    const X = p => w / 2 + stlView.ox + p[0] * scale;
    const Y = p => h / 2 + stlView.oy - p[1] * scale;
    faces.forEach(f => {
      const g = Math.round(70 + f.lit * 150);
      ctx.beginPath(); ctx.moveTo(X(f.A), Y(f.A)); ctx.lineTo(X(f.B), Y(f.B)); ctx.lineTo(X(f.C), Y(f.C)); ctx.closePath();
      ctx.fillStyle = (window.DrawTheme ? DrawTheme.raw('rgb(' + Math.round(g * 0.55) + ',' + Math.round(g * 0.72) + ',' + g + ')') : 'rgb(' + Math.round(g * 0.55) + ',' + Math.round(g * 0.72) + ',' + g + ')');
      ctx.fill();
      ctx.strokeStyle = 'rgba(20,28,38,.55)'; ctx.lineWidth = 0.4; ctx.stroke();
    });
    // Für die Drehpunkt-Wahl merken (Bildschirm = Ursprung + rot(p) · scale).
    stlView.last = { faces, scale, w, h, rot };
    if (stlView.pivot && window.ViewCube && ViewCube.drawPivot) { const q = rot(stlView.pivot); ViewCube.drawPivot(ctx, X(q), Y(q)); }
    const info = document.getElementById('ribStlInfo');
    if (info) info.textContent = stlView.tris.length + T(' Dreiecke · Ziehen = drehen · Shift+Ziehen = schieben · Rad = Zoom') + T(' · Rad-Doppelklick = Drehpunkt');
  }
  // Weltpunkt unter (x, y) (Canvas-CSS-px): vorderstes gezeichnetes Dreieck (orthografisch →
  // Bildschirm-Baryzentrik = Welt-Baryzentrik), sonst nächster Eckpunkt in 14 px Umkreis.
  function stlPick(x, y) {
    const L = stlView.last; if (!L) return null;
    const sx = p => L.w / 2 + stlView.ox + p[0] * L.scale, sy = p => L.h / 2 + stlView.oy - p[1] * L.scale;
    for (let i = L.faces.length - 1; i >= 0; i--) {          // hinten zuerst sortiert → von vorne suchen
      const f = L.faces[i];
      const ax = sx(f.A), ay = sy(f.A), bx = sx(f.B), by = sy(f.B), cx = sx(f.C), cy = sy(f.C);
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(den) < 1e-9) continue;
      const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den, v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den, wv = 1 - u - v;
      if (u < -1e-6 || v < -1e-6 || wv < -1e-6) continue;
      const t = f.t;
      return [0, 1, 2].map(k => u * t[0][k] + v * t[1][k] + wv * t[2][k]);
    }
    if (!(window.ViewCube && ViewCube.pickNear)) return null;
    return ViewCube.pickNear(x, y, cb => L.faces.forEach(f => f.t.forEach(p => cb(p[0], p[1], p[2]))),
      (a, b, c) => { const q = L.rot([a, b, c]); return { x: sx(q), y: sy(q), d: -q[2] }; });
  }
  // Drehpunkt setzen: Rotationszentrum = Punkt, Verschiebung so, dass er am Bildschirm stehen bleibt.
  function stlSetPivot(x, y) {
    const L = stlView.last, pt = stlPick(x, y); if (!L || !pt) return false;
    const q = L.rot(pt);                       // relativ zum bisherigen Zentrum
    stlView.ox += q[0] * L.scale; stlView.oy -= q[1] * L.scale;
    stlView.pivot = pt; stlView.center = pt.slice();
    renderStlPreview();
    return true;
  }
  function setupStlPreviewNav() {
    const cv = document.getElementById('cRibStl'); if (!cv || cv._navSet) return; cv._navSet = true;
    if (window.ViewCube && ViewCube.midDbl) ViewCube.midDbl(cv, (x, y) => stlSetPivot(x, y));
    cv.addEventListener('mousedown', e => { stlView.drag = { x: e.clientX, y: e.clientY, rx: stlView.rx, ry: stlView.ry, ox: stlView.ox, oy: stlView.oy, shift: e.shiftKey }; });
    window.addEventListener('mousemove', e => {
      if (!stlView.drag) return; const dx = e.clientX - stlView.drag.x, dy = e.clientY - stlView.drag.y;
      if (stlView.drag.shift) { stlView.ox = stlView.drag.ox + dx; stlView.oy = stlView.drag.oy + dy; }
      else { stlView.ry = stlView.drag.ry - dx * 0.01; stlView.rx = stlView.drag.rx - dy * 0.01; }   // invertiert (wie Simulator)
      renderStlPreview();
    });
    window.addEventListener('mouseup', () => { stlView.drag = null; });
    cv.addEventListener('wheel', e => { e.preventDefault(); stlView.zoom *= Math.exp(-e.deltaY * 0.0015); renderStlPreview(); }, { passive: false });
    const resetStl = () => {
      stlView.rx = -1.05; stlView.ry = 0.6; stlView.zoom = 1; stlView.ox = 0; stlView.oy = 0;
      stlView.pivot = null; if (stlView.mc) stlView.center = stlView.mc.slice();
    };
    cv.addEventListener('dblclick', () => { resetStl(); renderStlPreview(); });
    if (window.ViewCube && ViewCube.home) ViewCube.home({ canvas: () => cv, reset: resetStl, redraw: () => renderStlPreview() });
  }

  function buildRibSidebar(side) {
    const rc = ribCfg();
    const gv = App.grp('Rippenverteilung', true, 'rib');
    App.selectRow(gv.body, 'Anordnung',
      [['perSeg', 'Anzahl je Segment'], ['spacing', 'Abstand (mm)'], ['manual', 'Positionen von Hand']],
      () => rc.mode, v => { const old = rc.mode; rc.mode = v; if (v === 'manual') ribSeedManual(old); App.buildSidebar(); renderRib(); },
      'Wie die Rippen über die Spannweite verteilt werden: eine feste Anzahl je '
      + 'Segment (inkl. beider Enden), ein gleichmäßiger Abstand über die gesamte '
      + 'Spannweite, oder jede Position (z ab Wurzel, mm) von Hand.');
    if (rc.mode === 'spacing')
      App.numRow(gv.body, 'Rippenabstand (mm)', () => rc.spacing, v => { rc.spacing = Math.max(5, v); renderRib(); },
        { step: 5, min: 5, norender: true });
    else if (rc.mode === 'manual') {
      const total = state.segments.reduce((a, s) => a + (s.span || 0), 0);
      App.hint(gv.body, 'Startwerte aus gleichmäßiger Verteilung übernommen — hier je Rippe '
        + 'die Spannweitenposition (mm ab Wurzel, 0…' + Math.round(total) + ') von Hand anpassen. '
        + 'Reihenfolge egal, sortiert wird beim Zeichnen.');
      const rs = document.createElement('button');
      rs.textContent = T('↻ Aus gleichmäßiger Verteilung'); rs.title = T('Positionen aus „Anzahl je Segment" neu übernehmen (überschreibt Handwerte)');
      rs.onclick = () => { ribReseedManual('perSeg'); App.buildSidebar(); renderRib(); };
      gv.body.appendChild(rs);
      (rc.manualZ || []).forEach((z, i) => {
        const row = document.createElement('div'); row.className = 'row';
        const l = document.createElement('label'); l.textContent = 'R' + (i + 1) + ' · z (mm)';
        const inp = document.createElement('input'); inp.type = 'text'; inp.inputMode = 'decimal'; inp.value = z;
        inp.style.width = '100%';
        inp.oninput = () => { const v = parseNum(inp.value); if (!isNaN(v)) { rc.manualZ[i] = Math.max(0, Math.min(total, v)); renderRib(); } };
        const del = document.createElement('button'); del.textContent = '✕'; del.title = T('Rippe entfernen');
        del.style.padding = '4px 8px';
        del.onclick = () => { rc.manualZ.splice(i, 1); App.buildSidebar(); renderRib(); };
        const wrap = document.createElement('div'); wrap.style.display = 'grid';
        wrap.style.gridTemplateColumns = '1fr 28px'; wrap.style.gap = '6px';
        wrap.appendChild(App.wrapWithSpinner(inp, { step: 5, min: 0, max: total })); wrap.appendChild(del);
        row.appendChild(l); row.appendChild(wrap); gv.body.appendChild(row);
      });
      const add = document.createElement('button'); add.textContent = T('+ Rippe hinzufügen'); add.className = 'primary';
      add.onclick = () => {
        const arr = rc.manualZ || (rc.manualZ = []);
        const last = arr.length ? arr[arr.length - 1] : 0;
        arr.push(Math.min(total, Math.round(last + (total ? total / 8 : 50))));
        App.buildSidebar(); renderRib();
      };
      gv.body.appendChild(add);
    } else
      App.numRow(gv.body, 'Rippen je Segment', () => rc.perSeg, v => { rc.perSeg = Math.max(2, Math.round(v)); renderRib(); },
        { int: true, min: 2, max: 40, norender: true });
    if (rc.mode !== 'manual')
      App.boolRow(gv.body, 'Rippen an Wurzel/Stößen/Rand', () => rc.atJoints,
        v => { rc.atJoints = v; renderRib(); },
        'Erzwingt zusätzlich eine Rippe an der Wurzel, an jedem Segmentstoß und am '
        + 'Randbogen — unabhängig von der Verteilung.');
    // Wurzelrippe parallel nach außen einrücken (z. B. Abstand zur Rumpfwand).
    App.numRowEnter(gv.body, 'Wurzelrippe parallel eingerückt (mm)', () => rc.rootShift,
      v => { rc.rootShift = Math.max(0, v || 0); App.buildSidebar(); renderRib(); },
      { step: 1, min: 0, norender: true,
        hint: 'Verschiebt die Wurzelrippe des ersten Segments parallel um dieses Maß in Spannweitenrichtung '
          + 'nach außen (ins Werkstück). Eine Schrägstellung wird ab dieser Lage gezählt. 0 = an der Wurzel.' });
    // Schräge Wurzelrippe (z. B. Rumpf mit Einschnürung im Flächenbereich).
    App.numRowEnter(gv.body, 'Wurzelrippe schräg (°)', () => rc.rootSkew,
      v => { rc.rootSkew = Math.max(-45, Math.min(45, v || 0)); App.buildSidebar(); renderRib(); },
      { step: 0.5, min: -45, max: 45, norender: true,
        hint: 'Stellt die Wurzelrippe des ersten Segments im Grundriss schräg, z. B. wenn der Rumpf im '
          + 'Flächenbereich eine Einschnürung hat. Die Schräge geht immer zu Lasten des Werkstücks: '
          + '+ = Endleiste bleibt an der Wurzel, die Nase wandert nach außen; − = Nase bleibt, die '
          + 'Endleiste wandert nach außen. Die Rippe ist der wahre Schnitt durch die Fläche in dieser '
          + 'schrägen Ebene (nicht gestreckt). 0 = senkrecht.' });
    // Dasselbe als Maß: wie weit Nase bzw. Endleiste an der Wurzel nach außen eingerückt ist
    // (Spannweitenrichtung im Grundriss). Setzt den Winkel; das jeweils andere Feld zeigt 0.
    const skewEnds = () => App.wing && App.wing.stations && App.wing.stations.length > 1 ? ribRootPlanEnds({ seg: 0, z: 0 }, ribLeTeArr()) : null;
    const setInset = (d, nose) => {
      const arr = App.wing && App.wing.stations && App.wing.stations.length > 1 ? ribLeTeArr() : null;
      d = Math.max(0, d || 0);
      if (!arr || !d) { rc.rootSkew = 0; return; }
      const a0 = arr[0], a1 = arr[1], dz = (a1.z - a0.z) || 1, zS = ribRootShift();
      const c = (a0.te - a0.le) + zS * ((a1.te - a0.te) - (a1.le - a0.le)) / dz;   // Sehne bei zS
      // ab der Parallelverschiebung zS gezählt — Nase: zL − zS = c·k/(1 + sL·k) = d  |  Endleiste: zT − zS = −c·k/(1 + sT·k) = d
      const k = nose ? d / (c - d * (a1.le - a0.le) / dz) : -d / (c + d * (a1.te - a0.te) / dz);
      rc.rootSkew = Math.max(-45, Math.min(45, Math.round(Math.atan(k) * 180 / Math.PI * 1000) / 1000));
    };
    App.numRowEnter(gv.body, 'Nase eingerückt (mm)', () => { const e = rc.rootSkew > 0 && skewEnds(); return e ? Math.round((e.zL - ribRootShift()) * 10) / 10 : 0; },
      v => { setInset(v, true); App.buildSidebar(); renderRib(); },
      { step: 1, min: 0, norender: true, hint: 'Alternativ zum Winkel: Abstand (mm, in Spannweitenrichtung), um den die Nasenleiste der Wurzelrippe nach außen rückt; die Endleiste bleibt an der Wurzel.' });
    App.numRowEnter(gv.body, 'Endleiste eingerückt (mm)', () => { const e = rc.rootSkew < 0 && skewEnds(); return e ? Math.round((e.zT - ribRootShift()) * 10) / 10 : 0; },
      v => { setInset(v, false); App.buildSidebar(); renderRib(); },
      { step: 1, min: 0, norender: true, hint: 'Alternativ zum Winkel: Abstand (mm, in Spannweitenrichtung), um den die Endleiste der Wurzelrippe nach außen rückt; die Nase bleibt an der Wurzel.' });
    side.appendChild(gv.g);

    // --- Profil (nur Rippendesigner): Punktzahl + Endleistendicke ---------
    const gp = App.grp('Profil (nur Rippen)', true, 'rib');
    App.hint(gp.body, 'Gilt nur im Rippendesigner — die Tragfläche/der G-Code bleiben unberührt.');
    App.selectRow(gp.body, 'Profilpunkte',
      [['60', '60 (grob)'], ['100', '100'], ['160', '160 (Standard)'], ['240', '240'], ['320', '320 (fein)']],
      () => String(rc.points || 160), v => { rc.points = parseInt(v, 10) || 160; renderRib(); },
      'Anzahl der Stützpunkte je Rippenkontur. Mehr = feiner, größere Dateien.');
    App.numRow(gp.body, 'Endleistendicke (mm)', () => rc.teThk, v => { rc.teThk = Math.max(0, v); renderRib(); },
      { step: 0.1, min: 0, norender: true,
        hint: 'Stumpfe Endleiste: Ober- und Unterseite werden um die Nase (Scharnier) '
          + 'gedreht, bis die Endleiste um diesen Wert aufklafft (identisch zum '
          + 'Profil-Editor im Tragflächendesigner). 0 = spitz auslaufend.' });
    side.appendChild(gp.g);

    // --- Halbrippen: Teil vorne/hinten entlang senkrechter Schnitte -------
    const hf = rc.half;
    const gr = App.grp('Halbrippen', true, 'rib');
    App.selectRow(gr.body, 'Umfang',
      [['full', 'Ganze Rippe'], ['front', 'Nur vorderer Teil'], ['rear', 'Nur hinterer Teil'], ['both', 'Vorne + hinten (Mitte weg)']],
      () => hf.mode, v => { hf.mode = v; App.buildSidebar(); renderRib(); },
      'Schneidet die Rippe an senkrechten Linien: nur der vordere Teil (bis zur '
      + 'Trennung), nur der hintere, oder vorderer UND hinterer Teil (die Mitte '
      + 'entfällt, z. B. für einen Holm-/D-Box-Bereich).');
    if (hf.mode !== 'full') {
      App.selectRow(gr.body, 'Trennung angeben in',
        [['pct', '% ab Nasenleiste'], ['mm', 'mm ab Nasenleiste']],
        () => hf.posMode, v => { hf.posMode = v; App.buildSidebar(); renderRib(); });
      const unit = hf.posMode === 'mm' ? 'mm' : '%';
      if (hf.mode === 'front' || hf.mode === 'both')
        App.numRow(gr.body, T('Trennung vorne (') + unit + ')', () => hf.frontPos, v => { hf.frontPos = Math.max(0, v); renderRib(); },
          { step: hf.posMode === 'mm' ? 1 : 1, min: 0, norender: true });
      if (hf.mode === 'rear' || hf.mode === 'both')
        App.numRow(gr.body, T('Trennung hinten (') + unit + ')', () => hf.rearPos, v => { hf.rearPos = Math.max(0, v); renderRib(); },
          { step: hf.posMode === 'mm' ? 1 : 1, min: 0, norender: true });
      if (hf.mode === 'both')
        App.hint(gr.body, 'Vorne < hinten wählen — dazwischen (Mitte) wird entfernt.');
    }
    if (App.StegApi)
      App.boolRow(gr.body, 'Stege berücksichtigen', () => rc.useStege,
        v => { rc.useStege = v; renderRib(); },
        'Stutzt die Rippen an den Holm- und Ruderstegen aus dem Reiter „Steghöhen“: Jede Rippe wird dort '
        + 'getrennt, wo ein Steg in ihrer Spannweitenlage verläuft, die Stegbreite bleibt frei. Die Teilstücke '
        + 'gehen so auch in STL, CAD und Fräse.');
    side.appendChild(gr.g);

    const gs = App.grp('Beplankung', true, 'rib');
    App.selectRow(gs.body, 'Beplankung', [
      ['wing', 'Aus Tragfläche übernehmen'],
      ['global', 'Globaler Wert'],
      ['perRib', 'Jede Rippe einzeln']
    ], () => rc.sheetMode, v => { rc.sheetMode = v; App.buildSidebar(); renderRib(); },
      '„Aus Tragfläche": nutzt die im Tragflächendesigner eingestellte Beplankung '
      + '(global/segmentweise, oben/unten). „Globaler Wert": ein Wert für alle '
      + 'Rippen. „Jede Rippe einzeln": pro Rippe eigener Wert.');
    if (rc.sheetMode === 'global')
      App.numRow(gs.body, 'Beplankungsdicke (mm)', () => rc.sheet, v => { rc.sheet = Math.max(0, v); renderRib(); },
        { step: 0.1, min: 0, norender: true });
    else if (rc.sheetMode === 'wing')
      App.hint(gs.body, 'Übernimmt die Beplankung aus dem Reiter „Tragflächendesigner“ → „Beplankung“.');
    else if (rc.sheetMode === 'perRib') {
      const st = ribStations();
      App.hint(gs.body, 'Dicke (mm) je Rippe — R1 = Wurzel. Leer/0 = keine Beplankung.');
      st.list.forEach((s, i) => {
        const g0 = rc.sheet || 0;
        App.numRow(gs.body, 'R' + (i + 1) + ' (z=' + s.z.toFixed(0) + ')',
          () => rc.sheetPer[i] != null ? rc.sheetPer[i] : g0,
          v => { rc.sheetPer[i] = Math.max(0, v); renderRib(); }, { step: 0.1, min: 0, norender: true });
      });
    }
    App.boolRow(gs.body, 'Kernlinie zeigen (nach Abzug)', () => rc.showCore,
      v => { rc.showCore = v; renderRib(); },
      'Zeichnet zusätzlich die um die Beplankung nach innen versetzte Kontur '
      + '(die eigentliche Rippe unter der Beplankung).');
    if (rc.showCore)
      App.selectRow(gs.body, 'Kernende an der Endleiste', [
        ['blunt', 'stumpf (senkrecht)'], ['sharp', 'spitz'],
      ], () => rc.coreTe, v => { rc.coreTe = v; renderRib(); },
        '„Stumpf": Kern endet senkrecht abgeschnitten. „Spitz": Ober- und Unterseite des Kerns '
        + 'werden bis zu ihrem Schnittpunkt verlängert (bei stumpfer Endleiste ggf. über die '
        + 'Profil-Endleiste hinaus).');
    side.appendChild(gs.g);

    // --- Holme: Auswahl, welche Holmausschnitte in den Rippen erscheinen ----
    const gh = App.grp(T('Holme') + ' (' + (state.spars ? state.spars.length : 0) + ')', true, 'rib');
    App.boolRow(gh.body, 'Holmausschnitte zeigen', () => rc.showSpars,
      v => { rc.showSpars = v; App.buildSidebar(); renderRib(); },
      'Blendet die im Tragflächendesigner definierten Holmausschnitte in den '
      + 'Rippen ein. Darunter wählbar, welche einzelnen Holme erscheinen.');
    if (rc.showSpars) {
      if (!state.spars || !state.spars.length)
        App.hint(gh.body, 'Noch keine Holme angelegt. Holme werden im Reiter „Tragflächendesigner“ → „Holmausschnitte“ definiert.');
      else state.spars.forEach((sp, j) => {
        const [a, b] = sparRange(sp);
        const range = a === b ? (T('Segment ') + (a + 1)) : (T('Segmente ') + (a + 1) + '–' + (b + 1));
        App.boolRow(gh.body, App.sparLabel(j) + ' · ' + range,
          () => !rc.sparHide[j],
          v => { if (v) delete rc.sparHide[j]; else rc.sparHide[j] = true; renderRib(); });
      });
    }
    side.appendChild(gh.g);

    // --- Nasenabschnitt aus dem Kerndesign (nur wenn dort eingeschaltet) ----
    if (App.noseBarRib && App.noseBarOn && App.noseBarOn()) {
      const gn = App.grp('Nasenabschnitt', true, 'rib');
      App.boolRow(gn.body, 'Nasenabschnitt aus Kerndesign übernehmen', () => rc.noseBar !== false,
        v => { rc.noseBar = v; renderRib(); },
        'Schneidet die im Kerndesign eingestellte Vierkant-Tasche bzw. den geraden Nasenabschnitt '
        + 'auch in die Rippen (Kantenlänge/Tiefe je Rippe nach ihrer Lage in der Tragfläche bzw. Segmentgruppe, gleiche Drehung). '
        + 'Fertigmaß ohne Drahtabbrand: Tasche = Kantenlänge + Spiel. Gilt für Vorschau, STL, CAD und Fräse.');
      side.appendChild(gn.g);
    }

    // --- Nasenschablone (Schleifhilfe) -----------------------------------
    const tp = rc.tpl;
    const gt = App.grp('Nasenschablone (Schleifhilfe)', true, 'rib');
    App.hint(gt.body, 'Negativ der Profilnase als Schleifhilfe: ein Rechteck über die Nase, '
      + 'aus dem die Profilkontur ausgeschnitten wird. Export als STL, Schablonen '
      + 'aufsteigend nummeriert (Nummer als Vertiefung).');
    App.boolRow(gt.body, 'Umriss in Galerie zeigen', () => tp.show,
      v => { tp.show = v; renderRib(); });
    App.numRow(gt.body, 'Überstand vorne (mm)', () => tp.front, v => { tp.front = Math.max(0, v); renderRib(); }, { step: 1, min: 0, norender: true });
    // Nur die Tiefe nach hinten wahlweise in % der Profillänge. Beim Umschalten
    // wird der Wert mit der Sehne der Wurzelrippe umgerechnet, damit Rippe 1
    // gleich bleibt.
    App.selectRow(gt.body, 'Tiefe nach hinten in',
      [['mm', 'mm'], ['pct', '% der Profillänge']],
      () => tp.backMode, v => {
        if (v !== tp.backMode) {
          const ch = ribRefChord();
          if (ch) tp.back = Math.round((v === 'pct' ? tp.back / ch * 100 : tp.back / 100 * ch) * 10) / 10;
        }
        tp.backMode = v; App.buildSidebar(); renderRib();
      },
      'Tiefe nach hinten als feste mm oder als Anteil der Profilsehne jeder Rippe '
      + '(skaliert automatisch mit der Rippengröße). Überstand, Höhe und Ziffernhöhe bleiben in mm.');
    const bPct = tp.backMode === 'pct';
    App.numRow(gt.body, T('Tiefe nach hinten (') + (bPct ? '%' : 'mm') + ')', () => tp.back,
      v => { tp.back = Math.max(0.1, bPct ? Math.min(95, v) : v); renderRib(); },
      Object.assign({ step: bPct ? 0.5 : 1, min: 0.1, norender: true,
        hint: 'Wie weit das Rechteck ab der Nasenleiste über die Rippe nach hinten reicht.' }, bPct ? { max: 95 } : {}));
    App.numRow(gt.body, 'Höhe (mm)', () => tp.height, v => { tp.height = Math.max(0.1, v); renderRib(); }, { step: 1, min: 0.1, norender: true,
      hint: 'Rechteckhöhe. Wird automatisch vergrößert, falls die Profilnase höher ist.' });
    App.numRow(gt.body, 'Dicke der Schablone (mm)', () => tp.thick, v => { tp.thick = Math.max(1, v); }, { step: 0.5, min: 1, norender: true });
    App.numRow(gt.body, 'Ziffernhöhe (mm)', () => tp.numSize, v => { tp.numSize = Math.max(0.5, v); renderRib(); }, { step: 1, min: 0.5, norender: true });
    App.numRow(gt.body, 'Tiefe der Nummer (mm)', () => tp.numDepth, v => { tp.numDepth = Math.max(0, v); }, { step: 0.1, min: 0, norender: true,
      hint: 'Wie tief die eingelassene Nummer in die Oberseite geht.' });
    const bv = document.createElement('button');
    bv.textContent = T('▦ 3D-Vorschau der STL');
    bv.onclick = ribStlPreviewOpen;
    gt.body.appendChild(bv);
    const be = document.createElement('button'); be.className = 'primary';
    be.textContent = T('Nasenschablonen als STL exportieren');
    be.onclick = () => exportRibTemplates('stl'); DEMO.btn(be);
    gt.body.appendChild(be);
    if (App.stlSaveMany) {
      const b3 = document.createElement('button'); b3.className = 'primary';
      b3.textContent = T('Nasenschablonen als 3MF exportieren');
      b3.title = T('Eine 3MF-Datei, jede Schablone ein eigenes Objekt (im Slicer einzeln verschieb- und einstellbar).');
      b3.onclick = () => exportRibTemplates('3mf'); DEMO.btn(b3);
      gt.body.appendChild(b3);
    }
    if (DEMO.on) App.hint(gt.body, DEMO.msg);
    side.appendChild(gt.g);

    // --- Rippen als STL (Volumenkörper) ----------------------------------
    // Schlüssel bleibt „Rippen als STL“ (Auf-/Zuklapp-Zustand, Menüfarbe).
    const gb = App.grp(App.stlSaveMany ? 'Rippen als STL / 3MF' : 'Rippen als STL', false, 'rib', { key: 'Rippen als STL' });
    App.hint(gb.body, 'Die Rippen-Außenkonturen werden auf die gewählte Dicke extrudiert '
      + '(Halbrippen als getrennte Körper). Holmausschnitte werden – falls aktiv – '
      + 'als durchgehende Löcher ausgespart. Aufgereiht wie in der Galerie.');
    App.numRow(gb.body, 'Dicke der Rippe (mm)', () => rc.stlThick, v => { rc.stlThick = Math.max(0.5, v); }, { step: 0.5, min: 0.5, norender: true });
    App.boolRow(gb.body, 'Holmausschnitte als Löcher', () => rc.stlSpars, v => { rc.stlSpars = v; });
    const bvr = document.createElement('button');
    bvr.textContent = T('▦ 3D-Vorschau der STL');
    bvr.onclick = ribBodyPreviewOpen;
    gb.body.appendChild(bvr);
    const ber = document.createElement('button'); ber.className = 'primary';
    ber.textContent = T('Rippen als STL exportieren');
    ber.onclick = () => exportRibBodies('stl'); DEMO.btn(ber);
    gb.body.appendChild(ber);
    if (App.stlSaveMany) {
      const br3 = document.createElement('button'); br3.className = 'primary';
      br3.textContent = T('Rippen als 3MF exportieren');
      br3.title = T('Eine 3MF-Datei, jede Rippe ein eigenes Objekt (im Slicer einzeln verschieb- und einstellbar).');
      br3.onclick = () => exportRibBodies('3mf'); DEMO.btn(br3);
      gb.body.appendChild(br3);
    }
    if (DEMO.on) App.hint(gb.body, DEMO.msg);
    side.appendChild(gb.g);
  }
  // LE/TE (chord-x) je Station und interpoliert an beliebiger Spannweite z.
  function ribLeTeArr() {
    return App.wing.stations.map(s => { const xs = s.pts.map(p => p.x); return { z: s.z, le: Math.min.apply(null, xs), te: Math.max.apply(null, xs) }; });
  }
  function ribLeTeAt(z, arr) {
    if (z <= arr[0].z) return arr[0];
    for (let i = 0; i < arr.length - 1; i++) {
      const a = arr[i], b = arr[i + 1];
      if (z <= b.z + 1e-6) { const t = (z - a.z) / ((b.z - a.z) || 1); return { z, le: a.le + (b.le - a.le) * t, te: a.te + (b.te - a.te) * t }; }
    }
    return arr[arr.length - 1];
  }
  // Enden (Nase/Endleiste) der schrägen Wurzelrippe im Grundriss (absolute Sehnen-x):
  // Nasen-/Endleiste des ersten Segments geradlinig (auch über die Wurzel hinaus)
  // mit der Rippenebene geschnitten. null = Rippe steht senkrecht.
  function ribRootPlanEnds(st, arr) {
    const sk = ribRootSkew(st); if (!sk || arr.length < 2) return null;
    const a0 = arr[0], a1 = arr[1], dz = (a1.z - a0.z) || 1;
    const sL = (a1.le - a0.le) / dz, sT = (a1.te - a0.te) / dz;
    const zS = sk.shift, leS = a0.le + sL * zS, teS = a0.te + sT * zS;
    const xP = leS + ribRootSkewRef(sk.angle) * (teS - leS);
    const hit = (x0, s) => { const den = 1 + s * sk.k; return Math.abs(den) > 1e-6 ? (zS - (x0 - xP) * sk.k) / den : zS; };
    const zL = hit(a0.le, sL), zT = hit(a0.te, sT);
    return { zL, xL: a0.le + sL * zL, zT, xT: a0.te + sT * zT };
  }
  // Grundriss der Rippen-Ansicht: Planform mit einer Chord-Linie je Rippe und den
  // ausgewählten Holmen als Linien über ihren Segmentbereich. LE liegt oben.
  function renderRibPlan() {
    const cv = document.getElementById('cRibPlan'); if (!cv) return;
    const { ctx, w, h } = App.fitCanvas(cv); ctx.clearRect(0, 0, w, h);
    if (!App.wing || !App.wing.stations || App.wing.stations.length < 2) return;
    const rc = ribCfg(), arr = ribLeTeArr();
    const le = arr.map(s => ({ x: s.z, y: -s.le })), te = arr.map(s => ({ x: s.z, y: -s.te }));
    const outline = le.concat(te.slice().reverse());
    // Schräge Wurzelrippe darf über die Wurzel nach innen reichen → mit in den Ausschnitt.
    const rootPE = ribRootPlanEnds({ seg: 0, z: 0 }, arr);
    const V = App.makeView(w, h, App.bounds(rootPE ? outline.concat([{ x: rootPE.zL, y: -rootPE.xL }, { x: rootPE.zT, y: -rootPE.xT }]) : outline), 40, App.nav.ribplan);
    App.grid(ctx, w, h, V);
    // Planform-Fläche
    App.poly(ctx, V, outline, true);
    ctx.fillStyle = App.hexA('#4aa3ff', 0.08); ctx.strokeStyle = App.PAL.profInner; ctx.lineWidth = 1.6;
    ctx.fill(); ctx.stroke();
    // Holme (nur ausgewählte) in WAHRER Breite als Band über ihren Segmentbereich.
    if (rc.showSpars) (state.spars || []).forEach((sp, j) => {
      if (rc.sparHide[j]) return;
      const [a, b] = sparRange(sp);
      const front = [], back = [];
      for (let k = a; k <= b + 1; k++) {
        const which = k === a ? 'root' : 'tip';
        const dLE = k === a ? sparFromLE(sp, a, 'root') : sparFromLE(sp, k - 1, 'tip');
        const st = App.wing.stations[k]; if (!st) continue;
        const xc = stationLE(k) + dLE;
        const surf = surfaceAtX(st.pts, xc), thick = surf ? surf.top - surf.bot : 0;
        const u = sp.sizeMode === 'mm' ? 1 : thick / 100;
        const sz = sparSize(sp, which);
        let W = Math.max(0.01, (sz.w || 0) * u);
        if (sp.shape === 'circle') W = Math.max(0.01, (sz.h || 0) * u);
        // Doppel-T: wahre Breite = breitestes der drei Rechtecke (Gurte/Steg).
        if (sp.shape === 'doubleT') W = Math.max(0.01, Math.max(sp.dtOtW != null ? sp.dtOtW : 60, sp.dtStW != null ? sp.dtStW : 14, sp.dtUbW != null ? sp.dtUbW : 60) * u);
        const z = stationZ(k);
        front.push({ x: z, y: -(xc - W / 2) });
        back.push({ x: z, y: -(xc + W / 2) });
      }
      if (front.length < 2) return;
      const band = front.concat(back.slice().reverse());
      App.poly(ctx, V, band, true);
      ctx.fillStyle = App.hexA(App.PAL.spar, 0.18); ctx.strokeStyle = App.PAL.spar; ctx.lineWidth = 1.2;
      ctx.setLineDash(dashFor('spar', [])); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    });
    // Stege, an denen die Rippen gestutzt werden, in wahrer Breite
    const sd = ribStegeData();
    if (sd) sd.list.forEach(d => {
      const w = App.StegApi.webOf(d.st, d.kind), col = d.kind === 'holm' ? '#5aa9ff' : '#ffa94d';
      if (d.path.length < 2) return;
      const band = d.path.map(p => ({ x: p.z, y: -(p.x - w / 2 + arr[0].le) })).concat(d.path.slice().reverse().map(p => ({ x: p.z, y: -(p.x + w / 2 + arr[0].le) })));
      App.poly(ctx, V, band, true);
      ctx.fillStyle = App.hexA(col, 0.35); ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.fill(); ctx.stroke();
    });
    // Rippenlinien (Chord an jeder Station)
    const { list } = ribStations();
    ctx.font = '10px system-ui';
    list.forEach((st, i) => {
      const lt = ribLeTeAt(st.z, arr);
      let zL = st.z, zT = st.z, xL = lt.le, xT = lt.te;
      const pe = ribRootPlanEnds(st, arr);
      if (pe) {
        const a0 = arr[0];
        ({ zL, xL, zT, xT } = pe);
        // Reicht die Rippe über die Wurzel nach innen, die Kanten dorthin gestrichelt verlängern.
        ctx.strokeStyle = App.PAL.profInner; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
        if (zL < 0) { ctx.beginPath(); ctx.moveTo(V.X(0), V.Y(-a0.le)); ctx.lineTo(V.X(zL), V.Y(-xL)); ctx.stroke(); }
        if (zT < 0) { ctx.beginPath(); ctx.moveTo(V.X(0), V.Y(-a0.te)); ctx.lineTo(V.X(zT), V.Y(-xT)); ctx.stroke(); }
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = App.PAL.profOuter; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(V.X(zL), V.Y(-xL)); ctx.lineTo(V.X(zT), V.Y(-xT)); ctx.stroke();
      ctx.fillStyle = '#e6ebf1';
      ctx.fillText('R' + (i + 1), V.X(zL) - 6, V.Y(-xL) - 4);
    });
    ctx.fillStyle = '#8b98a8'; ctx.font = '11px system-ui';
    ctx.fillText(T('▲ Flugrichtung'), 12, 18);
  }
  function renderRib() {
    renderRibPlan();
    const cv = document.getElementById('cRib'); if (!cv) return;
    const { ctx, w, h } = App.fitCanvas(cv); ctx.clearRect(0, 0, w, h);
    const info = document.getElementById('ribInfo');
    if (!App.wing || !App.wing.cuts || !App.wing.cuts.length) { if (info) info.textContent = 'Keine Tragfläche.'; return; }
    const rc = ribCfg();
    const { list, total } = ribStations();
    let noseN = 0; const noseMiss = [];
    const ribs = list.map((st, idx) => {
      const o = ribOutline(st), sh = ribSheet(st, idx);
      const xs = o.pts.map(p => p.x), ys = o.pts.map(p => p.y);
      const minx = Math.min.apply(null, xs), maxx = Math.max.apply(null, xs);
      const miny = Math.min.apply(null, ys), maxy = Math.max.apply(null, ys);
      const cyv = (miny + maxy) / 2;
      const norm = p => ({ x: p.x - minx, y: p.y - cyv });
      // Volle Kontur/Kern/Holme, danach in Halbrippen-Stücke geschnitten.
      // Nasenabschnitt aus dem Kerndesign: Außen- und Kernkontur getrimmt (wie STL/CAD/Fräse).
      const nb = ribNoseBar(st, o);
      if (nb) noseN++;
      const outerFull = ribNoseClip(nb, o.pts);
      const coreFull = (rc.showCore && (sh.top || sh.bot)) ? ribNoseClip(nb, ribInset(o.pts, sh.top, sh.bot, rc.coreTe === 'sharp', sh.dbox)) : null;
      if (nb && nb.miss) noseMiss.push(idx + 1);
      const sparFull = [];
      if (rc.showSpars) (state.spars || []).forEach((sp, j) => {
        if (rc.sparHide[j] || !sparAppliesTo(sp, st.seg)) return;
        const fl = ribSparFL(sp, st, o);
        const g = sparOnProfile(sp, o.pts, null, fl, sparYc(sp), st.t < 0.5 ? 'root' : 'tip', App.sparCoreFromSheet(o.pts, sh));
        sparPolys(g).forEach(pl => sparFull.push(pl));
      });
      const pieces = ribHalfSpecs(o.pts, o.chord, st, o).map(spec => {
        const outer = applyHalfSpec(outerFull, spec); if (!outer) return null;
        const core = coreFull ? applyHalfSpec(coreFull, spec) : null;
        const spars = sparFull.map(sp => applyHalfSpec(sp, spec)).filter(Boolean);
        return { outer: outer.map(norm), core: core ? core.map(norm) : null, spars: spars.map(s => s.map(norm)) };
      }).filter(Boolean);
      // Nennlage der Vierkantleiste (nur wenn die Nase in einem Rippenstück liegt).
      const bar = nb && nb.bar && rc.half.mode !== 'rear' ? nb.bar.map(norm) : null;
      let tpl = null;
      if (rc.tpl.show) {
        const t2 = ribTemplate2D(o.pts);
        if (t2.ok) tpl = { ring: t2.ring.map(norm), nums: numberRects(idx + 1, t2.region).map(rc2 => rc2.map(norm)) };
      }
      return { pieces, tpl, bar, chord: o.chord, z: o.skew ? o.skew.shift : st.z, skew: o.skew ? o.skew.angle : 0, w: maxx - minx, h: maxy - miny };
    });
    const cols = Math.max(1, Math.ceil(Math.sqrt(ribs.length)));
    const cellW = Math.max.apply(null, ribs.map(r => r.w)) + 25;
    const cellH = Math.max.apply(null, ribs.map(r => r.h)) + 32;
    const allx = [], ally = [];
    ribs.forEach((r, i) => {
      r.px = (i % cols) * cellW; r.py = -Math.floor(i / cols) * cellH;
      allx.push(r.px, r.px + r.w); ally.push(r.py - r.h / 2 - 16, r.py + r.h / 2);
    });
    const b = { minx: Math.min.apply(null, allx), maxx: Math.max.apply(null, allx),
                miny: Math.min.apply(null, ally), maxy: Math.max.apply(null, ally) };
    const V = App.makeView(w, h, b, 50, App.nav.rib);
    App.grid(ctx, w, h, V);
    ribs.forEach((r, i) => {
      const tr = p => ({ x: p.x + r.px, y: p.y + r.py });
      (r.pieces || []).forEach(pc => {
        // Beplankt: die Rippe selbst ist die INNERE Kontur (pc.core) -> durchgezogen;
        // die Außenkontur (Profil inkl. Beplankung) nur gestrichelt als Bezug.
        if (pc.core) {
          ctx.lineWidth = 1.2; ctx.strokeStyle = App.PAL.profOuter; ctx.setLineDash([5, 4]);
          App.poly(ctx, V, pc.outer.map(tr), true); ctx.stroke(); ctx.setLineDash([]);
          ctx.lineWidth = 1.8; ctx.strokeStyle = App.PAL.profInner;
          App.poly(ctx, V, pc.core.map(tr), true); ctx.stroke();
        } else {
          ctx.lineWidth = 1.8; ctx.strokeStyle = App.PAL.profInner;
          App.poly(ctx, V, pc.outer.map(tr), true); ctx.stroke();
        }
        (pc.spars || []).forEach(spp => {
          ctx.lineWidth = 1.2; ctx.strokeStyle = App.PAL.spar; ctx.setLineDash(dashFor('spar', []));
          App.poly(ctx, V, spp.map(tr), true); ctx.fillStyle = App.hexA(App.PAL.spar, 0.16); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
        });
      });
      if (r.bar) {   // Vierkant-Nasenleiste (Nennlage, wie im Kerndesign)
        ctx.lineWidth = 1.2; ctx.strokeStyle = '#c8a165'; ctx.fillStyle = 'rgba(200,161,101,0.18)'; ctx.setLineDash([]);
        App.poly(ctx, V, r.bar.map(tr), true); ctx.fill(); ctx.stroke();
      }
      if (r.tpl) {
        ctx.lineWidth = 1.2; ctx.strokeStyle = '#57d38c'; ctx.setLineDash([3, 3]);
        App.poly(ctx, V, r.tpl.ring.map(tr), true); ctx.stroke(); ctx.setLineDash([]);
        // Nummer (Ziffern-Segmente) der Schablone gefüllt anzeigen.
        (r.tpl.nums || []).forEach(seg => {
          App.poly(ctx, V, seg.map(tr), true); ctx.fillStyle = '#57d38c'; ctx.fill();
        });
      }
      ctx.fillStyle = '#e6ebf1'; ctx.font = '11px system-ui';
      ctx.fillText('R' + (i + 1) + '  z=' + r.z.toFixed(0) + T('  Sehne ') + r.chord.toFixed(1) + ' mm' + (r.skew ? '  ' + T('schräg') + ' ' + r.skew.toFixed(1) + '°' : ''),
        V.X(r.px), V.Y(r.py - r.h / 2) + 14);
    });
    if (info) info.innerHTML = '<b>' + ribs.length + '</b>' + T(' Rippen · Spannweite ')
      + total.toFixed(0) + T(' mm · Beplankung: ') + '<b>' + ribModeLabel(rc.sheetMode) + '</b>'
      + (noseN ? T(' · Nasenabschnitt aus Kerndesign') : '')
      + (noseMiss.length ? '<div style="color:#ff5a3c;margin-top:4px">' + T('! Nasenabschnitt trifft die Kontur nicht bei Rippe ') + noseMiss.map(n => 'R' + n).join(', ')
        + T(' — Tiefe/Kantenlänge im Kerndesign prüfen') + '</div>' : '')
      + '<div class="hint" style="margin-top:5px">' + T('Ziehen = verschieben · Rad = Zoom · Doppelklick = zurück. ')
      + T('Durchgezogen = Außenkontur, gestrichelt = Kern nach Beplankungsabzug, orange = Holmausschnitte. ')
      + T('Grundriss oben zeigt die Lage der Rippen & Holme.') + '</div>';
  }



  // ---- Verdrahtung des Reiters (2026-09-12 aus app.js hierher geholt) ----
  // app.js ruft ribWireUp() beim Start geschützt auf. So bringt Reiter „Rippendesigner“
  // seine Ereignisse selbst mit und die Datei lässt sich als Funktion abwählen.
  function ribWireUp() {
    const setupNav = App.setupNav, buildSidebar = App.buildSidebar;
    setupNav('cRib', 'rib', renderRib);            // Zoom/Pan in der Rippen-Vorschau
    setupNav('cRibPlan', 'ribplan', renderRibPlan);// Zoom/Pan im Rippen-Grundriss
    // Nasenschablonen-3D-Vorschau: schließen (×, Hintergrund, Esc) + Nav.
    setupStlPreviewNav();
    const rsm = document.getElementById('ribStlModal'), rsc = document.getElementById('ribStlClose');
    if (rsc) rsc.onclick = ribStlPreviewClose;
    if (rsm) rsm.addEventListener('mousedown', e => { if (e.target === rsm) ribStlPreviewClose(); });
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && rsm && rsm.classList.contains('open')) ribStlPreviewClose(); });
  }

  // ---- Registry: eigene Top-Level-Namen bereitstellen (automatisch) ----
  Object.assign(App, { ribWireUp });
  Object.assign(App, { SEG7, applyHalfSpec, buildRibSidebar, clipHalfX, digitRects });
  Object.assign(App, { exportRibBodies, exportRibTemplates, numberRects });
  Object.assign(App, { renderRib, renderRibPlan, renderStlPreview, ribBodyPreviewOpen, ribBodySTL, ribBodyTris });
  Object.assign(App, { ribBodyTrisAll, ribCfg, ribCollectBodies, ribCollectTemplates, ribCutX, ribHalfSpecs, ribInset, ribLeTeArr });
  Object.assign(App, { ribInset, ribLeTeAt, ribModeLabel, ribOutline, ribProcessOutline, ribReseedManual, ribSeedManual, ribSheet, ribStations });
  Object.assign(App, { ribStlPreviewClose, ribStlPreviewOpen, ribTemplate2D, ribTemplateSTL, ribTemplateTris, setupStlPreviewNav, stlFacet, stlView });
  Object.assign(App, { templateTris, triangulate, ribRootShift, ribRootSkew, ribSparFL, ribRootPlanEnds, ribStegBands, ribNoseBar, ribNoseClip, ribPart });
})();
