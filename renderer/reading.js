'use strict';
// Aba Leitura: "Lendo agora", uma estante por canal de quadrinhos ou livros, e a página do canal com capas e séries agrupadas.
// O leitor fica em comics.js. Carregado depois de app.js, videos.js, epub.js e comics.js.

const { groupSeries, parseSeries, bookTitle } = window.SeriesLogic;
const PAGE_N = 60, SHELF_N = 14;
const isComicChan = (c) => c.kind === 'comic';
const itemTitle = (x) => bookTitle(x.title || x.fileName);

// ---------- capas
// A primeira página vira uma miniatura guardada no computador. Uma de cada vez e só do que está à vista: cada capa nova custa um download.
const COVER_W = 240;
const covers = new Map(); // "canal:edição" -> data URL | null (sem capa nesta sessão)
const coverKey = (cid, id) => `${cid}:${id}`;
let coverQueue = [], coverBusy = false, coverIO = null;

// Etiqueta <div> da capa; a imagem entra sozinha quando ficar pronta.
function coverBox(course, item, extra = '') {
  const k = coverKey(course.id, item.id), src = covers.get(k), title = itemTitle(item);
  return `<div class="bk-cover ${src ? 'has' : ''}" data-ck="${esc(k)}" data-cc="${esc(course.id)}" data-ci="${esc(item.id)}" style="background:${colorFor(title)}"><b>${esc(title)}</b>${src ? `<img alt="" src="${src}">` : ''}${extra}</div>`;
}
const coverItems = new Map(); // dados da edição por capa, para poder baixar
function watchCovers(root = $('#content')) {
  if (!coverIO) {
    coverIO = new IntersectionObserver((es) => {
      for (const e of es) {
        const el = e.target;
        if (!e.isIntersecting) { clearTimeout(el._ct); coverQueue = coverQueue.filter((x) => x !== el); continue; }
        el._ct = setTimeout(() => { if (!coverQueue.includes(el)) coverQueue.push(el); pumpCovers(); }, 350); // rolagem rápida não baixa nada
      }
    }, { rootMargin: '120px 0px' });
  }
  $$('.bk-cover:not(.has):not([data-w])', root).forEach((el) => { if (covers.has(el.dataset.ck)) return; el.dataset.w = 1; coverIO.observe(el); });
}
async function pumpCovers() {
  if (coverBusy) return;
  coverBusy = true;
  try {
    while (coverQueue.length) {
      if (reader && !reader.src) { await wait(400); continue; } // abrindo uma edição: a rede é dela
      const el = coverQueue.shift();
      if (!el.isConnected || covers.has(el.dataset.ck)) continue;
      const { ck, cc, ci } = el.dataset;
      let src = await api.comicCover(cc, ci).catch(() => null), later = false;
      if (!src) {
        let x = coverItems.get(ck);
        if (!x && !state.offline) { const item = await api.comicItem(cc, ci).catch(() => null), course = courseById(cc); if (item && course) x = { course, item }; }
        if (!x || state.offline) later = true;
        else src = await makeCover(x.course, x.item).catch(() => null);
      }
      if (!later) { covers.set(ck, src || null); if (covers.size > 1500) covers.delete(covers.keys().next().value); }
      coverIO.unobserve(el);
      if (src) $$(`.bk-cover[data-ck="${CSS.escape(ck)}"]`).forEach((b) => { if (b.classList.contains('has')) return; const im = new Image(); im.alt = ''; im.className = 'fadein'; im.src = src; b.insertBefore(im, b.children[1] || null); b.classList.add('has'); });
    }
  } finally { coverBusy = false; }
}
async function makeCover(course, item) {
  const r = await api.comicCoverSource(course.id, item, courseTitle(course));
  if (!r) return null;
  let draw = null; // fonte da imagem: bitmap ou canvas
  let doc = null;
  try {
    let img = r.mode === 'page' ? r : null;
    if (r.mode === 'file') {
      if (r.format === 'pdf') {
        doc = await openPdf(r.bytes);
        const page = await doc.getPage(1), v1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: (COVER_W * 1.5) / v1.width });
        draw = document.createElement('canvas'); draw.width = Math.ceil(vp.width); draw.height = Math.ceil(vp.height);
        await page.render({ canvasContext: draw.getContext('2d'), viewport: vp }).promise;
      } else if (r.format === 'epub') { const b = await openEpub(r.bytes); img = await b.cover(); } else {
        const zip = await JSZip.loadAsync(r.bytes);
        const name = Object.keys(zip.files).filter((n) => !zip.files[n].dir && IMG_NAME.test(n) && !/__MACOSX|(^|\/)\./.test(n)).sort(naturalCompare)[0];
        if (name) img = { name, bytes: await zip.files[name].async('uint8array') };
      }
    }
    if (!draw && img) draw = await createImageBitmap(new Blob([img.bytes], { type: mimeOf(img.name) }));
    if (!draw || !draw.width) return null;
    // Página dupla aberta (mais larga que alta): fica só com a metade da direita, que é a capa.
    const wide = draw.width > draw.height * 1.2, sw = wide ? draw.width / 2 : draw.width, sx = wide ? draw.width - sw : 0;
    const cv = document.createElement('canvas'); cv.width = COVER_W; cv.height = Math.min(Math.round((COVER_W * draw.height) / sw), COVER_W * 2);
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.imageSmoothingQuality = 'high';
    g.drawImage(draw, sx, 0, sw, draw.height, 0, 0, cv.width, (COVER_W * draw.height) / sw);
    const url = cv.toDataURL('image/jpeg', 0.78), bin = atob(url.slice(url.indexOf(',') + 1)), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    api.setComicCover(course.id, item.id, u8).catch(() => {});
    return url;
  } finally { if (draw && draw.close) draw.close(); if (doc) doc.destroy(); }
}

// ---------- cartões
const pageTag = (page, format) => t(format === 'epub' ? 'rd.chapterN' : 'rd.pageN', { n: (page || 0) + 1 });
// Uma leitura em andamento ou favorita (só temos canal, número, título e página).
function readCard(r) {
  const c = courseById(r.courseId); if (!c) return '';
  return `<div class="bcard" data-read-c="${esc(r.courseId)}" data-read-i="${esc(r.id)}" tabindex="0" role="button" aria-label="${esc(r.title)}">${coverBox(c, { id: r.id, title: r.title })}<b>${esc(bookTitle(r.title))}</b><small>${esc([r.page != null ? pageTag(r.page, r.format) : '', courseTitle(c)].filter(Boolean).join(' · '))}</small></div>`;
}
function bookCard(c, x, prog) {
  const p = (prog || {})[String(x.id)];
  coverItems.set(coverKey(c.id, x.id), { course: c, item: x });
  const sub = p ? pageTag(p.page, x.format) : [String(x.format || '').toUpperCase(), fmtSize(x.size)].filter(Boolean).join(' · ');
  return `<div class="bcard" data-book="${esc(x.id)}" data-bc="${esc(c.id)}" tabindex="0" role="button" aria-label="${esc(itemTitle(x))}">${coverBox(c, x, favBtn(`m:${c.id}:${x.id}`, itemTitle(x)) + (p ? '<i class="bk-mark"></i>' : ''))}<b>${esc(itemTitle(x))}</b><small>${esc(sub)}</small></div>`;
}
function seriesCard(c, g, prog) {
  if (g.items.length === 1) return bookCard(c, g.items[0].item, prog);
  const x = g.items[0].item, read = g.items.filter((i) => (prog || {})[String(i.item.id)]).length;
  coverItems.set(coverKey(c.id, x.id), { course: c, item: x });
  return `<div class="bcard stack" data-series="${esc(g.key)}" data-bc="${esc(c.id)}" tabindex="0" role="button" aria-label="${esc(g.name)}">${coverBox(c, x, `<em class="vers">${esc(t('rd.nEd', { n: g.items.length }))}</em>`)}<b>${esc(g.name)}</b><small>${esc(read ? t('rd.readOf', { k: read, n: g.items.length }) : t('rd.nEd', { n: g.items.length }))}</small></div>`;
}

const itemsById = new Map(); // edições já listadas: abrir não precisa perguntar de novo
const remember = (c, list) => { for (const x of list) itemsById.set(coverKey(c.id, x.id), x); };
function bindBooks(root = $('#content')) {
  $$('.bcard', root).forEach((el) => {
    if (el._b) return; el._b = true;
    el.onclick = (e) => {
      if (e.target.closest('[data-fav]')) return;
      const d = el.dataset;
      if (d.readC) return openRead(d.readC, d.readI);
      const c = courseById(d.bc); if (!c) return;
      if (d.series) { const v = state.view; return v.type === 'comics' && String(v.course.id) === String(c.id) ? openSeries(v, d.series) : openComics(c, { series: d.series }); }
      const x = itemsById.get(coverKey(c.id, d.book)); if (x) openReader(c, x);
    };
  });
  watchCovers(root);
}
async function openRead(cid, id) {
  const c = courseById(cid); if (!c) return toast(t('favs.gone'), 5000);
  let x = itemsById.get(coverKey(cid, id));
  if (!x) { try { x = await api.comicItem(cid, id); } catch { x = null; } }
  if (!x) return toast(t(state.offline ? 'rd.offline' : 'rd.gone'), 6000);
  itemsById.set(coverKey(cid, id), x);
  openReader(c, x);
}

async function loadReads() {
  try { state.reads = await api.recentReads(); } catch { state.reads = state.reads || []; }
  return state.reads;
}
const readsHere = () => (state.reads || []).filter((r) => { const c = courseById(r.courseId); return c && !c.hidden; });
// Saiu do leitor: a página guardada mudou, então os cartões também.
async function onReaderClosed(R) {
  const v = state.view; await loadReads();
  if (!v || state.view !== v || reader) return;
  if (v.type === 'comics' && String(v.course.id) === String(R.course.id)) { if (R.saved) v.prog[String(R.item.id)] = R.saved; const top = $('#content').scrollTop; renderShelf(); $('#content').scrollTop = top; }
  else if (['home', 'reading', 'favorites'].includes(v.type)) { const top = $('#content').scrollTop; renderPage(); $('#content').scrollTop = top; }
}

// ---------- aba Leitura
const shelfCache = new Map(); // "canal|busca" -> { items, done, prog }
async function shelfItems(c, q = '') {
  const k = c.id + '|' + q + '|' + (state.offline ? 1 : 0), hit = shelfCache.get(k);
  if (hit && Date.now() - hit.at < 10 * 60000) { hit.prog = (await api.getComicProgress(c.id).catch(() => hit.prog)) || {}; return hit; }
  const [r, prog] = await Promise.all([api.getComicsPage(c.id, { limit: PAGE_N, offsetId: 0, search: q, offline: !!state.offline }), api.getComicProgress(c.id).catch(() => ({}))]);
  remember(c, r.items);
  const e = { items: r.items, done: r.done, prog: prog || {}, at: Date.now() };
  shelfCache.set(k, e); if (shelfCache.size > 60) shelfCache.delete(shelfCache.keys().next().value);
  return e;
}
function renderReading() {
  const v = state.view, all = visibleCourses().filter(isComicChan), q = state.query.trim();
  const isBook = (c) => c.reading === 'book';
  const both = all.some(isBook) && all.some((c) => !isBook(c));
  const f = both ? v.filter || 'all' : 'all';
  const reads = readsHere();
  const lastOf = new Map(); for (const r of reads) if (!lastOf.has(String(r.courseId))) lastOf.set(String(r.courseId), r.at);
  const list = all.filter((c) => f === 'all' || isBook(c) === (f === 'book')).sort((a, b) => (lastOf.get(String(b.id)) || 0) - (lastOf.get(String(a.id)) || 0) || courseTitle(a).localeCompare(courseTitle(b), LANG));
  let html = both ? `<div class="chips">${[['all', 'tab.all'], ['comic', 'comics.label'], ['book', 'kind.book']].map(([k, key]) => `<button class="chip ${k === f ? 'on' : ''}" data-rf="${k}">${esc(t(key))}</button>`).join('')}</div>` : '';
  const mine = reads.filter((r) => list.some((c) => String(c.id) === String(r.courseId)));
  if (!all.length) html += state.scan ? scanNote() : `<div class="empty">${esc(t(state.offline ? 'off.noReading' : 'rd.empty'))}</div>`;
  else {
    if (!q && mine.length) {
      const r = mine[0], c = courseById(r.courseId);
      html += `<section class="now ds-on-media" data-read-c="${esc(r.courseId)}" data-read-i="${esc(r.id)}">${coverBox(c, { id: r.id, title: r.title })}<div class="now-b"><div class="dh-eyebrow">${esc(t('rd.now'))}</div><h2>${esc(bookTitle(r.title))}</h2><p>${esc(pageTag(r.page, r.format))} · ${esc(courseTitle(c))}</p><button class="dh-play" type="button">${I.book} ${esc(t('rd.continue'))}</button></div></section>`;
      html += shelf(t('rd.recent'), mine.slice(1).map(readCard).join(''), { cls: 'vrow books' });
    }
    html += list.map((c) => `<section class="dh-shelf rd-shelf" data-shelf="${esc(c.id)}"><div class="sec-head"><h2>${esc(courseTitle(c))}</h2><a data-open="${esc(c.id)}">${esc(t('rd.openShelf'))} ${I.chevR}</a></div><div class="vrow books">${'<div class="skeleton bk"></div>'.repeat(7)}</div></section>`).join('');
    html += '<div id="rdNone"></div>';
  }
  $('#content').innerHTML = html;
  $$('#content [data-rf]').forEach((b) => b.onclick = () => { v.filter = b.dataset.rf; renderReading(); });
  $$('#content [data-open]').forEach((b) => b.onclick = () => openComics(courseById(b.dataset.open)));
  const now = $('.now'); if (now) now.onclick = () => openRead(now.dataset.readC, now.dataset.readI);
  bindBooks();
  // Cada estante só é lida quando chega perto da tela.
  const token = v.token = {};
  let left = list.length, found = 0;
  const io = new IntersectionObserver((es) => {
    for (const e of es) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      fillShelf(e.target, courseById(e.target.dataset.shelf), q, () => v.token === token).then((n) => { left--; found += n; if (q && !left && !found && v.token === token && $('#rdNone')) $('#rdNone').innerHTML = `<div class="empty">${esc(t('comics.noMatch'))}</div>`; });
    }
  }, { root: $('#content'), rootMargin: q ? '4000px 0px' : '400px 0px' });
  $$('#content [data-shelf]').forEach((el) => io.observe(el));
}
async function fillShelf(el, c, q, alive) {
  const row = $('.vrow', el);
  try {
    const s = await shelfItems(c, q);
    if (!alive() || !el.isConnected) return 0;
    if (!s.items.length) { if (q) el.remove(); else row.outerHTML = `<p class="muted tiny">${esc(t(state.offline ? 'off.noReading' : 'comics.empty'))}</p>`; return 0; }
    const groups = groupSeries(s.items);
    row.innerHTML = groups.slice(0, SHELF_N).map((g) => seriesCard(c, g, s.prog)).join('') + (groups.length > SHELF_N || !s.done ? `<button class="bcard more" data-more><span>${I.arrow}</span><b>${esc(t('rd.openShelf'))}</b></button>` : '');
    const m = $('[data-more]', row); if (m) m.onclick = () => openComics(c, { q });
    bindBooks(row); if (m) m.onclick = () => openComics(c, { q });
    return s.items.length;
  } catch (e) {
    if (alive() && el.isConnected) { row.outerHTML = `<p class="muted tiny">${esc(readerError(e))}</p>`; }
    return 0;
  }
}

let readSearchT = null;
function searchReading(q) {
  const v = state.view; clearTimeout(readSearchT);
  readSearchT = setTimeout(() => {
    if (state.view !== v) return;
    if (v.type === 'reading') renderReading(); else { v.q = q.trim(); v.series = null; loadShelf(v, true); }
  }, 450);
}

// ---------- página do canal (todas as edições)
async function openComics(course, opts = {}) {
  stopPlayer(); closeTitle();
  const q = opts.q || '';
  state.query = q; $('#search').value = q;
  let group = 'series'; try { group = localStorage.getItem('lectern-shelf') === 'editions' ? 'editions' : 'series'; } catch {}
  const v = state.view = { type: 'comics', course, items: [], next: 0, done: false, loading: false, seq: 0, q, prog: {}, group, series: opts.series || null, f: { format: '', status: '', sort: 'new' } };
  renderChrome();
  $('#content').scrollTop = 0;
  renderShelf();
  await loadShelf(v, true);
  if (opts.series && state.view === v) completeSeries(v, opts.series);
}
async function loadShelf(v, reset) {
  if (v.loading && !reset) return;
  const seq = ++v.seq; v.loading = true; v.error = '';
  if (reset) { v.items = []; v.next = 0; v.done = false; renderShelf(); }
  try {
    const [r, prog] = await Promise.all([api.getComicsPage(v.course.id, { limit: PAGE_N, offsetId: v.next, search: v.q, offline: !!state.offline }), reset ? api.getComicProgress(v.course.id).catch(() => ({})) : null]);
    if (seq !== v.seq) return;
    const have = new Set(v.items.map((x) => String(x.id)));
    v.items = v.items.concat(r.items.filter((x) => !have.has(String(x.id)))); v.next = r.nextOffset; v.done = r.done;
    if (prog) v.prog = prog;
    remember(v.course, r.items);
  } catch (e) { if (seq !== v.seq) return; v.error = readerError(e); v.done = true; }
  v.loading = false;
  if (state.view === v) { const top = $('#content').scrollTop; renderShelf(); $('#content').scrollTop = top; }
}
// Série aberta: busca o nome no canal para trazer edições que ainda não tinham sido carregadas.
async function completeSeries(v, key) {
  const g = groupSeries(v.items).find((x) => x.key === key); if (!g || state.offline || v['s:' + key]) return;
  v['s:' + key] = true;
  try {
    let off = 0;
    for (let i = 0; i < 4; i++) {
      const r = await api.getComicsPage(v.course.id, { limit: 100, offsetId: off, search: g.name.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim() });
      const have = new Set(v.items.map((x) => String(x.id)));
      const extra = r.items.filter((x) => !have.has(String(x.id)) && parseSeries(x.title || x.fileName).key === key);
      if (extra.length) { v.items = v.items.concat(extra); remember(v.course, extra); if (state.view === v && v.series === key) renderShelf(); }
      if (r.done) break; off = r.nextOffset;
    }
  } catch { /* fica com o que já tinha */ }
}
const COMIC_SORTS = ['new', 'old', 'name', 'size'];
function shelfList(v) {
  const f = v.f, when = (x) => (typeof x.id === 'number' ? x.id : Number(x.date) || 0);
  const out = v.items.filter((x) => (!f.format || x.format === f.format) && (!f.status || !!v.prog[String(x.id)] === (f.status === 'started')));
  const by = { new: (a, b) => when(b) - when(a), old: (a, b) => when(a) - when(b), name: (a, b) => naturalCompare(itemTitle(a), itemTitle(b)), size: (a, b) => (b.size || 0) - (a.size || 0) };
  return out.sort(by[f.sort] || by.new);
}
function renderShelf() {
  const v = state.view; if (!v || v.type !== 'comics') return;
  const c = v.course, f = v.f, list = shelfList(v), groups = groupSeries(list), g = v.series && groups.find((x) => x.key === v.series);
  const formats = [...new Set(v.items.map((x) => x.format))].sort();
  const crumb = `<div class="crumb"><button class="back" data-sb title="${esc(t('v.back'))}" aria-label="${esc(t('v.back'))}">${I.back}</button><a data-sr>${esc(t('nav.reading'))}</a>${I.chevR}${g ? `<a data-sb>${esc(courseTitle(c))}</a>${I.chevR}<span>${esc(g.name)}</span>` : `<span>${esc(courseTitle(c))}</span>`}</div>`;
  const opt = (val, label, on) => `<option value="${val}" ${on ? 'selected' : ''}>${esc(label)}</option>`;
  let html = crumb;
  if (g) {
    const next = g.items.map((i) => ({ x: i.item, num: i.num, p: v.prog[String(i.item.id)] })).filter((i) => i.p).sort((a, b) => (b.p.at || 0) - (a.p.at || 0))[0];
    const go1 = next ? next : { x: g.items[0].item, num: g.items[0].num };
    html += `<div class="mp-head"><div class="mp-t"><h1>${esc(g.name)}</h1><small>${esc(t('rd.nEd', { n: g.items.length }))}</small></div><button class="btn primary" id="bkGo">${I.book} ${esc(next ? (next.num != null ? t('rd.continueN', { n: next.num }) : t('rd.continue')) : t('rd.start'))}</button></div><div class="vgrid books" id="bkGrid"></div>`;
    $('#content').innerHTML = html;
    $('#bkGrid').innerHTML = g.items.map((i) => bookCard(c, i.item, v.prog)).join('');
    $('#bkGo').onclick = () => openReader(c, go1.x);
  } else {
    html += `<div class="mp-bar"><div class="chips">${[['series', 'rd.bySeries'], ['editions', 'rd.byEdition']].map(([k, key]) => `<button class="chip ${v.group === k ? 'on' : ''}" data-grp="${k}">${esc(t(key))}</button>`).join('')}<span class="mp-fav">${favBtn('c:' + c.id)}</span></div>
      <div class="film-filters wide">${formats.length > 1 || f.format ? `<select data-bf="format" aria-label="${esc(t('rd.format'))}">${opt('', t('rd.anyFormat'), !f.format)}${formats.map((x) => opt(x, x.toUpperCase(), f.format === x)).join('')}</select>` : ''}
      <select data-bf="status" aria-label="${esc(t('comics.fStatus'))}">${opt('', t('comics.fAll'), !f.status)}${opt('new', t('comics.stNew'), f.status === 'new')}${opt('started', t('comics.stStarted'), f.status === 'started')}</select>
      <select data-bf="sort" aria-label="${esc(t('comics.fSort'))}">${COMIC_SORTS.map((s) => opt(s, t('comics.sort.' + s), f.sort === s)).join('')}</select></div></div>`;
    const cards = v.group === 'series' ? groups.map((x) => ({ g: x })) : list.map((x) => ({ x }));
    if (cards.length) html += '<div class="vgrid books" id="bkGrid"></div>';
    else if (v.error) html += `<div class="empty">${esc(v.error)}<br><button class="btn small" id="bkRetry" style="margin-top:14px">${esc(t('off.retry'))}</button></div>`;
    else if (v.loading) html += `<div class="vgrid books">${'<div class="skeleton bk"></div>'.repeat(12)}</div>`;
    else html += `<div class="empty">${esc(t(state.offline ? 'off.noReading' : v.items.length || v.q ? 'comics.noMatch' : 'comics.empty'))}${f.format || f.status ? `<br><button class="btn small" id="bkClear" style="margin-top:14px">${esc(t('comics.clearFilters'))}</button>` : ''}</div>`;
    if (!v.done) html += `<div class="bk-more" id="bkMore"><button class="btn" id="bkMoreB" ${v.loading ? 'disabled' : ''}>${v.loading ? '<span class="spinner"></span>' : ''}${esc(t('comics.more'))}</button></div>`;
    $('#content').innerHTML = html;
    if (cards.length) {
      const draw = (o) => (o.g ? seriesCard(c, o.g, v.prog) : bookCard(c, o.x, v.prog));
      growingGrid($('#bkGrid'), cards, draw, { first: Math.max(v.shown || 0, 48), onMore: (n) => { v.shown = n; bindBooks($('#bkGrid')); } });
    }
    const keep = (fn) => { v.shown = 0; fn(); renderShelf(); };
    $$('[data-grp]').forEach((b) => b.onclick = () => keep(() => { v.group = b.dataset.grp; try { localStorage.setItem('lectern-shelf', v.group); } catch {} }));
    $$('[data-bf]').forEach((s) => s.onchange = () => keep(() => { f[s.dataset.bf] = s.value; }));
    if ($('#bkClear')) $('#bkClear').onclick = () => keep(() => { f.format = ''; f.status = ''; });
    if ($('#bkRetry')) $('#bkRetry').onclick = () => loadShelf(v, true);
    const more = $('#bkMore');
    if (more) {
      $('#bkMoreB').onclick = () => loadShelf(v);
      // Chegou ao fim: busca mais sozinho (com filtro ligado, só no botão, senão varreria o canal inteiro).
      if (!v.loading && !f.format && !f.status) new IntersectionObserver((es, o) => { if (es.some((e) => e.isIntersecting)) { o.disconnect(); if (state.view === v) loadShelf(v); } }, { root: $('#content'), rootMargin: '600px 0px' }).observe(more);
    }
  }
  $$('#content [data-sr]').forEach((b) => b.onclick = () => go('reading'));
  $$('#content [data-sb]').forEach((b) => b.onclick = () => { if (g) { v.series = null; renderShelf(); $('#content').scrollTop = v.top || 0; } else go('reading'); });
  bindBooks();
}
function openSeries(v, key) { v.top = $('#content').scrollTop; v.series = key; renderShelf(); $('#content').scrollTop = 0; completeSeries(v, key); }
