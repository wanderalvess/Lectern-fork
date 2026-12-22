const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { naturalCompare } = require('../core/lessons');

// Vídeos que já estão no computador como fonte de cursos: cada pasta escolhida vira um item da biblioteca,
// as subpastas viram seções. Nada é copiado, movido ou enviado: o app só lê os arquivos onde estão.
// Os ids são resumos (hash) do caminho: o progresso sincroniza com a conta sem levar nome de pasta ou de arquivo.

const PREFIX = 'pc:';
const MAX_DEPTH = 8;
const MAX_FILES = 20000;
const RESCAN_AFTER = 60 * 1000;
const KINDS = ['course', 'movie', 'series', 'anime', 'video', 'sports'];
const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm',
  avi: 'video/x-msvideo', divx: 'video/x-msvideo', wmv: 'video/x-ms-wmv', asf: 'video/x-ms-asf', flv: 'video/x-flv',
  mpg: 'video/mpeg', mpeg: 'video/mpeg', vob: 'video/mpeg', ts: 'video/mp2t', mts: 'video/mp2t', m2ts: 'video/mp2t', '3gp': 'video/3gpp',
};
const isLocalId = (courseId) => String(courseId).startsWith(PREFIX);
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const extOf = (name) => path.extname(name).slice(1).toLowerCase();

class LocalService extends EventEmitter {
  constructor({ store }) {
    super();
    this.store = store;
    this._scanning = new Map();
    if (!this.store.data.local) this.store.data.local = { folders: [] };
  }

  folders() { return this.store.data.local.folders; }
  _folder(courseId) {
    const f = this.folders().find((x) => PREFIX + x.id === String(courseId));
    if (!f) throw new Error('LOCAL_FOLDER_GONE');
    return f;
  }

  addFolder(dir) {
    const full = path.resolve(dir);
    const id = hash(process.platform === 'win32' ? full.toLowerCase() : full);
    const list = this.folders();
    if (!list.some((f) => f.id === id)) list.push({ id, path: full, name: path.basename(full) || full, kind: 'video', addedAt: Date.now() });
    this.store.save();
    return PREFIX + id;
  }
  // Só tira da biblioteca; os arquivos continuam no disco.
  removeFolder(courseId) {
    const f = this._folder(courseId);
    this.store.data.local.folders = this.folders().filter((x) => x !== f);
    delete this.store.data.lessons[courseId];
    delete this.store.data.counts[courseId];
    this.store.save();
    return true;
  }
  setKind(courseId, kind) {
    if (!KINDS.includes(kind)) throw new Error('BAD_KIND');
    this._folder(courseId).kind = kind;
    this.store.save();
    return true;
  }

  listCourses() {
    return this.folders().map((f) => {
      const id = PREFIX + f.id;
      const cached = this.store.data.lessons[id];
      if (!cached) this._scan(id).then((e) => this.emit('event', { type: 'course-count', id, count: e.items.length }), (e) => this.emit('event', { type: 'course-count', id, count: null, error: e.message }));
      const items = cached ? cached.items : [];
      return {
        id, title: f.name, source: 'pc', path: f.path, kind: f.kind, index: true, count: cached ? items.length : null,
        meta: { duration: 0, modules: new Set(items.map((l) => l.section).filter(Boolean)).size }, username: '', isGroup: false, participants: 0,
      };
    });
  }

  // Lê a pasta e as subpastas: arquivos de cada nível primeiro, depois as subpastas, por nome.
  _scan(courseId) {
    if (this._scanning.has(courseId)) return this._scanning.get(courseId);
    const p = (async () => {
      const root = this._folder(courseId).path;
      const items = [];
      const walk = async (dir, trail) => {
        let entries;
        try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { if (!trail.length) throw new Error('LOCAL_FOLDER_MISSING'); return; }
        entries = entries.filter((e) => !/^[.$]/.test(e.name)).sort((a, b) => naturalCompare(a.name, b.name));
        for (const e of entries) {
          if (items.length >= MAX_FILES) return;
          const ext = extOf(e.name);
          if (!e.isFile() || !MIME[ext]) continue; // atalhos e links ficam de fora: não saem da pasta escolhida
          let st;
          try { st = await fs.promises.stat(path.join(dir, e.name)); } catch { continue; }
          if (!st.size) continue;
          const rel = [...trail, e.name].join('/');
          items.push({
            id: hash(rel), courseId, rel, order: items.length, date: Math.floor(st.mtimeMs / 1000),
            title: e.name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim() || e.name,
            fileName: e.name, caption: trail.join(' › '), section: trail[0] || '', sub: trail.slice(1).join(' › '),
            size: st.size, mime: MIME[ext], duration: 0,
          });
        }
        if (trail.length < MAX_DEPTH) for (const e of entries) if (e.isDirectory()) await walk(path.join(dir, e.name), [...trail, e.name]);
      };
      await walk(root, []);
      this._folder(courseId); // removida enquanto lia: não regrava
      const entry = { items, syncedAt: Date.now() };
      this.store.data.lessons[courseId] = entry;
      this.store.data.counts[courseId] = { n: items.length, at: Date.now() };
      this.store.save();
      return entry;
    })().finally(() => this._scanning.delete(courseId));
    this._scanning.set(courseId, p);
    return p;
  }

  // Com cache: devolve na hora e confere a pasta em segundo plano (arquivo novo ou apagado aparece sozinho).
  async getLessons(courseId, { refresh = false } = {}) {
    const c = this.store.data.lessons[courseId];
    if (!c || refresh) return (await this._scan(courseId)).items;
    if (Date.now() - c.syncedAt > RESCAN_AFTER) {
      const sig = (list) => list.map((l) => l.id + l.size).join();
      this._scan(courseId).then((e) => { if (sig(e.items) !== sig(c.items)) this.emit('event', { type: 'course-updated', courseId, count: e.items.length }); }, () => {}); // HD externo desligado: fica a lista guardada
    }
    return c.items;
  }
  async getMaterials() { return []; }
  async prefetch() { return true; }

  // Caminho do arquivo: só de vídeos que a leitura da pasta encontrou.
  fileOf(courseId, lessonId) {
    const c = this.store.data.lessons[courseId];
    const l = c && c.items.find((x) => x.id === String(lessonId));
    if (!l) throw new Error('LOCAL_FILE_MISSING');
    return { file: path.join(this._folder(courseId).path, ...l.rel.split('/')), mime: l.mime };
  }
  async getMediaInfo(courseId, lessonId) {
    const { file, mime } = this.fileOf(courseId, lessonId);
    let st;
    try { st = await fs.promises.stat(file); } catch { throw new Error('LOCAL_FILE_MISSING'); }
    return { size: st.size, mime };
  }
  async *streamRange(courseId, lessonId, start, end) {
    const rs = fs.createReadStream(this.fileOf(courseId, lessonId).file, { start, end, highWaterMark: 256 * 1024 });
    try { for await (const chunk of rs) yield chunk; } finally { rs.destroy(); }
  }
}

module.exports = { LocalService, isLocalId, LOCAL_KINDS: KINDS };
