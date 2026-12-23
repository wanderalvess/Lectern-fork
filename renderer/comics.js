'use strict';
// Leitor de quadrinhos e livros (CBZ, CBR, PDF e EPUB): abre por cima da tela, com zoom, ajuste, tela cheia, temas e atalhos,
// e guarda a página. As listas ficam em reading.js. Carregado depois de app.js e epub.js.

const naturalCompare = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });

// ---------- preferências (só neste computador)
const READER_KEY = 'lectern-reader';
const FONT_MIN = 14, FONT_MAX = 34;
const ZOOM_MIN = 0.5, ZOOM_MAX = 5;
const readerPrefs = (() => {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(READER_KEY) || '{}') || {}; } catch {}
  return {
    size: Math.min(FONT_MAX, Math.max(FONT_MIN, Number(p.size) || 19)),
    theme: ['dark', 'sepia', 'light'].includes(p.theme) ? p.theme : (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'),
    font: p.font === 'sans' ? 'sans' : 'serif',
    fit: p.fit === 'width' ? 'width' : 'page',
  };
})();
const savePrefs = () => { try { localStorage.setItem(READER_KEY, JSON.stringify(readerPrefs)); } catch {} };

let reader = null; // { course, item, src, cur, zoom, fit, invert, seq, saved, … }

// ---------- fontes de página: cada formato entrega count e draw(i)
// Sem disableFontFace: com ele, livro que usa fonte comum não embutida (Times, Helvetica) saía em branco.
const openPdf = (bytes) => pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
const IMG_NAME = /\.(jpe?g|png|gif|webp)$/i;

// Guarda as últimas páginas prontas (voltar uma página não refaz o trabalho).
function pageCache(load, max = 6) {
  const m = new Map();
  return (i) => {
    if (m.has(i)) { const p = m.get(i); m.delete(i); m.set(i, p); return p; }
    const p = load(i); m.set(i, p);
    p.catch(() => m.delete(i));
    if (m.size > max) m.delete(m.keys().next().value);
    return p;
  };
}
async function openSource(course, item) {
  const r = await api.openComic(course.id, item, courseTitle(course));
  if (r.mode === 'pages') {
    return { kind: 'img', count: r.names.length, page: pageCache(async (i) => { const p = await api.comicPage(course.id, item.id, i); return bytesToDataUrl(p.bytes, mimeOf(p.name)); }) };
  }
  if (r.format === 'epub') { const b = await openEpub(r.bytes); return { kind: 'text', count: b.count, titles: b.titles, chapter: b.chapter }; }
  if (r.format === 'pdf') { const doc = await openPdf(r.bytes); return { kind: 'pdf', count: doc.numPages, doc, close: () => doc.destroy() }; }
  const zip = await JSZip.loadAsync(r.bytes);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir && IMG_NAME.test(n) && !/__MACOSX|(^|\/)\./.test(n)).sort(naturalCompare);
  if (!names.length) throw new Error('NO_PAGES');
  return { kind: 'img', count: names.length, page: pageCache(async (i) => bytesToDataUrl(await zip.files[names[i]].async('uint8array'), mimeOf(names[i]))) };
}

function readerError(e) {
  const m = String((e && e.message) || e);
  if (/OFFLINE/.test(m)) return t('rd.offline');
  if (/NO_PAGES/.test(m)) return t('comics.noPages');
  if (/BAD_FORMAT/.test(m)) return t('comics.unsupported');
  return `${t('comics.err')} ${m}`;
}

// ---------- abrir e fechar
async function openReader(course, item) {
  if (reader) closeReader();
  if (video) stopPlayer();
  const R = reader = { course, item, src: null, cur: 0, zoom: 1, fit: readerPrefs.fit, invert: false, seq: 0, saved: null, back: document.activeElement };
  const el = document.createElement('div');
  el.id = 'reader'; el.className = 'reader'; el.tabIndex = -1;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', item.title);
  el.innerHTML = `<header class="rd-top"><button class="rd-b" data-r="close" title="${esc(t('rd.close'))}" aria-label="${esc(t('rd.close'))}">${I.back}</button>
      <div class="rd-title"><b>${esc(SeriesLogic.bookTitle(item.title || item.fileName))}</b><small>${esc(courseTitle(course))}</small></div><div class="rd-tools" id="rdTools"></div></header>
    <div class="rd-stage" id="rdStage" tabindex="0"><div class="rd-msg"><span class="spinner"></span><span id="rdMsg">${esc(t('rd.opening'))}</span></div></div>
    <footer class="rd-bottom hidden" id="rdBottom"><button class="rd-b" data-r="prev" title="${esc(t('comics.prev'))}" aria-label="${esc(t('comics.prev'))}">${I.back}</button><input type="range" id="rdRange" min="1" max="1" value="1" aria-label="${esc(t('rd.goto'))}"><span id="rdCount"></span><button class="rd-b flip" data-r="next" title="${esc(t('comics.next'))}" aria-label="${esc(t('comics.next'))}">${I.back}</button></footer>`;
  document.body.appendChild(el);
  $('#screen-main').inert = true;
  bindReader(el);
  el.focus();
  try {
    const [prog, src] = await Promise.all([api.getComicProgress(course.id).catch(() => ({})), openSource(course, item)]);
    if (reader !== R) { if (src.close) src.close(); return; }
    R.src = src;
    R.saved = (prog || {})[String(item.id)] || null;
    R.cur = Math.max(0, Math.min(src.count - 1, R.saved ? R.saved.page || 0 : 0));
    // Cores invertidas já vêm ligadas só em livro PDF no tema escuro; quadrinho nunca (as cores são o desenho).
    R.invert = src.kind === 'pdf' && course.reading === 'book' && readerPrefs.theme === 'dark';
    $('#rdBottom').classList.remove('hidden');
    $('#rdRange').max = src.count;
    readerChrome();
    await showPage(R.saved && R.saved.pos ? R.saved.pos : 0);
  } catch (e) {
    if (reader !== R) return;
    $('#rdStage').innerHTML = `<div class="rd-msg">${esc(readerError(e))}</div>`;
  }
}
function closeReader() {
  const R = reader; if (!R) return;
  flushPage();
  reader = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (R.task) { try { R.task.cancel(); } catch {} }
  if (R.src && R.src.close) { try { R.src.close(); } catch {} }
  clearTimeout(R.idle); if (R.ro) R.ro.disconnect();
  const el = $('#reader'); if (el) el.remove();
  $('#screen-main').inert = false;
  if (R.back && R.back.isConnected) R.back.focus({ preventScroll: true });
  onReaderClosed(R);
}
function onReaderProgress(ev) {
  const R = reader; if (!R || R.src || String(ev.id) !== String(R.item.id) || String(ev.courseId) !== String(R.course.id)) return;
  const m = $('#rdMsg'); if (m) m.textContent = t('rd.downloading', { p: ev.pct });
}

// ---------- barra de cima (muda conforme o formato)
function readerChrome() {
  const R = reader, box = $('#rdTools'); if (!R || !R.src || !box) return;
  const b = (r, icon, label, on) => `<button class="rd-b ${on ? 'on' : ''}" data-r="${r}" title="${esc(label)}" aria-label="${esc(label)}" ${on != null ? `aria-pressed="${!!on}"` : ''}>${icon}</button>`;
  const text = R.src.kind === 'text';
  box.innerHTML = (text
    ? `<select id="rdChap" aria-label="${esc(t('rd.chapter'))}">${Array.from({ length: R.src.count }, (_, i) => `<option value="${i}">${esc(R.src.titles[i] || t('rd.chapterN', { n: i + 1 }))}</option>`).join('')}</select>
       ${b('smaller', '<b class="aa s">A</b>', t('rd.smaller'))}<span class="rd-val">${readerPrefs.size}</span>${b('larger', '<b class="aa">A</b>', t('rd.larger'))}${b('font', `<b class="aa ${readerPrefs.font}">Aa</b>`, t(readerPrefs.font === 'serif' ? 'rd.sans' : 'rd.serif'))}
       <span class="rd-themes" role="group" aria-label="${esc(t('rd.theme'))}">${['dark', 'sepia', 'light'].map((k) => `<button class="rd-th ${k} ${readerPrefs.theme === k ? 'on' : ''}" data-th="${k}" title="${esc(t('rd.th.' + k))}" aria-label="${esc(t('rd.th.' + k))}" aria-pressed="${readerPrefs.theme === k}"></button>`).join('')}</span>`
    : `${b('out', '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/></svg>', t('rd.zoomOut'))}<button class="rd-val" data-r="reset" title="${esc(t('rd.zoomReset'))}" id="rdZoom">${Math.round(R.zoom * 100)}%</button>${b('in', '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6M11 8v6"/></svg>', t('rd.zoomIn'))}
       ${b('width', '<svg viewBox="0 0 24 24"><path d="M3 5v14M21 5v14M7 12h10M9.5 9.5 7 12l2.5 2.5M14.5 9.5 17 12l-2.5 2.5"/></svg>', t('rd.fitWidth'), R.fit === 'width')}${b('page', '<svg viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="18" rx="1.5"/><path d="M9.5 9 12 6.5 14.5 9M9.5 15l2.5 2.5 2.5-2.5"/></svg>', t('rd.fitPage'), R.fit === 'page')}
       ${R.src.kind === 'pdf' ? b('invert', '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" style="fill:currentColor"/></svg>', t('rd.invert'), R.invert) : ''}`)
    + b('full', '<svg viewBox="0 0 24 24"><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/></svg>', t('rd.full')) + b('keys', '<b class="aa s">?</b>', t('rd.keys'));
  const ch = $('#rdChap'); if (ch) { ch.value = R.cur; ch.onchange = () => { goPage(Number(ch.value)); $('#rdStage').focus(); }; }
  $$('[data-th]', box).forEach((x) => x.onclick = () => setReaderTheme(x.dataset.th));
  readerLook();
}
function readerLook() {
  const R = reader, el = $('#reader'); if (!R || !el || !R.src) return;
  el.classList.toggle('is-text', R.src.kind === 'text');
  el.classList.toggle('invert', !!R.invert);
  for (const k of ['dark', 'sepia', 'light']) el.classList.toggle('th-' + k, R.src.kind === 'text' && readerPrefs.theme === k);
  el.classList.toggle('sans', readerPrefs.font === 'sans');
  el.style.setProperty('--rd-size', readerPrefs.size + 'px');
}
function setReaderTheme(k) { readerPrefs.theme = k; savePrefs(); readerChrome(); }
function setFont(d) {
  const st = $('#rdStage'), at = scrollPos(st);
  readerPrefs.size = Math.min(FONT_MAX, Math.max(FONT_MIN, readerPrefs.size + d)); savePrefs(); readerChrome();
  setScrollPos(st, at); // mantém o mesmo trecho à vista
}

// ---------- página
const scrollPos = (st) => (st.scrollHeight > st.clientHeight ? st.scrollTop / (st.scrollHeight - st.clientHeight) : 0);
const setScrollPos = (st, p) => { st.scrollTop = p * (st.scrollHeight - st.clientHeight); };

async function showPage(pos = 0) {
  const R = reader; if (!R || !R.src) return;
  const seq = ++R.seq, st = $('#rdStage'), i = R.cur, src = R.src;
  $('#rdRange').value = i + 1;
  $('#rdCount').textContent = `${i + 1} / ${src.count}`;
  $('#rdRange').setAttribute('aria-valuetext', `${i + 1} / ${src.count}`);
  const ch = $('#rdChap'); if (ch) ch.value = i;
  $('[data-r="prev"]').disabled = i === 0; $('[data-r="next"]').disabled = i >= src.count - 1;
  const slow = setTimeout(() => { if (reader === R && seq === R.seq) st.classList.add('busy'); }, 250);
  try {
    if (src.kind === 'text') {
      const html = await src.chapter(i);
      if (reader !== R || seq !== R.seq) return;
      const art = document.createElement('article'); art.className = 'rd-text'; art.innerHTML = html;
      art.onclick = (e) => { const a = e.target.closest && e.target.closest('a[data-spine]'); if (a) { e.preventDefault(); goPage(Number(a.dataset.spine)); } };
      st.replaceChildren(art);
      await Promise.all($$('img', art).map((im) => im.decode().catch(() => {}))); // a altura só é certa com as figuras prontas
      if (reader !== R || seq !== R.seq) return;
    } else {
      const el = src.kind === 'pdf' ? document.createElement('canvas') : new Image();
      if (src.kind === 'pdf') {
        const page = await src.doc.getPage(i + 1);
        if (reader !== R || seq !== R.seq) return;
        const vp = page.getViewport({ scale: 1 });
        R.pdfPage = page; R.w = vp.width * 1.5; R.h = vp.height * 1.5;
      } else {
        el.alt = ''; el.draggable = false; el.src = await src.page(i); await el.decode();
        if (reader !== R || seq !== R.seq) return;
        R.w = el.naturalWidth; R.h = el.naturalHeight;
      }
      el.className = 'rd-page';
      R.el = el;
      if (src.kind === 'pdf') { R.first = seq; sizePage(); await paintPdf(seq); if (reader !== R || seq !== R.seq) return; }
      st.replaceChildren(el);
      sizePage();
      if (src.kind === 'img' && i + 1 < src.count) src.page(i + 1).catch(() => {}); // a próxima já fica pronta
    }
    if (pos === 'end') st.scrollTop = st.scrollHeight; else setScrollPos(st, pos || 0);
    st.scrollLeft = Math.max(0, (st.scrollWidth - st.clientWidth) / 2);
    savePage();
  } catch (e) {
    if (reader !== R || seq !== R.seq || (e && e.name === 'RenderingCancelledException')) return;
    st.innerHTML = `<div class="rd-msg">${esc(t('rd.pageErr'))}<br><button class="btn small" id="rdAgain">${esc(t('off.retry'))}</button></div>`;
    $('#rdAgain').onclick = () => showPage(pos);
  } finally { clearTimeout(slow); if (R.first === seq) R.first = 0; if (reader === R && seq === R.seq) st.classList.remove('busy'); }
}

// Tamanho na tela: ajuste (página inteira ou largura) vezes o zoom.
function pageScale() {
  const R = reader, st = $('#rdStage'), W = Math.max(120, st.clientWidth - 24), H = Math.max(120, st.clientHeight - 16);
  const base = R.fit === 'width' ? W / R.w : Math.min(W / R.w, H / R.h);
  return base * R.zoom;
}
function sizePage() {
  const R = reader; if (!R || !R.el || !R.w) return;
  const s = pageScale();
  R.el.style.width = Math.round(R.w * s) + 'px'; R.el.style.height = Math.round(R.h * s) + 'px';
  const z = $('#rdZoom'); if (z) z.textContent = Math.round(R.zoom * 100) + '%';
  $('#rdStage').classList.toggle('pan', R.w * s > $('#rdStage').clientWidth || R.h * s > $('#rdStage').clientHeight);
}
// O PDF é redesenhado na resolução da tela (senão o zoom fica borrado).
async function paintPdf(seq) {
  const R = reader, page = R.pdfPage, cv = R.el;
  const vp1 = page.getViewport({ scale: 1 });
  let k = (parseFloat(cv.style.width) / vp1.width) * (window.devicePixelRatio || 1);
  k = Math.min(k, Math.sqrt(24e6 / (vp1.width * vp1.height))); // até ~24 megapixels
  if (R.task) { try { R.task.cancel(); } catch {} }
  const vp = page.getViewport({ scale: k }), off = document.createElement('canvas');
  off.width = Math.ceil(vp.width); off.height = Math.ceil(vp.height);
  R.task = page.render({ canvasContext: off.getContext('2d'), viewport: vp });
  await R.task.promise;
  if (reader !== R || seq !== R.seq || R.el !== cv) return;
  cv.width = off.width; cv.height = off.height; cv.getContext('2d').drawImage(off, 0, 0);
}
// Se a página ainda não chegou à tela, espera: cancelar o primeiro desenho a deixaria em "Abrindo…" para sempre.
function repaintSoon() {
  const R = reader; if (!R || !R.src || R.src.kind !== 'pdf') return;
  clearTimeout(R.rp); R.rp = setTimeout(() => { if (reader !== R || !R.el) return; if (R.first) repaintSoon(); else paintPdf(R.seq).catch(() => {}); }, 180);
}
// Zoom em volta de um ponto (o mouse, ou o meio da tela).
function setZoom(z, at) {
  const R = reader, st = $('#rdStage'); if (!R || !R.src || R.src.kind === 'text' || !R.el) return;
  z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));
  const box = st.getBoundingClientRect(), x = at ? at.x - box.left : st.clientWidth / 2, y = at ? at.y - box.top : st.clientHeight / 2;
  const r0 = R.el.getBoundingClientRect(), fx = (x + box.left - r0.left) / r0.width, fy = (y + box.top - r0.top) / r0.height;
  R.zoom = z; sizePage();
  const r1 = R.el.getBoundingClientRect();
  st.scrollLeft += r1.left + fx * r1.width - (x + box.left); st.scrollTop += r1.top + fy * r1.height - (y + box.top);
  repaintSoon();
}
function setFit(fit) {
  const R = reader; if (!R) return;
  R.fit = readerPrefs.fit = fit; R.zoom = 1; savePrefs(); readerChrome(); sizePage(); repaintSoon(); $('#rdStage').scrollTop = 0;
}

function goPage(i, pos = 0) {
  const R = reader; if (!R || !R.src) return;
  i = Math.max(0, Math.min(R.src.count - 1, i));
  if (i === R.cur) return;
  flushPage();
  R.cur = i; showPage(pos);
}
// Espaço e PageDown: rola a página e, no fim, passa para a próxima (e o contrário).
function readOn(dir) {
  const st = $('#rdStage'), max = st.scrollHeight - st.clientHeight;
  if (dir > 0 ? st.scrollTop < max - 4 : st.scrollTop > 4) st.scrollBy({ top: dir * st.clientHeight * 0.88, behavior: 'smooth' });
  else goPage(reader.cur + dir, dir < 0 ? 'end' : 0);
}

// ---------- página guardada (por canal e edição; sincroniza com o celular)
function savePage() {
  const R = reader; if (!R || !R.src) return;
  const pos = R.src.kind === 'text' ? Math.round(scrollPos($('#rdStage')) * 1000) / 1000 : 0;
  R.dirty = false; clearTimeout(R.svT);
  R.saved = { page: R.cur, pos, at: Date.now() };
  api.setComicPage(R.course.id, R.item.id, R.cur, pos, SeriesLogic.bookTitle(R.item.title || R.item.fileName)).catch(() => {});
}
function flushPage() { if (reader && reader.dirty) savePage(); }

// ---------- comandos
async function toggleFull() {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await $('#reader').requestFullscreen(); } catch {}
}
function readerDo(a) {
  const R = reader; if (!R) return;
  if (a === 'close') return closeReader();
  if (a === 'full') return toggleFull();
  if (!R.src) return;
  if (a === 'prev') goPage(R.cur - 1); else if (a === 'next') goPage(R.cur + 1);
  else if (a === 'in') setZoom(R.zoom * 1.25); else if (a === 'out') setZoom(R.zoom / 1.25); else if (a === 'reset') setZoom(1);
  else if (a === 'width' || a === 'page') setFit(a);
  else if (a === 'invert') { R.invert = !R.invert; readerChrome(); }
  else if (a === 'smaller') setFont(-1); else if (a === 'larger') setFont(1);
  else if (a === 'font') { const st = $('#rdStage'), at = scrollPos(st); readerPrefs.font = readerPrefs.font === 'serif' ? 'sans' : 'serif'; savePrefs(); readerChrome(); setScrollPos(st, at); }
  else if (a === 'keys') openKeys();
}

function bindReader(el) {
  const R = reader, st = $('#rdStage', el);
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b && !b.disabled) readerDo(b.dataset.r); });
  const range = $('#rdRange', el);
  range.oninput = () => { $('#rdCount').textContent = `${range.value} / ${R.src.count}`; };
  range.onchange = () => { goPage(Number(range.value) - 1); st.focus({ preventScroll: true }); };
  st.addEventListener('scroll', () => {
    if (!R.src || R.src.kind !== 'text') return;
    R.dirty = true; clearTimeout(R.svT); R.svT = setTimeout(() => { if (reader === R && R.dirty) savePage(); }, 900);
  }, { passive: true });
  st.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); if (R.src && R.src.kind === 'text') setFont(e.deltaY < 0 ? 1 : -1); else setZoom(R.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), { x: e.clientX, y: e.clientY }); }, { passive: false });
  // Arrastar move a página ampliada; clique simples nas beiradas vira a página; duplo clique aproxima.
  let drag = null;
  st.addEventListener('pointerdown', (e) => { if (e.button || !R.el || (R.src && R.src.kind === 'text')) return; drag = { x: e.clientX, y: e.clientY, l: st.scrollLeft, t: st.scrollTop, moved: false, id: e.pointerId }; });
  st.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) { drag.moved = true; try { st.setPointerCapture(drag.id); } catch {} st.classList.add('drag'); }
    st.scrollLeft = drag.l - dx; st.scrollTop = drag.t - dy;
  });
  const up = (e) => {
    const d = drag; drag = null; st.classList.remove('drag');
    if (!d || d.moved || e.type !== 'pointerup') return;
    const b = st.getBoundingClientRect(), x = (e.clientX - b.left) / b.width;
    if (x < 0.18) goPage(R.cur - 1); else if (x > 0.82) goPage(R.cur + 1);
  };
  st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
  st.addEventListener('dblclick', (e) => { const b = st.getBoundingClientRect(), x = (e.clientX - b.left) / b.width; if (!R.src || R.src.kind === 'text' || x < 0.18 || x > 0.82) return; setZoom(R.zoom > 1.01 ? 1 : 2, { x: e.clientX, y: e.clientY }); });
  // Em tela cheia os controles somem quando o mouse para.
  const wake = () => { el.classList.remove('idle'); clearTimeout(R.idle); if (document.fullscreenElement) R.idle = setTimeout(() => el.classList.add('idle'), 2600); };
  el.addEventListener('mousemove', wake); el.addEventListener('keydown', wake); el.addEventListener('fullscreenchange', wake);
  R.ro = new ResizeObserver(() => requestAnimationFrame(() => { if (reader === R && R.el) { sizePage(); repaintSoon(); } }));
  R.ro.observe(st);
}

// Que tecla faz o quê está em keys-logic.js, a mesma lista do painel de atalhos.
document.addEventListener('keydown', (e) => {
  const R = reader; if (!R) return;
  const tag = (document.activeElement || {}).tagName;
  if (e.key === 'Escape') { e.preventDefault(); if (document.fullscreenElement) document.exitFullscreen(); else closeReader(); return; }
  if (tag === 'SELECT' || !R.src) return;
  if (e.key === ' ' && tag === 'BUTTON') return; // espaço num botão aperta o botão
  const text = R.src.kind === 'text', a = KeysLogic.actionOf(text ? 'text' : 'pages', e);
  if (!a) return;
  e.preventDefault();
  const act = {
    prev: () => goPage(R.cur - 1), next: () => goPage(R.cur + 1), on: () => readOn(1), back: () => readOn(-1),
    up: () => $('#rdStage').scrollBy(0, -90), down: () => $('#rdStage').scrollBy(0, 90), first: () => goPage(0), last: () => goPage(R.src.count - 1),
    invert: () => R.src.kind === 'pdf' && readerDo('invert'), theme: () => setReaderTheme({ dark: 'sepia', sepia: 'light', light: 'dark' }[readerPrefs.theme]),
  }[a];
  if (act) act(); else readerDo(a); // zoom, ajuste, letra, tela cheia e fechar são os botões da barra
});
window.addEventListener('beforeunload', flushPage);
