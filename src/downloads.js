const fs = require('fs');
const path = require('path');
const { REQ } = require('../core/telegram');
const { safeFileName } = require('../renderer/media-logic');

const SPARE = 200 * 1024 * 1024; // espaço livre que sempre sobra no disco
const EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'video/quicktime': 'mov', 'video/x-msvideo': 'avi', 'video/mp2t': 'ts', 'video/mpeg': 'mpg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac' };

const keyOf = (cid, id) => `${cid}:${id}`;

// Mensagem curta e estável para erros de disco; o renderer traduz (DL_SPACE, DL_PERM, DL_DISK) ou mostra o texto.
function diskError(e) {
  const c = e && e.code;
  if (c === 'ENOSPC' || (e && e.message === 'DL_SPACE')) return 'DL_SPACE';
  if (c === 'EACCES' || c === 'EPERM' || c === 'EROFS') return 'DL_PERM';
  if (c === 'ENOENT' || c === 'EBUSY' || c === 'EIO' || c === 'EMFILE') return 'DL_DISK';
  return String((e && (e.errorMessage || e.message)) || e).slice(0, 140);
}

// Vídeos e áudios guardados no computador para ver sem internet. Um item por vez, pedaço a pedaço (retoma de onde parou),
// gravados numa pasta do usuário (Vídeos/Lectern). O índice fica em downloads.json (só nesta máquina; não sincroniza).
class Downloads {
  // tg/drive: serviços de mídia; dir: pasta dos arquivos; indexFile: onde fica o índice; send(ev): avisa a janela.
  constructor({ tg, drive, dir, indexFile, send }) {
    this.tg = tg; this.drive = drive; this.dir = dir; this.indexFile = indexFile; this.send = send || (() => {});
    this.idx = {};
    this.running = null;
    this._cancel = new Set();
    this._lastEv = 0;
    try { this.idx = JSON.parse(fs.readFileSync(indexFile, 'utf8')) || {}; } catch { this.idx = {}; }
    this._reconcile();
  }

  // Confere o índice com a pasta: arquivo apagado por fora sai da lista; o que estava baixando volta para a fila.
  _reconcile() {
    for (const [k, e] of Object.entries(this.idx)) {
      if (e.st === 'done') { try { if (!fs.statSync(path.join(this.dir, e.file)).isFile()) throw 0; } catch { delete this.idx[k]; } }
      else { e.st = 'paused'; try { e.got = fs.statSync(path.join(this.dir, e.file + '.part')).size; } catch { e.got = 0; } }
    }
    this._save();
  }

  _save() {
    try { fs.mkdirSync(path.dirname(this.indexFile), { recursive: true }); fs.writeFileSync(this.indexFile + '.tmp', JSON.stringify(this.idx)); fs.renameSync(this.indexFile + '.tmp', this.indexFile); } catch { /* índice é recriável */ }
  }
  _emit(k, force) {
    const now = Date.now();
    if (!force && now - this._lastEv < 250) return;
    this._lastEv = now;
    this.send({ type: 'dl-update', key: k, entry: this.idx[k] || null });
  }

  list() { return Object.entries(this.idx).map(([key, e]) => ({ key, ...e })); }
  get(cid, id) { return this.idx[keyOf(cid, id)] || null; }

  // Arquivo completo no disco ({ file, size, mime }) ou null.
  local(cid, id) {
    const e = this.idx[keyOf(cid, id)];
    if (!e || e.st !== 'done') return null;
    const file = path.join(this.dir, e.file);
    try { const st = fs.statSync(file); if (st.isFile()) return { file, size: st.size, mime: e.mime }; } catch { /* sumiu */ }
    delete this.idx[keyOf(cid, id)]; this._save(); this._emit(keyOf(cid, id), true);
    return null;
  }

  // Espaço livre e usado pelo Lectern na pasta.
  async space() {
    let free = null, total = null;
    try { fs.mkdirSync(this.dir, { recursive: true }); const s = await fs.promises.statfs(this.dir); free = Number(s.bavail) * Number(s.bsize); total = Number(s.blocks) * Number(s.bsize); } catch { /* sem statfs */ }
    const used = this.list().reduce((n, e) => n + (e.st === 'done' ? e.size || 0 : e.got || 0), 0);
    return { free, total, used, dir: this.dir };
  }

  // items: [{ cid, id, kind, title, course, size }]
  add(items) {
    for (const it of items) {
      const k = keyOf(it.cid, it.id);
      const cur = this.idx[k];
      if (cur && (cur.st === 'done' || cur.st === 'run')) continue;
      this.idx[k] = { ...(cur || {}), cid: String(it.cid), id: it.id, kind: it.kind || 'video', title: String(it.title || ''), course: String(it.course || ''), size: Number(it.size) || (cur && cur.size) || 0, got: (cur && cur.got) || 0, st: 'queued', at: Date.now(), err: '' };
      this._cancel.delete(k);
      this._emit(k, true);
    }
    this._save();
    this._pump();
    return this.list();
  }

  // Cancela o que está baixando ou apaga o arquivo já baixado.
  async remove(key) {
    const e = this.idx[key];
    if (!e) return this.list();
    if (this.running === key) this._cancel.add(key);
    delete this.idx[key];
    if (e.file) for (const f of [e.file, e.file + '.part']) { try { fs.unlinkSync(path.join(this.dir, f)); } catch { /* já não existe */ } }
    this._save(); this._emit(key, true);
    return this.list();
  }
  async removeAll() { for (const k of Object.keys(this.idx)) await this.remove(k); return this.list(); }
  retry(key) { const e = this.idx[key]; if (e && (e.st === 'err' || e.st === 'paused')) { e.st = 'queued'; e.err = ''; this._save(); this._emit(key, true); this._pump(); } return this.list(); }
  // can(e): se dá para baixar agora (sem o Telegram conectado, o que é dele continua pausado em vez de falhar).
  resume(can = () => true) { for (const [k, e] of Object.entries(this.idx)) if (e.st === 'paused' && can(e)) { e.st = 'queued'; this._emit(k, true); } this._save(); this._pump(); }

  async _pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      for (;;) {
        const next = Object.entries(this.idx).filter(([, e]) => e.st === 'queued').sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        await this._runOne(next[0], next[1]);
      }
    } finally { this.pumping = false; this.running = null; }
  }

  async _runOne(k, e) {
    this.running = k; e.st = 'run'; e.err = ''; this._emit(k, true);
    const isDrive = String(e.cid).startsWith('gd:');
    let fh = null;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const src = isDrive ? this.drive : this.tg;
      const cid = e.cid, id = isDrive ? String(e.id) : Number(e.id);
      if (!e.mime || !e.size) { const info = await src.getMediaInfo(cid, id); e.mime = info.mime; e.size = info.size; }
      if (!e.file) {
        const ext = EXT[e.mime] || (String(e.mime).startsWith('audio/') ? 'mp3' : 'mp4');
        // O id entra no nome do arquivo: só letras, números, _ e - (nunca um caminho).
        e.file = `${safeFileName(e.title || 'video')} [${safeFileName(e.cid, 20).replace(/\s/g, '_')}-${String(e.id).replace(/[^0-9A-Za-z_-]/g, '_').slice(0, 80)}].${ext}`;
      }
      const part = path.join(this.dir, e.file + '.part');
      // Espaço: o que falta baixar mais uma folga.
      let have = 0; try { have = fs.statSync(part).size; } catch { have = 0; }
      try { const s = await fs.promises.statfs(this.dir); if (Number(s.bavail) * Number(s.bsize) < Math.max(0, e.size - have) + SPARE) throw new Error('DL_SPACE'); } catch (x) { if (x.message === 'DL_SPACE') throw x; }
      if (isDrive) {
        // Drive: baixa de uma vez (sem retomar) para o arquivo parcial.
        await this.drive.downloadTo(cid, id, part);
        if (this._cancel.has(k) || !this.idx[k]) { this._cancel.delete(k); try { fs.unlinkSync(part); } catch {} return; }
      } else {
        const from = Math.floor(have / REQ);
        e.got = from * REQ;
        fh = await fs.promises.open(part, from ? 'r+' : 'w');
        if (from) await fh.truncate(from * REQ); // recomeça no último pedaço inteiro
        for await (const c of this.tg.downloadChunks(cid, id, from)) {
          if (this._cancel.has(k) || !this.idx[k]) { this._cancel.delete(k); await fh.close(); fh = null; try { fs.unlinkSync(part); } catch {} return; }
          await fh.write(c.buf, 0, c.buf.length, c.i * c.chunk);
          e.size = c.size; e.got = c.i * c.chunk + c.buf.length;
          this._emit(k);
        }
        await fh.close(); fh = null;
      }
      if (!this.idx[k]) { try { fs.unlinkSync(part); } catch {} return; }
      const sz = fs.statSync(part).size;
      if (e.size && sz < e.size) throw new Error('DL_INCOMPLETE');
      fs.renameSync(part, path.join(this.dir, e.file));
      e.size = sz; e.got = sz; e.st = 'done'; e.at = Date.now();
    } catch (err) {
      if (fh) { try { await fh.close(); } catch {} }
      if (!this.idx[k]) return; // cancelado
      e.st = 'err'; e.err = diskError(err);
    } finally {
      this._save(); this._emit(k, true);
    }
  }
}

module.exports = { Downloads, diskError };
