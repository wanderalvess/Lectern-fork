const crypto = require('crypto');
const os = require('os');
const { BEAT_MS, BUSY_BEAT_MS, STALE_READ, KEEPALIVE, Attention, takeCommands, cleanState, stateSig } = require('../core/tv-remote');

// Ponte celular -> computador -> TV: o computador acha as TVs DLNA da rede e apresenta cada uma na conta Lectern
// como se fosse uma TV com o Lectern aberto (mesmo protocolo de core/tv-remote.js). O celular manda "tocar", este
// computador repassa à TV e serve o vídeo. Só funciona com a opção ligada e com a conta Lectern conectada.

const POLL_BUSY = 1500;             // leitura de comandos da TV que está tocando, com alguém no celular
const POLL_ALONE = 5000;            // tocando e ninguém olhando
const POLL_IDLE = 3000;
const DISCOVER_EVERY = 60000;       // busca só na rede local
const DISCOVER_ASLEEP = 5 * 60000;
const MISSES = 3;                   // buscas seguidas sem resposta até a TV sair da lista (UDP perde pacote)
const STATUS_EVERY = 2000;
const SAVE_EVERY = 10000;
const START_LIMIT = 30000;          // a TV recebeu o endereço e não começou a tocar
const ERROR_SHOW = 30000;           // quanto tempo o celular vê o erro antes de a TV voltar a "parada"

// Id da TV na conta: fixo para este computador + aparelho, só letras e números. Não revela o nome da máquina.
const bridgeId = (udn, host = os.hostname()) => crypto.createHash('sha256').update(`lectern-bridge|${host}|${udn}`).digest('hex').slice(0, 32);

class CastBridge {
  // cast: DlnaCast; sync: remotePut/remoteGet da conta; enabled(): opção ligada e conta conectada;
  // playOn(devId, c, l, title, start): manda a TV tocar; lessons(c): vídeos do canal, em ordem; course(c): { title, kind };
  // saveProgress(c, l, patch); autoNext(); closeMedia(): fecha o vídeo na rede; send(ev): avisa a janela;
  // onActive(on): tocando ou não (para o computador não suspender).
  constructor(deps) {
    Object.assign(this, { closeMedia() {}, send() {}, onActive() {}, autoNext: () => true, now: Date.now, tickMs: 500 }, deps);
    this.tvs = new Map(); // id do aparelho -> { dev, id, lastN, beat, sig, pubAt, pollAt, cmdAt, misses }
    this.session = null;  // o que está tocando (uma TV por vez)
    this.att = null;      // alguém com o celular aberto? Uma leitura vale para todas as TVs (ver Attention)
    this._timer = null; this._ticking = false; this._discAt = 0; this._discovering = null; this._active = false;
  }

  start() { if (!this._timer) this._timer = setInterval(() => this.tick().catch(() => {}), this.tickMs); }
  async stop() {
    clearInterval(this._timer); this._timer = null;
    await this._goodbye();
  }
  // A opção mudou ou a conta saiu: tira as TVs da lista do celular.
  async _goodbye() {
    if (this.session) await this.stopPlaying();
    const all = [...this.tvs.values()];
    this.tvs.clear(); this._discAt = 0;
    await Promise.all(all.map((tv) => this._publish(tv, true)));
  }

  async tick() {
    if (this._ticking) return;
    this._ticking = true;
    try {
      if (!this.enabled()) { this.att = null; if (this.tvs.size) await this._goodbye(); return; }
      this.att ||= new Attention(this.now());
      if (this.att.due(this.now())) {
        try {
          if (this.att.see(await this.sync.remoteGet('wake', ''), this.now())) {
            this._discAt = 0;
            for (const tv of this.tvs.values()) { tv.pollAt = 0; tv.pubAt = 0; }
          }
        } catch { this.att.failed(this.now()); }
      }
      if (!this._discovering && this.now() >= this._discAt) {
        this._discovering = this.discover().catch(() => {}).finally(() => { this._discovering = null; this._discAt = this.now() + (this.att && this.att.awake(this.now()) ? DISCOVER_EVERY : DISCOVER_ASLEEP); });
      }
      await this._watch();
      for (const tv of [...this.tvs.values()]) await this._serve(tv);
    } finally { this._ticking = false; }
  }

  async discover() {
    const found = await this.cast.discover();
    if (!this.enabled()) return;
    const seen = new Set(found.map((d) => d.id));
    for (const d of found) {
      const cur = this.tvs.get(d.id);
      if (cur) { cur.dev = d; cur.misses = 0; }
      else this.tvs.set(d.id, { dev: d, id: bridgeId(d.id), lastN: null, beat: 0, sig: '', pubAt: 0, pollAt: 0, readAt: 0, misses: 0 });
    }
    for (const [key, tv] of this.tvs) {
      if (seen.has(key) || (this.session && this.session.dev === key)) continue;
      if (++tv.misses >= MISSES) { this.tvs.delete(key); await this._publish(tv, true); }
    }
  }

  // ---- conta: comandos que chegam e estado que sai
  async _serve(tv) {
    const now = this.now();
    const awake = !this.att || this.att.awake(now);
    const busy = !!this.session && this.session.dev === tv.dev.id;
    if (now >= tv.pollAt && (awake || busy || !tv.readAt)) {
      let doc, read = false;
      try { doc = await this.sync.remoteGet('cmd', tv.id); read = true; } catch { /* sem rede: tenta na próxima */ }
      if (read) {
        if (this.now() - tv.readAt > STALE_READ) tv.lastN = null; // dormiu ou suspendeu: o que está lá é velho, não dispara
        tv.readAt = this.now();
        const r = takeCommands(doc, tv.lastN);
        tv.lastN = r.lastN;
        for (const cmd of r.cmds) {
          if (this.att) this.att.touch(this.now());
          try { await this.command(tv.dev, cmd); } catch { /* a TV recusou: o estado publicado mostra o que ficou */ }
        }
        if (r.cmds.length) tv.sig = ''; // confirma na hora (ack)
      }
      tv.pollAt = this.now() + (busy ? (awake ? POLL_BUSY : POLL_ALONE) : POLL_IDLE);
    }
    const st = this.stateOf(tv.dev.id);
    const beat = awake ? (st.st === 'idle' ? BEAT_MS : BUSY_BEAT_MS) : st.st === 'idle' ? KEEPALIVE : BEAT_MS;
    if (stateSig(st, this.session ? this.session.jump : 0) !== tv.sig || this.now() - tv.pubAt >= beat) await this._publish(tv);
  }

  async _publish(tv, off) {
    const state = off ? { st: 'idle' } : cleanState(this.stateOf(tv.dev.id));
    const now = this.now();
    tv.beat = Math.max(tv.beat + 1, now);
    tv.pubAt = now;
    tv.sig = stateSig(state, this.session ? this.session.jump : 0);
    const doc = { name: `${tv.dev.name} (PC)`.slice(0, 60), beat: tv.beat, at: now, state, ack: tv.lastN || 0, via: bridgeId('lectern-pc-share'), ...(off ? { off: true } : {}) };
    try { await this.sync.remotePut('tv', tv.id, doc); } catch { /* sem rede: o próximo sinal de vida corrige */ }
  }

  stateOf(devId) {
    const s = this.session;
    if (!s || s.dev !== devId) return { st: 'idle' };
    const pos = s.st === 'playing' ? s.pos + (this.now() - s.posAt) / 1000 : s.pos;
    return { st: s.st, c: s.c, l: s.l, title: s.title, sub: s.sub, pos: s.dur ? Math.min(pos, s.dur) : pos, dur: s.dur, next: s.next ? s.next.title : '' };
  }

  async command(dev, cmd) {
    const a = cmd.a || {}, s = this.session;
    if (cmd.t === 'play') return this.play(dev, a.c, a.l, a.pos || 0);
    if (!s || s.dev !== dev.id) return;
    if (cmd.t === 'stop') return this.stopPlaying();
    if (cmd.t === 'next') { if (s.next) return this.play(dev, s.c, String(s.next.id), 0); return; }
    if (!s.ready) return; // a TV ainda está abrindo o vídeo
    const here = this.stateOf(dev.id).pos;
    const pause = cmd.t === 'pause' || (cmd.t === 'toggle' && s.st === 'playing');
    if (pause) { await this.cast.pause(dev.id); this._at(s, 'paused', here); }
    else if (cmd.t === 'resume' || cmd.t === 'toggle') { await this.cast.resume(dev.id); this._at(s, 'playing', here); }
    else if (cmd.t === 'seek') {
      const to = Math.max(0, a.to != null ? a.to : here + a.by);
      const dest = s.dur ? Math.min(Math.max(0, s.dur - 2), to) : to;
      await this.cast.seek(dev.id, dest);
      s.jump++; this._at(s, s.st, dest);
    }
  }
  _at(s, st, pos) { s.st = st; s.pos = pos; s.posAt = this.now(); s.statusAt = this.now() + STATUS_EVERY; }

  // ---- reprodução
  async play(dev, c, l, pos) {
    const old = this.session;
    if (old) { this._save(old); if (old.dev !== dev.id) await this.cast.stop(old.dev).catch(() => {}); }
    const s = this.session = { dev: dev.id, name: dev.name, c: String(c), l: String(l), title: '', sub: '', st: 'loading', pos, posAt: this.now(), dur: 0, next: null, jump: 0, ready: false, played: false, stops: 0, fails: 0, since: this.now(), statusAt: 0, savedAt: this.now(), done: false };
    this._setActive(true);
    this._load(s).catch(() => this._fail(s)); // não espera: abrir o vídeo na TV leva segundos e o celular quer resposta já
  }
  async _load(s) {
    const info = (await this.course(s.c)) || {};
    const list = await this.lessons(s.c);
    const i = list.findIndex((x) => String(x.id) === s.l);
    if (i < 0) throw new Error('LESSON_NOT_FOUND');
    if (this.session !== s) return;
    s.title = list[i].title || ''; s.sub = info.title || ''; s.kind = info.kind || ''; s.dur = list[i].duration || 0; s.next = list[i + 1] || null;
    this.send({ type: 'bridge-play', name: s.name, title: s.title });
    await this.playOn(s.dev, s.c, s.l, s.title, s.pos);
    if (this.session !== s) return;
    s.ready = true; s.since = this.now();
  }
  _fail(s) {
    if (this.session !== s) return;
    s.st = 'error'; s.ready = false; s.errorAt = this.now();
    this.cast.stop(s.dev).catch(() => {});
    this.closeMedia(); this._setActive(false);
  }
  async stopPlaying() {
    const s = this.session; if (!s) return;
    this._save(s);
    this.session = null;
    await this.cast.stop(s.dev).catch(() => {});
    if (!this.session) { this.closeMedia(); this._setActive(false); }
  }
  // A janela do computador vai transmitir por conta própria: solta a TV sem fechar o vídeo que ela vai usar.
  async release(devId) {
    const s = this.session; if (!s) return;
    this._save(s); this.session = null; this._setActive(false);
    if (s.dev !== devId) await this.cast.stop(s.dev).catch(() => {});
  }
  _setActive(on) { if (on !== this._active) { this._active = on; this.onActive(on); } }

  // Acompanha a TV que está tocando (as mesmas regras da transmissão pela janela do computador).
  async _watch() {
    const s = this.session; if (!s) return;
    if (s.st === 'error') { if (this.now() - s.errorAt > ERROR_SHOW) this.session = null; return; }
    if (!s.ready || this.now() < s.statusAt) return;
    s.statusAt = this.now() + STATUS_EVERY;
    let r;
    try { r = await this.cast.status(s.dev); } catch {
      if (this.session === s && ++s.fails >= 4) { this._save(s); this.session = null; this.closeMedia(); this._setActive(false); } // TV desligada
      return;
    }
    if (this.session !== s) return;
    s.fails = 0;
    if (r.state === 'stopped') {
      if (!s.played) { if (this.now() - s.since > START_LIMIT) this._fail(s); return; }
      if (s.dur && this.stateOf(s.dev).pos >= s.dur - 8) { // acabou
        s.pos = s.dur; s.st = 'ended'; this._save(s, true);
        const tv = this.tvs.get(s.dev);
        // filme não emenda em outro filme
        if (tv && s.next && s.kind !== 'movie' && this.autoNext()) return this.play(tv.dev, s.c, String(s.next.id), 0);
        return this.stopPlaying();
      }
      if (++s.stops >= 2) await this.stopPlaying(); // parada pelo controle da própria TV
      return;
    }
    s.stops = 0;
    if (r.state === 'playing' && !s.played) { s.played = true; s.savedAt = this.now(); } // dá tempo de a TV pular para onde a pessoa parou
    if (r.dur) s.dur = r.dur;
    if (s.played && Math.abs(r.pos - this.stateOf(s.dev).pos) > 4) s.jump++; // a TV saltou: o celular precisa saber já
    if (r.pos || s.played) { s.pos = r.pos; s.posAt = this.now(); }
    s.st = r.state;
    if (s.played && this.now() - s.savedAt >= SAVE_EVERY) this._save(s);
  }

  _save(s, ended) {
    if (!s.played || !s.dur || s.st === 'error') return;
    s.savedAt = this.now();
    const pos = Math.floor(ended ? s.dur : this.session === s ? this.stateOf(s.dev).pos : s.pos);
    const patch = { pos, dur: Math.floor(s.dur) };
    if (!s.done && (ended || pos / s.dur > 0.92)) { s.done = true; patch.done = true; }
    this.saveProgress(s.c, s.l, patch);
  }
}

module.exports = { CastBridge, bridgeId };
