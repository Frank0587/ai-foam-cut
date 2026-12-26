/* exportpreview.js — Vorschau vor dem Export für alle übrigen Dateiarten
 *   (Gegenstück zu stlpreview.js / steppreview.js / dxfpreview.js, die STL, 3MF, STEP und DXF abdecken).
 *
 *   G-Code        Bahnen beider Portale bzw. Fräsbahn, Maße, Schnittzeit; dazu der Text
 *   PDF           die Seiten der Datei (Zeichner aus cadpdf.js)
 *   SVG           das Bild
 *   CSV           Tabelle
 *   HTML          die Seite (ohne Skripte)
 *   JSON          Projekt (Grundriss aller Tragflächen), Einstellungen, Werkstoffe, Profile: aufklappbarer Inhalt
 *   .dat / .bez   Profilkontur
 *   .xfl/.xml/.flz/.pc2/.cnc (GMFC)  Grundriss + Rippentabelle, mit den Import-Lesern aus der Datei gelesen
 *   .obj          3D-Vorschau aus stlpreview.js
 *   alles andere  Text
 *
 *   Gelesen wird immer der fertige Dateiinhalt, nicht der Programmzustand.
 *
 *   Einhängen: App.download und App.exportViaPicker werden umhüllt; muss NACH dxfpreview.js geladen werden.
 *   Module mit eigenem Speichern-Dialog rufen geschützt
 *     `if (App.exportPreview && !(await App.exportPreview(name, data, mime))) return;`
 *   Optionales 5. Argument von App.download/exportViaPicker:
 *     { axes: { x, y, u, v } }  Achsbuchstaben des G-Codes, { previewed: true }  schon angesehen → ohne Vorschau. */
(function () {
  'use strict';
  const App = (window.App = window.App || {});
  const T = s => window.I18N ? window.I18N.t(s) : s;
  const PAL = ['#6fb3ff', '#ffb454', '#5fd38a', '#ff7b72', '#c99bff', '#5fd0c5', '#ffd54a', '#c8d0da'];
  const GREY = '#7d8894';
  const MAX_TEXT = 1500000, MAX_ROWS = 3000;
  const ext = n => ((/\.([a-z0-9]+)$/i.exec(n || '') || [])[1] || '').toLowerCase();
  // STL, 3MF, STEP und DXF haben eigene Vorschauen.
  const isOther = (name, mime) => !/^(stl|3mf|stp|step|dxf)$/.test(ext(name)) && !/^(model\/(stl|3mf|step)|application\/(step|dxf))$/.test(mime || '');
  const f1 = v => (Math.round(v * 10) / 10).toFixed(1);
  const fmtInt = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const fmtBytes = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b > 1023 ? Math.round(b / 1024) + ' kB' : b + ' Byte';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const toBuf = d => d instanceof ArrayBuffer ? d : ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : new TextEncoder().encode(String(d)).buffer;
  const toText = d => (typeof d === 'string' ? d : new TextDecoder().decode(toBuf(d))).replace(/^\uFEFF/, '');

  // ---------- Szene aus Linien: { layers: [{ name, meta, col, dash, lines: [{ p: [x,y,…], closed }], texts, dots, on }] } ------
  const layer = (name, col, o) => Object.assign({ name, col, lines: [], texts: [], dots: [], on: true, meta: '' }, o);
  function boundsOf(layers) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    layers.forEach(l => l.lines.forEach(q => { for (let i = 0; i < q.p.length; i += 2) { const x = q.p[i], y = q.p[i + 1]; if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; } }));
    return isFinite(b[0]) && isFinite(b[1]) && isFinite(b[2]) && isFinite(b[3]) ? b : null;
  }
  const scene = (label, layers, o) => { layers = layers.filter(l => l.lines.length || l.dots.length); const bb = boundsOf(layers); return bb ? Object.assign({ kind: 'scene', label: T(label), layers, bb, unit: 'mm' }, o) : null; };
  const textView = txt => ({ kind: 'text', label: T('Text'), text: txt });

  // ---------- G-Code ---------------------------------------------------------------------------------
  function gcodeModel(txt, opt) {
    const lines = txt.split(/\r\n|\r|\n/);
    const head = /Achsen: L=([A-Z])([A-Z])\s+R=([A-Z])([A-Z])|Axes: L=([A-Z])([A-Z])\s+R=([A-Z])([A-Z])/.exec(txt.slice(0, 20000));
    const code = s => s.replace(/;.*$/, '').replace(/\([^)]*\)/g, '');
    const cf = (App.state && App.state.cfg) || {};
    let ax = opt && opt.axes;
    const mill = !ax && !head && lines.some(l => /\bG17\b|\bG0?[23]\b(?!\d)/i.test(code(l)));
    if (!ax) ax = head ? { x: head[1] || head[5], y: head[2] || head[6], u: head[3] || head[7], v: head[4] || head[8] } : { x: cf.axX || 'X', y: cf.axY || 'Y', u: cf.axU || 'Z', v: cf.axV || 'A' };
    const A = mill ? ['X', 'Y', 'Z'] : [ax.x, ax.y, ax.u, ax.v].map(s => String(s).toUpperCase());
    const cur = A.map(() => 0), seen = A.map(() => false);
    const Lc = layer(mill ? T('Fräsbahn') : T('Portal links') + ' (' + A[0] + '/' + A[1] + ')', PAL[0]);
    const Rc = layer(T('Portal rechts') + ' (' + A[2] + '/' + A[3] + ')', PAL[1]);
    const Ra = layer(T('Eilgang'), GREY, { dash: [5, 4] }), St = layer(T('Startpunkt'), PAL[3]);
    let mode = 0, F = 0, inv = false, rel = false, started = false, nMove = 0, sec = 0, len = 0, zMin = 0;
    const open = { L: null, R: null, l: null, r: null };          // laufende Linienzüge (Schnitt groß, Eilgang klein)
    const add = (key, lay, x0, y0, x1, y1) => {
      if (Math.abs(x0 - x1) < 1e-9 && Math.abs(y0 - y1) < 1e-9) return;
      if (!open[key]) { open[key] = { p: [x0, y0] }; lay.lines.push(open[key]); }
      open[key].p.push(x1, y1);
    };
    for (const raw of lines) {
      const s = code(raw).toUpperCase(); if (!s.trim()) continue;
      const w = {}, G = []; let m; const re = /([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g;
      while ((m = re.exec(s))) { if (m[1] === 'G') G.push(+m[2]); else w[m[1]] = +m[2]; }
      if (G.includes(93)) inv = true; if (G.includes(94)) inv = false;
      if (G.includes(91)) rel = true; if (G.includes(90)) rel = false;
      if (G.includes(4)) { sec += w.P || 0; continue; }
      if (G.some(g => g === 10 || g === 28 || g === 30 || g === 92)) continue;
      const g = G.find(q => q >= 0 && q <= 3 && q % 1 === 0); if (g != null) mode = g;
      if (w.F != null) F = w.F;
      if (!A.some(a => w[a] != null)) continue;
      const from = cur.slice();
      A.forEach((a, i) => { if (w[a] != null) { cur[i] = rel ? cur[i] + w[a] : w[a]; seen[i] = true; } });
      if (!started) {                                               // erste Position = Startpunkt
        if (!mill) { started = true; St.dots.push([cur[0], cur[1]]); if (seen[2]) St.dots.push([cur[2], cur[3]]); continue; }
        if (!seen[0] && !seen[1]) continue;
        started = true; St.dots.push([cur[0], cur[1]]); continue;
      }
      nMove++;
      const rapid = mode === 0; let d;
      if (mill) {
        const lay = rapid ? Ra : Lc, k = rapid ? 'l' : 'L'; if (rapid) open.L = null; else open.l = null;
        zMin = Math.min(zMin, cur[2]);
        if (mode > 1 && (w.I != null || w.J != null)) {
          const cx = from[0] + (w.I || 0), cy = from[1] + (w.J || 0), r = Math.hypot(from[0] - cx, from[1] - cy);
          const a0 = Math.atan2(from[1] - cy, from[0] - cx); let da = Math.atan2(cur[1] - cy, cur[0] - cx) - a0;
          if (mode === 2) { while (da > -1e-9) da -= 2 * Math.PI; } else while (da < 1e-9) da += 2 * Math.PI;
          const n = Math.max(2, Math.ceil(Math.abs(da) / 0.1)); let px = from[0], py = from[1];
          for (let i = 1; i <= n; i++) { const a = a0 + da * i / n, x = i === n ? cur[0] : cx + r * Math.cos(a), y = i === n ? cur[1] : cy + r * Math.sin(a); add(k, lay, px, py, x, y); px = x; py = y; }
          d = Math.hypot(r * da, cur[2] - from[2]);
        } else { add(k, lay, from[0], from[1], cur[0], cur[1]); d = Math.hypot(cur[0] - from[0], cur[1] - from[1], cur[2] - from[2]); }
      } else {
        if (rapid) { open.L = open.R = null; add('l', Ra, from[0], from[1], cur[0], cur[1]); add('r', Ra, from[2], from[3], cur[2], cur[3]); }
        else { open.l = open.r = null; add('L', Lc, from[0], from[1], cur[0], cur[1]); add('R', Rc, from[2], from[3], cur[2], cur[3]); }
        d = Math.max(Math.hypot(cur[0] - from[0], cur[1] - from[1]), Math.hypot(cur[2] - from[2], cur[3] - from[3]));
      }
      if (!rapid) { len += d; if (F > 0) sec += inv ? 60 / F : d / F * 60; }
    }
    const size = l => { const b = boundsOf([l]); return b ? f1(b[2] - b[0]) + ' × ' + f1(b[3] - b[1]) + ' mm' : ''; };
    [Lc, Rc].forEach(l => { l.meta = size(l); });
    const v = scene('Bahn', [Ra, Lc, Rc, St]), t = Math.round(sec);
    const info = [[T('Zeilen'), fmtInt(lines.length)], [T('Bewegungen'), fmtInt(nMove)], [T('Schnittweg'), f1(len / 1000) + ' m'],
      [T('Zeit ohne Eilgang'), (t >= 3600 ? Math.floor(t / 3600) + ' h ' : '') + Math.floor(t % 3600 / 60) + ' min ' + t % 60 + ' s']];
    if (mill) info.push([T('Größte Tiefe'), f1(-zMin) + ' mm']);
    return { type: 'G-Code', views: [v, textView(txt)], info };
  }

  // ---------- Profil (.dat, .bez) --------------------------------------------------------------------
  function datModel(txt) {
    let pts = [], name = '', loops = null;
    if (window.Airfoil && Airfoil.isBezText && Airfoil.isBezText(txt)) { const p = Airfoil.parseBez(txt); name = p.name; pts = p.map(q => [q.x, q.y]); }
    else {
      txt.split(/\r\n|\r|\n/).forEach(l => {
        const q = l.trim().split(/[\s,;]+/).map(Number);
        if (q.length >= 2 && isFinite(q[0]) && isFinite(q[1]) && l.trim()) pts.push([q[0], q[1]]); else if (!pts.length && l.trim() && !name) name = l.trim();
      });
    }
    if (pts.length < 3) return null;
    loops = layer(name || T('Profil'), PAL[0], { lines: [{ p: [].concat(...pts) }] });
    const v = scene('Kontur', [loops], { unit: '' }), b = v && v.bb;
    if (!v) return null;
    const info = [[T('Punkte'), pts.length]];
    if (b[2] > b[0]) info.push([T('Höhe / Länge'), ((b[3] - b[1]) / (b[2] - b[0]) * 100).toFixed(2) + ' %']);
    return { type: T('Profil'), views: [v, textView(txt)], info };
  }

  // ---------- Tragflächen (Projekt, XFLR5, FLZ, PC2, GMFC) ----------------------------------------------
  // list: [{ name, mirror, cfg: { root: { chord, profile }, segments: [{ span, chord, sweep, sweepMode, washout, profile }] }, ribs }]
  function wingViews(list) {
    const lays = [], rows = [[T('Tragfläche'), T('Rippe'), 'y (mm)', T('Profiltiefe') + ' (mm)', T('Nase x') + ' (mm)', T('Schränkung') + ' (°)', T('Profil')]];
    let yOff = 0;
    list.forEach((w, wi) => {
      if (!w.cfg || !w.cfg.root) return;
      const R = [{ y: 0, x: 0, c: +w.cfg.root.chord || 0, wo: 0, p: w.cfg.root.profile }];
      (w.cfg.segments || []).forEach(s => {
        const a = R[R.length - 1], sp = +s.span || 0;
        R.push({ y: a.y + sp, x: a.x + (s.sweepMode === 'deg' ? sp * Math.tan((+s.sweep || 0) * Math.PI / 180) : +s.sweep || 0), c: +s.chord || 0, wo: +s.washout || 0, p: s.profile });
      });
      const nm = w.name || T('Tragfläche') + ' ' + (wi + 1), L = layer(nm, PAL[wi % PAL.length]);
      const x0 = Math.min(...R.map(r => r.x)), x1 = Math.max(...R.map(r => r.x + r.c)), Y = x => yOff - (x - x0);
      (w.mirror ? [1, -1] : [1]).forEach(sg => {
        const p = []; R.forEach(r => p.push(sg * r.y, Y(r.x))); R.slice().reverse().forEach(r => p.push(sg * r.y, Y(r.x + r.c)));
        L.lines.push({ p, closed: true });
        const ribs = w.ribs || R.map(r => r.y);
        R.forEach(r => { if (ribs.some(y => Math.abs(y - r.y) < 0.01)) L.lines.push({ p: [sg * r.y, Y(r.x), sg * r.y, Y(r.x + r.c)] }); });
      });
      const span = R[R.length - 1].y;
      L.meta = (w.mirror ? T('Spannweite') + ' ' + f1(2 * span) : T('Halbspannweite') + ' ' + f1(span)) + ' mm';
      R.forEach((r, i) => { if (!w.ribs || w.ribs.some(y => Math.abs(y - r.y) < 0.01)) rows.push([nm, i ? String(i) : T('Wurzel'), f1(r.y), f1(r.c), f1(r.x), r.wo.toFixed(2), (r.p && r.p.name) || '']); });
      lays.push(L); yOff -= (x1 - x0) * 1.25 + 20;
    });
    const v = scene('Grundriss', lays);
    return v ? [v, { kind: 'table', label: T('Rippen'), rows, head: true }] : [];
  }
  function planeModel(e, data) {
    let list = [], type = '';
    if (e === 'cnc') {
      type = T('GMFC-Projekt');
      list = [{ name: T('Tragfläche'), cfg: App.gmfcToWingConfig(App.gmfcParseStream(App.gmfcReadCompound(toBuf(data)))) }];
    } else if (e === 'pc2') {
      type = 'Planform Creator 2';
      const m = PC2.parse(toText(data)), sec = m.sectionStations(), st = sec.slice(); for (let i = 0; i <= 80; i++) st.push(i / 80);
      const c = PC2.toWingConfig(m, { stations: st }), half = c.segments.reduce((s, q) => s + q.span, 0);
      list = [{ name: T('Tragfläche'), cfg: c, ribs: sec.map(x => x * half) }];
    } else {
      type = e === 'flz' ? 'FLZ_Vortex' : 'XFLR5'; let items;
      if (e === 'flz') items = App.wingImportItemsFlz(FLZ.parseAny(FLZ.decode1252(toBuf(data))));
      else {
        const p = e === 'xfl' ? XFLR5.parseXfl(toBuf(data)) : XFLR5.parse(toText(data));
        if (e === 'xml') p.planes = [{ name: '', wings: p.wings }];
        items = App.wingImportItemsXflr(p, p.foils || {});
      }
      list = items.map(it => { const cfg = it.build(), a = it.aeroParts(cfg)[0] || {}; return { name: it.name, cfg, mirror: a.mirror !== false }; });
    }
    const views = wingViews(list);
    return views.length ? { type, views, info: [[T('Tragflächen'), list.length]] } : null;
  }

  // ---------- JSON, CSV, SVG, PDF -----------------------------------------------------------------------
  function jsonModel(txt) {
    const d = JSON.parse(txt), views = [];
    let type = 'JSON';
    if (d && typeof d === 'object' && d.root && Array.isArray(d.segments)) {
      type = T('Projekt');
      const W = Array.isArray(d.wings) && d.wings.length ? d.wings : [d];
      try { views.push(...wingViews(W.map((w, i) => ({ name: w.name || (W.length > 1 ? '' : d.projectName) || '', cfg: w, i })))); } catch (e) { console.warn('Export-Vorschau:', e); }
    }
    views.push({ kind: 'tree', label: T('Inhalt'), data: d }, textView(txt));
    return { type, views, info: [[T('Einträge'), d && typeof d === 'object' ? Object.keys(d).length : 1]] };
  }
  function csvRows(txt) {
    const first = txt.split(/\r?\n/, 1)[0], cnt = c => first.split(c).length, all = [';', '\t', ','];
    let sep = all.reduce((a, c) => cnt(c) > cnt(a) ? c : a, ';');
    if (cnt(sep) < 2) sep = all.find(c => txt.includes(c)) || ';';
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < txt.length; i++) {
      const c = txt[i];
      if (q) { if (c === '"') { if (txt[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"' && !cell) q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function svgModel(txt) {
    const el = new DOMParser().parseFromString(txt, 'image/svg+xml').documentElement;
    if (!el || el.nodeName.toLowerCase() !== 'svg') return null;
    const vb = (el.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number), num = a => parseFloat(el.getAttribute(a));
    const w = vb.length === 4 && vb[2] > 0 ? vb[2] : num('width') || 300, h = vb.length === 4 && vb[3] > 0 ? vb[3] : num('height') || 150;
    // Feste Pixelgröße, damit der Browser das Bild auch bei mm-Angaben im richtigen Verhältnis liefert
    const c = el.cloneNode(true), k = 1600 / Math.max(w, h); c.setAttribute('width', w * k); c.setAttribute('height', h * k); if (vb.length !== 4) c.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(c)], { type: 'image/svg+xml' })), img = new Image();
    img.onload = () => draw(); img.src = url;
    const page = { w, h, label: '', paint: (x, s, ox, oy) => { x.fillStyle = '#fff'; x.fillRect(ox, oy, w * s, h * s); if (img.complete && img.naturalWidth) x.drawImage(img, ox, oy, w * s, h * s); } };
    return { type: 'SVG', views: [{ kind: 'pages', label: T('Bild'), pages: [page] }, textView(txt)], info: [[T('Bildgröße'), (el.getAttribute('width') || w) + ' × ' + (el.getAttribute('height') || h)]], free: () => URL.revokeObjectURL(url) };
  }
  function pdfModel(txt) {      // liest genau die Dateien, die cadpdf.js schreibt (unkomprimierte Seiten)
    if (!window.CadPdf || !CadPdf.paintPage) return null;
    const pages = [], re = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\][\s\S]*?\/Length (\d+) >>\nstream\n/g; let m;
    while ((m = re.exec(txt))) {
      const pg = { w: +m[1], h: +m[2], body: txt.substr(re.lastIndex, +m[3]) }; re.lastIndex += +m[3];
      pages.push({ w: pg.w, h: pg.h, label: T('PDF-Seite') + ' ' + (pages.length + 1), paint: (c, s, ox, oy) => CadPdf.paintPage(c, pg, s, ox, oy) });
    }
    if (!pages.length) return null;
    const mm = v => Math.round(v * 25.4 / 72);
    return { type: 'PDF', views: [{ kind: 'pages', label: T('PDF-Seiten'), pages }], info: [[T('PDF-Seiten'), pages.length], [T('Papier'), mm(pages[0].w) + ' × ' + mm(pages[0].h) + ' mm']] };
  }

  function makeModel(name, data, mime, opt) {
    const e = ext(name), bin = typeof data !== 'string'; let m = null;
    try {
      if (/^(gcode|nc|ngc|tap)$/.test(e)) m = gcodeModel(toText(data), opt);
      else if (/^(cnc|pc2|flz|xfl|xml)$/.test(e)) m = planeModel(e, data);
      else if (e === 'dat' || e === 'bez') m = datModel(toText(data));
      else if (e === 'json') m = jsonModel(toText(data));
      else if (e === 'csv') { const t = toText(data), rows = csvRows(t); m = { type: 'CSV', views: [{ kind: 'table', label: T('Tabelle'), rows }, textView(t)], info: [[T('Zeilen'), fmtInt(rows.length)], [T('Spalten'), rows.reduce((a, r) => Math.max(a, r.length), 0)]] }; }
      else if (e === 'svg') m = svgModel(toText(data));
      else if (e === 'pdf') m = pdfModel(toText(data));
      else if (e === 'html' || e === 'htm') { const t = toText(data); m = { type: 'HTML', views: [{ kind: 'html', label: T('Webseite'), html: t }, textView(t)], info: [] }; }
    } catch (err) { console.warn('Export-Vorschau:', err); m = null; }
    if (!m) {
      if (bin && /^(cnc|xfl)$/.test(e)) m = { type: e.toUpperCase(), views: [], info: [] };
      else { const t = toText(data); m = { type: T('Text'), views: [textView(t)], info: [[T('Zeilen'), fmtInt(t.split('\n').length)]] }; }
    } else if (e === 'pc2' || e === 'xml' || e === 'flz') m.views.push(textView(e === 'flz' ? FLZ.decode1252(toBuf(data)) : toText(data)));
    m.views = m.views.filter(Boolean);
    m.info.push([T('Dateigröße'), fmtBytes(new Blob([data]).size)]);
    return m;
  }

  // ---------- Dialog -----------------------------------------------------------------------------------
  let dom = null;
  const V = { m: null, cur: 0, page: 0, z: 1, px: 0, py: 0, resolve: null };
  const view = () => V.m && V.m.views[V.cur];
  function build() {
    if (dom) return;
    const S = '#expPrevModal ', st = document.createElement('style');
    st.textContent = '#expPrevModal{z-index:500}' + S + '.modal{width:min(1200px,100%);height:min(780px,90vh)}'
      + S + '.ep-tabs{display:flex;gap:6px;flex-wrap:wrap}' + S + '.ep-tabs button.on{border-color:var(--accent);color:var(--accent)}'
      + S + '.ep-main{flex:1;min-height:0;display:flex}'
      + S + '.ep-view{flex:1;min-width:0;min-height:180px;position:relative;overflow:hidden;background:var(--bg2,#0c0f13)}'
      + S + 'canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}'
      + S + '.ep-doc{position:absolute;inset:0;overflow:auto;background:var(--panel);color:var(--txt);font-size:12px}'
      + S + '.ep-doc pre{margin:0;padding:10px 12px;font:12px/1.45 Consolas,monospace;white-space:pre;tab-size:4}'
      + S + '.ep-doc iframe{display:block;width:100%;height:100%;border:0;background:#fff}'
      + S + '.ep-doc table{border-collapse:collapse;margin:10px 12px;font-variant-numeric:tabular-nums}' + S + '.ep-doc td,' + S + '.ep-doc th{border:1px solid var(--line);padding:3px 8px;text-align:left;white-space:nowrap}'
      + S + '.ep-tree{padding:8px 12px;font:12px/1.6 Consolas,monospace}' + S + '.ep-tree .kids{padding-left:18px}' + S + '.ep-tree summary{cursor:pointer}' + S + '.ep-tree .k{color:var(--accent)}' + S + '.ep-tree .n{color:var(--muted)}'
      + S + '.ep-note{padding:14px;color:var(--muted)}'
      + S + '.ep-side{width:240px;border-left:1px solid var(--line);overflow:auto;padding:8px 10px;font-size:12px}'
      + S + '.ep-inf{display:flex;justify-content:space-between;gap:10px;padding:3px 4px}' + S + '.ep-inf span:first-child{color:var(--muted)}' + S + '.ep-inf span:last-child{text-align:right;overflow-wrap:anywhere}'
      + S + '.ep-row{display:flex;gap:7px;align-items:flex-start;padding:5px 4px;border-radius:5px;cursor:pointer}'
      + S + '.ep-row:hover,' + S + '.ep-row.cur{background:var(--panel2)}' + S + '.ep-row.off{opacity:.45}'
      + S + '.ep-sw{width:11px;height:11px;border-radius:2px;margin-top:3px;flex:none}' + S + '.ep-meta{color:var(--muted);font-size:11px}'
      + S + '.foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap}' + S + '.ep-sum{flex:1;color:var(--muted);font-size:12px}'
      + '@media (max-width:700px){' + S + '.ep-main{flex-direction:column}' + S + '.ep-side{width:auto;max-height:30%;border-left:0;border-top:1px solid var(--line)}}';
    document.head.appendChild(st);
    const bd = document.createElement('div'); bd.className = 'modal-backdrop'; bd.id = 'expPrevModal';
    bd.innerHTML = '<div class="modal"><div class="head"><h2 class="ep-title"></h2><span style="flex:1"></span><div class="ep-tabs"></div><button class="close-x ep-x">×</button></div>'
      + '<div class="ep-main"><div class="ep-view"><canvas></canvas><div class="ep-doc"></div></div><div class="ep-side"></div></div>'
      + '<div class="foot"><span class="ep-sum"></span><button class="ep-cancel"></button><button class="primary ep-save"></button></div></div>';
    document.body.appendChild(bd);
    const q = s => bd.querySelector(s);
    dom = { bd, title: q('.ep-title'), tabs: q('.ep-tabs'), x: q('.ep-x'), cv: q('canvas'), doc: q('.ep-doc'), side: q('.ep-side'), sum: q('.ep-sum'), cancel: q('.ep-cancel'), save: q('.ep-save') };
    dom.x.onclick = dom.cancel.onclick = () => close(false);
    dom.save.onclick = () => close(true);
    bd.addEventListener('mousedown', e => { if (e.target === bd) close(false); });
    window.addEventListener('keydown', e => {
      if (!bd.classList.contains('open')) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); return; }
      if (e.key === 'Enter') {                                         // auf einem anderen Knopf gilt dessen Klick
        const a = document.activeElement; e.stopPropagation();
        if (a && a !== dom.save && bd.contains(a) && /^(BUTTON|SUMMARY)$/.test(a.tagName)) return;
        e.preventDefault(); close(true); return;
      }
      e.stopPropagation();                                              // keine Kürzel des Reiters dahinter
    }, true);
    window.addEventListener('resize', () => { if (bd.classList.contains('open')) draw(); });
    let drag = null;
    dom.cv.addEventListener('mousedown', e => { drag = [e.clientX, e.clientY]; e.preventDefault(); });
    window.addEventListener('mousemove', e => { if (!drag) return; V.px += e.clientX - drag[0]; V.py += e.clientY - drag[1]; drag = [e.clientX, e.clientY]; draw(); });
    window.addEventListener('mouseup', () => { drag = null; });
    dom.cv.addEventListener('dblclick', () => { fit(); draw(); });
    dom.cv.addEventListener('wheel', e => {
      e.preventDefault();
      const r = dom.cv.getBoundingClientRect(), mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
      const z = Math.max(0.2, Math.min(500, V.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15))), f = z / V.z;
      V.px = mx - (mx - V.px) * f; V.py = my - (my - V.py) * f; V.z = z; draw();
    }, { passive: false });
  }
  function fit() { V.z = 1; V.px = V.py = 0; }
  function draw() {
    const v = view(); if (!dom || !v || (v.kind !== 'scene' && v.kind !== 'pages')) return;
    const cv = dom.cv, W = cv.clientWidth, H = cv.clientHeight, d = window.devicePixelRatio || 1; if (!W || !H) return;
    cv.width = Math.round(W * d); cv.height = Math.round(H * d);
    const c = cv.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W, H);
    if (v.kind === 'pages') {                                           // Papier bleibt auch im hellen Modus weiß
      const pg = v.pages[V.page], s = Math.min((W - 40) / pg.w, (H - 40) / pg.h) * V.z;
      c.setTransform(1, 0, 0, 1, 0, 0);
      pg.paint(c, s * d, (W / 2 + V.px - pg.w * s / 2) * d, (H / 2 + V.py - pg.h * s / 2) * d); return;
    }
    const b = v.bb, s = Math.min((W - 60) / Math.max(b[2] - b[0], 1e-6), (H - 80) / Math.max(b[3] - b[1], 1e-6), 1e4) * V.z;
    const X = x => W / 2 + V.px + (x - (b[0] + b[2]) / 2) * s, Y = y => H / 2 + V.py - (y - (b[1] + b[3]) / 2) * s;
    v.layers.forEach(l => {
      if (!l.on) return;
      c.strokeStyle = c.fillStyle = l.col; c.lineWidth = 1.3; c.lineJoin = 'round'; c.setLineDash(l.dash || []);
      c.beginPath();
      l.lines.forEach(q => { for (let i = 0; i < q.p.length; i += 2) i ? c.lineTo(X(q.p[i]), Y(q.p[i + 1])) : c.moveTo(X(q.p[i]), Y(q.p[i + 1])); if (q.closed) c.closePath(); });
      c.stroke(); c.setLineDash([]);
      l.dots.forEach(q => { c.beginPath(); c.arc(X(q[0]), Y(q[1]), 4, 0, 7); c.fill(); });
    });
    let st = Math.pow(10, Math.floor(Math.log10(120 / s))); if (st * 5 * s <= 120) st *= 5; else if (st * 2 * s <= 120) st *= 2;
    c.strokeStyle = c.fillStyle = '#9aa7b5'; c.lineWidth = 1; c.beginPath();
    c.moveTo(14, H - 18); c.lineTo(14, H - 12); c.lineTo(14 + st * s, H - 12); c.lineTo(14 + st * s, H - 18); c.stroke();
    c.font = '11px sans-serif'; c.textAlign = 'left'; c.fillText(+st.toPrecision(3) + (v.unit ? ' ' + v.unit : ''), 18, H - 18);
  }
  function treeNode(key, val) {
    const box = document.createElement('div'), k = document.createElement('span'); k.className = 'k'; k.textContent = key;
    if (val && typeof val === 'object') {
      const keys = Object.keys(val), d = document.createElement('details'), s = document.createElement('summary'), n = document.createElement('span');
      n.className = 'n'; n.textContent = Array.isArray(val) ? ' [' + keys.length + ']' : ' {' + keys.length + '}';
      s.append(k, n); d.appendChild(s); let done = false;
      d.ontoggle = () => { if (done || !d.open) return; done = true; const b = document.createElement('div'); b.className = 'kids'; kids(b, val); d.appendChild(b); };
      box.appendChild(d);
    } else { let t = JSON.stringify(val); if (t && t.length > 160) t = t.slice(0, 160) + ' … (' + fmtInt(t.length) + ')'; box.append(k, ': ' + t); }
    return box;
  }
  function kids(b, val) {
    const keys = Object.keys(val); keys.slice(0, 500).forEach(q => b.appendChild(treeNode(q, val[q])));
    if (keys.length > 500) { const n = document.createElement('div'); n.className = 'n'; n.textContent = '… ' + fmtInt(keys.length - 500) + ' ' + T('weitere'); b.appendChild(n); }
  }
  function show() {
    const v = view(), D = dom.doc, isCv = v && (v.kind === 'scene' || v.kind === 'pages');
    dom.cv.style.display = isCv ? '' : 'none'; D.style.display = isCv ? 'none' : ''; D.innerHTML = ''; D.scrollTop = 0;
    if (v && v.kind === 'pages') dom.cv.dataset.themeRaw = '1'; else delete dom.cv.dataset.themeRaw;
    const note = t => { const n = document.createElement('div'); n.className = 'ep-note'; n.textContent = t; D.appendChild(n); };
    if (!v) note(T('Für diese Datei gibt es keine Darstellung.'));
    else if (v.kind === 'text') {
      const p = document.createElement('pre'); p.textContent = v.text.slice(0, MAX_TEXT); D.appendChild(p);
      if (v.text.length > MAX_TEXT) note(T('Anzeige gekürzt, die Datei enthält alles.'));
    } else if (v.kind === 'table') {
      D.innerHTML = '<table>' + v.rows.slice(0, MAX_ROWS).map((r, i) => { const t = v.head && !i ? 'th' : 'td'; return '<tr>' + (r.length ? r : ['']).map(c => '<' + t + '>' + (esc(c) || '&nbsp;') + '</' + t + '>').join('') + '</tr>'; }).join('') + '</table>';
      if (v.rows.length > MAX_ROWS) note(T('Anzeige gekürzt, die Datei enthält alles.'));
    } else if (v.kind === 'html') { const f = document.createElement('iframe'); f.setAttribute('sandbox', ''); f.srcdoc = v.html; D.appendChild(f); }
    else if (v.kind === 'tree') { const b = document.createElement('div'); b.className = 'ep-tree'; if (v.data && typeof v.data === 'object') kids(b, v.data); else b.textContent = JSON.stringify(v.data); D.appendChild(b); }
    dom.tabs.innerHTML = '';
    if (V.m.views.length > 1) V.m.views.forEach((q, i) => { const b = document.createElement('button'); b.textContent = q.label; b.className = i === V.cur ? 'on' : ''; b.onclick = () => { V.cur = i; V.page = 0; fit(); show(); }; dom.tabs.appendChild(b); });
    dom.sum.textContent = isCv ? T('Ziehen = verschieben · Rad = Zoom · Doppelklick = alles zeigen') : '';
    side(); requestAnimationFrame(draw);
  }
  function side() {
    const v = view(), s = dom.side; s.innerHTML = '';
    V.m.info.forEach(([k, t]) => { const r = document.createElement('div'); r.className = 'ep-inf'; const a = document.createElement('span'), b = document.createElement('span'); a.textContent = k; b.textContent = t; r.append(a, b); s.appendChild(r); });
    const row = (nm, meta, col, cls, fn) => {
      const r = document.createElement('div'); r.className = 'ep-row ' + cls;
      if (col) { const w = document.createElement('span'); w.className = 'ep-sw'; w.style.background = window.DrawTheme ? DrawTheme.map(col) : col; r.appendChild(w); }
      const t = document.createElement('div'), m = document.createElement('div'); t.textContent = nm; m.className = 'ep-meta'; m.textContent = meta || ''; t.appendChild(m); r.appendChild(t); r.onclick = fn; s.appendChild(r);
    };
    if (v && v.kind === 'scene') {
      const b = v.bb; if (v.unit) { const r = document.createElement('div'); r.className = 'ep-inf'; r.innerHTML = '<span>' + esc(T('Gesamt')) + '</span><span>' + f1(b[2] - b[0]) + ' × ' + f1(b[3] - b[1]) + ' mm</span>'; s.appendChild(r); }
      v.layers.forEach(l => row(l.name, l.meta, l.col, l.on ? '' : 'off', () => { l.on = !l.on; side(); draw(); }));
    } else if (v && v.kind === 'pages' && v.pages.length > 1) v.pages.forEach((p, i) => row(p.label, '', null, i === V.page ? 'cur' : '', () => { V.page = i; fit(); side(); draw(); }));
  }
  function close(ok) {
    if (!dom || !dom.bd.classList.contains('open')) return;
    dom.bd.classList.remove('open'); dom.doc.innerHTML = '';
    if (V.m && V.m.free) V.m.free();
    const r = V.resolve; V.resolve = null; V.m = null;
    if (r) r(!!ok);
  }
  function open(name, data, mime, opt) {
    build();
    V.m = makeModel(name, data, mime, opt); V.cur = 0; V.page = 0; fit();
    dom.title.textContent = T('Export-Vorschau') + ' — ' + name + ' (' + V.m.type + ')';
    dom.x.title = T('Abbrechen (Esc)');
    dom.cancel.textContent = T('Abbrechen'); dom.save.textContent = '💾 ' + T('Speichern…');
    dom.bd.classList.add('open'); show();
    requestAnimationFrame(() => dom.save.focus());
    return new Promise(res => { V.resolve = res; });
  }

  // OBJ → Dreiecke für die 3D-Vorschau
  function objVerts(txt) {
    const P = [], out = [];
    txt.split('\n').forEach(l => {
      if (l[0] === 'v' && l[1] === ' ') { const q = l.trim().split(/\s+/); P.push([+q[1], +q[2], +q[3]]); }
      else if (l[0] === 'f' && l[1] === ' ') {
        const q = l.trim().split(/\s+/).slice(1).map(s => { const i = parseInt(s, 10); return P[i < 0 ? P.length + i : i - 1]; });
        for (let i = 2; i < q.length; i++) if (q[0] && q[i - 1] && q[i]) out.push(...q[0], ...q[i - 1], ...q[i]);
      }
    });
    return new Float32Array(out);
  }

  // Mehrere Exporte hintereinander zeigen ihre Vorschau nacheinander.
  let chain = Promise.resolve();
  function enqueue(job) { const p = chain.then(job, job); chain = p.catch(() => {}); return p; }
  function ask(name, data, mime, opt) {
    if (ext(name) === 'obj' && App.stlPreview) { const v = objVerts(toText(data)); if (v.length) return App.stlPreview([{ name, v, bytes: new Blob([data]).size }]); }
    return open(name, data, mime, opt);
  }
  // Promise<boolean>: true = speichern
  function exportPreview(name, data, mime, opt) { return enqueue(() => ask(String(name || 'datei.txt'), data, mime, opt)); }

  ['download', 'exportViaPicker'].forEach(key => {
    const orig = App[key];
    if (typeof orig !== 'function' || orig._expPrev) return;
    const w = function (name, data, mime, which, opt) {
      if (!isOther(name, mime) || data == null || (opt && opt.previewed)) return orig.apply(this, arguments);
      if (App.demoSaveBlocked && App.demoSaveBlocked(which)) return Promise.resolve(null);
      // Demo: Maschinenprogramme sind gesperrt — den Hinweis zeigt der Schreibweg selbst
      if (which === 'svGcode' && App.demoOn && App.demoOn()) return orig.apply(this, arguments);
      const self = this, args = arguments;
      return enqueue(async () => (await ask(name, data, mime, opt)) ? orig.apply(self, args) : null);
    };
    w._expPrev = true; App[key] = w;
  });
  Object.assign(App, { exportPreview });
  App._exportPreviewTest = { makeModel, objVerts, csvRows };
})();
