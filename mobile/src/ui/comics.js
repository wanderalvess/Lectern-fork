import { cacheGet, cachePut } from './comic-cache.js';
import { groupSeries } from './series.js';
import { parseCentralDirectory, localDataStart } from '../../../core/zip-index.js';
import { coverArt } from './covers.js';
import { getCover, getCoverMode, toThumb } from './comic-cover.js';
// Leitor de quadrinhos (canais marcados como "Quadrinhos"): lista de edições e leitor de CBZ, CBR e PDF.
// Funciona como uma camada própria por cima do app (#comics-root), então não mexe nas outras telas.
// As bibliotecas pesadas (JSZip, unrar, pdf.js) só carregam quando alguém abre um quadrinho.

const IMG_RE = /\.(jpe?g|png|gif|webp|avif)$/i;
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };
const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
const fmtBytes = (n) => (!n ? '' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICON = {
  search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>',
  x: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  chev: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
  heart: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 5 6.3 5c2 0 3.4 1 4.2 2.3h3C14.3 6 15.7 5 17.7 5 21 5 23.1 8.3 21.6 11.7 19.5 16.4 12 21 12 21z"/></svg>',
  back: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  aa: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 19L8 6l5 13M5 15h6M15 19l3.5-9 3.5 9M16.5 16h4"/></svg>',
  zoom: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3M11 8v6M8 11h6"/></svg>',
  invert: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg>',
  fit: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
};

// Filtros e ordenação da lista (sobre as edições já carregadas; a busca de texto continua no Telegram).
const FORMATS = ['', 'cbz', 'cbr', 'pdf', 'epub'];
const SORTS = ['new', 'old', 'name', 'size'];
function visibleComics(comics, progress, f, favs, cid) {
  let out = comics.map((c, i) => ({ c, i }));
  if (f.format) out = out.filter(({ c }) => c.format === f.format);
  if (f.fav) out = out.filter(({ c }) => favs && favs['m:' + cid + ':' + c.id]);
  if (f.status === 'new') out = out.filter(({ c }) => !progress[String(c.id)]);
  else if (f.status === 'started') out = out.filter(({ c }) => !!progress[String(c.id)]);
  if (f.sort === 'old') out.reverse();
  else if (f.sort === 'name') out.sort((a, b) => natural(a.c.title || a.c.fileName, b.c.title || b.c.fileName));
  else if (f.sort === 'size') out.sort((a, b) => (b.c.size || 0) - (a.c.size || 0));
  return out;
}

// preferências do leitor de texto (EPUB) e do PDF: guardadas no aparelho
const PREF_KEY = 'lectern.reader';
const prefs = (() => { try { return { size: 19, theme: 'dark', font: 'serif', ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }; } catch { return { size: 19, theme: 'dark', font: 'serif' }; } })();
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch {} };
const ZOOMS = [1, 1.5, 2, 3];

// ---------- fontes de páginas (CBZ / CBR / PDF) ----------
// Cada fonte devolve { count, render(i, el) } — render coloca a página i dentro do elemento el.

async function fromImages(entries) {
  // entries: [{ name, load: () => Promise<Uint8Array> }] já em ordem de leitura
  const cache = new Map(); // i -> blob URL (guarda poucas páginas para não estourar a memória)
  const order = [];
  const urlOf = async (i) => {
    if (cache.has(i)) return cache.get(i);
    const u8 = await entries[i].load();
    const ext = (entries[i].name.split('.').pop() || '').toLowerCase();
    const url = URL.createObjectURL(new Blob([u8], { type: MIME[ext] || 'image/jpeg' }));
    cache.set(i, url);
    order.push(i);
    while (order.length > 6) { const old = order.shift(); if (old !== i) { URL.revokeObjectURL(cache.get(old)); cache.delete(old); } }
    return url;
  };
  return {
    count: entries.length,
    async render(i, el) {
      const url = await urlOf(i);
      const img = new Image();
      img.alt = '';
      img.className = 'cr-img';
      img.decoding = 'async';
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('imagem inválida')); img.src = url; });
      el.replaceChildren(img);
      if (i + 1 < entries.length) urlOf(i + 1).catch(() => {}); // pré-carrega a próxima
    },
    // confere se a página abre (o leitor por trechos usa isso antes de se entregar)
    async probe(i) { await urlOf(i); },
    destroy() { for (const u of cache.values()) URL.revokeObjectURL(u); cache.clear(); },
  };
}

// CBZ por trechos: lê só o índice do ZIP (no fim do arquivo) e baixa cada página quando for aberta.
// Devolve null se não der (zip64, criptografia, RAR, intervalo recusado...): o chamador baixa o arquivo inteiro.
// Decisão: NÃO baixa o resto em segundo plano — gastaria centenas de MB disputando a conexão com as páginas,
// e muita gente lê só algumas páginas. Reabrir o mesmo quadrinho reaproveita os blocos recentes em memória.
const inflateRaw = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
async function openZipRanged(api, course, comic) {
  const size = comic.size || 0;
  if (!api.getComicRange || size < 2 * 1048576 || typeof DecompressionStream === 'undefined') return null;
  try {
    const range = (off, len) => api.getComicRange(course.id, comic.id, off, len);
    let want = 256 * 1024, entries = null;
    for (let i = 0; i < 5 && !entries; i++) {
      want = Math.min(size, want);
      const tail = await range(size - want, want);
      if (tail.length !== want) return null;
      const r = parseCentralDirectory(tail, size);
      if (r.entries) entries = r.entries;
      else if (want >= size || r.need > 32 * 1048576) return null;
      else want = Math.max(r.need + 4096, want * 2);
    }
    if (!entries) return null;
    const list = entries.filter((e) => !e.dir && IMG_RE.test(e.name) && !/__MACOSX|(^|\/)\./.test(e.name) && (e.method === 0 || e.method === 8))
      .sort((a, b) => natural(a.name, b.name));
    if (!list.length) return null;
    const src = await fromImages(list.map((e) => ({
      name: e.name,
      load: async () => {
        let buf = await range(e.offset, 30 + e.nameLen + e.extraLen + e.comp + 512);
        const ds = localDataStart(buf);
        if (buf.length < ds + e.comp) buf = await range(e.offset, ds + e.comp);
        const data = buf.subarray(ds, ds + e.comp);
        return e.method === 0 ? data : inflateRaw(data);
      },
    })));
    return src;
  } catch { return null; }
}

async function openZip(bytes) {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files)
    .filter((n) => !zip.files[n].dir && IMG_RE.test(n) && !/__MACOSX|(^|\/)\./.test(n))
    .sort(natural);
  if (!names.length) throw new Error('NO_PAGES');
  return fromImages(names.map((name) => ({ name, load: () => zip.files[name].async('uint8array') })));
}

async function openRar(bytes) {
  const { createExtractorFromData } = await import('node-unrar-js/esm/index.esm.js');
  const wasmUrl = (await import('node-unrar-js/esm/js/unrar.wasm?url')).default;
  const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
  // sem copiar o arquivo inteiro quando dá (um CBR pode ter centenas de MB)
  const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
  const data = whole ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const extractor = await createExtractorFromData({ wasmBinary, data });
  // só a lista de nomes agora; cada página é extraída quando for lida (rápido, e não enche a memória)
  const names = [...extractor.getFileList().fileHeaders]
    .filter((h) => !h.flags.directory && IMG_RE.test(h.name) && !/__MACOSX|(^|[\/])\./.test(h.name))
    .map((h) => h.name)
    .sort(natural);
  if (!names.length) throw new Error('NO_PAGES');
  return fromImages(names.map((name) => ({
    name,
    load: async () => {
      const f = [...extractor.extract({ files: [name] }).files][0];
      if (!f || !f.extraction) throw new Error('página ilegível');
      return f.extraction;
    },
  })));
}

async function openPdf(bytes) {
  const pdfjs = await import('pdfjs-dist/build/pdf.js');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.js?url')).default;
  // isEvalSupported: false fecha a CVE-2024-4367 (um PDF malicioso executava código no app). Não tirar.
  const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  return {
    count: doc.numPages,
    pdf: true,
    async render(i, el, opts = {}) {
      const page = await doc.getPage(i + 1);
      const z = opts.zoom || 1;
      const maxW = Math.min(window.innerWidth, 1100);
      const base = page.getViewport({ scale: 1 });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale: (maxW / base.width) * ratio * z });
      const canvas = document.createElement('canvas');
      canvas.width = vp.width;
      canvas.height = vp.height;
      canvas.className = 'cr-img';
      if (z > 1) { canvas.style.width = Math.round(maxW * z) + 'px'; canvas.style.maxWidth = 'none'; }
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      el.replaceChildren(canvas);
    },
    destroy() { doc.destroy(); },
  };
}

async function openIssue(api, course, comic, onProgress) {
  const key = course.id + ':' + comic.id;
  let raw = await cacheGet(key); // já baixado antes? abre do disco
  const cached = !!raw;
  if (!raw && (comic.format === 'cbz' || comic.format === 'cbr')) {
    const ranged = await openZipRanged(api, course, comic);
    if (ranged) { try { await ranged.probe(0); return ranged; } catch { ranged.destroy(); } } // 1ª página precisa abrir; senão baixa tudo
  }
  if (!raw) raw = await api.getComicFile(course.id, comic.id, comic.format, onProgress);
  const bytes = raw instanceof Uint8Array ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) : new Uint8Array(raw);
  if (!cached) cachePut(key, bytes); // em segundo plano; não atrasa a leitura
  return openBytes(comic.format, bytes);
}

async function openBytes(format, bytes) {
  if (format === 'pdf') return openPdf(bytes);
  if (format === 'cbr') {
    // alguns ".cbr" na verdade são ZIP: confere pela assinatura
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return openZip(bytes);
    return openRar(bytes);
  }
  if (format === 'epub') return (await import('./book.js')).openEpub(bytes);
  return openZip(bytes);
}

// Capa = primeira página reduzida. Reaproveita os mesmos leitores de CBZ/CBR/PDF.
async function coverBlob(format, bytes) {
  return thumbFrom(await openBytes(format, bytes));
}

// Primeira página de uma fonte aberta -> miniatura; fecha a fonte no fim.
async function thumbFrom(src) {
  try {
    const holder = document.createElement('div');
    await src.render(0, holder);
    const el = holder.firstElementChild;
    if (!el) return null;
    const w = el.naturalWidth || el.width;
    const h = el.naturalHeight || el.height;
    if (!w || !h) return null;
    return await toThumb(el, w, h);
  } finally { try { src.destroy && src.destroy(); } catch {} }
}

async function coverFromRanged(api, course, comic) {
  const src = await openZipRanged(api, course, comic);
  if (!src) return null;
  return thumbFrom(src);
}

// ---------- telas ----------

export function openComics({ api, course, t, onClose, resume }) {
  const root = document.createElement('div');
  root.id = 'comics-root';
  root.className = 'cr-root';
  document.body.appendChild(root);
  document.body.classList.add('cr-open');

  const ctx = { comics: [], progress: {}, query: resume ? String(resume.title || '').slice(0, 60) : '', reader: null, favs: {}, filters: { format: '', status: '', sort: 'new', fav: false }, view: localStorage.getItem('lectern.shelfView') === 'editions' ? 'editions' : 'series', openSeries: null };
  if (api.getFavorites) api.getFavorites().then((f) => { ctx.favs = f || {}; if (root.querySelector('#cr-items')) paintItems(); });
  const onFav = (e) => { const { key, on } = e.detail; if (on) ctx.favs[key] = 1; else delete ctx.favs[key]; if (ctx.filters.fav && !on && root.querySelector('#cr-items')) paintItems(); };
  window.addEventListener('lectern:fav', onFav);
  // a estante tem N capas por prateleira conforme a largura: ao girar o tablet, refaz
  let rzT = 0;
  const onResize = () => { clearTimeout(rzT); rzT = setTimeout(() => { if (!ctx.reader && root.querySelector('#cr-items')) paintItems(); }, 150); };
  window.addEventListener('resize', onResize);

  const close = () => {
    window.removeEventListener('lectern:fav', onFav);
    window.removeEventListener('resize', onResize);
    stopReader();
    root.remove();
    document.body.classList.remove('cr-open');
    onClose && onClose();
  };

  // Título legível: nome do arquivo sem extensão, "_" e "." viram espaço
  const nice = (c) => String(c.title || c.fileName || '').replace(/\.(cbz|cbr|pdf|epub)$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();

  // Parte que muda quando se busca/filtra/carrega mais; o cabeçalho (busca, filtros) fica parado, sem piscar nem perder o teclado.
  function paintItems() {
    const f = ctx.filters;
    const list = visibleComics(ctx.comics, ctx.progress, f, ctx.favs, course.id);
    const filtersOn = !!(f.format || f.status || f.fav);
    const chips = root.querySelector('#cr-chips');
    chips.innerHTML = `<button class="cr-chip fav${f.fav ? ' on' : ''}" id="cr-favchip">♥ ${esc(t('m.fav.only'))}</button>` + FORMATS.map((x) => `<button class="cr-chip${f.format === x ? ' on' : ''}" data-fmt="${x}">${x ? x.toUpperCase() : esc(t('m.comics.fAll'))}</button>`).join('');
    chips.querySelectorAll('.cr-chip[data-fmt]').forEach((el) => { el.onclick = () => { ctx.filters.format = el.dataset.fmt; paintItems(); }; });
    chips.querySelector('#cr-favchip').onclick = () => { ctx.filters.fav = !ctx.filters.fav; paintItems(); };
    const cnt = root.querySelector('#cr-count');
    cnt.textContent = ctx.loading || ctx.error ? '' : `${list.length}${ctx.done ? '' : '+'}`;
    root.querySelector('#cr-clearq').hidden = !ctx.query;
    root.querySelector('#cr-items').innerHTML = `
      ${ctx.loading ? `<div class="cr-skel">${'<div class="cr-skel-row"></div>'.repeat(6)}</div>` : ''}
      ${ctx.error ? `<div class="cr-empty">${esc(t('m.comics.err'))}<br><span class="m-muted">${esc(ctx.error)}</span><br><button class="m-chip" id="cr-retry">${esc(t('m.player.retry'))}</button></div>` : ''}
      ${!ctx.loading && !ctx.error && !ctx.comics.length ? `<div class="cr-empty">${esc(t('m.comics.empty'))}</div>` : ''}
      ${!ctx.loading && !ctx.error && ctx.comics.length && !list.length ? `<div class="cr-empty">${esc(t('m.comics.noMatch'))}${filtersOn ? `<button class="m-chip" id="cr-clear">${esc(t('m.comics.clearFilters'))}</button>` : ''}</div>` : ''}
      ${shelvesHtml(list)}
      ${!ctx.loading && !ctx.error && !ctx.done && ctx.comics.length ? `<button class="m-btn secondary" id="cr-more" ${ctx.loadingMore ? 'disabled' : ''}>${esc(ctx.loadingMore ? t('m.login.connecting') : t('m.comics.more'))}</button>` : ''}`;
    root.querySelector('#cr-more')?.addEventListener('click', loadMore);
    root.querySelector('#cr-retry')?.addEventListener('click', () => loadList());
    root.querySelector('#cr-clear')?.addEventListener('click', () => { ctx.filters.format = ''; ctx.filters.status = ''; root.querySelector('#cr-status').value = ''; paintItems(); });
    root.querySelectorAll('.cr-row').forEach((el) => { el.onclick = () => startReader(Number(el.dataset.idx)); });
    root.querySelectorAll('.cr-stack').forEach((el) => { el.onclick = () => { ctx.openSeries = el.dataset.series; paintItems(); root.querySelector('.cr-list').scrollTop = 0; }; });
    root.querySelector('#cr-series-back')?.addEventListener('click', () => { ctx.openSeries = null; paintItems(); });
    root.querySelectorAll('[data-view]').forEach((el) => el.classList.toggle('on', el.dataset.view === ctx.view));
    watchCovers();
  }

  // ---------- estante: capas em pé sobre prateleiras; no modo "Séries", edições da mesma série viram uma pilha ----------
  const shelfCols = () => {
    const w = (root.querySelector('.cr-list') || root).clientWidth - 32;
    return Math.max(3, Math.min(8, Math.floor((w + 16) / (132 + 16))));
  };
  const art = course.reading === 'book' ? 'book' : 'comic'; // desenho enquanto a capa de verdade não vem
  function bookHtml({ c, i }, label) {
    const p = ctx.progress[String(c.id)];
    const fav = ctx.favs && ctx.favs['m:' + course.id + ':' + c.id];
    return {
      top: `<div class="cr-slot"><button class="cr-row cr-book" data-idx="${i}" aria-label="${esc(nice(c))}">
        <span class="cr-cover" data-idx="${i}" style="background:${coverArt(nice(c), art)}">${p ? `<i class="cr-tag">${esc(t('m.comics.pageTag', { n: p.page + 1 }))}</i>` : ''}</span>
      </button>
      <span class="m-fav cr-fav${fav ? ' on' : ''}" role="button" tabindex="0" data-fav="m:${esc(String(course.id))}:${esc(String(c.id))}" data-title="${esc(nice(c))}" aria-label="${esc(t('m.fav.toggle'))}">${ICON.heart}</span></div>`,
      bottom: `<div class="cr-label"><span class="cr-bt">${esc(label || nice(c))}</span><span class="cr-bm">${esc(c.format.toUpperCase())}${c.size ? ' · ' + esc(fmtBytes(c.size)) : ''}</span></div>`,
    };
  }
  function stackHtml(g) {
    const top = g.items[0].item;
    const started = g.items.filter((x) => ctx.progress[String(x.item.c.id)]);
    const last = started.length ? started[started.length - 1] : null;
    return {
      top: `<div class="cr-slot"><button class="cr-stack" data-series="${esc(g.key)}" aria-label="${esc(g.name)} · ${esc(t('m.comics.nEd', { n: g.items.length }))}">
        <span class="cr-pile" aria-hidden="true"><i></i><i></i></span>
        <span class="cr-cover" data-idx="${top.i}" style="background:${coverArt(g.name, art)}"><i class="cr-tag cr-count-tag">${esc(t('m.comics.nEd', { n: g.items.length }))}</i></span>
      </button></div>`,
      bottom: `<div class="cr-label"><span class="cr-bt">${esc(g.name)}</span><span class="cr-bm">${esc(started.length ? t('m.comics.seriesReading', { n: last.num ?? started.length, k: started.length, total: g.items.length }) : t('m.comics.nEd', { n: g.items.length }))}</span></div>`,
    };
  }
  function shelvesHtml(list) {
    if (!list.length) return '';
    let cells, head = '';
    const groups = ctx.view === 'series' || ctx.openSeries ? groupSeries(list, ({ c }) => nice(c)) : null;
    const open = ctx.openSeries && groups.find((g) => g.key === ctx.openSeries);
    if (open) {
      head = `<div class="cr-series-head"><button class="cr-btn" id="cr-series-back" aria-label="${esc(t('m.comics.seriesBack'))}">${ICON.back}</button><div><b>${esc(open.name)}</b><small>${esc(t('m.comics.nEd', { n: open.items.length }))}</small></div></div>`;
      cells = open.items.map((x) => bookHtml(x.item, x.num != null ? '#' + String(x.num).padStart(2, '0') : null));
    } else if (groups) {
      if (ctx.openSeries) ctx.openSeries = null;
      cells = groups.map((g) => (g.items.length > 1 ? stackHtml(g) : bookHtml(g.items[0].item, g.complete ? g.name + ' · ' + t('m.comics.complete') : g.name)));
    } else cells = list.map((x) => bookHtml(x));
    const cols = shelfCols();
    let out = head;
    for (let r = 0; r < cells.length; r += cols) {
      const row = cells.slice(r, r + cols);
      out += `<div class="cr-shelf" style="--cols:${cols}"><div class="cr-shelf-row">${row.map((x) => x.top).join('')}</div><div class="cr-board" aria-hidden="true"></div><div class="cr-shelf-row cr-labels">${row.map((x) => x.bottom).join('')}</div></div>`;
    }
    return out;
  }

  // Capas: as que já existem aparecem na hora; as outras só são geradas quando o item entra na tela.
  let coverIO = null;
  const showCover = (el, u) => { if (u && el.isConnected) { el.style.backgroundImage = `url("${u}")`; el.classList.add('has'); } };
  function watchCovers() {
    if (coverIO) coverIO.disconnect();
    const visible = new Set();
    const jobOf = (el) => {
      const c = ctx.comics[Number(el.dataset.idx)];
      return c && {
        key: course.id + ':' + c.id, size: c.size || 0, format: c.format,
        visible: () => visible.has(el) && el.isConnected && !ctx.reader,
        busy: () => !!ctx.reader,
        download: () => api.getComicFile(course.id, c.id, c.format),
        ranged: (c.format === 'cbz' || c.format === 'cbr') && api.getComicRange ? () => coverFromRanged(api, course, c) : null,
        extract: (bytes) => coverBlob(c.format, bytes),
      };
    };
    const ask = (el, peek) => { const j = jobOf(el); if (j) getCover(j, { peek }).then((u) => showCover(el, u)); };
    const els = [...root.querySelectorAll('.cr-cover')];
    els.forEach((el) => ask(el, true)); // o que já está guardado, sem baixar nada
    if (getCoverMode() === 'off' || !('IntersectionObserver' in window)) return;
    coverIO = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) { visible.add(e.target); if (!e.target.classList.contains('has')) setTimeout(() => visible.has(e.target) && ask(e.target, false), 400); } // 400 ms parado na tela: rolar rápido não dispara downloads
        else visible.delete(e.target);
      }
    });
    els.forEach((el) => coverIO.observe(el));
  }

  function renderList() {
    if (root.querySelector('#cr-items')) return paintItems(); // já está na tela: só atualiza a lista
    const f = ctx.filters;
    root.innerHTML = `
      <div class="cr-list-wrap">
        <div class="cr-head">
          <div class="cr-top">
            <button class="cr-btn" id="cr-back" aria-label="${esc(t('m.comics.back'))}">${ICON.back}</button>
            <div class="cr-title">${esc(course.title)}</div>
            <span class="cr-count" id="cr-count"></span>
          </div>
          <div class="cr-viewseg" role="group" aria-label="${esc(t('m.comics.groupBy'))}">
            <button data-view="series">${esc(t('m.comics.vSeries'))}</button><button data-view="editions">${esc(t('m.comics.vEditions'))}</button>
          </div>
          <div class="cr-searchbox">
            ${ICON.search}
            <input id="cr-search" type="search" enterkeyhint="search" autocomplete="off" placeholder="${esc(t('m.comics.search'))}" value="${esc(ctx.query)}">
            <button class="cr-x" id="cr-clearq" aria-label="${esc(t('m.comics.clearFilters'))}" ${ctx.query ? '' : 'hidden'}>${ICON.x}</button>
          </div>
          <div class="cr-chips" id="cr-chips"></div>
          <div class="cr-selects">
            <select id="cr-status" class="cr-select" aria-label="${esc(t('m.comics.fStatus'))}">
              <option value="" ${f.status === '' ? 'selected' : ''}>${esc(t('m.comics.fStatus'))}: ${esc(t('m.comics.fAll'))}</option>
              <option value="new" ${f.status === 'new' ? 'selected' : ''}>${esc(t('m.comics.stNew'))}</option>
              <option value="started" ${f.status === 'started' ? 'selected' : ''}>${esc(t('m.comics.stStarted'))}</option>
            </select>
            <select id="cr-sort" class="cr-select" aria-label="${esc(t('m.comics.fSort'))}">
              ${SORTS.map((x) => `<option value="${x}" ${f.sort === x ? 'selected' : ''}>${esc(t('m.comics.sort.' + x))}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="cr-list"><div class="cr-items" id="cr-items"></div></div>
      </div>`;
    root.querySelector('#cr-back').onclick = close;
    root.querySelectorAll('[data-view]').forEach((el) => { el.onclick = () => { ctx.view = el.dataset.view; ctx.openSeries = null; try { localStorage.setItem('lectern.shelfView', ctx.view); } catch {} paintItems(); }; });
    // a busca vai para o Telegram (rápida mesmo em canais com dezenas de milhares de edições)
    const q = root.querySelector('#cr-search');
    q.oninput = () => { ctx.query = q.value; root.querySelector('#cr-clearq').hidden = !q.value; clearTimeout(ctx.searchT); ctx.searchT = setTimeout(() => { loadList(true); }, 400); };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(ctx.searchT); q.blur(); loadList(); } });
    root.querySelector('#cr-clearq').onclick = () => { q.value = ''; ctx.query = ''; root.querySelector('#cr-clearq').hidden = true; clearTimeout(ctx.searchT); loadList(); q.focus(); };
    root.querySelector('#cr-status').onchange = (e) => { ctx.filters.status = e.target.value; paintItems(); };
    root.querySelector('#cr-sort').onchange = (e) => { ctx.filters.sort = e.target.value; paintItems(); };
    paintItems();
  }

  // Sem resposta do Telegram em 20 s o carregamento não fica girando para sempre: tenta de novo uma vez e, se falhar, mostra o erro com "tentar de novo".
  const withTimeout = (p, ms) => { let to; return Promise.race([p, new Promise((_, rej) => { to = setTimeout(() => rej(new Error('TIMEOUT')), ms); })]).finally(() => clearTimeout(to)); };
  const pageOf = async (offsetId) => {
    if (!api.getComicsPage) {
      const all = await api.getComics(course.id);
      return { items: all, nextOffset: 0, done: true };
    }
    const go = () => withTimeout(api.getComicsPage(course.id, { limit: 60, offsetId, search: ctx.query.trim() }), 20000);
    try { return await go(); } catch (e) { if (e.message !== 'TIMEOUT') throw e; return go(); }
  };

  async function loadList(keepFocus) {
    ctx.loading = true; ctx.error = ''; ctx.comics = []; ctx.nextOffset = 0; ctx.done = false;
    const had = keepFocus && document.activeElement && document.activeElement.id === 'cr-search';
    renderList();
    if (had) { const el = root.querySelector('#cr-search'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    const token = (ctx.listToken = (ctx.listToken || 0) + 1);
    try {
      ctx.progress = (await api.getComicProgress(course.id)) || {};
      const r = await pageOf(0);
      if (token !== ctx.listToken) return;
      ctx.comics = r.items; ctx.nextOffset = r.nextOffset; ctx.done = r.done;
    } catch (e) { if (token === ctx.listToken) ctx.error = e.message || String(e); }
    if (token !== ctx.listToken) return;
    ctx.loading = false;
    if (resume && !ctx._resumed) { ctx._resumed = true; const i = ctx.comics.findIndex((x) => String(x.id) === String(resume.id)); if (i >= 0) { renderList(); startReader(i); return; } }
    const focused = document.activeElement && document.activeElement.id === 'cr-search';
    renderList();
    if (focused) { const el = root.querySelector('#cr-search'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }

  async function loadMore() {
    if (ctx.loadingMore || ctx.done) return;
    ctx.loadingMore = true; renderList();
    try {
      const r = await pageOf(ctx.nextOffset);
      ctx.comics = ctx.comics.concat(r.items); ctx.nextOffset = r.nextOffset; ctx.done = r.done;
    } catch (e) { ctx.error = e.message || String(e); }
    ctx.loadingMore = false; renderList();
  }

  function stopReader() {
    if (!ctx.reader) return;
    clearTimeout(ctx.reader.saveT);
    flushProgress();
    try { ctx.reader.src && ctx.reader.src.destroy && ctx.reader.src.destroy(); } catch {}
    ctx.reader = null;
  }

  function flushProgress() {
    const r = ctx.reader;
    if (!r || !r.src) return;
    const c = ctx.comics[r.idx];
    const pos = r.pos > 0 ? r.pos : 0;
    ctx.progress[String(c.id)] = { page: r.cur, ...(pos ? { pos } : {}), at: Date.now() };
    api.setComicPage(course.id, c.id, r.cur, pos, nice(c)).catch(() => {});
  }

  // PDF de livro abre com as cores invertidas no tema escuro (texto claro em fundo escuro); quadrinho abre com as cores dele.
  async function startReader(idx) {
    const c = ctx.comics[idx];
    const saved = ctx.progress[String(c.id)];
    ctx.reader = { idx, cur: Math.max(0, Math.floor(Number(saved && saved.page)) || 0), restorePos: saved && saved.pos > 0 ? saved.pos : null, pos: saved && saved.pos > 0 ? saved.pos : 0, src: null, ui: true, fit: 'width', zoom: 1, z: { s: 1, x: 0, y: 0 }, invert: c.format === 'pdf' && prefs.theme === 'dark' && course.reading === 'book', loading: true };
    renderReader();
    try {
      const src = await openIssue(api, course, c, (rec, tot) => { const pct = tot ? Math.floor((rec / tot) * 100) : 0; ctx.reader.pct = pct; const el = document.getElementById('cr-pct'); if (el) el.textContent = pct ? ' ' + pct + '%' : ''; });
      if (!ctx.reader || ctx.reader.idx !== idx) { src.destroy && src.destroy(); return; }
      ctx.reader.src = src;
      if (src.text) src.onLink = (n) => goPage(n);
      ctx.reader.loading = false;
      if (ctx.reader.cur >= src.count) ctx.reader.cur = Math.max(0, src.count - 1);
      renderReader();
    } catch (e) {
      if (!ctx.reader) return;
      ctx.reader.loading = false;
      ctx.reader.error = e.message === 'NO_PAGES' ? t('m.comics.noPages') : (e.message || String(e));
      renderReader();
    }
  }

  function goPage(n) {
    const r = ctx.reader;
    if (!r || !r.src) return;
    const next = Math.max(0, Math.min(r.src.count - 1, n));
    if (next === r.cur) return;
    r.cur = next;
    r.pos = 0; r.restorePos = null;
    clearTimeout(r.saveT);
    r.saveT = setTimeout(flushProgress, 600);
    drawPage();
  }

  // texto do contador: "12 / 300" nas páginas; "Capítulo — 3 / 20" nos livros
  const countText = (n) => {
    const r = ctx.reader, total = r.src.count;
    if (r.src.text) return `${r.src.titles[n] || t('m.reader.chapter', { n: n + 1 })} · ${n + 1}/${total}`;
    return `${n + 1} / ${total}`;
  };

  async function drawPage() {
    const r = ctx.reader;
    if (!r || !r.src) return;
    const stage = root.querySelector('#cr-stage');
    const mine = ++r.token || (r.token = 1);
    r.ready = false;
    root.querySelector('#cr-count').textContent = countText(r.cur);
    const slider = root.querySelector('#cr-slider');
    if (slider) slider.value = String(r.cur);
    if (r.z) { r.z.s = 1; r.z.x = 0; r.z.y = 0; applyZ(); }
    stage.scrollTop = 0;
    stage.classList.add('is-busy');
    try {
      await r.src.render(r.cur, root.querySelector('#cr-page'), { zoom: r.zoom });
    } catch (e) {
      if (r.token === mine) root.querySelector('#cr-page').innerHTML = `<div class="cr-empty">${esc(t('m.comics.pageErr'))}</div>`;
    }
    if (r.token === mine) {
      stage.classList.remove('is-busy');
      const max = Math.max(0, stage.scrollHeight - stage.clientHeight);
      stage.scrollTop = r.toBottom ? max : r.restorePos != null ? r.restorePos * max : 0;
      r.toBottom = false; r.restorePos = null;
      r.ready = true; // só a partir daqui a rolagem conta como "onde parei"
    }
  }

  // livro: toque nas laterais rola uma tela; no fim/início passa para o capítulo seguinte/anterior
  function pageScroll(dir) {
    const r = ctx.reader, stage = root.querySelector('#cr-stage');
    const max = stage.scrollHeight - stage.clientHeight;
    if (dir > 0 && stage.scrollTop >= max - 4) goPage(r.cur + 1);
    else if (dir < 0 && stage.scrollTop <= 4) { r.toBottom = true; goPage(r.cur - 1); }
    else stage.scrollBy({ top: dir * stage.clientHeight * 0.88, behavior: 'smooth' });
  }

  // ---- zoom de página (imagens): pinça, toque duplo e arrastar; o PDF tem o próprio botão de zoom ----
  const ZMAX = 4;
  function applyZ() {
    const r = ctx.reader, page = root.querySelector('#cr-page'), rd = root.querySelector('.cr-reader');
    if (!r || !page || !r.z) return;
    page.style.transformOrigin = '0 0';
    page.style.transform = r.z.s > 1 ? `translate(${r.z.x}px, ${r.z.y}px) scale(${r.z.s})` : '';
    if (rd) rd.classList.toggle('pz', r.z.s > 1);
  }
  // a base do conteúdo (sem a transformação) e os limites para não arrastar além das bordas
  function clampZ() {
    const r = ctx.reader, stage = root.querySelector('#cr-stage'), page = root.querySelector('#cr-page');
    const z = r.z, sr = stage.getBoundingClientRect(), pr = page.getBoundingClientRect();
    const baseL = pr.left - z.x - sr.left, baseT = pr.top - z.y - sr.top;
    const W = page.offsetWidth * z.s, H = page.offsetHeight * z.s;
    const lim = (base, size, view, v) => { const lo = view - size - base, hi = -base; return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)); };
    z.x = lim(baseL, W, stage.clientWidth, z.x);
    z.y = lim(baseT, H, stage.clientHeight, z.y);
  }
  // muda a escala mantendo o ponto (cx, cy) da tela parado
  function zoomAt(cx, cy, s2) {
    const r = ctx.reader, stage = root.querySelector('#cr-stage'), page = root.querySelector('#cr-page');
    const z = r.z, sr = stage.getBoundingClientRect(), pr = page.getBoundingClientRect();
    const px = (cx - pr.left) / z.s, py = (cy - pr.top) / z.s; // ponto no conteúdo
    const baseL = pr.left - z.x, baseT = pr.top - z.y;
    z.s = Math.max(1, Math.min(ZMAX, s2));
    z.x = cx - px * z.s - baseL; z.y = cy - py * z.s - baseT;
    if (z.s <= 1.02) { z.s = 1; z.x = 0; z.y = 0; } else clampZ();
    applyZ();
  }

  function applyReaderLook() {
    const r = ctx.reader, el = root.querySelector('.cr-reader');
    if (!r || !el) return;
    el.style.setProperty('--bk-size', prefs.size + 'px');
    el.classList.remove('theme-dark', 'theme-sepia', 'theme-light', 'font-serif', 'font-sans');
    el.classList.add('theme-' + prefs.theme, 'font-' + prefs.font);
    el.classList.toggle('is-zoom', r.zoom > 1);
    el.classList.toggle('invert', !!r.invert);
  }

  function renderReader() {
    const r = ctx.reader;
    const c = ctx.comics[r.idx];
    const hasSrc = !!r.src;
    root.innerHTML = `
      <div class="cr-reader ${r.fit === 'height' ? 'fit-height' : 'fit-width'} ${r.ui ? 'show-ui' : ''} ${hasSrc && r.src.text ? 'is-text' : ''}">
        <div id="cr-stage" class="cr-stage"><div id="cr-page" class="cr-page"></div></div>
        ${r.loading ? `<div class="cr-loading"><span class="m-spinner"></span><div>${esc(t('m.comics.opening'))}<span id="cr-pct">${r.pct ? ' ' + r.pct + '%' : ''}</span></div></div>` : ''}
        ${r.error ? `<div class="cr-loading">${esc(t('m.comics.err'))}<br><span class="m-muted">${esc(r.error)}</span></div>` : ''}
        <div class="cr-top cr-ui">
          <button class="cr-btn" id="cr-close" aria-label="${esc(t('m.comics.back'))}">${ICON.back}</button>
          <div class="cr-title">${esc(c.title || c.fileName)}</div>
          ${hasSrc && r.src.text ? `<button class="cr-btn" id="cr-aa" aria-label="${esc(t('m.reader.look'))}">${ICON.aa}</button>` : ''}
          ${hasSrc && r.src.pdf ? `<button class="cr-btn" id="cr-invert" aria-label="${esc(t('m.reader.invert'))}">${ICON.invert}</button><button class="cr-btn" id="cr-zoom" aria-label="${esc(t('m.reader.zoom'))}">${ICON.zoom}</button>` : ''}
          ${hasSrc && !r.src.text && !r.src.pdf ? `<button class="cr-btn" id="cr-zoomi" aria-label="${esc(t('m.reader.zoom'))}">${ICON.zoom}</button>` : ''}
          ${hasSrc && !r.src.text ? `<button class="cr-btn" id="cr-fit" aria-label="${esc(t('m.comics.fit'))}">${ICON.fit}</button>` : ''}
        </div>
        ${hasSrc && r.src.text ? `<div id="cr-panel" class="cr-panel cr-ui">
          <div class="cr-prow"><span>${esc(t('m.reader.size'))}</span><div class="cr-seg"><button data-size="-1">A−</button><b id="cr-size-v">${prefs.size}</b><button data-size="1">A+</button></div></div>
          <div class="cr-prow"><span>${esc(t('m.reader.theme'))}</span><div class="cr-seg">${['dark', 'sepia', 'light'].map((k) => `<button data-theme="${k}" class="${prefs.theme === k ? 'on' : ''}">${esc(t('m.reader.' + k))}</button>`).join('')}</div></div>
          <div class="cr-prow"><span>${esc(t('m.reader.font'))}</span><div class="cr-seg">${['serif', 'sans'].map((k) => `<button data-font="${k}" class="${prefs.font === k ? 'on' : ''}">${esc(t('m.reader.' + k))}</button>`).join('')}</div></div>
        </div>` : ''}
        ${hasSrc ? `<div class="cr-bottom cr-ui">
          <span id="cr-count" class="cr-count">${esc(countText(r.cur))}</span>
          <input id="cr-slider" class="m-seek" type="range" min="0" max="${r.src.count - 1}" value="${r.cur}">
        </div>` : ''}
      </div>`;
    root.querySelector('#cr-close').onclick = () => { if (resume) { close(); return; } stopReader(); loadListFast(); }; // veio do Início: volta para lá
    if (!hasSrc) return;
    applyReaderLook();
    const fitBtn = root.querySelector('#cr-fit');
    if (fitBtn) fitBtn.onclick = (e) => {
      e.stopPropagation();
      r.fit = r.fit === 'width' ? 'height' : 'width';
      root.querySelector('.cr-reader').classList.toggle('fit-height', r.fit === 'height');
      root.querySelector('.cr-reader').classList.toggle('fit-width', r.fit === 'width');
    };
    const zoomBtn = root.querySelector('#cr-zoom');
    if (zoomBtn) zoomBtn.onclick = (e) => { e.stopPropagation(); r.zoom = ZOOMS[(ZOOMS.indexOf(r.zoom) + 1) % ZOOMS.length]; r.restorePos = r.pos; applyReaderLook(); drawPage(); };
    const zoomI = root.querySelector('#cr-zoomi');
    if (zoomI) zoomI.onclick = (e) => { e.stopPropagation(); const st = root.querySelector('#cr-stage'); const b = st.getBoundingClientRect(); zoomAt(b.left + b.width / 2, b.top + b.height / 2, r.z.s < 1.5 ? 2 : r.z.s < 2.5 ? 3 : 1); };
    const invBtn = root.querySelector('#cr-invert');
    if (invBtn) invBtn.onclick = (e) => { e.stopPropagation(); r.invert = !r.invert; applyReaderLook(); };
    const aaBtn = root.querySelector('#cr-aa');
    if (aaBtn) {
      const panel = root.querySelector('#cr-panel');
      aaBtn.onclick = (e) => { e.stopPropagation(); panel.classList.toggle('open'); };
      panel.onclick = (e) => {
        e.stopPropagation();
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.size) prefs.size = Math.max(14, Math.min(32, prefs.size + Number(b.dataset.size)));
        if (b.dataset.theme) prefs.theme = b.dataset.theme;
        if (b.dataset.font) prefs.font = b.dataset.font;
        savePrefs();
        root.querySelector('#cr-size-v').textContent = prefs.size;
        panel.querySelectorAll('[data-theme]').forEach((x) => x.classList.toggle('on', x.dataset.theme === prefs.theme));
        panel.querySelectorAll('[data-font]').forEach((x) => x.classList.toggle('on', x.dataset.font === prefs.font));
        applyReaderLook();
      };
    }
    const slider = root.querySelector('#cr-slider');
    slider.onclick = (e) => e.stopPropagation();
    slider.oninput = () => { root.querySelector('#cr-count').textContent = countText(Number(slider.value)); };
    slider.onchange = () => goPage(Number(slider.value));

    // toque: terço esquerdo volta, terço direito avança, centro mostra/esconde os controles; arrastar de lado troca de página
    const stage = root.querySelector('#cr-stage');
    let sx = 0, sy = 0, st = 0, moved = false, lastTap = 0, lastTapX = 0, tapT = null;
    let pinch = null, pan = null;
    const canZoom = !r.src.text && !r.src.pdf;
    const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const toggleUi = () => { r.ui = !r.ui; root.querySelector('.cr-reader').classList.toggle('show-ui', r.ui); };
    stage.addEventListener('touchstart', (e) => {
      const p = e.touches[0]; sx = p.clientX; sy = p.clientY; st = Date.now(); moved = e.touches.length > 1;
      if (canZoom && e.touches.length === 2) { pinch = { d: dist(e.touches[0], e.touches[1]), s: r.z.s }; pan = null; }
      else if (canZoom && r.z.s > 1) pan = { x: p.clientX, y: p.clientY, tx: r.z.x, ty: r.z.y };
    }, { passive: true });
    stage.addEventListener('touchmove', (e) => {
      if (e.touches.length > 1) moved = true;
      if (!canZoom) return;
      if (pinch && e.touches.length === 2) {
        const a = e.touches[0], b = e.touches[1];
        zoomAt((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2, pinch.s * dist(a, b) / pinch.d);
      } else if (pan && r.z.s > 1 && e.touches.length === 1) {
        const p = e.touches[0];
        if (Math.abs(p.clientX - pan.x) > 4 || Math.abs(p.clientY - pan.y) > 4) moved = true;
        r.z.x = pan.tx + p.clientX - pan.x; r.z.y = pan.ty + p.clientY - pan.y;
        clampZ(); applyZ();
        e.preventDefault();
      }
    }, { passive: false });
    stage.addEventListener('touchend', (e) => {
      if (e.touches.length < 2) pinch = null;
      if (e.touches.length === 1 && canZoom && r.z.s > 1) { const p = e.touches[0]; pan = { x: p.clientX, y: p.clientY, tx: r.z.x, ty: r.z.y }; }
      if (e.touches.length === 0) pan = null;
      if (moved || !e.changedTouches.length) return;
      const p = e.changedTouches[0];
      const dx = p.clientX - sx, dy = p.clientY - sy;
      if (!r.src.text && r.zoom <= 1 && r.z.s <= 1 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) { goPage(r.cur + (dx < 0 ? 1 : -1)); return; }
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12 && Date.now() - st < 350) {
        const w = stage.clientWidth;
        root.querySelector('#cr-panel')?.classList.remove('open');
        const go = (d) => (r.src.text ? pageScroll(d) : goPage(r.cur + d));
        const side = p.clientX < w * 0.28 ? -1 : p.clientX > w * 0.72 ? 1 : 0;
        if (canZoom && (!side || r.z.s > 1)) {
          // toque duplo (no centro, ou com zoom ligado): liga/desliga o zoom no ponto tocado
          const now = Date.now();
          if (tapT && now - lastTap < 300 && Math.abs(p.clientX - lastTapX) < 40) { clearTimeout(tapT); tapT = null; lastTap = 0; zoomAt(p.clientX, p.clientY, r.z.s > 1 ? 1 : 2.5); return; }
          lastTap = now; lastTapX = p.clientX;
          clearTimeout(tapT);
          tapT = setTimeout(() => { tapT = null; if (!side) toggleUi(); }, 280);
          return;
        }
        if (side) go(side); else toggleUi();
      }
    }, { passive: true });
    stage.addEventListener('click', (e) => { // mouse / emulação (sem touch)
      if (e.pointerType === 'touch' || 'ontouchstart' in window) return;
      const w = stage.clientWidth;
      root.querySelector('#cr-panel')?.classList.remove('open');
      const go = (d) => (r.src.text ? pageScroll(d) : goPage(r.cur + d));
      if (e.clientX < w * 0.28) go(-1);
      else if (e.clientX > w * 0.72) go(1);
      else { r.ui = !r.ui; root.querySelector('.cr-reader').classList.toggle('show-ui', r.ui); }
    });
    // onde parei dentro da página/capítulo (fração da rolagem), salvo com um pequeno atraso
    stage.addEventListener('scroll', () => {
      if (!r.ready) return;
      const max = stage.scrollHeight - stage.clientHeight;
      r.pos = max > 0 ? stage.scrollTop / max : 0;
      clearTimeout(r.saveT);
      r.saveT = setTimeout(flushProgress, 900);
    }, { passive: true });
    drawPage();
  }

  function loadListFast() { renderList(); }

  loadList();
  return { close };
}
