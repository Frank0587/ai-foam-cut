/* dxfpreview.js — 2D-Vorschau vor JEDEM DXF-Export (Gegenstück zu stlpreview.js).
 *
 *   Zeigt, was in der Datei steht: der fertige DXF-Text wird zurückgelesen (Konturen mit
 *   Dxf.parse, Texte und Layerfarben hier) und gezeichnet. Erst „Speichern“ öffnet den
 *   Explorer-Dialog.
 *
 *   Einhängen: App.download und App.exportViaPicker werden umhüllt; alles, was .dxf heißt bzw.
 *   application/dxf ist, läuft durch die Vorschau. Muss NACH stlpreview.js geladen werden.
 *   Module mit eigenem Ordner-Dialog rufen geschützt
 *     `if (App.dxfPreview && !(await App.dxfPreview([{ name, data }]))) return;`
 *
 *   Ziehen = verschieben, Rad = Zoom zum Cursor, Doppelklick = alles zeigen. */
(function () {
  'use strict';
  const App = (window.App = window.App || {});
  const T = s => window.I18N ? window.I18N.t(s) : s;
  const isDxf = (name, mime) => /\.dxf$/i.test(name || '') || mime === 'application/dxf';
  const PAL = ['#6fb3ff', '#ffb454', '#5fd38a', '#ff7b72', '#c99bff', '#5fd0c5', '#ffd54a', '#c8d0da'];
  const fmt = v => (Math.round(v * 10) / 10).toFixed(1);

  // ---------- DXF lesen ---------------------------------------------------------------------------
  // Texte (TEXT) — Dxf.parse liest nur Konturen. Ausrichtpunkt 11/21 gilt bei 72 ≠ 0.
  function readTexts(txt) {
    const raw = txt.split(/\r\n|\r|\n/), out = [];
    let ent = false, e = null;
    const flush = () => {
      if (e && e[1] != null) {
        const c = +e[72] || 0, al = c && e[11] != null;
        out.push({ layer: (e[8] || '0').trim(), text: e[1], x: +(al ? e[11] : e[10]) || 0, y: +(al ? e[21] : e[20]) || 0, h: +e[40] || 3, rot: +e[50] || 0, center: c === 1 || c === 4, right: c === 2 });
      }
      e = null;
    };
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const code = parseInt(raw[i], 10), val = raw[i + 1];
      if (code === 0) { flush(); if (ent && val.trim() === 'TEXT') e = {}; }
      else if (code === 2 && val.trim() === 'ENTITIES') ent = true;
      else if (e) e[code] = val;
    }
    flush();
    return out;
  }
  function read(txt) {
    const L = {}, order = [];
    const lay = n => { if (!L[n]) { L[n] = { name: n, loops: [], texts: [], on: true, col: PAL[order.length % PAL.length] }; order.push(n); } return L[n]; };
    const r = Dxf.parse(txt);
    (r.order || []).forEach(n => (r.layers[n] || []).forEach(p => { if (p && p.length > 1) lay(n).loops.push(p); }));
    readTexts(txt).forEach(t => lay(t.layer).texts.push(t));
    return order.map(n => L[n]);
  }
  function bounds(layers) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (x, y) => { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; };
    layers.forEach(l => { l.loops.forEach(p => p.forEach(q => add(q.x, q.y))); });
    if (!isFinite(b[0])) layers.forEach(l => l.texts.forEach(t => add(t.x, t.y)));
    return isFinite(b[0]) ? b : null;
  }

  // ---------- Dialog ------------------------------------------------------------------------------
  let dom = null;
  const V = { files: [], cur: 0, z: 1, px: 0, py: 0, resolve: null };
  function build() {
    if (dom) return;
    const st = document.createElement('style');
    st.textContent = '#dxfPrevModal .modal{width:min(1200px,100%);height:min(780px,90vh)}'
      + '#dxfPrevModal .dp-main{flex:1;min-height:0;display:flex}'
      + '#dxfPrevModal .dp-view{flex:1;min-width:0;min-height:180px;position:relative;overflow:hidden;background:var(--bg2,#0c0f13)}'
      + '#dxfPrevModal canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}'
      + '#dxfPrevModal .dp-side{width:240px;border-left:1px solid var(--line);overflow:auto;padding:8px 10px;font-size:12px}'
      + '#dxfPrevModal .dp-row{display:flex;gap:7px;align-items:flex-start;padding:5px 4px;border-radius:5px;cursor:pointer}'
      + '#dxfPrevModal .dp-row:hover,#dxfPrevModal .dp-row.cur{background:var(--panel2)}#dxfPrevModal .dp-row.off{opacity:.45}'
      + '#dxfPrevModal .dp-sw{width:11px;height:11px;border-radius:2px;margin-top:3px;flex:none}'
      + '#dxfPrevModal .dp-nm{word-break:break-all;color:var(--txt)}#dxfPrevModal .dp-meta{color:var(--muted);font-size:11px}'
      + '#dxfPrevModal .foot{display:flex;align-items:center;gap:10px;flex-wrap:wrap}#dxfPrevModal .dp-sum{flex:1;color:var(--muted);font-size:12px}'
      + '#dxfPrevModal .dp-hint{position:absolute;left:10px;top:8px;color:var(--muted);font-size:11px;pointer-events:none}'
      + '@media (max-width:700px){#dxfPrevModal .dp-main{flex-direction:column}#dxfPrevModal .dp-side{width:auto;max-height:30%;border-left:0;border-top:1px solid var(--line)}}';
    document.head.appendChild(st);
    const bd = document.createElement('div'); bd.className = 'modal-backdrop'; bd.id = 'dxfPrevModal';
    bd.innerHTML = '<div class="modal"><div class="head"><h2 class="dp-title"></h2><span style="flex:1"></span><button class="close-x dp-x">×</button></div>'
      + '<div class="dp-main"><div class="dp-view"><canvas></canvas><div class="dp-hint"></div></div><div class="dp-side"></div></div>'
      + '<div class="foot"><span class="dp-sum"></span><button class="dp-cancel"></button><button class="primary dp-save"></button></div></div>';
    document.body.appendChild(bd);
    const q = s => bd.querySelector(s);
    dom = { bd, title: q('.dp-title'), x: q('.dp-x'), cv: q('canvas'), hint: q('.dp-hint'), side: q('.dp-side'), sum: q('.dp-sum'), cancel: q('.dp-cancel'), save: q('.dp-save') };
    dom.x.onclick = dom.cancel.onclick = () => close(false);
    dom.save.onclick = () => close(true);
    bd.addEventListener('mousedown', e => { if (e.target === bd) close(false); });
    window.addEventListener('keydown', e => {
      if (!bd.classList.contains('open')) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); close(document.activeElement !== dom.cancel && document.activeElement !== dom.x); }
    }, true);
    window.addEventListener('resize', () => { if (bd.classList.contains('open')) draw(); });
    let drag = null;
    dom.cv.addEventListener('mousedown', e => { drag = [e.clientX, e.clientY]; e.preventDefault(); });
    window.addEventListener('mousemove', e => { if (!drag) return; V.px += e.clientX - drag[0]; V.py += e.clientY - drag[1]; drag = [e.clientX, e.clientY]; draw(); });
    window.addEventListener('mouseup', () => { drag = null; });
    dom.cv.addEventListener('dblclick', () => { V.z = 1; V.px = V.py = 0; draw(); });
    dom.cv.addEventListener('wheel', e => {
      e.preventDefault();
      const r = dom.cv.getBoundingClientRect(), mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
      const z = Math.max(0.2, Math.min(500, V.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15))), f = z / V.z;
      V.px = mx - (mx - V.px) * f; V.py = my - (my - V.py) * f; V.z = z; draw();
    }, { passive: false });
  }
  function draw() {
    const cv = dom.cv, W = cv.clientWidth, H = cv.clientHeight, d = window.devicePixelRatio || 1, F = V.files[V.cur];
    if (!F || !W || !H) return;
    cv.width = Math.round(W * d); cv.height = Math.round(H * d);
    const c = cv.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W, H);
    const b = F.bb; if (!b) return;
    const s = Math.min((W - 60) / Math.max(b[2] - b[0], 1e-6), (H - 80) / Math.max(b[3] - b[1], 1e-6), 1e4) * V.z;
    const X = x => W / 2 + V.px + (x - (b[0] + b[2]) / 2) * s, Y = y => H / 2 + V.py - (y - (b[1] + b[3]) / 2) * s;
    F.layers.forEach(l => {
      if (!l.on) return;
      c.strokeStyle = c.fillStyle = l.col; c.lineWidth = 1.3; c.lineJoin = 'round';
      c.beginPath();
      l.loops.forEach(p => { p.forEach((q, i) => i ? c.lineTo(X(q.x), Y(q.y)) : c.moveTo(X(q.x), Y(q.y))); if (p.closed) c.closePath(); });
      c.stroke();
      l.texts.forEach(t => {
        const px = t.h * s * 1.35; if (px < 3) return;          // Texthöhe = Großbuchstaben
        c.save(); c.translate(X(t.x), Y(t.y)); c.rotate(-t.rot * Math.PI / 180);
        c.font = px + 'px sans-serif'; c.textAlign = t.center ? 'center' : t.right ? 'right' : 'left'; c.textBaseline = 'alphabetic';
        c.fillText(t.text, 0, 0); c.restore();
      });
    });
    // Maßstab
    let st = Math.pow(10, Math.floor(Math.log10(120 / s))); if (st * 5 * s <= 120) st *= 5; else if (st * 2 * s <= 120) st *= 2;
    c.strokeStyle = c.fillStyle = '#9aa7b5'; c.lineWidth = 1; c.beginPath();
    c.moveTo(14, H - 18); c.lineTo(14, H - 12); c.lineTo(14 + st * s, H - 12); c.lineTo(14 + st * s, H - 18); c.stroke();
    c.font = '11px sans-serif'; c.textAlign = 'left'; c.fillText(+st.toPrecision(3) + ' mm', 18, H - 18);
  }
  function side() {
    const F = V.files[V.cur], s = dom.side; s.innerHTML = '';
    const row = (nm, meta, col, cls, fn) => {
      const r = document.createElement('div'); r.className = 'dp-row ' + cls;
      if (col) { const w = document.createElement('span'); w.className = 'dp-sw'; w.style.background = col; r.appendChild(w); }
      const t = document.createElement('div'), a = document.createElement('div'), m = document.createElement('div');
      a.className = 'dp-nm'; a.textContent = nm; m.className = 'dp-meta'; m.textContent = meta; t.append(a, m); r.appendChild(t); r.onclick = fn; s.appendChild(r);
    };
    if (V.files.length > 1) V.files.forEach((f, i) => row(f.name, '', null, i === V.cur ? 'cur' : '', () => { V.cur = i; V.z = 1; V.px = V.py = 0; side(); draw(); }));
    F.layers.forEach(l => {
      const o = l.loops.filter(p => !p.closed).length, k = l.loops.length - o, m = [];
      if (k) m.push(k + ' ' + T('geschlossen')); if (o) m.push(o + ' ' + T('offen')); if (l.texts.length) m.push(l.texts.length + ' ' + T('Texte'));
      row(l.name, m.join(' · '), l.col, l.on ? '' : 'off', () => { l.on = !l.on; side(); draw(); });
    });
    const b = F.bb;
    dom.sum.textContent = b ? T('Gesamt') + ' ' + fmt(b[2] - b[0]) + ' × ' + fmt(b[3] - b[1]) + ' mm' : T('Keine Geometrie in der DXF.');
  }
  function close(ok) {
    if (!dom || !dom.bd.classList.contains('open')) return;
    dom.bd.classList.remove('open');
    const r = V.resolve; V.resolve = null; V.files = [];
    if (r) r(!!ok);
  }
  function open(list) {
    build();
    V.files = list.map(it => { let layers = []; try { layers = read(it.data); } catch (e) {} return { name: it.name || 'zeichnung.dxf', layers, bb: bounds(layers) }; });
    V.cur = 0; V.z = 1; V.px = V.py = 0;
    dom.title.textContent = T('DXF-Vorschau') + ' — ' + (V.files.length > 1 ? V.files.length + ' ' + T('Dateien') : V.files[0].name);
    dom.hint.textContent = T('Ziehen = verschieben · Rad = Zoom · Doppelklick = alles zeigen · Klick auf einen Layer blendet ihn hier aus');
    dom.x.title = T('Abbrechen (Esc)');
    dom.cancel.textContent = T('Abbrechen'); dom.save.textContent = '💾 ' + T('Speichern…');
    dom.bd.classList.add('open'); side();
    requestAnimationFrame(() => { draw(); dom.save.focus(); });
    return new Promise(res => { V.resolve = res; });
  }

  // Mehrere Exporte hintereinander zeigen ihre Vorschau nacheinander.
  let chain = Promise.resolve();
  function enqueue(job) { const p = chain.then(job, job); chain = p.catch(() => {}); return p; }
  function dxfPreview(list) {
    list = (list || []).filter(it => it && typeof it.data === 'string');
    return list.length ? enqueue(() => open(list)) : Promise.resolve(false);
  }
  ['download', 'exportViaPicker'].forEach(key => {
    const orig = App[key];
    if (typeof orig !== 'function' || orig._dxfPrev) return;
    const w = function (name, data, mime, which) {
      if (!isDxf(name, mime) || typeof data !== 'string' || !window.Dxf) return orig.apply(this, arguments);
      if (App.demoSaveBlocked && App.demoSaveBlocked(which)) return Promise.resolve(null);
      const self = this, args = arguments;
      return enqueue(async () => (await open([{ name, data }])) ? orig.apply(self, args) : null);
    };
    w._dxfPrev = true; App[key] = w;
  });
  Object.assign(App, { dxfPreview });
})();
