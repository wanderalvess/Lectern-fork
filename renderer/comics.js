'use strict';
// Quadrinhos (canais marcados como "Quadrinhos"): lista de edições e leitor de CBZ.
// Carregado depois de app.js; usa $, $$, esc, t, api, state e go de lá.

const naturalCompare = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });

let comicCtx = null; // { course, comics, page, pages, url, bytes }

function formatBytes(n) {
  if (!n) return '';
  return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
}

function bytesToDataUrl(u8, mime) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(s)}`;
}

const IMG_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

// Abre a lista de edições de um canal de quadrinhos (em páginas; canais grandes têm dezenas de milhares).
async function openComics(course) {
  comicCtx = { course, comics: [], page: null, progress: {}, search: '', next: 0, done: false, loading: false, seq: 0, filters: { format: '', status: '', sort: 'new' } };
  state.view = { type: 'comics' }; // o filtro de cursos do app.js não deve mexer nesta tela
  state.query = '';
  renderChromeComics();
  $('#search').value = '';
  $('#search').placeholder = t('comics.search');
  $('#content').innerHTML = `<div class="empty"><span class="spinner"></span>${esc(t('comics.loading'))}</div>`;
  try { comicCtx.progress = (await api.getComicProgress(course.id)) || {}; } catch {}
  await loadComicsPage(true);
}

async function loadComicsPage(reset) {
  const c = comicCtx;
  if (c.loading && !reset) return;
  const seq = ++c.seq;
  c.loading = true;
  if (reset) { c.comics = []; c.next = 0; c.done = false; }
  try {
    const r = await api.getComicsPage(c.course.id, { limit: 60, offsetId: c.next, search: c.search });
    if (seq !== c.seq || comicCtx !== c) return; // outra busca começou ou saiu da tela
    c.comics = c.comics.concat(r.items);
    c.next = r.nextOffset; c.done = r.done;
  } catch (e) {
    if (comicCtx !== c) return;
    c.loading = false;
    $('#content').innerHTML = `<div class="empty">${esc(t('comics.err'))}<br><span class="tiny">${esc(e.message)}</span></div>`;
    return;
  }
  c.loading = false;
  if (!c.page) renderComicList();
}

// busca no servidor (o filtro local só vê o que já foi carregado)
let comicSearchTimer = null;
$('#search').addEventListener('input', (e) => {
  if (!comicCtx || comicCtx.page || !state.view || state.view.type !== 'comics') return;
  clearTimeout(comicSearchTimer);
  comicSearchTimer = setTimeout(() => {
    if (!comicCtx) return;
    comicCtx.search = e.target.value.trim();
    $('#content').innerHTML = `<div class="empty"><span class="spinner"></span>${esc(t('comics.loading'))}</div>`;
    loadComicsPage(true);
  }, 450);
});

function renderChromeComics() {
  $$('.nav-item[data-go]').forEach((a) => a.classList.toggle('active', a.dataset.go === 'courses'));
  $('#pageTitle').textContent = comicCtx ? courseTitle(comicCtx.course) : '';
  $('.body').classList.toggle('no-rail', true);
  $('#rail').innerHTML = '';
}

// Filtros e ordenação sobre as edições já carregadas (a busca de texto continua no Telegram).
const COMIC_FORMATS = ['', 'cbz', 'cbr', 'pdf', 'epub'];
const COMIC_SORTS = ['new', 'old', 'name', 'size'];

function visibleComics() {
  const f = comicCtx.filters;
  const progress = comicCtx.progress || {};
  let out = comicCtx.comics.map((c, i) => ({ c, i }));
  if (f.format) out = out.filter(({ c }) => c.format === f.format);
  if (f.status === 'new') out = out.filter(({ c }) => !progress[String(c.id)]);
  else if (f.status === 'started') out = out.filter(({ c }) => !!progress[String(c.id)]);
  if (f.sort === 'old') out.reverse();
  else if (f.sort === 'name') out.sort((a, b) => naturalCompare(a.c.title || a.c.fileName, b.c.title || b.c.fileName));
  else if (f.sort === 'size') out.sort((a, b) => (b.c.size || 0) - (a.c.size || 0));
  return out;
}

function renderComicList() {
  const f = comicCtx.filters;
  const all = comicCtx.comics || [];
  if (!all.length) { $('#content').innerHTML = `<div class="empty">${esc(t('comics.empty'))}</div>`; return; }
  const list = visibleComics();
  const bar = `
    <div class="comic-filters">
      <div class="comic-chips">${COMIC_FORMATS.map((x) => `<button class="chip${f.format === x ? ' on' : ''}" data-fmt="${x}">${x ? x.toUpperCase() : esc(t('comics.fAll'))}</button>`).join('')}</div>
      <select id="comicStatus" aria-label="${esc(t('comics.fStatus'))}">
        <option value="">${esc(t('comics.fAll'))}</option>
        <option value="new" ${f.status === 'new' ? 'selected' : ''}>${esc(t('comics.stNew'))}</option>
        <option value="started" ${f.status === 'started' ? 'selected' : ''}>${esc(t('comics.stStarted'))}</option>
      </select>
      <select id="comicSort" aria-label="${esc(t('comics.fSort'))}">
        ${COMIC_SORTS.map((s) => `<option value="${s}" ${f.sort === s ? 'selected' : ''}>${esc(t('comics.sort.' + s))}</option>`).join('')}
      </select>
    </div>`;
  const progress = comicCtx.progress || {};
  const rows = list.map(({ c, i }) => {
    const p = progress[String(c.id)];
    return `
    <button class="comic-row" data-comic-idx="${i}">
      <span class="comic-no">${i + 1}</span>
      <span class="comic-meta"><b>${esc(c.title || c.fileName)}</b><small class="muted">${esc(c.fileName)} · ${esc(c.format.toUpperCase())}${c.size ? ' · ' + esc(formatBytes(c.size)) : ''}${p ? ' · ' + esc(t('comics.stoppedAt', { n: p.page + 1 })) : ''}</small></span>
    </button>`;
  }).join('');
  const none = list.length ? '' : `<div class="empty">${esc(t('comics.noMatch'))} <button class="btn" id="comicClear">${esc(t('comics.clearFilters'))}</button></div>`;
  $('#content').innerHTML = `${bar}<div class="comic-list">${rows}</div>${none}${comicCtx.done ? '' : `<div style="text-align:center;margin:16px 0"><button class="btn" id="comicMore">${esc(t('comics.more'))}</button></div>`}`;
  $$('#content [data-comic-idx]').forEach((el) => el.onclick = () => openComicIssue(Number(el.dataset.comicIdx)));
  $$('#content .comic-chips [data-fmt]').forEach((el) => el.onclick = () => { comicCtx.filters.format = el.dataset.fmt; renderComicList(); });
  $('#comicStatus').onchange = (e) => { comicCtx.filters.status = e.target.value; renderComicList(); };
  $('#comicSort').onchange = (e) => { comicCtx.filters.sort = e.target.value; renderComicList(); };
  const clear = $('#comicClear');
  if (clear) clear.onclick = () => { comicCtx.filters.format = ''; comicCtx.filters.status = ''; renderComicList(); };
  const more = $('#comicMore');
  if (more) more.onclick = async () => { more.disabled = true; more.textContent = '…'; await loadComicsPage(false); };
}

// Baixa e abre uma edição no leitor.
async function openComicIssue(idx) {
  const c = comicCtx.comics[idx];
  const saved = comicCtx.progress[String(c.id)];
  comicCtx.page = { idx, cur: saved ? saved.page : 0, pages: [] };
  $('#content').innerHTML = `<div class="crumb"><a data-back-comics>${esc(courseTitle(comicCtx.course))}</a>${I.chevR}<span>${esc(c.title || c.fileName)}</span></div><div class="empty"><span class="spinner"></span>${esc(t('comics.loading'))}</div>`;
  $('[data-back-comics]').onclick = () => { comicCtx.page = null; renderComicList(); };
  if (!['cbz', 'cbr', 'pdf', 'epub'].includes(c.format)) {
    $('#content').innerHTML = `<div class="empty">${esc(t('comics.unsupported'))}</div>`;
    return;
  }
  try {
    const bytes = await api.getComicFile(comicCtx.course.id, c.id, c.format);
    if (c.format === 'epub') {
      comicCtx.page.epub = await openEpubDesktop(bytes);
      comicCtx.page.pages = Array.from({ length: comicCtx.page.epub.count }, (_, i) => i);
      renderComicPage();
      return;
    }
    if (c.format === 'pdf') {
      const doc = await pdfjsLib.getDocument({ data: bytes, disableFontFace: true, isEvalSupported: false }).promise;
      comicCtx.page.pdf = doc;
      comicCtx.page.pages = Array.from({ length: doc.numPages }, (_, i) => i);
      comicCtx.page.cache = new Map();
      renderComicPage();
      return;
    }
    const zip = await JSZip.loadAsync(bytes);
    const names = Object.keys(zip.files)
      .filter((n) => !zip.files[n].dir && /\.(jpe?g|png|gif|webp)$/i.test(n) && !/__MACOSX|(^|\/)\./.test(n))
      .sort((a, b) => naturalCompare(a, b));
    if (!names.length) { $('#content').innerHTML = `<div class="empty">${esc(t('comics.noPages'))}</div>`; return; }
    comicCtx.page.pages = names;
    comicCtx.page.zip = zip;
    comicCtx.page.cache = new Map();
    renderComicPage();
  } catch (e) {
    $('#content').innerHTML = `<div class="empty">${esc(t('comics.err'))}<br><span class="tiny">${esc(e.message)}</span></div>`;
  }
}

// Desenha uma página de PDF num canvas que cabe na área de leitura.
async function renderPdfPage(canvas, pageNo) {
  const doc = comicCtx.page.pdf;
  const page = await doc.getPage(pageNo + 1);
  const maxW = Math.max(300, Math.min(1000, window.innerWidth - 80));
  const base = page.getViewport({ scale: 1 });
  const scale = maxW / base.width;
  const vp = page.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
  canvas.width = vp.width;
  canvas.height = vp.height;
  canvas.style.width = maxW + 'px';
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
}

async function comicPageUrl(i) {
  const p = comicCtx.page;
  if (p.cache.has(i)) return p.cache.get(i);
  if (p.pdf) return null; // PDF é desenhado direto no canvas
  const name = p.pages[i];
  const u8 = await p.zip.files[name].async('uint8array');
  const ext = (name.split('.').pop() || '').toLowerCase();
  const url = bytesToDataUrl(u8, IMG_MIME[ext] || 'image/jpeg');
  p.cache.set(i, url);
  return url;
}

async function renderComicPage() {
  const p = comicCtx.page;
  const total = p.pages.length;
  if (p.cur >= total) p.cur = Math.max(0, total - 1);
  const c = comicCtx.comics[p.idx];
  $('#content').innerHTML = `
    <div class="crumb"><a data-back-comics>${esc(courseTitle(comicCtx.course))}</a>${I.chevR}<span>${esc(c.title || c.fileName)}</span></div>
    <div class="comic-reader">
      <div class="comic-bar">
        <button class="btn" id="cPrev">‹ ${esc(t('comics.prev'))}</button>
        <span class="muted">${p.cur + 1} / ${total}</span>
        <button class="btn" id="cNext">${esc(t('comics.next'))} ›</button>
      </div>
      <div class="comic-page">${p.epub ? '<article id="cText" class="cr-text"></article>' : p.pdf ? '<canvas id="cImg"></canvas>' : '<img id="cImg" alt="">'}</div>
    </div>`;
  $('[data-back-comics]').onclick = () => { comicCtx.page = null; renderComicList(); };
  $('#cPrev').onclick = () => comicGo(-1);
  $('#cNext').onclick = () => comicGo(1);
  if (p.epub) {
    const box = $('#cText');
    await p.epub.render(p.cur, box);
    box.onclick = (e) => { const a = e.target.closest && e.target.closest('a[data-spine]'); if (a) { e.preventDefault(); p.cur = Number(a.dataset.spine); saveComicPage(); renderComicPage(); } };
    return;
  }
  if (p.pdf) {
    await renderPdfPage($('#cImg'), p.cur);
    return;
  }
  const url = await comicPageUrl(p.cur);
  const img = $('#cImg');
  if (img) img.src = url;
  // pré-carrega a próxima página
  if (p.cur + 1 < total) comicPageUrl(p.cur + 1).catch(() => {});
}

// Guarda a página atual deste quadrinho (no aparelho, por canal e edição).
function saveComicPage() {
  const p = comicCtx && comicCtx.page;
  if (!p || p.idx == null) return;
  const c = comicCtx.comics[p.idx];
  if (!c) return;
  const cid = String(c.id);
  comicCtx.progress[cid] = { page: p.cur, at: Date.now() };
  api.setComicPage(comicCtx.course.id, c.id, p.cur).catch(() => {});
}

function comicGo(delta) {
  const p = comicCtx && comicCtx.page;
  if (!p || !p.pages.length) return;
  const next = Math.max(0, Math.min(p.pages.length - 1, p.cur + delta));
  if (next === p.cur) return;
  p.cur = next;
  saveComicPage();
  renderComicPage();
}

document.addEventListener('keydown', (e) => {
  if (!comicCtx || !comicCtx.page || !comicCtx.page.pages.length) return;
  if (!$('#cImg')) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); comicGo(1); }
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); comicGo(-1); }
});

// ---- EPUB: lê o pacote (zip), segue a ordem dos capítulos e mostra cada um como HTML limpo ----
async function openEpubDesktop(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const dirname = (q) => (q.includes('/') ? q.slice(0, q.lastIndexOf('/') + 1) : '');
  const resolve = (baseDir, href) => {
    let h = String(href || '').split('#')[0].split('?')[0];
    try { h = decodeURIComponent(h); } catch {}
    const out = [];
    for (const seg of (baseDir + h).split('/')) { if (seg === '..') out.pop(); else if (seg && seg !== '.') out.push(seg); }
    return out.join('/');
  };
  const file = (q) => zip.file(q);
  const text = async (q) => { const f = file(q); return f ? f.async('string') : null; };
  const xml = (str) => new DOMParser().parseFromString(str, 'application/xml');
  const container = await text('META-INF/container.xml');
  const rf = container && xml(container).getElementsByTagName('rootfile')[0];
  const opfPath = rf && rf.getAttribute('full-path');
  const opfText = opfPath && (await text(opfPath));
  if (!opfText) throw new Error('EPUB inválido');
  const opf = xml(opfText), base = dirname(opfPath), manifest = {};
  for (const it of opf.getElementsByTagName('item')) manifest[it.getAttribute('id')] = { href: it.getAttribute('href'), type: it.getAttribute('media-type') || '' };
  const spine = [...opf.getElementsByTagName('itemref')].filter((r) => r.getAttribute('linear') !== 'no')
    .map((r) => manifest[r.getAttribute('idref')]).filter((m) => m && /html|xml/.test(m.type)).map((m) => resolve(base, m.href));
  if (!spine.length) throw new Error('NO_PAGES');
  const MIMES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
  return {
    count: spine.length,
    async render(i, el) {
      const dir = dirname(spine[i]);
      const doc = new DOMParser().parseFromString((await text(spine[i])) || '', 'text/html');
      doc.querySelectorAll('script,style,link,meta,title,iframe,object,embed,form,input,button,audio,video,base,noscript').forEach((n) => n.remove());
      for (const im of [...doc.querySelectorAll('svg image')]) {
        const h = im.getAttribute('href') || im.getAttribute('xlink:href'), svg = im.closest('svg');
        if (h && svg) { const img = doc.createElement('img'); img.setAttribute('src', h); svg.replaceWith(img); }
      }
      for (const n of doc.querySelectorAll('*')) for (const a of [...n.attributes]) if (/^on/i.test(a.name) || a.name === 'style') n.removeAttribute(a.name);
      for (const img of [...doc.querySelectorAll('img')]) {
        const sv = img.getAttribute('src'), f = sv && !/^(data:|https?:)/i.test(sv) ? file(resolve(dir, sv)) : null;
        if (!f) { img.remove(); continue; }
        const ext = (sv.split('.').pop() || '').toLowerCase();
        img.setAttribute('src', bytesToDataUrl(await f.async('uint8array'), MIMES[ext] || 'image/jpeg'));
        img.removeAttribute('width'); img.removeAttribute('height');
      }
      for (const a of doc.querySelectorAll('a[href]')) {
        const h = a.getAttribute('href'); a.removeAttribute('href');
        if (!/^(https?:|mailto:)/i.test(h)) { const idx = spine.indexOf(resolve(dir, h)); if (idx >= 0) a.setAttribute('data-spine', String(idx)); }
      }
      el.innerHTML = doc.body ? doc.body.innerHTML : '';
    },
  };
}
