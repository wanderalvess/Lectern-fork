// Explorar guardado neste computador: as listas (notícias, fotos, áudio) em <dados do app>/feeds e as imagens na pasta de
// miniaturas do Telegram (arquivos "ph…"). Só um cache: dá para apagar quando quiser e nada disso sincroniza com a conta.
const fs = require('fs');
const path = require('path');
const { imageExt } = require('../renderer/explore-logic');
const { FEEDS } = require('../renderer/kind-logic');

const NAMES = ['feed', 'photos', 'audio'];
const LIMITS = [100, 300, 1024]; // MB de imagens
const DEFAULT_LIMIT = 300;
const LIST_MAX = 6 * 1024 * 1024;
const MB = 1024 * 1024;
const isPhoto = (name) => /^ph[LM]_/.test(name);

class FeedStore {
  // limitMb(): limite escolhido pela pessoa; thumbs: pasta onde o Telegram guarda as fotos já vistas.
  constructor({ dir, thumbs, limitMb = () => DEFAULT_LIMIT }) { this.dir = dir; this.thumbs = thumbs; this._limitMb = limitMb; this._n = 0; }
  limitMb() { const v = Number(this._limitMb()); return LIMITS.includes(v) ? v : DEFAULT_LIMIT; }

  _file(name) { if (!NAMES.includes(name)) throw new Error('BAD_LIST'); return path.join(this.dir, name + '.json'); }
  load(name) { try { const v = JSON.parse(fs.readFileSync(this._file(name), 'utf8')); return v && Array.isArray(v.items) ? v : null; } catch (e) { if (e.message === 'BAD_LIST') throw e; return null; } }
  async save(name, data) {
    const file = this._file(name), txt = JSON.stringify(data);
    if (!data || !Array.isArray(data.items) || txt.length > LIST_MAX) return false;
    await fs.promises.mkdir(this.dir, { recursive: true });
    const tmp = `${file}.${++this._n}.tmp`; // duas gravações seguidas não usam o mesmo arquivo
    await fs.promises.writeFile(tmp, txt);
    await fs.promises.rename(tmp, file);
    return true;
  }

  // Sem o Telegram: os canais do Explorar que têm lista guardada continuam aparecendo (menos os ocultos e os que mudaram de tipo).
  offlineCourses(store) {
    const out = new Map();
    for (const name of NAMES) {
      const s = this.load(name);
      for (const c of (s && Array.isArray(s.channels) ? s.channels : [])) {
        const id = String((c && c.id) || ''), kind = ((store.data.kinds || {})[id] || {}).kind;
        if (!id || !FEEDS.includes(kind) || ((store.data.hidden || {})[id] || {}).on) continue;
        out.set(id, { id, title: String(c.title || id), kind, picked: kind, index: false, library: false, hasIndex: false, hidden: false, offline: true, count: null, meta: {}, username: '', isGroup: false, participants: 0 });
      }
    }
    return [...out.values()];
  }

  // ---------- imagens
  async _photos() {
    let names = [];
    try { names = (await fs.promises.readdir(this.thumbs)).filter(isPhoto); } catch { return []; }
    const out = [];
    for (let i = 0; i < names.length; i += 200) { // em blocos: a pasta pode ter milhares de arquivos
      out.push(...(await Promise.all(names.slice(i, i + 200).map(async (n) => { try { const s = await fs.promises.stat(path.join(this.thumbs, n)); return { n, size: s.size, at: s.mtimeMs }; } catch { return null; } }))).filter(Boolean));
    }
    return out;
  }
  async space() {
    const ph = await this._photos();
    let lists = 0, items = 0;
    for (const name of NAMES) { try { lists += (await fs.promises.stat(this._file(name))).size; items += this.load(name).items.length; } catch { /* sem lista */ } }
    return { photos: ph.reduce((n, x) => n + x.size, 0), photoCount: ph.length, lists, items, limit: this.limitMb(), limits: LIMITS };
  }
  // Passou do limite: saem primeiro as fotos vistas há mais tempo.
  async trim() {
    const ph = (await this._photos()).sort((a, b) => a.at - b.at), limit = this.limitMb() * MB;
    let total = ph.reduce((n, x) => n + x.size, 0);
    for (const x of ph) {
      if (total <= limit) break;
      try { await fs.promises.unlink(path.join(this.thumbs, x.n)); total -= x.size; } catch { /* em uso: fica para a próxima */ }
    }
    return total;
  }
  // Chamado a cada foto nova: confere o limite de vez em quando, sem atrapalhar a rolagem.
  photoSaved() {
    if (++this._n % 40 && this._checked) return;
    this._checked = true;
    clearTimeout(this._t);
    this._t = setTimeout(() => this.trim().catch(() => {}), 3000);
    if (this._t.unref) this._t.unref();
  }
  async clear() {
    for (const name of NAMES) await fs.promises.rm(this._file(name), { force: true }).catch(() => {});
    for (const x of await this._photos()) await fs.promises.unlink(path.join(this.thumbs, x.n)).catch(() => {});
    return this.space();
  }
}

// Nome sugerido ao salvar uma foto: título (se houver) e a extensão certa.
function photoFileName(title, bytes, id) {
  const { safeFileName } = require('../renderer/media-logic');
  const base = title ? safeFileName(String(title).split('\n')[0], 60) : '';
  return `${base && /[\p{L}\p{N}]/u.test(base) ? base : 'lectern-' + String(id).replace(/\D/g, '')}.${imageExt(bytes) || 'jpg'}`;
}

module.exports = { FeedStore, photoFileName, LIMITS };
