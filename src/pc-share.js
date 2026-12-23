const http = require('http');
const crypto = require('crypto');
const os = require('os');
const { bridgeId } = require('./cast-bridge');
const { PIECE, SKEW, isLanIp, linkKeys, checkText, seal } = require('../core/pc-link');
const { attemptGuard, hardenServer, remoteIp } = require('./guard');

// Vídeos do computador no celular: com a opção ligada (Conta online), este computador atende na rede local os celulares
// da mesma conta Lectern. Entrega só a lista das pastas escolhidas e os vídeos achados nelas, tudo cifrado (core/pc-link.js).
// Na conta fica apenas onde encontrar este computador (endereço na rede e chave): nenhum nome de pasta ou de arquivo.

const CHECK_EVERY = 30000;          // rede mudou? opção mudou?
const KEEPALIVE = 24 * 3600000;     // regrava uma vez por dia, para o registro não ser tomado por abandonado
const BUSY_FOR = 2 * 60000;         // celular assistindo: o computador não suspende até este tempo depois do último pedaço
const KEY = 'pcShareKey';

const shareId = () => bridgeId('lectern-pc-share');
const lanIps = () => Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address).filter(isLanIp).slice(0, 4);

class PcShare {
  // local: LocalService; store; sync: remotePut da conta; enabled(): opção ligada e conta conectada; onActive(on).
  constructor(deps) {
    Object.assign(this, { onActive() {}, ips: lanIps, now: Date.now }, deps);
    this.server = null; this.port = 0; this.keys = null;
    this._sig = ''; this._pubAt = 0; this._timer = null; this._busyT = null; this._chain = Promise.resolve();
    this.guard = attemptGuard({ now: () => this.now() }); // assinatura errada várias vezes: o endereço fica sem resposta
  }
  start() { if (!this._timer) this._timer = setInterval(() => this.check(), CHECK_EVERY); return this.check(); }
  stop() { clearInterval(this._timer); this._timer = null; this._close(); }
  check() { return (this._chain = this._chain.then(() => this._check()).catch(() => {})); } // uma conferência por vez

  async _check() {
    if (!this.enabled()) {
      if (this.server || this.store.getSecret(KEY)) { // desligou (ou saiu da conta): a chave antiga deixa de valer
        this._close(); this.store.delSecret(KEY); this._sig = '';
        await this.sync.remotePut('tv', shareId(), this._doc(null)).catch(() => {});
      }
      return;
    }
    if (!this.server) await this._open();
    const ips = this.ips(), sig = [this.port, ...ips].join();
    if (sig === this._sig && this.now() - this._pubAt < KEEPALIVE) return;
    await this.sync.remotePut('tv', shareId(), this._doc({ v: 1, ips, port: this.port, key: this.store.getSecret(KEY) }));
    this._sig = sig; this._pubAt = this.now();
  }
  // Fica entre as TVs da conta como "desligada": as versões antigas do celular a ignoram.
  _doc(pc) { return { name: 'PC', beat: this.now(), at: this.now(), off: true, share: true, state: { st: 'idle' }, ack: 0, ...(pc ? { pc } : {}) }; }

  async _open() {
    let key = this.store.getSecret(KEY);
    if (!key) { key = crypto.randomBytes(32).toString('hex'); this.store.setSecret(KEY, key); }
    this.keys = await linkKeys(key);
    const srv = hardenServer(http.createServer((q, r) => this._handle(q, r)));
    const listen = (port) => new Promise((ok, no) => { srv.once('error', no); srv.listen(port, () => { srv.off('error', no); ok(); }); });
    const last = Number(this.store.data.settings.pcSharePort) || 0; // a mesma porta de sempre, se estiver livre
    try { await listen(last); } catch (e) { if (!last) throw e; await listen(0); }
    this.server = srv; this.port = srv.address().port;
    if (this.port !== last) this.store.setSettings({ pcSharePort: this.port });
  }
  _close() {
    clearTimeout(this._busyT); if (this._busyT) { this._busyT = null; this.onActive(false); }
    if (!this.server) return;
    try { this.server.close(); this.server.closeAllConnections(); } catch {}
    this.server = null; this.keys = null;
  }
  _busy() {
    if (!this._busyT) this.onActive(true);
    clearTimeout(this._busyT);
    this._busyT = setTimeout(() => { this._busyT = null; this.onActive(false); }, BUSY_FOR);
  }

  async _handle(req, res) {
    const end = (status, body) => { res.writeHead(status, { 'Content-Length': body ? body.length : 0, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(body); };
    try {
      const from = remoteIp(req);
      if (this.guard.blocked(from)) return end(429);
      const keys = this.keys, u = new URL(req.url, 'http://pc');
      const t = u.searchParams.get('t'), text = `${u.pathname}|${t}`;
      // sem a assinatura certa, não diz nem o que é
      if (!keys || req.method !== 'GET' || !isLanIp(from) || !(await checkText(keys, text, u.searchParams.get('s')))) { this.guard.fail(from); return end(404); }
      if (!(Math.abs(this.now() - Number(t)) <= SKEW)) return end(409, Buffer.from(String(this.now())));
      const data = await this._answer(u.pathname.split('/').filter(Boolean).map(decodeURIComponent));
      end(200, await seal(keys, text, data));
    } catch { if (!res.headersSent) end(410); else res.destroy(); } // assinado, mas a pasta ou o arquivo não está mais lá
  }
  async _answer([kind, courseId, lessonId, range]) {
    const json = (x) => Buffer.from(JSON.stringify(x));
    if (kind === 'lib') {
      return json({ name: os.hostname(), courses: this.local.listCourses().map((c) => ({ id: c.id, title: c.title, kind: c.kind, count: c.count })) }); // count null: ainda lendo a pasta
    }
    if (kind === 'c') return json((await this.local.getLessons(courseId)).map(({ id, title, fileName, section, sub, size, mime, date, order }) => ({ id, title, fileName, section, sub, size, mime, date, order })));
    if (kind === 'v') {
      const { size } = await this.local.getMediaInfo(courseId, lessonId);
      const m = /^(\d+)-(\d+)$/.exec(range || ''), a = m ? Number(m[1]) : -1, b = m ? Math.min(Number(m[2]), size - 1, a + PIECE - 1) : -1;
      if (a < 0 || a > b) throw new Error('RANGE');
      this._busy();
      const out = [];
      for await (const x of this.local.streamRange(courseId, lessonId, a, b)) out.push(x);
      return Buffer.concat(out);
    }
    throw new Error('KIND');
  }
}

module.exports = { PcShare, shareId };
