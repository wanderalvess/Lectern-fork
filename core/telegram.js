const { messageToLesson, messageToComic, messageToNews, messageToAudio, messageToPhoto, cleanTitle } = require('./lessons');
const { cbrToCbz } = require('./comics-archive');
const { isIndexText, parseIndex, lessonTag } = require('./course-index');
const { isMoviePost, parseMoviePost, matchPosts, postRanges, parseEpisode, episodeTitle, episodeSection, episodeInfo, episodeLabel } = require('./movies');
const { translate } = require('../renderer/i18n');

class Emitter {
  constructor() { this._ev = new Map(); }
  on(event, fn) {
    if (!this._ev.has(event)) this._ev.set(event, new Set());
    this._ev.get(event).add(fn);
    return this;
  }
  off(event, fn) {
    this._ev.get(event)?.delete(fn);
    return this;
  }
  emit(event, ...args) {
    for (const fn of this._ev.get(event) || []) fn(...args);
  }
}

const REQ = 512 * 1024; // tamanho de cada requisição ao Telegram (deve dividir 1MB)
const MSG_TTL = 60 * 60 * 1000; // referência expirada é renovada automaticamente (FILE_REFERENCE_*)
const COUNT_TTL = 6 * 60 * 60 * 1000;
// Reverificação do índice em segundo plano (abrir o módulo com "Atualizar aulas" força na hora).
const INDEX_NO_TTL = 7 * 24 * 60 * 60 * 1000;
const INDEX_YES_TTL = 7 * 24 * 60 * 60 * 1000;
const MEDIA_KINDS = ['movie', 'series', 'anime', 'video', 'sports'];
const AHEAD = 4; // pedaços de 512KB baixados em paralelo à frente do player
const CHUNK_CACHE_BYTES = 128 * 1024 * 1024;

const floodWait = (e) => {
  const m = /FLOOD_WAIT_(\d+)|wait of (\d+) seconds/i.exec((e && (e.errorMessage || e.message)) || '');
  return m ? Number(m[1] || m[2]) : 0;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const safeName = (s) => String(s).replace(/[^0-9a-zA-Z_-]/g, '_');

function limiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || !queue.length) return;
    active++;
    const { fn, res, rej } = queue.shift();
    fn().then(res, rej).finally(() => { active--; next(); });
  };
  // `high`: fura a fila (o que o player pede agora passa na frente do que é só pré-carga).
  return (fn, high = false) => new Promise((res, rej) => { queue[high ? 'unshift' : 'push']({ fn, res, rej }); next(); });
}

// O Telegram respondeu que esta sessão não vale mais. Queda de rede, espera (FLOOD) e erro do servidor não entram aqui.
const sessionEnded = (e) => !!e && (Number(e.code) === 401 || /AUTH_KEY_(UNREGISTERED|INVALID|DUPLICATED|PERM_EMPTY)|SESSION_(REVOKED|EXPIRED)|USER_DEACTIVATED|API_ID_INVALID/.test(e.errorMessage || e.message || ''));

class TelegramService extends Emitter {
  constructor({ store, thumbCache, maxParallel = 8, ahead = AHEAD, senders = 0, patchMdat = false, device = '' }) {
    super();
    this.store = store;
    this._device = device; // nome do aparelho na lista de sessões do Telegram (a TV se apresenta como "Lectern TV")
    this.thumbCache = thumbCache || {
      _m: new Map(),
      has(k) { return this._m.has(k) ? k : null; },
      get(k) { return this._m.get(k) || null; },
      set(k, buf) { this._m.set(k, buf); return k; },
    };
    this.client = null;
    this.dialogs = new Map(); // courseId -> {input, title, ...}
    this._msgCache = new Map();
    this._batch = new Map();
    this._pendingAsk = new Map();
    this._limit = limiter(3);
    this._dl = limiter(maxParallel); // downloads de pedaços de vídeo simultâneos (todas as aulas)
    this._ahead = ahead; // pedaços baixados à frente do player
    this._patchMdat = patchMdat; // junta os blocos `mdat` do MP4 em um só (ver _maybePatchMdat)
    this._senders = senders; // conexões extras ao DC de arquivos (0 = só o caminho padrão do GramJS)
    this._chunks = new Map(); // `${courseId}:${msgId}:${i}` -> Buffer (LRU)
    this._chunkBytes = 0;
    this._inflight = new Map();
    this._countQueue = [];
    this._counting = false;
    this._indexQueue = [];
    this._indexing = false;
    this._busyUntil = 0;
    this.loggedIn = false;
    this.auth = ''; // última abertura: 'ok' | 'ended' (o Telegram recusou a sessão) | 'unreachable' (não deu para perguntar)
  }

  // Messages follow the language chosen in the app.
  t(key, vars) { return translate(this.store.data.settings.lang, key, vars); }

  hasCredentials() {
    return !!(this.store.getSecret('apiId') && this.store.getSecret('apiHash'));
  }

  saveCredentials(apiId, apiHash) {
    const id = parseInt(apiId, 10);
    if (!id || !/^[0-9a-f]{32}$/i.test(String(apiHash).trim())) {
      throw new Error(this.t('tg.badCreds'));
    }
    this.store.setSecret('apiId', id);
    this.store.setSecret('apiHash', String(apiHash).trim());
  }

  _newClient() {
    const { TelegramClient } = require('telegram');
    const { StringSession } = require('telegram/sessions');
    const apiId = parseInt(this.store.getSecret('apiId'), 10);
    const apiHash = this.store.getSecret('apiHash');
    const session = new StringSession(this.store.getSecret('session') || '');
    return new TelegramClient(session, apiId, apiHash, {
      connectionRetries: 5,
      baseLogger: undefined,
      useWSS: typeof window !== 'undefined',
      ...(this._device ? { deviceModel: this._device } : {}),
    });
  }

  // Devolve se dá para usar o Telegram agora. `false` com auth 'unreachable' não é falta de login: a sessão continua
  // salva e basta tentar de novo. (checkAuthorization da biblioteca responde `false` para qualquer erro.)
  async init() {
    this.auth = '';
    if (!this.hasCredentials()) return false;
    const old = this.client;
    const client = (this.client = this._newClient());
    if (old) { try { Promise.resolve(old.disconnect()).catch(() => {}); } catch {} }
    client.setLogLevel && client.setLogLevel('none');
    if (!this.store.getSecret('session')) return false;
    let auth;
    try {
      await client.connect();
      await client.invoke(new (require('telegram').Api.updates.GetState)());
      auth = 'ok';
    } catch (e) {
      auth = sessionEnded(e) ? 'ended' : 'unreachable';
    }
    if (this.client !== client) return this.loggedIn; // outra tentativa começou depois desta
    this.auth = auth;
    this.loggedIn = auth === 'ok';
    return this.loggedIn;
  }

  // A pessoa preferiu entrar de novo em vez de esperar a conexão: esquece a sessão só neste aparelho.
  async forgetSession() {
    const old = this.client;
    this.client = null;
    this.loggedIn = false;
    this.auth = '';
    this.store.delSecret('session');
    if (old) { try { Promise.resolve(old.disconnect()).catch(() => {}); } catch {} }
    return true;
  }

  // ---------- login (telefone -> código -> senha 2FA opcional)
  _ask(kind, extra) {
    return new Promise((resolve) => {
      this._pendingAsk.set(kind, resolve);
      this.emit('event', { type: 'login-ask', kind, ...extra });
    });
  }

  submit(kind, value) {
    const r = this._pendingAsk.get(kind);
    if (r) { this._pendingAsk.delete(kind); r(value); }
  }

  async login() {
    if (!this.client) this.client = this._newClient();
    this.client.setLogLevel && this.client.setLogLevel('none');
    await this.client.start({
      phoneNumber: () => this._ask('phone'),
      phoneCode: () => this._ask('code'),
      password: (hint) => this._ask('password', { hint: hint || '' }),
      onError: (err) => {
        const msg = (err && (err.errorMessage || err.message)) || String(err);
        this.emit('event', { type: 'login-error', message: msg });
        return /API_ID_INVALID|AUTH_USER_CANCEL/.test(msg); // true = abortar
      },
    });
    this.store.setSecret('session', this.client.session.save());
    this.loggedIn = true;
    this.emit('event', { type: 'login-done' });
  }

  // ---------- login por QR: este aparelho (a TV) mostra o QR e outro, já logado, aprova
  // Emite `login-qr` { token (base64url), ttl (ms) } a cada token novo; o token vence em ~30 s e é renovado sozinho.
  // Termina com `login-done`. Com senha de duas etapas, pede a senha pelo mesmo `login-ask` do login por número.
  async qrLogin() {
    const { Api } = require('telegram');
    if (!this.client) this.client = this._newClient();
    const client = this.client;
    client.setLogLevel && client.setLogLevel('none');
    const run = (this._qrRun = {});
    const live = () => this._qrRun === run;
    const apiId = parseInt(this.store.getSecret('apiId'), 10);
    const apiHash = this.store.getSecret('apiHash');
    const is = (o, name) => !!o && o.className === name;
    let wake = null;
    const onUpdate = (u) => { if (is(u, 'UpdateLoginToken') && wake) wake(); };
    const needsPassword = (e) => /SESSION_PASSWORD_NEEDED/.test((e && (e.errorMessage || e.message)) || '');
    const withPassword = () => client.signInWithPassword({ apiId, apiHash }, {
      password: (hint) => this._ask('password', { hint: hint || '' }),
      onError: (err) => {
        const msg = (err && (err.errorMessage || err.message)) || String(err);
        this.emit('event', { type: 'login-error', message: msg });
        return !live() || /AUTH_USER_CANCEL/.test(msg);
      },
    });
    try {
      if (!client.connected) await client.connect();
      client.addEventHandler(onUpdate);
      for (;;) {
        if (!live()) return false;
        let res;
        try {
          res = await client.invoke(new Api.auth.ExportLoginToken({ apiId, apiHash, exceptIds: [] }));
          if (is(res, 'auth.LoginTokenMigrateTo')) { // a conta mora em outro data center: troca e importa o token lá
            await client._switchDC(res.dcId);
            res = await client.invoke(new Api.auth.ImportLoginToken({ token: res.token }));
          }
        } catch (e) {
          if (!needsPassword(e)) throw e;
          await withPassword();
          res = { className: 'auth.LoginTokenSuccess' };
        }
        if (!live()) return false;
        if (is(res, 'auth.LoginTokenSuccess')) break;
        if (!is(res, 'auth.LoginToken')) throw new Error('QR_UNEXPECTED');
        // o relógio da TV pode estar errado: a espera fica entre 5 e 30 s, seja qual for o `expires`
        const ttl = Math.max(5000, Math.min(30000, Number(res.expires) * 1000 - Date.now() - 1000 || 30000));
        this.emit('event', { type: 'login-qr', token: Buffer.from(res.token).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), ttl });
        await new Promise((resolve) => { const tm = setTimeout(resolve, ttl); wake = () => { clearTimeout(tm); resolve(); }; run.stop = wake; });
        wake = null;
      }
      this.store.setSecret('session', client.session.save());
      this.loggedIn = true;
      this.emit('event', { type: 'login-done' });
      return true;
    } catch (e) {
      if (live()) this.emit('event', { type: 'login-qr-error', message: (e && (e.errorMessage || e.message)) || String(e) });
      return false;
    } finally {
      try { client.removeEventHandler(onUpdate); } catch {}
      if (live()) this._qrRun = null;
    }
  }

  // Para de renovar o QR (a pessoa escolheu entrar com o número, ou saiu da tela).
  qrLoginStop() {
    const run = this._qrRun;
    this._qrRun = null;
    if (run && run.stop) run.stop();
  }

  // ---------- o outro lado: este aparelho, já logado, aprova o QR mostrado na TV
  // `token`: bytes ou base64url. Devolve o aparelho que acabou de entrar (para "TVs conectadas").
  async acceptLoginToken(token) {
    const { Api } = require('telegram');
    const raw = typeof token === 'string' ? Buffer.from(token.replace(/-/g, '+').replace(/_/g, '/'), 'base64') : Buffer.from(token);
    const a = await this.client.invoke(new Api.auth.AcceptLoginToken({ token: raw }));
    return this._session(a);
  }

  _session(a) {
    return { hash: String(a.hash), device: a.deviceModel || '', platform: a.platform || '', app: a.appName || '', current: !!a.current, active: Number(a.dateActive) || 0, where: [a.country, a.region].filter(Boolean).join(', ') };
  }

  // Aparelhos com sessão aberta na conta (os mesmos de Ajustes > Dispositivos no Telegram).
  async listSessions() {
    const { Api } = require('telegram');
    const r = await this.client.invoke(new Api.account.GetAuthorizations());
    return (r.authorizations || []).map((a) => this._session(a));
  }

  async endSession(hash) {
    const { Api } = require('telegram');
    await this.client.invoke(new Api.account.ResetAuthorization({ hash: require('big-integer')(String(hash)) }));
    return true;
  }

  async logout() {
    this.qrLoginStop();
    try { if (this.client) await this.client.invoke(new (require('telegram').Api.auth.LogOut)()); } catch {}
    try { if (this.client) await this.client.disconnect(); } catch {}
    this.client = null;
    this.loggedIn = false;
    this.dialogs.clear();
    this._msgCache.clear();
    this._chunks.clear();
    this._chunkBytes = 0;
    this.store.delSecret('session');
  }

  async me() {
    const u = await this.client.getMe();
    return { name: [u.firstName, u.lastName].filter(Boolean).join(' '), username: u.username || '' };
  }

  // ---------- canais = módulos
  async _loadDialogs() {
    const list = await this.client.getDialogs({ limit: 1000 });
    this.dialogs.clear();
    const includeGroups = !!this.store.data.settings.includeGroups;
    const out = [];
    for (const d of list) {
      if (!d.isChannel && !(includeGroups && d.isGroup)) continue;
      if (!includeGroups && d.entity && d.entity.megagroup) continue;
      const id = String(d.id);
      this.dialogs.set(id, { input: d.inputEntity, entity: d.entity });
      out.push({
        id,
        title: d.title || d.name || this.t('tg.noName'),
        username: (d.entity && d.entity.username) || '',
        isGroup: !!(d.entity && d.entity.megagroup),
        participants: (d.entity && d.entity.participantsCount) || 0,
      });
    }
    return out;
  }

  // Só canais com mensagem de índice viram módulos. `index`: true | false | null (ainda verificando).
  async listCourses() {
    const courses = await this._loadDialogs();
    const now = Date.now();
    this._indexQueue = [];
    this._countQueue = [];
    for (const c of courses) {
      const ix = this.store.data.index[c.id];
      const hid = (this.store.data.hidden || {})[c.id];
      c.hidden = !!(hid && hid.on);
      c.hasIndex = !!(this.store.data.index[c.id] && this.store.data.index[c.id].ok);
      c.library = this._isLibrary(c.id);
      c.index = c.library ? true : ix ? ix.ok : null;
      c.kind = c.library ? this._kindOf(c.id, c.title) : (c.hasIndex ? 'course' : null);
      if (((this.store.data.kinds || {})[c.id] || {}).kind === 'none') { c.kind = null; c.index = false; } // "Não mostrar" vale até para canal com índice
      if (((this.store.data.kinds || {})[c.id] || {}).kind === 'comic') { c.kind = 'comic'; c.index = false; c.library = false; } // canal de quadrinhos
      const picked = ((this.store.data.kinds || {})[c.id] || {}).kind;
      if (picked === 'photos' || picked === 'audio') { c.kind = picked; c.index = false; c.library = false; } // galeria de fotos e player de áudio
      if (picked === 'news' || picked === 'deals' || picked === 'recipes' || picked === 'jobs') { c.kind = picked; c.index = false; c.library = false; } // canais de texto (feed): notícias, promoções
      if (picked === 'book') { c.kind = 'comic'; c.reading = 'book'; c.index = false; c.library = false; } // livros: mesma leitura dos quadrinhos (PDF, EPUB, CBZ)
      const stale = !c.library && !c.hidden && (!ix || now - ix.at > (ix.ok ? INDEX_YES_TTL : INDEX_NO_TTL));
      if (stale) this._indexQueue.push(c.id);
      const cached = this.store.data.counts[c.id];
      c.count = cached ? cached.n : null;
      c.meta = this._meta(c.id);
      if (c.index && (!cached || now - cached.at > COUNT_TTL)) this._countQueue.push(c.id);
    }
    this._indexTotal = this._indexQueue.length;
    this._runIndexer();
    this._runCounter();
    if (!this._warmed) { this._warmed = true; this._warmup(); }
    return courses;
  }

  // A 1ª conexão ao servidor de arquivos do Telegram leva alguns segundos; abre-a já na
  // inicialização, baixando o começo da aula de "Continuar assistindo".
  async _warmup() {
    const last = this.store.data.last;
    if (!last || /^(gd|pc):/.test(String(last.courseId))) return; // aula do Drive ou vídeo do computador não precisa
    try { await this.prefetch(String(last.courseId), Number(last.lessonId)); } catch {}
  }

  // Procura a mensagem de índice entre as fixadas; junta as partes vizinhas (índices longos
  // são divididos em várias mensagens seguidas).
  async _findIndex(courseId) {
    const { Api } = require('telegram');
    const peer = await this._peer(courseId);
    const pins = await this.client.getMessages(peer, { filter: new Api.InputMessagesFilterPinned(), limit: 20 });
    const isText = (m) => m && m.message && !(m.media && m.media.document);
    const hits = pins.filter((m) => isText(m) && isIndexText(m.message));
    if (!hits.length) return null;
    // Vizinhos via histórico (messages.getHistory) — não disputa o limite de taxa de
    // channels.getMessages, que é o que o player usa.
    const lo = Math.min(...hits.map((h) => h.id)), hi = Math.max(...hits.map((h) => h.id));
    const around = hi - lo > 200 ? hits : await this.client.getMessages(peer, { offsetId: hi + 9, limit: hi - lo + 18 });
    const byId = new Map(around.concat(hits).map((m) => [m.id, m]));
    const parts = [...byId.values()].filter((m) => isText(m) && isIndexText(m.message)).sort((a, b) => a.id - b.id);
    return parts.map((m) => m.message).join('\n');
  }

  // Canais que o usuário marcou como "biblioteca" (filmes/séries), sem índice de curso.
  _isLibrary(courseId) {
    const k = (this.store.data.kinds || {})[courseId];
    if (k) return MEDIA_KINDS.includes(k.kind); // a escolha explícita vale mais que a marca antiga
    return !!(this.store.data.library && this.store.data.library[courseId]);
  }

  // Tipo do canal (filme, série, anime, vídeo). Sem escolha explícita, sugere pelo que já foi carregado.
  _kindOf(courseId, title = '') {
    const k = (this.store.data.kinds || {})[courseId];
    if (k && MEDIA_KINDS.includes(k.kind)) return k.kind;
    const items = (this.store.data.lessons[courseId] || {}).items || [];
    const n = items.length;
    let kind = 'video';
    if (n) {
      const eps = items.filter((l) => /Temporada \d+$/.test(l.section || '')).length;
      const movies = items.filter((l) => l.year).length;
      if (eps / n > 0.5) kind = 'series';
      else if (movies / n > 0.3) kind = 'movie';
    }
    if (kind === 'series' && /anime|ani\s?cat|mang[aá]|kaiju|dragon ball|one piece|naruto|bleach|shingeki|bebop/i.test(title)) kind = 'anime';
    return kind;
  }

  // Escolhe o tipo do canal. 'course' e 'none' tiram do modo biblioteca.
  setKind(courseId, kind) {
    if (![...MEDIA_KINDS, 'comic', 'book', 'news', 'deals', 'recipes', 'jobs', 'photos', 'audio', 'course', 'none'].includes(kind)) throw new Error('tipo inválido: ' + kind);
    (this.store.data.kinds ||= {})[courseId] = { kind, at: Date.now() };
    delete this.store.data.lessons[courseId]; // recalcula títulos e temporadas
    delete this.store.data.counts[courseId];
    this.store.save();
    return kind;
  }

  setLibrary(courseId, on) {
    const lib = (this.store.data.library ||= {});
    if (on) lib[courseId] = true; else delete lib[courseId];
    delete this.store.data.lessons[courseId]; // recalcula títulos e temporadas
    delete this.store.data.counts[courseId];
    this.store.save();
    return !!on;
  }

  // Associa cada vídeo ao post de texto anterior (título, ano, gênero, sinopse).
  _applyMoviePosts(courseId, items, posts) {
    const byVideo = matchPosts(posts, items.map((l) => l.id));
    for (const l of items) {
      const p = byVideo.get(l.id);
      if (!p) {
        const ep = parseEpisode(l.caption || l.fileName);
        if (ep) {
          l.title = episodeTitle(ep);
          l.section = episodeSection(ep);
        }
        continue;
      }
      const info = parseMoviePost(p.text);
      if (info.title) l.title = info.title;
      l.caption = p.text;
      l.year = info.year;
      l.audio = info.audio;
      l.genres = info.genres;
      l.section = info.genres[0] || '';
    }
  }

  async _checkIndex(courseId) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const text = await this._findIndex(courseId);
        this.store.data.index[courseId] = text ? { ok: true, at: Date.now(), text } : { ok: false, at: Date.now() };
        this.store.save();
        return !!text;
      } catch (e) {
        const w = floodWait(e);
        if (!w || attempt) throw e;
        await sleep((w + 1) * 1000);
      }
    }
    return false;
  }

  async _runIndexer() {
    if (this._indexing) return;
    this._indexing = true;
    let done = 0;
    const worker = async () => {
      while (this._indexQueue.length) {
        while (Date.now() < this._busyUntil) await sleep(1000); // vídeo/aulas têm prioridade
        if (!this._indexQueue.length) break;
        const id = this._indexQueue.shift();
        let ok = null;
        try { ok = await this._checkIndex(id); } catch { /* tenta de novo na próxima abertura */ }
        done++;
        this.emit('event', { type: 'course-index', id, ok, done, total: this._indexTotal, pending: this._indexQueue.length });
        if (ok) { this._countQueue.push(id); this._runCounter(); }
        await sleep(300);
      }
    };
    try { await Promise.all([worker(), worker(), worker()]); } finally { this._indexing = false; }
  }

  // Marca uso interativo (player, lista de aulas): pausa as tarefas de fundo por alguns segundos.
  busy(ms = 15000) {
    this._busyUntil = Math.max(this._busyUntil || 0, Date.now() + ms);
  }

  // Resumo para os cards: nº de módulos (seções do índice) e duração total das aulas já carregadas.
  _meta(courseId) {
    const cache = this.store.data.lessons[courseId];
    const duration = cache ? cache.items.reduce((s, l) => s + (l.duration || 0), 0) : 0;
    let modules = 0;
    try { modules = new Set(Object.values(this._sections(courseId)).map((s) => s.section).filter(Boolean)).size; } catch {}
    return { duration, modules };
  }

  _sections(courseId) {
    const ix = this.store.data.index[courseId];
    return ix && ix.text ? parseIndex(ix.text) : {};
  }

  async _runCounter() {
    if (this._counting) return;
    this._counting = true;
    const { Api } = require('telegram');
    while (this._countQueue.length) {
      while (Date.now() < this._busyUntil) await sleep(1000);
      const id = this._countQueue.shift();
      try {
        const peer = await this._peer(id);
        const r = await this.client.getMessages(peer, { filter: new Api.InputMessagesFilterVideo(), limit: 0 });
        const n = r.total || 0;
        this.store.data.counts[id] = { n, at: Date.now() };
        this.store.save();
        this.emit('event', { type: 'course-count', id, count: n });
      } catch (e) {
        const w = floodWait(e);
        if (w) await sleep((w + 1) * 1000);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    this._counting = false;
  }

  async _peer(courseId) {
    if (!this.dialogs.has(courseId)) await this._loadDialogs();
    const d = this.dialogs.get(courseId);
    if (!d) throw new Error(this.t('tg.channelNotFound', { id: courseId }));
    return d.input;
  }

  // ---------- aulas = vídeos do canal
  async getLessons(courseId, { refresh = false, onPartial = null, shouldStop = null } = {}) {
    this.busy();
    const { Api } = require('telegram');
    const cache = this.store.data.lessons[courseId];
    const peer = await this._peer(courseId);
    const useCache = cache && !refresh;
    const items = useCache ? cache.items.slice() : [];
    const minId = useCache ? cache.maxId : 0;
    let maxId = useCache ? cache.maxId : 0;
    const fresh = [];
    const asc = !useCache || !!(cache && cache.partial); // do começo ao fim: pode salvar pontos no caminho
    let chunk = []; // vídeos lidos desde o último ponto salvo
    const isLib = this._isLibrary(courseId);
    if (useCache && onPartial && items.length) { const sec1 = this._sections(courseId); try { onPartial(items.map((l) => { const s2 = sec1[lessonTag(l.caption)]; return s2 ? { ...l, section: s2.section, sub: s2.sub } : l; })); } catch {} }
    const iter = this.client.iterMessages(peer, {
      filter: new Api.InputMessagesFilterVideo(),
      limit: 50000,
      minId,
      reverse: asc, // 1ª leitura: do começo ao fim, para ir mostrando a lista; com cache só buscamos as novas
    });
    // Ponto salvo: a indexação não se perde se o app fechar no meio; da próxima vez continua de onde parou.
    const checkpoint = async (final) => {
      if (!chunk.length) return;
      const seen0 = new Set(items.map((l) => l.id));
      for (const l of chunk) if (!seen0.has(l.id)) items.push(l);
      chunk = [];
      if (!final) {
        items.sort((a, b) => a.id - b.id);
        this.store.data.lessons[courseId] = { maxId, items: items.slice(), syncedAt: Date.now(), partial: true, postsMax: (cache && cache.postsMax) || 0 };
        this.store.save();
      }
    };
    let lastEmit = Date.now();
    for await (const m of iter) {
      const l = messageToLesson(m, courseId);
      if (!l) continue;
      fresh.push(l);
      chunk.push(l);
      this._msgCache.set(courseId + ':' + m.id, { t: Date.now(), m });
      if (!useCache ? m.id > maxId : m.id > maxId) maxId = m.id;
      if (asc && chunk.length >= 1500) await checkpoint(false);
      if (shouldStop && shouldStop()) { if (asc) await checkpoint(false); throw new Error('CANCELLED'); } // saiu do canal: guarda o que leu e para
      if (onPartial && Date.now() - lastEmit > 700) {
        lastEmit = Date.now();
        const sec0 = this._sections(courseId);
        const part = items.concat(chunk).map((x, i) => { const s2 = sec0[lessonTag(x.caption)]; const y = x.title ? x : { ...x, title: this.t('tg.lessonN', { n: i + 1 }) }; return s2 ? { ...y, section: s2.section, sub: s2.sub } : y; });
        try { onPartial(part); } catch {}
      }
    }
    await checkpoint(true);
    if (isLib && fresh.length) { items.sort((x, y) => x.id - y.id); this.store.data.lessons[courseId] = { maxId, items: items.slice(), syncedAt: Date.now(), partial: true, postsMax: (cache && cache.postsMax) || 0 }; this.store.save(); } // lista completa já fica salva
    // Títulos/sinopses vêm dos posts de texto do canal: lidos depois da lista, em partes e com ponto salvo (postsMax).
    let postsMax = (cache && cache.postsMax) || 0;
    if (isLib) {
      if (onPartial && items.length && fresh.length) { try { onPartial(items.map((x) => (x.title ? x : { ...x, title: x.fileName || x.caption || '' }))); } catch {} } // a lista aparece já; as sinopses chegam depois
      const todo = items.filter((l) => l.id > postsMax).sort((a, b) => a.id - b.id);
      for (let i = 0; i < todo.length; i += 1500) {
        if (shouldStop && shouldStop()) throw new Error('CANCELLED');
        const part = todo.slice(i, i + 1500);
        const posts = [];
        const hi = part[part.length - 1].id;
        // Só o que está perto dos vídeos: com 3 vídeos num canal de milhares de mensagens, ler tudo levava mais de um minuto.
        const ranges = postRanges(part.map((l) => l.id));
        for (let k = 0; k < ranges.length; k++) {
          if (shouldStop && shouldStop()) throw new Error('CANCELLED');
          if (k >= 20) await sleep(500); // muitos trechos: respeita o ritmo do Telegram
          const [from, to] = ranges[k];
          for await (const m of this.client.iterMessages(peer, { limit: Math.min(8000, to - from + 1), minId: from - 1, maxId: to + 1 })) {
            if (m && m.message && !(m.media && m.media.document) && isMoviePost(m.message)) posts.push({ id: m.id, text: m.message });
          }
        }
        this._applyMoviePosts(courseId, part, posts);
        postsMax = hi;
        this.store.data.lessons[courseId] = { maxId, items: items.slice().sort((a, b) => a.id - b.id), syncedAt: Date.now(), partial: i + 1500 < todo.length || undefined, postsMax };
        this.store.save();
        if (onPartial) { try { onPartial(items.slice().sort((a, b) => a.id - b.id).map((x) => (x.title ? x : { ...x, title: x.fileName || x.caption || '' }))); } catch {} }
      }
    }
    items.sort((a, b) => a.id - b.id);
    items.forEach((l, i) => { if (!l.title) l.title = this.t('tg.lessonN', { n: i + 1 }); });
    this.store.data.lessons[courseId] = { maxId, items, syncedAt: Date.now(), postsMax };
    this.store.data.counts[courseId] = { n: items.length, at: Date.now() };
    this.store.save();
    if (refresh) { try { await this._checkIndex(courseId); } catch {} }
    // Seção/submódulo de cada aula, conforme o índice do canal.
    const sec = this._sections(courseId);
    const kind = isLib ? this._kindOf(courseId, '') : '';
    // Vídeos fixados no canal de filmes/séries costumam ser avisos ou propaganda: não entram na lista.
    let pinned = new Set();
    if (isLib) {
      const pc = (this.store.data.pinned ||= {});
      if (!pc[courseId] || refresh) {
        try {
          const pins = await this.client.getMessages(peer, { filter: new Api.InputMessagesFilterPinned(), limit: 20 });
          pc[courseId] = pins.filter((m) => m && m.media && m.media.document).map((m) => m.id);
          this.store.save();
        } catch { /* sem a lista de fixados, nada é escondido */ }
      }
      pinned = new Set(pc[courseId] || []);
    }
    return items.filter((l0) => !pinned.has(l0.id)).map((l0) => {
      let l = !isLib && l0.caption ? { ...l0, title: cleanTitle(l0.caption, l0.fileName, '') || l0.title } : l0; // títulos recalculados (listas antigas tinham "ext")
      if (isLib && (kind === 'series' || kind === 'anime')) { const e = episodeInfo(l0.caption, l0.fileName); if (e) l = { ...l0, title: episodeLabel(e), section: e.season ? 'Temporada ' + e.season : (l0.section || '') }; } // série/anime: temporada e episódio da legenda
      if (l.title && /[​-‏⁠﻿]/.test(l.title)) l = { ...l, title: l.title.replace(/[​-‏⁠﻿]/g, '').trim() };
      const s = sec[lessonTag(l.caption)];
      return s ? { ...l, section: s.section, sub: s.sub } : l;
    });
  }

  // ---------- materiais (arquivos que não são vídeo: .zip, .pdf, ...)
  async getMaterials(courseId) {
    this.busy();
    const { Api } = require('telegram');
    const peer = await this._peer(courseId);
    const msgs = await this.client.getMessages(peer, { filter: new Api.InputMessagesFilterDocument(), limit: 200 });
    const out = [];
    for (const m of msgs) {
      const doc = m && m.media && m.media.document;
      if (!doc || messageToLesson(m, courseId)) continue;
      const attrs = doc.attributes || [];
      if (attrs.some((a) => a.className === 'DocumentAttributeSticker' || a.className === 'DocumentAttributeAnimated')) continue;
      const f = attrs.find((a) => a.className === 'DocumentAttributeFilename');
      this._msgCache.set(courseId + ':' + m.id, { t: Date.now(), m });
      out.push({
        id: m.id,
        courseId,
        date: m.date,
        fileName: (f && f.fileName) || `arquivo-${m.id}`,
        caption: m.message || '',
        size: Number(doc.size) || 0,
        mime: doc.mimeType || '',
      });
    }
    out.sort((a, b) => a.id - b.id);
    return out;
  }

  // ---------- quadrinhos (.cbz / .cbr / .pdf do canal), em ordem de envio
  async getComics(courseId) {
    this.busy();
    const { Api } = require('telegram');
    const peer = await this._peer(courseId);
    const out = [];
    for await (const m of this.client.iterMessages(peer, { filter: new Api.InputMessagesFilterDocument(), limit: 50000 })) {
      const c = messageToComic(m, courseId);
      if (!c) continue;
      this._msgCache.set(courseId + ':' + m.id, { t: Date.now(), m });
      out.push(c);
    }
    out.sort((a, b) => a.id - b.id);
    return out;
  }

  // Quadrinhos em páginas (canais podem ter dezenas de milhares): da mais nova para a mais antiga.
  // `search` usa a busca do próprio Telegram (nome do arquivo e legenda). Devolve também de onde continuar.
  async getComicsPage(courseId, { limit = 60, offsetId = 0, search = '' } = {}) {
    this.busy();
    const { Api } = require('telegram');
    const SCAN = 300; // mensagens-documento olhadas por página (nem todas são quadrinhos)
    const run = async () => {
      const peer = await this._peer(courseId);
      const items = [];
      let last = 0, scanned = 0;
      for await (const m of this.client.iterMessages(peer, { filter: new Api.InputMessagesFilterDocument(), limit: SCAN, offsetId: Number(offsetId) || 0, search: search || undefined })) {
        scanned++;
        last = m.id;
        const c = messageToComic(m, courseId);
        if (!c) continue;
        this._msgCache.set(courseId + ':' + m.id, { t: Date.now(), m });
        items.push(c);
        if (items.length >= limit) break;
      }
      return { items, nextOffset: last, done: scanned < SCAN && items.length < limit };
    };
    return this._withReconnect(run);
  }

  // O gramjs não tem limite de tempo por requisição e dorme em silêncio em FLOOD_WAIT (<=60 s) ou
  // com o WSS parado; se passar de 15 s, derruba a conexão, reconecta e tenta uma vez de novo.
  async _withReconnect(run) {
    const withTimeout = (p, ms) => { let to; return Promise.race([p, new Promise((_, rej) => { to = setTimeout(() => rej(new Error('timeout')), ms); })]).finally(() => clearTimeout(to)); };
    try {
      return await withTimeout(run(), 15000);
    } catch (e) {
      if (!/timeout/.test(String(e && e.message))) throw e;
      try { await this.client.disconnect(); } catch {}
      await withTimeout(this.client.connect(), 10000);
      return await withTimeout(run(), 20000);
    }
  }

  // Feed de um canal de notícias, da mensagem mais nova para a mais antiga. Sem filtro de mídia: o que importa é o texto.
  async getFeedPage(courseId, { limit = 30, offsetId = 0, search = '' } = {}) {
    this.busy();
    const run = async () => {
      const peer = await this._peer(courseId);
      const items = [];
      let last = 0, scanned = 0;
      for await (const m of this.client.iterMessages(peer, { limit: 60, offsetId: Number(offsetId) || 0, search: search || undefined })) {
        scanned++;
        last = m.id;
        const n = messageToNews(m, courseId);
        if (!n) continue;
        this._msgCache.set(courseId + ':' + m.id, { t: Date.now(), m });
        items.push(n);
        if (items.length >= limit) break;
      }
      return { items, nextOffset: last, done: scanned < 60 && items.length < limit };
    };
    return this._withReconnect(run);
  }

  // Foto de uma mensagem (notícia, galeria). `big` = maior tamanho que o Telegram oferece; senão uma miniatura média
  // (~20-60 KB). Imagem enviada como arquivo usa a miniatura do documento (ou o arquivo todo em `big`). Devolve os bytes.
  async getPhotoBytes(courseId, msgId, big = false) {
    const key = `ph${big ? 'L' : 'M'}_${safeName(courseId)}_${msgId}.jpg`;
    const hit = this.thumbCache.has(key);
    if (hit) return typeof this.thumbCache.get === 'function' ? this.thumbCache.get(key) : require('fs').readFileSync(hit); // no desktop o cache é de arquivos (sem get)
    return this._limit(async () => {
      const m = await this.getMessage(courseId, msgId);
      const media = m.media || {};
      const photo = m.photo || media.photo || (media.webpage && media.webpage.photo);
      let buf = null;
      if (photo) {
        const sizes = (photo.sizes || []).filter((x) => x.className === 'PhotoSize' || x.className === 'PhotoCachedSize').sort((a, b) => (a.w || 0) - (b.w || 0));
        const pick = big ? sizes[sizes.length - 1] : (sizes.find((x) => (x.w || 0) >= 480) || sizes[sizes.length - 1]);
        if (!pick) throw new Error('sem foto');
        buf = await this.client.downloadMedia(m, { thumb: pick });
      } else if (media.document) {
        if (big) buf = await this.client.downloadMedia(m, {});
        else {
          const th = (media.document.thumbs || []).filter((x) => x.className === 'PhotoSize' || x.className === 'PhotoCachedSize').sort((a, b) => (b.w || 0) - (a.w || 0))[0];
          if (!th) throw new Error('sem miniatura');
          buf = await this.client.downloadMedia(m, { thumb: th });
        }
      }
      if (!buf || !buf.length) throw new Error('sem foto');
      this.thumbCache.set(key, buf);
      return buf;
    });
  }
  getFeedPhoto(courseId, msgId) { return this.getPhotoBytes(courseId, msgId, false); }

  // Fotos de um canal (galeria), da mais nova para a mais antiga.
  async getPhotosPage(courseId, { limit = 48, offsetId = 0 } = {}) {
    this.busy();
    const { Api } = require('telegram');
    const run = async () => {
      const peer = await this._peer(courseId);
      const items = [];
      let last = 0, scanned = 0;
      for await (const m of this.client.iterMessages(peer, { filter: new Api.InputMessagesFilterPhotos(), limit, offsetId: Number(offsetId) || 0 })) {
        scanned++;
        last = m.id;
        const p = messageToPhoto(m, courseId);
        if (!p) continue;
        this._msgCache.set(courseId + ':' + m.id, { t: Date.now(), m });
        items.push(p);
      }
      return { items, nextOffset: last, done: scanned < limit };
    };
    return this._withReconnect(run);
  }

  // Faixas de áudio de um canal (podcast, audiolivro, música), da mais nova para a mais antiga. `search` usa a busca do Telegram.
  async getAudioPage(courseId, { limit = 40, offsetId = 0, search = '' } = {}) {
    this.busy();
    const { Api } = require('telegram');
    const run = async () => {
      const peer = await this._peer(courseId);
      const items = [];
      let last = 0, scanned = 0;
      for await (const m of this.client.iterMessages(peer, { filter: new Api.InputMessagesFilterMusic(), limit, offsetId: Number(offsetId) || 0, search: search || undefined })) {
        scanned++;
        last = m.id;
        const a = messageToAudio(m, courseId);
        if (!a) continue;
        this._msgCache.set(courseId + ':' + m.id, { t: Date.now(), m });
        items.push(a);
      }
      return { items, nextOffset: last, done: scanned < limit };
    };
    return this._withReconnect(run);
  }

  // Baixa o arquivo de um quadrinho inteiro (Buffer).
  // Baixa um documento com várias requisições em paralelo (uma conexão só rende ~0,4 MB/s no celular).
  // Devolve null se a mensagem não tiver um documento, e o chamador cai no downloadMedia normal.
  async _downloadParallel(m, onProgress, { workers = 8, part = 512 * 1024 } = {}) {
    const { Api } = require('telegram');
    const doc = m && m.media && m.media.document;
    if (!doc || !doc.size) return null;
    const size = Number(doc.size);
    const loc = new Api.InputDocumentFileLocation({ id: doc.id, accessHash: doc.accessHash, fileReference: doc.fileReference, thumbSize: '' });
    await this.client.getSender(doc.dcId);
    const out = Buffer.allocUnsafe(size);
    const total = Math.ceil(size / part);
    let next = 0, got = 0, failed = null;
    const one = async () => {
      while (!failed) {
        const i = next++;
        if (i >= total) return;
        const offset = i * part;
        let tries = 0;
        for (;;) {
          try {
            const req = this.client.invoke(new Api.upload.GetFile({ location: loc, offset: require('big-integer')(offset), limit: part, precise: true }), doc.dcId);
            // uma requisição que nunca responde travava o download inteiro em 99%: limite de tempo e nova tentativa
            let to;
            const r = await Promise.race([req, new Promise((_, rej) => { to = setTimeout(() => rej(new Error('timeout')), 25000); })]).finally(() => clearTimeout(to));
            const bytes = r.bytes;
            bytes.copy ? bytes.copy(out, offset) : out.set(bytes, offset);
            got += bytes.length;
            if (onProgress) onProgress(got, size);
            break;
          } catch (e) {
            if (++tries >= 6) { failed = e; return; }
            await new Promise((res) => setTimeout(res, 400 * tries));
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(workers, total) }, one));
    if (failed) throw failed;
    return out;
  }

  // Lê um intervalo de bytes do documento de um quadrinho (para abrir CBZ sem baixar tudo).
  // O Telegram exige offset múltiplo de 4 KB e pedido que não cruze um bloco de 1 MB: usamos blocos alinhados de 256 KB.
  async getComicRange(courseId, msgId, offset, length) {
    this.busy();
    const { Api } = require('telegram');
    const bigInt = require('big-integer');
    const BLOCK = 256 * 1024;
    const key = courseId + ':' + msgId;
    let h = this._rangeDocs && this._rangeDocs.get(key);
    if (!h) {
      const m = await this.getMessage(String(courseId), Number(msgId));
      const doc = m && m.media && m.media.document;
      if (!doc || !doc.size) throw new Error('sem documento');
      await this.client.getSender(doc.dcId);
      h = { doc, size: Number(doc.size), blocks: new Map(), loc: new Api.InputDocumentFileLocation({ id: doc.id, accessHash: doc.accessHash, fileReference: doc.fileReference, thumbSize: '' }) };
      (this._rangeDocs ||= new Map()).set(key, h);
      if (this._rangeDocs.size > 4) this._rangeDocs.delete(this._rangeDocs.keys().next().value);
    }
    offset = Math.max(0, Math.floor(offset));
    const end = Math.min(h.size, offset + Math.floor(length));
    if (end <= offset) return new Uint8Array(0);
    const block = (b) => {
      let p = h.blocks.get(b);
      if (!p) {
        p = (async () => {
          for (let tries = 1; ; tries++) {
            try {
              let to;
              const req = this.client.invoke(new Api.upload.GetFile({ location: h.loc, offset: bigInt(b * BLOCK), limit: BLOCK, precise: true }), h.doc.dcId);
              const r = await Promise.race([req, new Promise((_, rej) => { to = setTimeout(() => rej(new Error('timeout')), 20000); })]).finally(() => clearTimeout(to));
              return Uint8Array.from(r.bytes);
            } catch (e) { if (tries >= 4) throw e; await new Promise((res) => setTimeout(res, 300 * tries)); }
          }
        })();
        h.blocks.set(b, p);
        p.catch(() => h.blocks.delete(b));
        if (h.blocks.size > 24) h.blocks.delete(h.blocks.keys().next().value);
      }
      return p;
    };
    const first = Math.floor(offset / BLOCK), last = Math.floor((end - 1) / BLOCK);
    const out = new Uint8Array(end - offset);
    for (let b0 = first; b0 <= last; b0 += 8) {
      const ids = []; for (let b = b0; b < Math.min(last + 1, b0 + 8); b++) ids.push(b);
      const parts = await Promise.all(ids.map(block));
      ids.forEach((b, k) => {
        const from = Math.max(offset, b * BLOCK), to = Math.min(end, b * BLOCK + parts[k].length);
        if (to > from) out.set(parts[k].subarray(from - b * BLOCK, to - b * BLOCK), from - offset);
      });
    }
    return out;
  }

  async getComicFile(courseId, msgId, format = 'cbz', onProgress) {
    this.busy();
    const m = await this.getMessage(String(courseId), Number(msgId));
    if (!m) throw new Error('quadrinho não encontrado');
    const buf = (await this._downloadParallel(m, onProgress)) || (await this.client.downloadMedia(m, {}));
    return format === 'cbr' ? cbrToCbz(buf) : buf; // 'raw' devolve os bytes como vieram (o leitor do celular lê o RAR sozinho)
  }

  // ---------- mensagens (com cache e busca em lote)
  getMessage(courseId, msgId) {
    const key = courseId + ':' + msgId;
    const c = this._msgCache.get(key);
    if (c && Date.now() - c.t < MSG_TTL) return Promise.resolve(c.m);
    let b = this._batch.get(courseId);
    if (!b) {
      b = { ids: new Set(), waiters: new Map(), timer: null };
      this._batch.set(courseId, b);
    }
    b.ids.add(msgId);
    const p = new Promise((res, rej) => {
      if (!b.waiters.has(msgId)) b.waiters.set(msgId, []);
      b.waiters.get(msgId).push({ res, rej });
    });
    if (!b.timer) {
      b.timer = setTimeout(async () => {
        this._batch.delete(courseId);
        const ids = [...b.ids];
        try {
          const peer = await this._peer(courseId);
          for (let i = 0; i < ids.length; i += 100) {
            const part = ids.slice(i, i + 100);
            const msgs = await this.client.getMessages(peer, { ids: part });
            const byId = new Map(msgs.filter(Boolean).map((m) => [m.id, m]));
            for (const id of part) {
              const m = byId.get(id);
              for (const w of b.waiters.get(id) || []) {
                if (m && m.media && m.media.document) {
                  this._msgCache.set(courseId + ':' + id, { t: Date.now(), m });
                  w.res(m);
                } else w.rej(new Error(this.t('tg.noVideo')));
              }
            }
          }
        } catch (e) {
          for (const ws of b.waiters.values()) for (const w of ws) w.rej(e);
        }
      }, 40);
    }
    return p;
  }

  async getMediaInfo(courseId, msgId) {
    this.busy();
    const m = await this.getMessage(courseId, msgId);
    const doc = m.media.document;
    return { size: Number(doc.size), mime: doc.mimeType && /^(video|audio)\//.test(doc.mimeType) ? doc.mimeType : 'video/mp4' };
  }

  // MP4 com o `moov` no começo e o `mdat` repartido em centenas de blocos: o decodificador do
  // Android percorre TODAS as caixas do topo antes de tocar (um pedido de rede por bloco). Aqui o
  // cabeçalho do primeiro `mdat` passa a declarar o tamanho de tudo até o fim do arquivo, então
  // o player pula direto ao fim. Nenhuma posição muda (as tabelas `stco` continuam válidas), só
  // os 4 bytes de tamanho desse cabeçalho. Ignora fMP4 (`mvex`) e tudo que não for esse formato.
  _maybePatchMdat(courseId, msgId, i, buf) {
    this._mdat = this._mdat || new Map();
    const key = courseId + ':' + msgId;
    const entry = this._msgCache.get(key);
    const total = entry && entry.m && entry.m.media && entry.m.media.document ? Number(entry.m.media.document.size) : 0;
    if (!total) return;
    let st = this._mdat.get(key);
    if (!st && i === 0) {
      st = { pos: -1, done: false };
      let pos = 0, sawMoov = false;
      while (pos + 8 <= buf.length) {
        const size = buf.readUInt32BE(pos);
        const type = buf.toString('latin1', pos + 4, pos + 8);
        if (size < 8) break; // 0 (até o fim) e 1 (64 bits) não se aplicam
        if (type === 'moov') {
          sawMoov = true;
          if (pos + size <= buf.length && buf.indexOf('mvex', pos, 'latin1') >= 0 && buf.indexOf('mvex', pos, 'latin1') < pos + size) break; // fMP4
        } else if (type === 'mdat') { if (sawMoov) st.pos = pos; break; }
        else if (!['ftyp', 'free', 'skip', 'wide', 'uuid'].includes(type)) break;
        pos += size;
        if (pos + 8 > buf.length) { if (sawMoov) st.pos = pos; break; } // o próximo cabeçalho está em outro pedaço
      }
      this._mdat.set(key, st);
    }
    st = st || this._mdat.get(key);
    if (!st || st.done || st.pos < 0) return;
    const apply = (idx, b) => {
      const base = idx * REQ;
      if (st.done || st.pos < base || st.pos + 8 > base + b.length) return;
      const at = st.pos - base;
      if (b.toString('latin1', at + 4, at + 8) !== 'mdat') { st.done = true; return; }
      const size = b.readUInt32BE(at);
      const newSize = total - st.pos;
      st.done = true;
      if (size < 8 || st.pos + size >= total || newSize > 0xFFFFFFFF) return; // já é um bloco só, ou grande demais
      b.writeUInt32BE(newSize, at);
    };
    apply(i, buf);
    // O pedaço com o cabeçalho pode ter chegado antes do pedaço 0 (downloads em paralelo): corrige o que já está em cache.
    if (!st.done) {
      const idx = Math.floor(st.pos / REQ);
      const cached = this._chunks.get(`${courseId}:${msgId}:${idx}`);
      if (cached) apply(idx, cached);
    }
  }

  // Conexões extras ao DC onde o arquivo mora. O GramJS usa UMA conexão por DC e o Telegram
  // atende os pedidos dela em fila (~0,4 s cada no celular); várias conexões baixam em paralelo.
  async _senderPool(dcId) {
    this._pools = this._pools || new Map();
    let p = this._pools.get(dcId);
    if (!p) {
      p = Promise.all(Array.from({ length: this._senders }, async () => {
        try { return await this.client._connectSender(this.client._createExportedSender(dcId), dcId); } catch { return null; }
      })).then((list) => {
        const ok = list.filter(Boolean);
        if (!ok.length) this._pools.delete(dcId); // tenta de novo na próxima vez
        return ok;
      });
      this._pools.set(dcId, p);
    }
    return p;
  }

  // Baixa o pedaço `i` direto por uma das conexões do pool (revezando).
  async _poolBlock(courseId, msgId, i) {
    const { Api, utils } = require('telegram');
    const bigInt = require('big-integer');
    const m = await this.getMessage(courseId, msgId);
    const info = utils.getFileInfo(m.media);
    const pool = await this._senderPool(info.dcId);
    if (!pool.length) throw new Error('sem conexões extras');
    this._rr = ((this._rr || 0) + 1) % pool.length;
    const res = await this.client.invokeWithSender(
      new Api.upload.GetFile({ location: info.location, offset: bigInt(i * REQ), limit: REQ }),
      pool[this._rr]
    );
    if (!res || !res.bytes) throw new Error('resposta inesperada');
    return Buffer.from(res.bytes);
  }

  // Baixa o pedaço `i` (REQ bytes a partir de i*REQ) do arquivo, com cache em memória (LRU)
  // e sem duplicar downloads simultâneos do mesmo pedaço.
  _chunk(courseId, msgId, i, low = false) {
    const key = `${courseId}:${msgId}:${i}`;
    const hit = this._chunks.get(key);
    if (hit) { this._chunks.delete(key); this._chunks.set(key, hit); return Promise.resolve(hit); }
    if (this._inflight.has(key)) return this._inflight.get(key);
    const p = this._dl(async () => {
      if (this._senders > 0) {
        try { return await this._poolBlock(courseId, msgId, i); } catch { /* cai no caminho padrão abaixo */ }
      }
      const bigInt = require('big-integer');
      for (let attempt = 0; ; attempt++) {
        const m = await this.getMessage(courseId, msgId);
        try {
          const parts = [];
          const it = this.client.iterDownload({ file: m.media, offset: bigInt(i * REQ), limit: 1, requestSize: REQ });
          for await (const c of it) parts.push(Buffer.from(c));
          return Buffer.concat(parts);
        } catch (e) {
          const msg = (e && (e.errorMessage || e.message)) || '';
          if (attempt === 0 && /FILE_REFERENCE|FILEREF/i.test(msg)) {
            this._msgCache.delete(courseId + ':' + msgId); // rebusca a mensagem (referência nova)
            continue;
          }
          throw e;
        }
      }
    }, !low).then((buf) => {
      if (this._patchMdat) this._maybePatchMdat(courseId, msgId, i, buf);
      this._chunks.set(key, buf);
      this._chunkBytes += buf.length;
      for (const [k, b] of this._chunks) {
        if (this._chunkBytes <= CHUNK_CACHE_BYTES) break;
        this._chunks.delete(k);
        this._chunkBytes -= b.length;
      }
      return buf;
    }).finally(() => this._inflight.delete(key));
    p.catch(() => {}); // pedaços pedidos à frente podem nunca ser lidos
    this._inflight.set(key, p);
    return p;
  }

  // Gera os bytes [start, end] (inclusive) do vídeo, baixando do Telegram sob demanda,
  // com até AHEAD pedaços sendo baixados em paralelo à frente do que o player está lendo.
  async *streamRange(courseId, msgId, start, end) {
    const first = Math.floor(start / REQ);
    const last = Math.floor(end / REQ);
    for (let i = first; i <= last; i++) {
      for (let j = i + 1; j <= Math.min(last, i + this._ahead - 1); j++) this._chunk(courseId, msgId, j, true);
      const buf = await this._chunk(courseId, msgId, i);
      const s = i === first ? start - i * REQ : 0;
      const e = i === last ? end - i * REQ + 1 : buf.length;
      const out = buf.subarray(s, Math.min(e, buf.length));
      if (out.length) yield out;
      if (buf.length < REQ) return; // fim do arquivo
    }
  }

  // Aquece o início (e o fim, onde alguns MP4 guardam o índice "moov") de uma aula antes do play.
  // Aquece o começo do arquivo (e o último pedaço) em paralelo, sem esperar. Players como o do
  // Android pulam por vários offsets nos primeiros MB ao abrir; com isso em cache cada pulo
  // vira resposta instantânea em vez de uma ida ao Telegram.
  prefetchHead(courseId, msgId, bytes = 8 * 1024 * 1024, total = 0) {
    this._headWarm = this._headWarm || new Set();
    const key = courseId + ':' + msgId;
    if (this._headWarm.has(key)) return;
    this._headWarm.add(key);
    const n = Math.ceil(bytes / REQ);
    const last = total ? Math.floor((total - 1) / REQ) : n;
    const want = [];
    for (let i = 0; i < n && i <= last; i++) want.push(i);
    if (total && last >= n) want.push(last);
    for (const i of want) this._chunk(courseId, msgId, i, true).catch(() => {});
  }

  // Pré-carrega `count` pedaços a partir do byte `from` (baixa prioridade). O decodificador do
  // Android percorre o arquivo pulando ~1 MB por vez; ficar à frente desses pulos os torna
  // respostas de cache em vez de idas ao Telegram.
  prefetchFrom(courseId, msgId, from, total, count = 24) {
    const first = Math.floor(from / REQ);
    const last = Math.floor((total - 1) / REQ);
    for (let i = first; i <= Math.min(last, first + count - 1); i++) this._chunk(courseId, msgId, i, true).catch(() => {});
  }

  // Download do arquivo inteiro (para guardar no aparelho): entrega os pedaços em ordem a partir de `fromChunk`,
  // com baixa prioridade (o player que estiver tocando passa na frente) e sem ocupar o cache em memória do streaming.
  // Cada item: { i, buf, size, chunk } — `chunk` é o tamanho de cada pedaço, para retomar do ponto certo.
  async *downloadChunks(courseId, msgId, fromChunk = 0, ahead = AHEAD) {
    const { size } = await this.getMediaInfo(courseId, msgId);
    const last = Math.max(0, Math.floor((size - 1) / REQ));
    for (let i = fromChunk; i <= last; i++) {
      for (let j = i + 1; j <= Math.min(last, i + ahead); j++) this._chunk(courseId, msgId, j, true).catch(() => {});
      const buf = await this._chunk(courseId, msgId, i, true);
      const key = `${courseId}:${msgId}:${i}`;
      if (this._chunks.get(key) === buf) { this._chunks.delete(key); this._chunkBytes -= buf.length; }
      yield { i, buf, size, chunk: REQ };
    }
  }

  async prefetch(courseId, msgId) {
    const { size } = await this.getMediaInfo(courseId, msgId);
    const lastChunk = Math.max(0, Math.floor((size - 1) / REQ));
    const want = [0, 1, lastChunk].filter((x, k, a) => x <= lastChunk && a.indexOf(x) === k);
    await Promise.all(want.map((i) => this._chunk(courseId, msgId, i).catch(() => {})));
    return true;
  }

  // ---------- miniaturas e avatares (cache injetado)
  async getThumbPath(courseId, msgId) {
    const key = `${safeName(courseId)}_${msgId}.jpg`;
    const cached = this.thumbCache.has(key);
    if (cached) return cached;
    return this._limit(async () => {
      const m = await this.getMessage(courseId, msgId);
      const thumbs = (m.media.document && m.media.document.thumbs) || [];
      const t = thumbs.find((x) => x.className === 'PhotoSize') || thumbs.find((x) => x.className === 'PhotoCachedSize') || thumbs[0];
      if (!t) throw new Error('sem miniatura');
      const buf = await this.client.downloadMedia(m, { thumb: t });
      if (!buf || !buf.length) throw new Error('sem miniatura');
      return this.thumbCache.set(key, buf);
    });
  }

  // big = foto em alta (capa dos cards); pequena para ícones.
  async getAvatarPath(courseId, big = false) {
    const key = `avatar${big ? 'L' : ''}_${safeName(courseId)}.jpg`;
    const cached = this.thumbCache.has(key);
    if (cached) return cached;
    return this._limit(async () => {
      const peer = await this._peer(courseId);
      const buf = await this.client.downloadProfilePhoto(peer, { isBig: !!big });
      if (!buf || !buf.length) throw new Error('sem avatar');
      return this.thumbCache.set(key, buf);
    });
  }

  async downloadTo(courseId, msgId, filePath) {
    const m = await this.getMessage(courseId, msgId);
    await this.client.downloadMedia(m, {
      outputFile: filePath,
      progressCallback: (rec, total) => {
        this.emit('event', { type: 'download-progress', courseId, lessonId: msgId, pct: total ? Number(rec) / Number(total) : 0 });
      },
    });
  }
}

module.exports = { TelegramService, REQ };
