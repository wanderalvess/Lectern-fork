const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Atualização por dentro do app (Windows): baixa o instalador da versão nova, confere e só abre depois de um clique da pessoa.
// Regras: o endereço é preso às versões deste projeto no GitHub (cada redirecionamento é conferido), o SHA-256 do
// version.json é obrigatório e comparado de novo na hora de abrir, e nunca se volta para uma versão mais antiga.
// Qualquer coisa fora disso: apaga o que foi baixado e sobra a página de versões.

const RELEASES = 'https://github.com/wanderalvess/Lectern-fork/releases/';
const ASSET_HOSTS = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']); // para onde o GitHub manda os arquivos
const MAX_BYTES = 600 * 1024 * 1024;
const SPARE = 300 * 1024 * 1024;  // o instalador também precisa de espaço para se abrir
const HOP_TIMEOUT = 20000;
const STALL = 45000;              // sem receber nada por este tempo: desiste
const VERSION = /^\d{1,5}(\.\d{1,5}){1,3}$/;

const parts = (v) => String(v).split('.').map((x) => parseInt(x, 10) || 0);
function newer(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 4; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}
// Endereço do instalador: o do version.json (`exe`) ou o nome de sempre. A pasta tem de ser a da própria versão anunciada.
function installerUrl(d) {
  const dir = `${RELEASES}download/desktop-v${d.version}/`;
  const u = d.exe == null ? `${dir}Lectern-Setup-${d.version}.exe` : String(d.exe);
  return u.startsWith(dir) && /^[A-Za-z0-9][\w.-]*\.exe$/.test(u.slice(dir.length)) ? u : '';
}
function allowedHop(u) {
  let x; try { x = new URL(u); } catch { return false; }
  if (x.protocol !== 'https:' || x.port || x.username || x.password) return false;
  return ASSET_HOSTS.has(x.hostname) || x.href.startsWith(RELEASES + 'download/');
}
const hashOf = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('error', reject).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex')));
});
const fail = (code) => Object.assign(new Error(code), { code });
const errCode = (e) => {
  const c = String((e && e.code) || '');
  if (/^UPD_/.test(c)) return c;
  if (c === 'ENOSPC') return 'UPD_SPACE';
  if (['EACCES', 'EPERM', 'EBUSY', 'EROFS', 'ENOENT', 'EIO'].includes(c)) return 'UPD_DISK';
  return 'UPD_NET';
};

class Updater {
  // dir: pasta só do atualizador; current: versão instalada; open(file): abre o instalador ('' = abriu); quit(): fecha o app;
  // busy(): há downloads de vídeo em andamento; send(ev): avisa a janela. fetch pode ser trocado nos testes.
  constructor(deps) {
    Object.assign(this, { send() {}, busy: () => false, quit() {}, open: async () => 'UPD_OPEN', fetch: (...a) => fetch(...a), enabled: true, spare: SPARE, stall: STALL }, deps);
    this.info = null; this._run = null; this._last = 0;
    this.st = { st: 'idle', got: 0, size: 0, err: '' };
    this._clean();
  }
  get running() { return !!this._run; }
  state() { return { ...this.st, name: this.info ? this.info.version : '' }; }
  _set(patch, quiet) {
    this.st = { ...this.st, ...patch };
    const now = Date.now();
    if (quiet && now - this._last < 250) return;
    this._last = now;
    this.send({ type: 'update', ...this.state() });
  }

  _file(v) { return path.join(this.dir, `Lectern-Setup-${v}.exe`); }
  // Ao abrir o app: some o que sobrou de downloads interrompidos e os instaladores que já foram usados.
  _clean() {
    let names = []; try { names = fs.readdirSync(this.dir); } catch { return; }
    for (const n of names) {
      const m = /^Lectern-Setup-([\d.]+)\.exe$/.exec(n);
      if (!m || !newer(m[1], this.current)) this._rm(path.join(this.dir, n));
    }
  }
  _rm(f) { try { fs.rmSync(f, { force: true }); } catch { /* em uso: sai na próxima vez */ } }

  // `d`: campo `desktop` do version.json. Devolve null se não há nada mais novo; `can`: dá para baixar por aqui.
  async check(d) {
    const v = String((d && d.version) || '');
    if (!VERSION.test(v) || !newer(v, this.current)) return null;
    const sha = /^[0-9a-f]{64}$/i.test(String(d.sha256 || '')) ? String(d.sha256).toLowerCase() : '';
    const exe = installerUrl({ version: v, exe: d.exe });
    if (!this._run && (!this.info || this.info.version !== v || this.info.sha !== sha || this.info.exe !== exe)) {
      this.info = { version: v, sha, exe };
      const f = this._file(v), had = sha && exe && fs.existsSync(f);
      const good = had && (await hashOf(f).catch(() => '')) === sha; // já tinha baixado e deixou para depois
      if (had && !good) this._rm(f);
      this._set({ st: good ? 'ready' : 'idle', got: 0, size: 0, err: '' });
    }
    return { name: v, can: !!(this.enabled && sha && exe) };
  }

  _guard() {
    const i = this.info;
    if (!i) throw fail('UPD_NONE');
    if (!newer(i.version, this.current)) throw fail('UPD_OLD');
    if (!i.sha) throw fail('UPD_HASH_MISSING');
    if (!i.exe || !allowedHop(i.exe)) throw fail('UPD_ADDRESS');
    if (!this.enabled) throw fail('UPD_NONE');
    return i;
  }

  // Segue os redirecionamentos um a um: cada endereço tem de ser do GitHub.
  async _open(url, ctl) {
    for (let hop = 0; hop < 5; hop++) {
      if (!allowedHop(url)) throw fail('UPD_ADDRESS');
      const t = setTimeout(() => ctl.abort(), HOP_TIMEOUT);
      let r; try { r = await this.fetch(url, { redirect: 'manual', signal: ctl.signal, headers: { 'Accept-Encoding': 'identity' } }); } finally { clearTimeout(t); }
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
        try { if (r.body) await r.body.cancel(); } catch {}
        try { url = new URL(r.headers.get('location'), url).href; } catch { throw fail('UPD_ADDRESS'); }
        continue;
      }
      if (r.status !== 200 || !r.body) throw fail('UPD_NET');
      return r;
    }
    throw fail('UPD_ADDRESS');
  }

  async download() {
    if (this._run) return this.state();
    if (this.st.st === 'ready') return this.state();
    let info; try { info = this._guard(); } catch (e) { this._set({ st: 'err', err: e.code }); return this.state(); }
    const ctl = new AbortController(), run = (this._run = { ctl, canceled: false });
    const file = this._file(info.version), part = file + '.part';
    let fh = null, idle = null;
    this._set({ st: 'run', got: 0, size: 0, err: '' });
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      this._rm(part); this._rm(file);
      const r = await this._open(info.exe, ctl);
      const size = Number(r.headers.get('content-length')) || 0;
      if (size > MAX_BYTES) throw fail('UPD_SIZE');
      let free = Infinity; try { const s = await fs.promises.statfs(this.dir); free = Number(s.bavail) * Number(s.bsize); } catch { /* sem statfs */ }
      if (free < size + this.spare) throw fail('UPD_SPACE');
      fh = await fs.promises.open(part, 'w');
      const h = crypto.createHash('sha256');
      let got = 0;
      const alive = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(), this.stall); };
      alive();
      for await (const chunk of r.body) {
        alive();
        const buf = Buffer.from(chunk);
        got += buf.length;
        if (got > MAX_BYTES) throw fail('UPD_SIZE');
        h.update(buf); await fh.write(buf);
        this._set({ got, size }, true);
      }
      clearTimeout(idle);
      await fh.close(); fh = null;
      if (run.canceled) throw fail('UPD_CANCELED');
      if (size && got !== size) throw fail('UPD_NET');
      if (h.digest('hex') !== info.sha) throw fail('UPD_HASH_BAD');
      fs.renameSync(part, file);
      this._run = null;
      this._set({ st: 'ready', got, size: got, err: '' });
    } catch (e) {
      clearTimeout(idle);
      if (fh) { try { await fh.close(); } catch {} }
      ctl.abort();
      this._rm(part); this._rm(file);
      this._run = null;
      this._set(run.canceled ? { st: 'idle', got: 0, size: 0, err: '' } : { st: 'err', err: errCode(e) });
    }
    return this.state();
  }
  cancel() { const r = this._run; if (r) { r.canceled = true; r.ctl.abort(); } return true; }

  // Só depois do clique da pessoa. `force`: ela já foi avisada de que há downloads em andamento.
  async install(force) {
    if (this.st.st !== 'ready') throw fail('UPD_NONE');
    const file = this._file(this.info.version);
    let info; try { info = this._guard(); } catch (e) { this._rm(file); this._set({ st: 'err', err: e.code }); throw e; }
    if (!force && this.busy()) throw fail('UPD_BUSY');
    if ((await hashOf(file).catch(() => '')) !== info.sha) { this._rm(file); this._set({ st: 'err', err: 'UPD_HASH_BAD' }); throw fail('UPD_HASH_BAD'); }
    if (await this.open(file)) throw fail('UPD_OPEN');
    this.quit();
    return true;
  }
}

module.exports = { Updater, newer, installerUrl, allowedHop, RELEASES };
