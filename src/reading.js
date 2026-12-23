// Quadrinhos e livros no computador: abre a edição, guarda o arquivo já baixado (reabrir não baixa de novo e funciona sem
// internet) e guarda as capas em miniatura. Fica tudo em <dados do app>/reading; nada disso sincroniza com a conta.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');
const { parseCentralDirectory, localDataStart } = require('../core/zip-index');
const { cbrToCbz } = require('../core/comics-archive');
const { messageToComic, naturalCompare } = require('../core/lessons');

const inflateRaw = promisify(zlib.inflateRaw);
const FORMATS = ['cbz', 'cbr', 'pdf', 'epub'];
const IMG_RE = /\.(jpe?g|png|gif|webp)$/i;
const MB = 1024 * 1024;
const PAGE_MAX = 80 * MB; // uma página descompactada maior que isso não é uma página
const COVER_MAX = 400 * 1024;
const COVERS = 3000;
const COVER_FILE_MAX = 60 * MB; // não baixa arquivo maior que isso só para ter capa
const COVER_BUDGET = 400 * MB; // teto baixado só por causa de capas desde que o app abriu

const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 24);
const isZip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;
const isDrive = (cid) => String(cid).startsWith('gd:');

class ReadingService {
  constructor({ tg, drive, dir, send, limit = 1024 * MB }) {
    this.tg = tg; this.drive = drive; this.dir = dir; this.send = send || (() => {}); this.limit = limit;
    this.files = path.join(dir, 'files'); this.covers = path.join(dir, 'covers'); this.indexFile = path.join(dir, 'index.json');
    this.spent = 0;
    this._open = new Map(); // leitura por trechos: chave -> { entries, range }
    this._busy = new Map(); // downloads em andamento (o leitor e a capa pedindo o mesmo arquivo dividem um só)
    try { this.idx = JSON.parse(fs.readFileSync(this.indexFile, 'utf8')) || {}; } catch { this.idx = {}; }
  }

  _key(cid, id) { return `${cid}:${id}`; }
  _file(key) { return path.join(this.files, hash(key)); }
  _saveIdx() {
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.indexFile + '.tmp', JSON.stringify(this.idx)); fs.renameSync(this.indexFile + '.tmp', this.indexFile); } catch { /* só um cache */ }
  }

  // ---------- arquivos já baixados
  async _cached(key) {
    const e = this.idx[key];
    if (!e) return null;
    try {
      const buf = await fs.promises.readFile(this._file(key));
      if (buf.length !== e.size) throw new Error('tamanho');
      e.at = Date.now(); this._saveIdx();
      return buf;
    } catch { delete this.idx[key]; this._saveIdx(); return null; }
  }
  async _put(key, buf, item, course) {
    if (buf.length > this.limit / 2) return;
    try {
      await fs.promises.mkdir(this.files, { recursive: true });
      await fs.promises.writeFile(this._file(key), buf);
      this.idx[key] = { size: buf.length, at: Date.now(), course: String(course || '').slice(0, 160), item: { id: item.id, title: item.title, fileName: item.fileName, format: item.format, size: item.size, date: item.date } };
      let total = this.used();
      for (const k of Object.keys(this.idx).sort((a, b) => this.idx[a].at - this.idx[b].at)) {
        if (total <= this.limit) break;
        if (k === key) continue;
        total -= this.idx[k].size;
        delete this.idx[k];
        fs.promises.unlink(this._file(k)).catch(() => {});
      }
      this._saveIdx();
    } catch { /* sem espaço: lê mesmo assim, só não guarda */ }
  }
  used() { return Object.values(this.idx).reduce((n, e) => n + (e.size || 0), 0); }
  space() { let covers = 0; try { covers = fs.readdirSync(this.covers).length; } catch {} return { used: this.used(), items: Object.keys(this.idx).length, covers }; }
  async clear() {
    this.idx = {}; this._saveIdx();
    for (const d of [this.files, this.covers]) await fs.promises.rm(d, { recursive: true, force: true }).catch(() => {});
    return this.space();
  }

  // Edições que abrem sem internet: por canal, e os canais que têm alguma.
  offlineItems(cid) {
    return Object.entries(this.idx).filter(([k]) => k.slice(0, k.lastIndexOf(':')) === String(cid)).map(([, e]) => ({ ...e.item, courseId: String(cid) })).sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0));
  }
  offlineCourses(store) {
    const by = new Map();
    for (const [k, e] of Object.entries(this.idx)) {
      const cid = k.slice(0, k.lastIndexOf(':'));
      if (isDrive(cid) || ((store.data.hidden || {})[cid] || {}).on) continue;
      if (!by.has(cid)) by.set(cid, { title: e.course || '', n: 0 });
      by.get(cid).n++;
    }
    return [...by].map(([id, g]) => ({ id, title: g.title || id, kind: 'comic', ...(((store.data.kinds || {})[id] || {}).kind === 'book' ? { reading: 'book' } : {}), index: false, library: false, hidden: false, offline: true, saved: g.n, count: null, meta: {}, username: '', isGroup: false, participants: 0 }));
  }

  // Dados de uma edição só pelo número da mensagem (para "Continuar lendo", que guarda apenas o título e a página).
  async item(cid, id) {
    const e = this.idx[this._key(cid, id)];
    if (e) return { ...e.item, courseId: String(cid) };
    if (isDrive(cid)) return (await this.drive.getComics(String(cid))).find((x) => String(x.id) === String(id)) || null;
    if (!this.tg.loggedIn) return null;
    const m = await this.tg.getMessage(String(cid), Number(id));
    return messageToComic(m, String(cid));
  }

  // ---------- abrir
  async _download(cid, item, course, quiet) {
    const key = this._key(cid, item.id);
    const hit = await this._cached(key);
    if (hit) return hit;
    if (!isDrive(cid) && !this.tg.loggedIn) throw new Error('OFFLINE');
    if (this._busy.has(key)) return this._busy.get(key);
    let last = 0;
    const onPct = (got, total) => { const now = Date.now(); if (!total || now - last < 200) return; last = now; this.send({ type: 'comic-progress', courseId: String(cid), id: item.id, pct: Math.min(99, Math.floor((Number(got) / Number(total)) * 100)) }); };
    const p = (async () => {
      // "raw": o arquivo como veio. Muitos ".cbr" são ZIP com outro nome; só o RAR de verdade é convertido.
      let buf = isDrive(cid) ? await this.drive.getComicFile(String(cid), String(item.id), 'raw') : await this.tg.getComicFile(String(cid), Number(item.id), 'raw', quiet ? undefined : onPct);
      buf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
      if (!isZip(buf) && (item.format === 'cbr' || (item.format === 'cbz' && buf.subarray(0, 4).toString('latin1') === 'Rar!'))) buf = await cbrToCbz(buf);
      await this._put(key, buf, item, course);
      return buf;
    })().finally(() => this._busy.delete(key));
    this._busy.set(key, p);
    return p;
  }

  // CBZ por trechos: lê só o índice do ZIP (no fim do arquivo) e cada página quando for aberta. null = não dá, baixe inteiro.
  async _ranged(cid, item) {
    const key = this._key(cid, item.id), size = Number(item.size) || 0;
    if (this._open.has(key)) return this._open.get(key);
    if (isDrive(cid) || !this.tg.getComicRange || !this.tg.loggedIn || size < 2 * MB || !['cbz', 'cbr'].includes(item.format)) return null;
    try {
      const range = (off, len) => this.tg.getComicRange(String(cid), Number(item.id), off, len);
      let want = 256 * 1024, entries = null;
      for (let i = 0; i < 5 && !entries; i++) {
        want = Math.min(size, want);
        const tail = await range(size - want, want);
        if (tail.length !== want) return null;
        const r = parseCentralDirectory(tail, size);
        if (r.entries) entries = r.entries;
        else if (want >= size || r.need > 32 * MB) return null;
        else want = Math.max(r.need + 4096, want * 2);
      }
      if (!entries) return null;
      const list = entries.filter((e) => !e.dir && IMG_RE.test(e.name) && !/__MACOSX|(^|\/)\./.test(e.name) && (e.method === 0 || e.method === 8) && e.size <= PAGE_MAX)
        .sort((a, b) => naturalCompare(a.name, b.name));
      if (!list.length) return null;
      const h = { list, range };
      await this._page(h, 0); // a 1ª página precisa abrir; senão, baixa o arquivo inteiro
      this._open.set(key, h);
      if (this._open.size > 6) this._open.delete(this._open.keys().next().value);
      return h;
    } catch { return null; }
  }
  async _page(h, i) {
    const e = h.list[i];
    if (!e) throw new Error('NO_PAGE');
    let buf = await h.range(e.offset, 30 + e.nameLen + e.extraLen + e.comp + 512);
    const ds = localDataStart(buf);
    if (buf.length < ds + e.comp) buf = await h.range(e.offset, ds + e.comp);
    const data = buf.subarray(ds, ds + e.comp);
    return { name: e.name, bytes: e.method === 0 ? data : await inflateRaw(data, { maxOutputLength: PAGE_MAX }) };
  }

  // Devolve { mode: 'pages', names } (páginas sob demanda) ou { mode: 'file', format, bytes }.
  async open(cid, item, course) {
    if (!item || !FORMATS.includes(item.format)) throw new Error('BAD_FORMAT');
    const key = this._key(cid, item.id);
    if (!this.idx[key]) {
      const h = await this._ranged(cid, item);
      if (h) return { mode: 'pages', names: h.list.map((e) => e.name) };
    }
    const bytes = await this._download(cid, item, course);
    return { mode: 'file', format: item.format === 'cbr' ? 'cbz' : item.format, bytes };
  }
  async page(cid, id, i) {
    const h = this._open.get(this._key(cid, id));
    if (!h) throw new Error('NOT_OPEN');
    return this._page(h, Number(i) || 0);
  }

  // ---------- capas (a janela desenha a miniatura; aqui ficam os bytes)
  _cover(key) { return path.join(this.covers, hash(key) + '.jpg'); }
  async cover(cid, id) {
    try { return 'data:image/jpeg;base64,' + (await fs.promises.readFile(this._cover(this._key(cid, id)))).toString('base64'); } catch { return null; }
  }
  async setCover(cid, id, bytes) {
    const b = Buffer.from(bytes);
    if (b.length > COVER_MAX || b[0] !== 0xff || b[1] !== 0xd8) throw new Error('BAD_COVER');
    await fs.promises.mkdir(this.covers, { recursive: true });
    await fs.promises.writeFile(this._cover(this._key(cid, id)), b);
    if (++this._n % 50 === 1) this._pruneCovers();
    return true;
  }
  _n = 0;
  async _pruneCovers() {
    try {
      const names = await fs.promises.readdir(this.covers);
      if (names.length <= COVERS) return;
      const st = await Promise.all(names.map(async (n) => ({ n, t: (await fs.promises.stat(path.join(this.covers, n))).mtimeMs })));
      for (const x of st.sort((a, b) => a.t - b.t).slice(0, names.length - COVERS)) await fs.promises.unlink(path.join(this.covers, x.n));
    } catch {}
  }
  // De onde tirar a capa: arquivo já guardado, 1ª página por trechos ou o arquivo inteiro se couber no limite. null = sem capa.
  async coverSource(cid, item, course) {
    if (!item || !FORMATS.includes(item.format)) return null;
    const key = this._key(cid, item.id);
    const asFile = (bytes) => ({ mode: 'file', format: item.format === 'cbr' ? 'cbz' : item.format, bytes });
    if (this.idx[key]) { const b = await this._cached(key); if (b) return asFile(b); }
    const h = await this._ranged(cid, item);
    if (h) { const p = await this._page(h, 0); return { mode: 'page', name: p.name, bytes: p.bytes }; }
    const size = Number(item.size) || 0;
    if (!size || size > COVER_FILE_MAX || this.spent + size > COVER_BUDGET) return null;
    this.spent += size;
    return asFile(await this._download(cid, item, course, true));
  }
}

module.exports = { ReadingService };
