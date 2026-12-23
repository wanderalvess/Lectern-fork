const { WAKE_EVERY, makeCommand, nextSeq, pushCommand, trackPresence, seeTv, isAlive, cleanState } = require('../core/tv-remote');

// Este computador como controle remoto da TV que está com o Lectern aberto na mesma conta (mesmo protocolo do celular:
// core/tv-remote.js e os documentos de core/sync.js). Só lê a conta com o seletor ou o controle na tela, nos intervalos do celular.

const LIST_ALIVE = 25000;     // seletor aberto, com alguma TV ligada
const LIST_SEARCH = 5000;     // acabou de abrir: uma TV dormindo leva até meio minuto para responder
const LIST_NONE = 120000;     // seletor esquecido aberto numa conta sem TV ligada
const SEARCH_FOR = 60000;
const GIVE_UP = 45000;        // quanto tempo a tela diz "procurando" ou "enviando"
const WATCH_TOUCH = 1500;     // controle aberto, logo depois de um toque
const WATCH = 4000;           // controle aberto: entre uma leitura e outra a posição anda sozinha na tela
const TOUCH_FOR = 15000;
const SKIPPED = 3000;         // a TV leu o "tocar" e continua parada: não executou
const SKIPPED_BUSY = 15000;   // idem, com outro vídeo na tela (abrir um canal grande demora)

class TvClient {
  // sync: remoteList/remoteGet/remotePut da conta; send(ev): avisa a janela; paused(): janela minimizada (não lê nada).
  constructor(deps) {
    Object.assign(this, { send() {}, paused: () => false, now: Date.now }, deps);
    this.tvs = []; this._seen = {}; this._out = {}; this._lastOut = {};
    this.picking = false; this.watching = null;
    this._openedAt = 0; this._wokeAt = -Infinity; this._sentAt = -Infinity;
    this._play = null; this.problem = null; this.err = '';
    this._timer = null; this._run = 0;
  }

  // ---- quem está olhando
  open() { this.picking = true; this._openedAt = this.now(); this.problem = null; return this._restart(); }
  close() { this.picking = false; if (!this.watching) this._halt(); }
  watch(id) {
    if (!this.get(id)) throw new Error('TV_GONE');
    this.watching = String(id); this._openedAt = this.now(); this.problem = null;
    return this._restart();
  }
  unwatch() { this.watching = null; this._play = null; this.problem = null; if (this.picking) this._restart(); else this._halt(); }
  // Saiu da conta ou a janela recarregou.
  reset() { this.picking = false; this.watching = null; this._play = null; this.problem = null; this._halt(); this.tvs = []; this._seen = {}; this._wokeAt = -Infinity; }

  get(id) { return this.tvs.find((x) => x.id === String(id)) || null; }
  view() {
    const looking = this.picking && !this.tvs.length && this.now() - this._openedAt < GIVE_UP;
    return { signedIn: !!this.sync.signedIn, looking, err: this.err, pending: this._play ? this._play.id : '', problem: this.problem, tvs: this.tvs.map(({ id, name, state, beat, seenAt, gone }) => ({ id, name, state, beat, seenAt, gone: !!gone })) };
  }
  _emit() { this.send({ type: 'tvs', ...this.view() }); }

  // ---- laço de leitura (um por vez)
  _halt() { this._run++; clearTimeout(this._timer); this._timer = null; }
  async _restart() {
    this._halt();
    const run = this._run;
    await this._look();
    if (run === this._run) this._next(run);
    return this.view();
  }
  _next(run) {
    clearTimeout(this._timer); // um comando pode ter marcado uma leitura mais cedo
    this._timer = setTimeout(async () => {
      if (run !== this._run) return;
      if (!this.paused()) await this._look();
      if (run === this._run) this._next(run);
    }, this._every());
  }
  _every() {
    const now = this.now(), early = now - this._openedAt < SEARCH_FOR;
    if (this.watching) {
      const tv = this.get(this.watching);
      if (this._play || now - this._sentAt < TOUCH_FOR) return WATCH_TOUCH;
      return tv && !tv.gone ? WATCH : early ? LIST_SEARCH : LIST_ALIVE;
    }
    return this.tvs.length ? LIST_ALIVE : early ? LIST_SEARCH : LIST_NONE;
  }
  async _look() {
    if (!this.sync.signedIn) { this.tvs = []; this._emit(); return; }
    try { await (this.watching ? this._one(this.watching) : this._list()); this.err = ''; } catch (e) { this.err = /QUOTA/.test(String(e && e.message)) ? 'QUOTA' : 'NET'; }
    this._checkPlay();
    this._emit();
  }

  async _list() {
    // As TVs atendidas por um computador (`via`) ficam de fora: as deste já aparecem na busca pela rede.
    const docs = ((await this.sync.remoteList()) || []).filter((d) => d && !d.via && !d.share);
    const r = trackPresence(this._seen, docs, this.now());
    this._seen = r.seen;
    this.tvs = r.alive.map(({ via, fresh, ...tv }) => tv);
    if (docs.some((d) => !d.off)) this._wake(); // conta sem TV: não grava nada
  }
  // Controle aberto: acompanha só aquela TV. Se ela some, continua na tela como "desligada" e volta se responder.
  async _one(id) {
    this._wake();
    const d = await this.sync.remoteGet('tv', id), tv = this.get(id);
    if (!tv) return;
    if (!d) { tv.gone = true; return; }
    const e = seeTv(this._seen[id], d, this.now());
    this._seen[id] = e;
    if (!isAlive(e, d, this.now())) { tv.gone = true; return; }
    Object.assign(tv, { gone: false, state: cleanState(d.state), ack: Number(d.ack) || 0, beat: e.beat, seenAt: e.seenAt });
  }
  // Avisa as TVs da conta que há alguém olhando (sem isto elas dormem para não gastar a conta).
  _wake() {
    if (this.now() - this._wokeAt < WAKE_EVERY) return;
    this._wokeAt = this.now();
    Promise.resolve(this.sync.remotePut('wake', '', { at: this.now() })).catch(() => { this._wokeAt = -Infinity; });
  }

  // ---- comandos
  async command(id, type, args) {
    const tv = this.get(id);
    if (!tv) throw new Error('TV_GONE');
    const cmd = makeCommand(type, args, nextSeq(this.now(), tv.ack, this._lastOut[tv.id]));
    if (!cmd) throw new Error('BAD_COMMAND');
    if (type === 'play') { this._play = { id: tv.id, args: cmd.a, n: cmd.n, at: this.now(), tries: 1, readAt: 0 }; this.problem = null; }
    else if (type === 'stop') this._play = null;
    try { await this._put(tv.id, cmd); } catch (e) { if (type === 'play') this._play = null; throw e; }
    if (this.watching) this._soon();
    return true;
  }
  async _put(id, cmd) {
    this._lastOut[id] = cmd.n;
    this._out[id] = pushCommand(this._out[id], cmd);
    this._sentAt = this.now();
    if (!(await this.sync.remotePut('cmd', id, { cmds: this._out[id] }))) throw new Error('NOT_SIGNED_IN');
  }
  _soon() { const run = this._run; clearTimeout(this._timer); this._next(run); }

  // O "tocar" pegou? Uma TV que acabou de acordar descarta o que achou na fila (pode ser velho): manda mais uma vez.
  // Se ela leu duas vezes e não tocou, não tem o canal (outra conta do Telegram, ou ainda na tela de entrada).
  _checkPlay() {
    const p = this._play; if (!p) return;
    const tv = this.get(p.id), s = tv && tv.state, now = this.now();
    if (tv && !tv.gone && s.st !== 'idle' && s.c === p.args.c && s.l === p.args.l) { this._play = null; return; }
    const fail = (code) => { this._play = null; this.problem = { id: p.id, code }; };
    if (tv && !tv.gone && tv.ack >= p.n) {
      if (!p.readAt) { p.readAt = now; return; }
      if (now - p.readAt < (s.st === 'idle' ? SKIPPED : SKIPPED_BUSY)) return;
      if (p.tries > 1 || s.st !== 'idle') return fail('NO_CHANNEL');
      const cmd = makeCommand('play', p.args, nextSeq(now, tv.ack, this._lastOut[p.id]));
      Object.assign(p, { n: cmd.n, tries: 2, readAt: 0, at: now });
      this._put(p.id, cmd).catch(() => { if (this._play === p) { fail('NO_ANSWER'); this._emit(); } });
    } else if (now - p.at > GIVE_UP) fail('NO_ANSWER');
  }
}

module.exports = { TvClient };
