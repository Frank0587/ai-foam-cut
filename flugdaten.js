/* flugdaten.js — gemeinsame Flugdaten und Kopfleiste der Aero-Reiter.
 *
 * EIN Fluggewicht, EIN Ncrit, EINE Luftdichte und EINE Liste der Flugzustände für Aerodynamik, AVL, Auslegung,
 * Profiloptimierung, Strak-Automatik und Holmauslegung. Gespeichert wird je Flugzeug:
 *   cfg.aeroMass (g, ohne Ballast) · cfg.flugBallast (g, 0 = ohne) · cfg.flugStates (Zustände wie StrakCore.STATES)
 * und für das ganze Projekt: cfg.aeroNcrit, cfg.aeroAtm/aeroRho/aeroAlt/aeroTemp, cfg.aeroCalcPlane.
 * Die Reiter behalten ihre Felder (cfg.holm.mass, cfg.ausl.ncrit …): bind() ersetzt sie durch Zugriffe auf die
 * gemeinsamen Werte, beim Speichern stehen sie als gewöhnliche Zahlen in der Datei.
 * cfg.flugV = 1: Projekt ist übernommen. Fehlt es, sammelt migrate() die alten Einzelwerte ein.
 *
 * Kopfleiste (#aeroBar über den Ansichten): Ansichten eines Reiters (GROUPS), Flugdaten, Schalter „Experte“. */
(function () {
  'use strict';
  const App = (window.App = window.App || {});
  const { state } = App;
  const T = s => (window.I18N ? window.I18N.t(s) : s);
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const M0 = 2500, N0 = 9, R0 = 1.225;
  const pos = v => isFinite(+v) && +v > 0;
  const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
  const A0 = () => (window.Aero && window.Aero.avl) || null;

  // ---------- Werte -------------------------------------------------------------------
  function rho() { const A = A0(); let r = NaN; if (A) { try { r = A.airOf().rho; } catch (e) {} } else if (pos(state.cfg.aeroRho)) r = +state.cfg.aeroRho; return pos(r) ? Math.round(r * 1e4) / 1e4 : R0; }
  function states() {
    const c = state.cfg, D = window.StrakCore ? window.StrakCore.STATES : [];
    if (!Array.isArray(c.flugStates)) c.flugStates = [];
    D.forEach(s => { let q = c.flugStates.find(x => x.id === s.id); if (!q) c.flugStates.push(q = { id: s.id }); for (const k in s) if (q[k] == null) q[k] = s[k]; });
    return c.flugStates;
  }
  const V = {
    mass: { get: () => (pos(state.cfg.aeroMass) ? +state.cfg.aeroMass : M0), set: v => { if (pos(v)) state.cfg.aeroMass = +v; } },
    ballast: { get: () => (pos(state.cfg.flugBallast) ? +state.cfg.flugBallast : 0), set: v => { state.cfg.flugBallast = pos(v) ? +v : 0; } },
    ncrit: { get: () => (pos(state.cfg.aeroNcrit) ? +state.cfg.aeroNcrit : N0), set: v => { if (pos(v)) state.cfg.aeroNcrit = Math.max(1, Math.min(14, +v)); } },
    rho: { get: rho, set: v => { if (pos(v) && Math.abs(v - rho()) > 1e-6) { state.cfg.aeroAtm = 'manual'; state.cfg.aeroRho = +v; } } },
    calc: { get: () => ((state.cfg.aeroCalcPlane != null ? state.cfg.aeroCalcPlane : state.cfg.aeroCalc) === 'xfoil' ? 'xfoil' : 'nf'), set: v => { state.cfg.aeroCalcPlane = v === 'xfoil' ? 'xfoil' : 'nf'; } },
    states: { get: states, set: v => { if (Array.isArray(v)) state.cfg.flugStates = v; } }
  };
  // Felder eines Reiter-Datensatzes auf die gemeinsamen Werte umlenken
  function bind(o, keys) {
    ensure();
    keys.forEach(k => { const d = Object.getOwnPropertyDescriptor(o, k); if (d && d.get) return;
      Object.defineProperty(o, k, { get: V[k].get, set: V[k].set, enumerable: true, configurable: true }); });
    return o;
  }

  // ---------- Übernahme alter Projekte --------------------------------------------------
  const wingCfg = i => (i === state.activeWing ? state.cfg : (App.wingList()[i] || {}).cfg || {});
  const plain = (o, k) => { if (!o || typeof o !== 'object') return undefined; const d = Object.getOwnPropertyDescriptor(o, k); return d && !d.get ? d.value : undefined; };
  // Unveränderte Vorgaben zählen nicht; bei mehreren verschiedenen Angaben gilt vorerst die erste, der Nutzer wird gefragt.
  function choose(L, def) {
    const own = L.filter(q => pos(q.v) && +q.v !== def), vals = [...new Set(own.map(q => +q.v))];
    return { v: vals.length ? vals[0] : L.some(q => pos(q.v)) ? def : NaN, ask: vals.length > 1 ? vals.map(v => ({ v, from: own.filter(q => +q.v === v).map(q => q.n) })) : null,
      moved: vals.length === 1 && L.some(q => pos(q.v) && +q.v === def) };
  }
  function ensure() { if (state.cfg.flugV !== 1) migrate(); }
  function migrate() {
    const c = state.cfg; c.flugV = 1;
    const W = App.wingList ? App.wingList() : [], P = Array.isArray(c.aeroPlanes) && c.aeroPlanes.length ? c.aeroPlanes : [{ name: '', data: null }], cur = c.aeroPlaneIdx >= 0 && c.aeroPlaneIdx < P.length ? c.aeroPlaneIdx : 0;
    const wn = i => (App.wingName ? App.wingName(i) : T('Tragfläche') + ' ' + (i + 1)), src = i => (i === cur ? c : P[i].data || (P[i].data = {}));
    const partsOf = i => { const L = src(i).aeroParts; return Array.isArray(L) ? L.map(p => p.wing) : []; }, homes = new Map();
    P.forEach((p, i) => partsOf(i).forEach(id => { if (!homes.has(id) || i === cur) homes.set(id, i); }));
    const ask = [], notes = [];
    P.forEach((p, i) => {
      const D = src(i), L = [{ n: T('Aerodynamik / AVL'), v: D.aeroMass }], B = [], S = [];
      if (i === cur) L.push({ n: T('Auslegung'), v: plain(c.ausl, 'mass') });
      const av = c.avl && c.avl.cond ? c.avl.cond : {}; if (i === cur && av.flz) L.push({ n: 'AVL · ' + T('Flugzeug aus „Rumpf“'), v: plain(av.flz, 'm') });
      W.map((w, k) => k).sort((a, b) => (b === state.activeWing) - (a === state.activeWing)).forEach(k => {
        if ((homes.has(W[k].id) ? homes.get(W[k].id) : cur) !== i) return; const q = wingCfg(k);
        L.push({ n: T('Holmauslegung') + ' · ' + wn(k), v: plain(q.holm, 'mass') }, { n: T('Strak-Automatik') + ' · ' + wn(k), v: plain(q.sauto, 'mass') });
        if (av['w:' + W[k].id]) L.push({ n: 'AVL · ' + wn(k), v: plain(av['w:' + W[k].id], 'm') });
        B.push({ v: plain(q.sauto, 'ballast') }); const s = plain(q.sauto, 'states'); if (Array.isArray(s) && s.length) S.push({ s, res: !!q.sauto.res });
      });
      const m = choose(L, M0); D.aeroMass = pos(m.v) ? m.v : M0;
      if (m.ask) ask.push({ t: T('Fluggewicht') + (P.length > 1 ? ' · ' + (p.name || i + 1) : ''), u: 'g', L: m.ask, set: v => { (i === (c.aeroPlaneIdx || 0) ? state.cfg : P[i].data).aeroMass = v; } });
      else if (m.moved) notes.push(T('Fluggewicht') + ' ' + m.v + ' g');
      if (!pos(D.flugBallast)) { const b = B.find(q => pos(q.v)); D.flugBallast = b ? +b.v : 0; }
      if (!Array.isArray(D.flugStates) || !D.flugStates.length) { const s = S.find(q => q.res) || S[0]; if (s) D.flugStates = clone(s.s); }
    });
    const N = choose([{ n: T('Aerodynamik / AVL'), v: c.aeroNcrit }, { n: T('Auslegung'), v: plain(c.ausl, 'ncrit') }, { n: T('Profiloptimierung'), v: plain(c.popt, 'ncrit') }]
      .concat(W.map((w, k) => ({ n: T('Strak-Automatik') + ' · ' + wn(k), v: plain(wingCfg(k).sauto, 'ncrit') }))), N0);
    c.aeroNcrit = pos(N.v) ? N.v : N0; if (N.ask) ask.push({ t: 'Ncrit', u: '', L: N.ask, set: v => { state.cfg.aeroNcrit = v; } }); else if (N.moved) notes.push('Ncrit ' + N.v);
    // Luft: nur wenn in „Aerodynamik“ nichts eingestellt war, zählt eine eigene Luftdichte der anderen Reiter
    if (c.aeroAtm === undefined && c.aeroAlt === undefined && c.aeroTemp === undefined) {
      const r = choose([{ n: T('Auslegung'), v: plain(c.ausl, 'rho') }].concat(W.map((w, k) => ({ n: T('Holmauslegung') + ' · ' + wn(k), v: plain(wingCfg(k).holm, 'rho') }))), R0);
      const put = v => { state.cfg.aeroAtm = 'manual'; state.cfg.aeroRho = v; };
      if (pos(r.v) && r.v !== R0) { put(r.v); notes.push(T('Luftdichte') + ' ' + r.v + ' kg/m³'); }
      if (r.ask) ask.push({ t: T('Luftdichte'), u: 'kg/m³', L: r.ask, set: put });
    }
    if (c.aeroCalcPlane == null && plain(c.ausl, 'calc') === 'xfoil' && c.aeroCalc == null) c.aeroCalcPlane = 'xfoil';
    mig = { ask, notes };
  }
  let mig = null;
  // filesys.js: nach dem Einlesen aller Tragflächen, vor dem Aufbau der Seitenleiste
  function onLoad(d) {
    const dc = (d && d.cfg) || {};
    if (dc.flugV !== 1) { ['flugV', 'flugBallast', 'flugStates', 'flugUse', 'aeroMass', 'aeroNcrit', 'strakVar'].forEach(k => { if (dc[k] === undefined) delete state.cfg[k]; }); }
    else if (dc.strakVar === undefined) delete state.cfg.strakVar;
    mig = null; ensure(); builtSig = ''; seen = {};
    const m = mig; mig = null; if (!m) return;
    if (m.ask.length) setTimeout(() => dialog(m.ask), 50);
    else if (m.notes.length && App.toast) App.toast(T('Gemeinsame Flugdaten für alle Aero-Reiter übernommen:') + ' ' + m.notes.join(' · '));
  }
  function reset() { ['flugV', 'flugBallast', 'flugStates', 'flugUse', 'aeroMass', 'aeroNcrit', 'strakVar'].forEach(k => delete state.cfg[k]); state.cfg.flugV = 1; state.cfg.aeroMass = M0; state.cfg.aeroNcrit = N0; builtSig = ''; seen = {}; refresh(); }
  function dialog(ask) {
    const b = document.createElement('div'); b.className = 'modal-backdrop open'; b.id = 'flugAsk'; b.style.display = 'flex';
    b.innerHTML = '<div class="modal" style="width:min(560px,94vw)"><div class="head"><h2>' + esc(T('Welche Werte gelten?')) + '</h2></div><div class="body"><p style="margin:8px 0 12px;line-height:1.45">' +
      esc(T('In diesem Projekt standen in den Reitern verschiedene Angaben. Ab jetzt gilt je Flugzeug ein gemeinsamer Wert für alle Aero-Reiter und die Holmauslegung.')) + '</p>' +
      ask.map((q, i) => '<div style="margin:0 0 12px"><b>' + esc(q.t) + '</b>' + q.L.map((o, k) => '<label style="display:flex;gap:8px;align-items:baseline;margin:5px 0;cursor:pointer"><input type="radio" style="width:auto" name="flugAsk' + i + '" value="' + k + '"' + (k ? '' : ' checked') + '><span><b>' +
        esc(o.v + (q.u ? ' ' + q.u : '')) + '</b> <span style="opacity:.7">' + esc(o.from.join(', ')) + '</span></span></label>').join('') + '</div>').join('') + '</div><div class="foot"><button class="primary" type="button">' + esc(T('Übernehmen')) + '</button></div></div>';
    document.body.appendChild(b);
    b.querySelector('.foot button').onclick = () => { ask.forEach((q, i) => { const r = b.querySelector('input[name="flugAsk' + i + '"]:checked'); if (r) q.set(q.L[+r.value].v); }); b.remove(); changed(); };
    b.querySelector('.foot button').focus();
  }

  // ---------- Flugzustand in einem Reiter verwenden ---------------------------------------
  // flugUse[Reiter] = {id, sig}: der Reiter folgt dem Zustand, bis dort von Hand etwas anderes eingestellt wird.
  const near = (a, b) => Math.abs(+a - +b) < 1e-6;
  const mainWing = () => { const A = A0(); if (!A) return null; const P = A.parts(); return P[Math.min(+A.C('aeroMain') || 0, P.length - 1)] || P[0]; };
  const flaps = () => { const A = A0(), m = mainWing(); return m && A.parts().length > 1 && Array.isArray(m.ctrl) ? m.ctrl.filter(c => !(+c.sgn < 0)) : []; };
  const speed = (s, S) => { const m = s.bal && V.ballast.get() ? V.ballast.get() : V.mass.get(); return (s.vf || 1) * Math.sqrt(2 * (s.n || 1) * m / 1000 * 9.80665 / (rho() * S / 1e6 * s.cl)); };
  // Die CL der Flugzustände beziehen sich auf die Flügelfläche. Rechnet der Reiter mit „Flügel + Leitwerk“, wird das CL
  // umgerechnet, damit derselbe Zustand dieselbe Fahrt bleibt. kFix: Faktor, mit dem zuletzt gesetzt wurde (follow).
  let kFix = null;
  function refK(tab) {
    if (kFix != null) return kFix;
    const A = A0(), U = window.AvlUI; if (!A || !A.refValues || (tab === 'avl' && (!U || U.cfg().src !== 'aero'))) return 1;
    try { const R = A.refValues(); return R.all ? R.Sw / (R.Sref + (tab === 'avl' ? U.tailArea() : 0)) : 1; } catch (e) { return 1; }
  }
  const withK = (k, fn) => { kFix = k; try { return fn(); } finally { kFix = null; } };
  const USE = {
    aero: { ok: s => near(s.n, 1) || s.n > 1, is: s => state.cfg.aeroTrimMode === 'cl' && near(state.cfg.aeroClT, s.cl * refK('aero')) && flaps().every(c => near(c.defl || 0, s.flap)),
      set: s => { state.cfg.aeroTrimMode = 'cl'; state.cfg.aeroClT = s.cl * refK('aero'); flaps().forEach(c => { c.defl = s.flap; }); }, tip: 'Setzt das Auslegungs-CL und die Wölbklappen der Haupttragfläche.' },
    avl: { is: s => { const c = window.AvlUI.cfg(), q = avlCase(s); return Object.keys(q).every(k => (typeof q[k] === 'number' ? Math.abs(q[k] - c[k]) < 0.02 : q[k] === c[k])) && avlFlaps().every(z => c.con[z.name] && c.con[z.name].t === 'D' && near(c.con[z.name].v, s.flap)); },
      set: s => { const c = window.AvlUI.cfg(); Object.assign(c, avlCase(s)); avlFlaps().forEach(z => { c.con[z.name] = { t: 'D', v: s.flap }; }); }, tip: 'Setzt CL, Fahrt, Querneigung und die Wölbklappen der Haupttragfläche.' },
    ausl: { is: s => { const a = state.cfg.ausl; return a && a.clMode && near(a.clTarget, s.cl) && near(a.nLoad, s.n); }, set: s => { const a = state.cfg.ausl; if (a) { a.clMode = true; a.clTarget = s.cl; a.nLoad = s.n; } }, tip: 'Setzt das C_L und den Lastfaktor.' },
    holm: { ok: s => near(s.n, 1) && near(s.vf, 1), is: s => { const h = state.cfg.holm; return h && h.fastMode === 'cl' && near(h.fastCl, s.cl); }, set: s => { const h = state.cfg.holm; if (h) { h.fastMode = 'cl'; h.fastCl = s.cl; } },
      tip: 'Setzt das CL für den Schnellflug (ohne Ballast). Die Bruchlast der Berechnungsvorgabe bleibt unverändert.' }
  };
  function avlFlaps() { const M = window.AvlUI && window.AvlUI.model; return M && M.surfs.length > 1 ? M.ctrls.filter(q => q !== M.pitch && q.surf === M.main && q.role === 'pitch') : []; }
  function avlCase(s) {
    const cl = s.cl * refK('avl'), M = window.AvlUI.model, stat = near(s.vf, 1) && !(s.bal && V.ballast.get());
    if (stat && s.n > 1.001) return { mode: 'turn', lv: 'cl', cl, bank: Math.round(Math.acos(1 / s.n) * 1800 / Math.PI) / 10 };
    if (stat) return { mode: 'level', lv: 'cl', cl };
    return { mode: 'cl', cl, vAuto: false, v: M && M.ref ? Math.round(speed(s, M.ref.Sw || M.ref.S) * 100) / 100 : 15 };
  }
  const stSig = s => JSON.stringify([s.cl, s.flap, s.n, s.vf, s.bal, s.vf !== 1 || s.bal ? [V.mass.get(), V.ballast.get(), rho()] : 0]);
  const use = () => (state.cfg.flugUse && typeof state.cfg.flugUse === 'object' ? state.cfg.flugUse : (state.cfg.flugUse = {}));
  function useState(tab, s) { USE[tab].set(s); use()[tab] = { id: s.id, st: { cl: s.cl, flap: s.flap, n: s.n, vf: s.vf, bal: s.bal }, sig: stSig(s), k: refK(tab) }; recalc(tab); if (App.buildSidebar) App.buildSidebar(); refresh(); }
  // Zustand inzwischen geändert? Dann zieht der Reiter nach — aber nur, wenn dort noch die alten Werte stehen.
  function follow(tab) {
    const u = USE[tab], L = u && use()[tab]; if (!L) return false; const s = states().find(q => q.id === L.id); if (!s) return false;
    try { const k0 = L.k > 0 ? L.k : 1, k1 = refK(tab);
      if (Math.abs(k0 - k1) > 1e-9) { L.k = k1; if (L.st && withK(k0, () => u.is(L.st))) { u.set(s); L.sig = stSig(s); L.st = { cl: s.cl, flap: s.flap, n: s.n, vf: s.vf, bal: s.bal }; return true; } delete use()[tab]; return false; }
      if (L.sig === stSig(s)) { if (!u.is(s)) delete use()[tab]; return false; }
      if (L.st && (tab === 'avl' ? near(window.AvlUI.cfg().cl, L.st.cl * refK('avl')) : u.is(L.st))) { u.set(s); L.st = { cl: s.cl, flap: s.flap, n: s.n, vf: s.vf, bal: s.bal }; L.sig = stSig(s); return true; } delete use()[tab]; } catch (e) { delete use()[tab]; } return false;
  }

  // Bezugsfläche umschalten (set ändert die Einstellung); ein verwendeter Zustand behält seine Fahrt
  function refChange(set) { set(); const t = state.activeTab; if (USE[t]) follow(t); }

  // ---------- Reiter nachführen -----------------------------------------------------------
  let builtSig = '', seen = {};
  const planeKey = () => (state.cfg.aeroPlaneIdx || 0) + ':' + ((state.cfg.aeroPlanes || []).length);
  const sig = () => JSON.stringify([V.mass.get(), V.ballast.get(), V.ncrit.get(), rho(), V.calc.get(), planeKey(), state.cfg.flugStates || 0]);
  const calcSig = () => JSON.stringify([state.cfg.aeroSrefMode === 'all' ? 1 : 0, V.mass.get(), V.ncrit.get(), rho(), V.calc.get(), planeKey()]);
  function recalc(tab) {
    seen[tab] = calcSig();
    if (tab === 'aero' && window.Aero && window.Aero.inputsChanged) window.Aero.inputsChanged();
    else if (tab === 'avl' && window.AvlUI) window.AvlUI.changed();
    else if (App.refreshActiveView && state.activeTab === tab) App.refreshActiveView();
  }
  // Nach einer Änderung in der Leiste
  function changed() { const t = state.activeTab; follow(t); builtSig = sig(); if (App.buildSidebar) App.buildSidebar(); if (groupOf(t)) recalc(t); refresh(); }
  // app.js: Reiterwechsel, vor dem Zeichnen
  function onTab(name) {
    const g = groupOf(name); if (g) { ensure(); if (!pos(state.cfg.aeroMass)) state.cfg.aeroMass = M0; last[g.id] = name;
      const f = follow(name), s = sig(); if (s !== builtSig || f) { builtSig = s; if (App.buildSidebar) App.buildSidebar(); }
      if ((name === 'aero' || name === 'avl') && (f || (seen[name] && seen[name] !== calcSig()))) recalc(name); else if (!seen[name]) seen[name] = calcSig(); }
    refresh();
  }

  // ---------- Kopfleiste ------------------------------------------------------------------
  const GROUPS = [
    { id: 'grund', name: 'Grundriss', tabs: [['ausl', 'Grundriss']] },
    { id: 'profil', name: 'Profile', tabs: [['foildb', 'Sammlung', 'Alle Profile: laden, ordnen, vergleichen, ändern'], ['popt', 'Einzelprofil', 'Ein Profil nach eigenen Zielen optimieren'], ['sauto', 'Strak', 'Außenprofile zu einem Wurzelprofil entwerfen'], ['svgl', 'Vergleich', 'Straks und Profilvarianten auf derselben Tragfläche vergleichen: Leistung und Strömungsabriss']] },
    { id: 'flug', name: 'Flugzeug', tabs: [['aero', 'Schnell', 'Eingebauter Rechner'], ['avl', 'AVL', 'Rechnet mit dem Programm AVL: zusätzlich Lasten, Druckverteilung, Eigenbewegungen']] },
    { id: 'holm', name: 'Holmauslegung', tabs: [['holm', 'Holmauslegung']] }
  ];
  const has = v => !!$(v + 'View');
  const viewsOf = g => g.tabs.filter(t => has(t[0]));
  const groupOf = v => GROUPS.find(g => g.tabs.some(t => t[0] === v)) || null;
  const last = {};
  // tabmenu.js: Reiter, die in einem anderen stecken (nur der erste vorhandene bleibt als Knopf sichtbar)
  const isSub = v => { const g = groupOf(v), L = g ? viewsOf(g) : []; return L.length > 1 && L[0][0] !== v; };
  const leadName = v => { const g = groupOf(v), L = g ? viewsOf(g) : []; return L.length > 1 && L[0][0] === v ? T(g.name) : ''; };
  const openLead = v => { const g = groupOf(v), L = g ? viewsOf(g) : []; return L.length > 1 && L[0][0] === v && last[g.id] && has(last[g.id]) ? last[g.id] : v; };
  const inGroup = (lead, act) => { const g = groupOf(lead); return !!g && groupOf(act) === g; };

  // Ansichten im Reiter „Flugzeug“: [Kennung, Name, Stelle im eingebauten Rechner | null, Ansicht in AVL | null]
  const FVIEWS = [['geo', 'Aufbau', 'top', 'geo'], ['foil', 'Profile ändern', 'foil', 'foil'], ['lift', 'Auftrieb und Abriss', 'lift', 'tp'], ['pol', 'Polaren', 'polar', 'pol'], ['stab', 'Stabilität und Ruder', 'stab', 'stab'],
    ['turn', 'Kurvenflug', 'turn', null], ['cp', 'Druckverteilung', null, 'cp'], ['load', 'Lasten', null, 'load'], ['mode', 'Eigenbewegungen', null, 'mode'], ['file', 'Dateien und Protokoll', null, 'file', 1]];
  let fv = 'geo';
  function goView(q) {
    const t = state.activeTab; fv = q[0];
    const to = t === 'aero' ? (q[2] ? 'aero' : 'avl') : (q[3] ? 'avl' : 'aero');
    if (to === 'avl' && !has('avl')) return;
    if (to === 'avl') window.AvlUI.cfg().tab = q[3];
    const go = () => { if (to === 'aero') window.Aero.goto(q[2]); else { if (window.AvlFoil && q[0] !== 'foil' && window.AvlFoil.menuOn('avl')) window.AvlFoil.open(false); window.AvlUI.cfg().tab = q[3]; window.AvlUI.show(); } refresh(); };
    if (to !== t) { App.switchView(to); setTimeout(go, 60); } else go();
  }

  const LSX = 'hw_aero_expert'; let expert = false; try { expert = localStorage.getItem(LSX) === '1'; } catch (e) {}
  // Gruppen der Seitenleiste, die nur mit „Experte“ erscheinen
  const XGRP = new Set(['aero_pan', 'aero_xflr', 'avl_opt', 'avl_files', 'avl_sweep', 'fdb_file']);
  // Einzelne Zeilen (über die Kennung ihres Eingabefelds): nur für Experten bzw. ganz ersetzt durch die Kopfleiste
  const XROW = ['auslN', 'auslPolarCmp', 'auslCmpVlm', 'auslCd0', 'auslCd2', 'auslClDmin', 'auslCm0', 'auslSm', 'auslClmaxMode', 'auslClmaxRef', 'auslStallWeight', 'auslShowTrade',
    'poptTripU', 'poptTripL', 'poptFlY', 'poptRm', 'poptRu', 'poptRl', 'poptSu', 'poptSl', 'poptTc', 'poptCw', 'poptXoShape', 'poptXoNcp', 'poptXoProf', 'poptXoPop', 'poptXoIter', 'poptXoSeed', 'poptXfIt', 'poptMeth', 'poptSm'];
  const BARROW = ['auslMass', 'auslRho', 'auslNcrit', 'auslPolarCalc', 'poptNcrit'];
  // Verweise auf die beiden anderen Vergleiche, für die Gruppe „Vergleich“ in Aerodynamik und AVL
  App.cmpLinks = body => {
    const L = []; if (has('svgl') && window.StrakVergl) L.push(['Gleiche Fläche, andere Profile …', () => App.switchView('svgl'), 'Straks und Profilvarianten auf demselben Grundriss: Leistung und Strömungsabriss.']);
    if (has('ausl') && window.Grundriss) L.push(['Verschiedene Grundrisse …', () => { App.switchView('ausl'); window.Grundriss.setView('cmp'); refresh(); }, 'Grundrisse unabhängig vom Tragflächendesigner anlegen und vergleichen.']);
    if (!L.length) return; const d = document.createElement('div'); d.className = 'popt-btns'; L.forEach(q => { const b = document.createElement('button'); b.type = 'button'; b.textContent = T(q[0]); b.title = T(q[2]); b.onclick = q[1]; d.appendChild(b); }); body.appendChild(d);
  };
  function applyExpert() {
    [[XROW, 'x-only'], [BARROW, 'in-bar']].forEach(q => q[0].forEach(id => { const e = $(id), r = e && e.closest('.ausl-field,.popt-field'); if (r) r.classList.add(q[1]); }));
    document.body.classList.toggle('aero-simple', !expert);
    document.querySelectorAll('#side .grp').forEach(g => { if (XGRP.has(g.dataset.grpkey)) g.classList.toggle('x-only', true); });
  }

  let bar = null, open = '';
  function build() {
    if (bar) return bar; const v = $('views'); if (!v) return null;
    bar = document.createElement('div'); bar.id = 'aeroBar'; bar.style.display = 'none'; v.parentNode.insertBefore(bar, v);
    const later = () => { clearTimeout(later.t); later.t = setTimeout(refresh, 120); };
    document.addEventListener('change', e => { if (!bar.contains(e.target)) later(); }); document.addEventListener('click', e => { if (!bar.contains(e.target)) later(); });
    return bar;
  }
  const btn = (t, on, f, tip, dis) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; if (on) b.className = 'on'; if (tip) b.title = tip; if (dis) b.disabled = true; b.onclick = f; return b; };
  function field(label, val, set, tip, w) {
    const l = document.createElement('label'); l.className = 'ab-f'; if (tip) l.title = tip; l.appendChild(document.createTextNode(label));
    const i = document.createElement('input'); i.type = 'text'; i.inputMode = 'decimal'; i.value = String(val).replace('.', ','); i.style.width = (w || 58) + 'px';
    i.onchange = () => { const v = parseFloat(i.value.replace(',', '.')); if (isFinite(v)) set(v); changed(); }; l.appendChild(i); return l;
  }
  function select(label, L, val, set, tip) {
    const l = document.createElement('label'); l.className = 'ab-f'; if (tip) l.title = tip; l.appendChild(document.createTextNode(label));
    const s = document.createElement('select'); L.forEach(q => { const o = document.createElement('option'); o.value = q[0]; o.textContent = q[1]; s.appendChild(o); }); s.value = val; s.onchange = () => { set(s.value); changed(); }; l.appendChild(s); return l;
  }
  let shown = '';
  function refresh() {
    applyExpert(); if (!build()) return; const t = state.activeTab, g = groupOf(t), useful = g && (window.Aero || window.Holm || window.Auslegung);
    if (!useful) { if (bar.style.display !== 'none') bar.style.display = 'none'; shown = ''; return; }
    if (bar.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName) && shown.startsWith(t + '|')) { /* Eingabe läuft: Inhalt nach dem Verlassen erneuern */ if (document.activeElement.type === 'text' && document.activeElement._dirty) return; }
    const U = use()[t], key = [t, window.I18N ? window.I18N.getLang() : '', sig(), (state.cfg.aeroPlanes || []).map(p => p.name).join('|'), open, expert, fv, U ? U.id : '', t === 'ausl' && window.Grundriss ? window.Grundriss.view() : '', t === 'avl' && window.AvlUI ? window.AvlUI.cfg().tab : ''].join('|');
    if (key === shown) return; shown = key; const h0 = bar.offsetHeight; bar.textContent = ''; bar.style.display = '';
    const row = document.createElement('div'); row.className = 'ab-row'; bar.appendChild(row);
    const L = viewsOf(g);
    if (L.length > 1) { const s = document.createElement('div'); s.className = 'ab-seg'; if (g.id === 'flug') s.title = T('Rechner'); L.forEach(q => s.appendChild(btn(T(q[1]), q[0] === t, () => App.switchView(q[0]), q[2] ? T(q[2]) : ''))); row.appendChild(s); }
    if (t === 'ausl' && window.Grundriss) { const s = document.createElement('div'); s.className = 'ab-seg ab-sub'; [['edit', 'Entwurf', ''], ['cmp', 'Vergleich', 'Mehrere Grundrisse nebeneinander: Maße, Widerstand und Strömungsabriss']].forEach(q => s.appendChild(btn(T(q[1]), window.Grundriss.view() === q[0], () => { window.Grundriss.setView(q[0]); refresh(); }, q[2] ? T(q[2]) : ''))); row.appendChild(s); }
    if (g.id === 'flug') {
      if (t === 'avl') { const c = window.AvlUI.cfg().tab, q = FVIEWS.find(x => x[3] === c); if (q) fv = q[0]; } else if (window.AvlFoil && window.AvlFoil.menuOn('aero')) fv = 'foil'; else if (fv === 'foil') fv = 'geo';
      const s = document.createElement('div'); s.className = 'ab-seg ab-sub';
      FVIEWS.forEach(q => { if (q[0] === 'foil' && !window.AvlFoil) return; if (q[4] && !expert) return; const own = t === 'aero' ? q[2] : q[3], other = !own; if (other && !has(t === 'aero' ? 'avl' : 'aero')) return;
        const b = btn(T(q[1]) + (other ? ' ↗' : ''), q[0] === fv, () => goView(q), other ? T(t === 'aero' ? 'Nur mit AVL — ein Klick wechselt den Rechner.' : 'Nur im eingebauten Rechner — ein Klick wechselt.') : ''); if (other) b.classList.add('ab-ext'); s.appendChild(b); });
      row.appendChild(s);
    }
    const x = document.createElement('label'); x.className = 'ab-f ab-x'; x.title = T('Blendet Gitter, Trägheitsmomente, Löser-Einstellungen und Dateien ein. Die Werte gelten auch ausgeblendet.');
    const xi = document.createElement('input'); xi.type = 'checkbox'; xi.checked = expert; xi.onchange = () => { expert = xi.checked; try { localStorage.setItem(LSX, expert ? '1' : '0'); } catch (e) {} applyExpert(); refresh(); fire(); };
    x.append(xi, document.createTextNode(T('Experte'))); row.appendChild(x);
    // Flugdaten
    const r2 = document.createElement('div'); r2.className = 'ab-row ab-data'; bar.appendChild(r2);
    const A = A0(), P = A ? A.planes() : [];
    if (P.length > 1) r2.appendChild(select(T('Flugzeug'), P.map((p, i) => [String(i), p.name]), String(A.planeIdx()), v => { A.selectPlane(+v); ensure(); if (!pos(state.cfg.aeroMass)) state.cfg.aeroMass = M0; }, T('Gewicht, Ballast und Flugzustände gehören zum Flugzeug.')));
    r2.appendChild(field(T('Fluggewicht (g)'), +V.mass.get().toFixed(1), V.mass.set, T('Abfluggewicht des ganzen Modells ohne Ballast. Gilt für alle Aero-Reiter und die Holmauslegung.')));
    r2.appendChild(field(T('mit Ballast (g)'), +V.ballast.get().toFixed(1), V.ballast.set, T('Gesamtgewicht mit Ballast. Gilt für Flugzustände mit dem Haken „Mit Ballast“. 0 = ohne Ballast.')));
    r2.appendChild(field('Ncrit', V.ncrit.get(), V.ncrit.set, T('Turbulenz der Luft: 9 = ruhig, 7 = bewegte Luft am Hang.'), 34));
    const tog = (id, name) => { const b = btn(name + (open === id ? ' ▴' : ' ▾'), open === id, () => { open = open === id ? '' : id; refresh(); fire(); }); b.className += ' ab-tog'; r2.appendChild(b); };
    tog('air', T('Luft und Rechner')); if (window.StrakCore) tog('st', T('Flugzustände'));
    if (open === 'air') bar.appendChild(airRow());
    if (open === 'st' && window.StrakCore) bar.appendChild(stTable(t));
    if (bar.offsetHeight !== h0) fire();
  }
  const fire = () => requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  function airRow() {
    const d = document.createElement('div'); d.className = 'ab-row'; const A = A0(), c = state.cfg;
    if (A) d.appendChild(select(T('Luftdichte'), [['isa', T('aus Höhe und Temperatur')], ['manual', T('selbst angeben')]], A.C('aeroAtm') === 'manual' ? 'manual' : 'isa', v => { if (v === 'manual') c.aeroRho = rho(); c.aeroAtm = v; }));
    if (A && A.C('aeroAtm') !== 'manual') { d.appendChild(field(T('Flughöhe (m)'), A.num('aeroAlt'), v => { c.aeroAlt = v; })); d.appendChild(field(T('Temperatur am Boden (°C)'), A.num('aeroTemp'), v => { c.aeroTemp = v; }, '', 40)); const s = document.createElement('span'); s.className = 'ab-f'; s.textContent = '= ' + String(rho()).replace('.', ',') + ' kg/m³'; d.appendChild(s); }
    else d.appendChild(field('kg/m³', rho(), v => { if (pos(v)) { c.aeroAtm = 'manual'; c.aeroRho = v; } }));
    if (App.aeroXfoil) d.appendChild(select(T('Polaren-Rechner'), [['nf', 'NeuralFoil'], ['xfoil', App.aeroXfoil.ready() ? 'XFOIL' : T('XFOIL (nicht verfügbar)')]], V.calc.get(), v => { V.calc.set(v); c.aeroCalc = v; if (c.popt && c.popt.polCalc !== 'cmp') c.popt.polCalc = v; }, T('Womit die Profilpolaren in allen Aero-Reitern gerechnet werden. NeuralFoil ist schnell, XFOIL gründlicher.')));
    return d;
  }
  function stTable(tab) {
    const w = document.createElement('div'); w.className = 'ab-st'; const t = document.createElement('table'), u = USE[tab], a = T('Verwenden');
    t.innerHTML = '<tr>' + ['Zustand', 'Flügel-CL', 'Klappe (°)', 'Lastvielfaches n', 'Mit Ballast'].map(h => '<th>' + esc(T(h)) + '</th>').join('') + (u ? '<th></th>' : '') + '</tr>';
    states().forEach(s => {
      const r = document.createElement('tr'), td = e => { const d = document.createElement('td'); d.appendChild(e); r.appendChild(d); };
      const num = (k, lo, hi) => { const i = document.createElement('input'); i.type = 'text'; i.inputMode = 'decimal'; i.value = String(+(+s[k]).toFixed(2)).replace('.', ','); i.onchange = () => { const v = parseFloat(i.value.replace(',', '.')); if (isFinite(v)) s[k] = Math.max(lo, Math.min(hi, v)); changed(); }; return i; };
      const n = document.createElement('span'); n.textContent = T(s.name); td(n); td(num('cl', 0.02, 1.4)); td(num('flap', -10, 20)); td(num('n', 0.2, 40));
      const c = document.createElement('input'); c.type = 'checkbox'; c.checked = !!s.bal; c.onchange = () => { s.bal = c.checked; changed(); }; td(c);
      if (u) { const L = use()[tab], on = !!L && L.id === s.id && L.sig === stSig(s), no = u.ok && !u.ok(s); td(btn(on ? '✓ ' + T('verwendet') : a, on, () => useState(tab, s), no ? T('Nur für den stationären Geradeausflug (n = 1).') : T(u.tip), no)); }
      t.appendChild(r);
    });
    w.appendChild(t); const h = document.createElement('div'); h.className = 'hint'; h.textContent = T(u ? '„Verwenden“ stellt den Zustand in diesem Reiter ein. Änderst du ihn später, zieht der Reiter nach.' : 'Dieselben Zustände gelten in Strak, Vergleich, Flugzeug, Grundriss und Holmauslegung.'); w.appendChild(h);
    return w;
  }

  App.flugBind = bind;
  window.Flugdaten = { bind, ensure, onLoad, reset, onTab, refresh, states, refChange, refK, value: k => V[k].get(), set: (k, v) => V[k].set(v), rho, speed, isSub, leadName, openLead, inGroup, applyExpert, get expert() { return expert; }, _test: { migrate, follow, useState, USE, sig, get mig() { return mig; } } };
})();
