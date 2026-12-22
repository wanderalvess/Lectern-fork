// Celular como controle remoto da TV: formato dos comandos, ordem/duplicação, presença e estado.
// Sem DOM e sem rede: testado em test/run.js. Quem fala com o Firestore é core/sync.js; os laços estão em mobile/src/ui/remote.js (TV e celular)
// e em src/cast-bridge.js (computador que repassa os comandos a uma TV DLNA).
//
// Dois documentos por TV (o id da TV é fixo, guardado nela):
//   estado   (a TV escreve, o celular lê):  { name, beat, at, state, ack, off? }
//             Na TV atendida por um computador, `via` é o id do registro dele (src/pc-share.js).
//   comandos (o celular escreve, a TV lê):  { cmds: [{ n, t, a }] }  — só os últimos KEEP
// Ficam dentro da conta Lectern (users/{uid}/tvs/{id} e users/{uid}/tvcmd/{id}): TV e celular precisam da mesma conta.

const PRESENCE_TTL = 60 * 1000; // sem sinal por 1 min: a TV some da lista
const BEAT_MS = 25 * 1000;      // batimento da TV parada, com alguém olhando
const BUSY_BEAT_MS = 15 * 1000; // tocando e com alguém olhando (entre um e outro o celular estima a posição)
const KEEP = 6;                 // comandos guardados no documento (toques rápidos entre duas leituras da TV)
const COMMANDS = ['play', 'toggle', 'pause', 'resume', 'seek', 'next', 'stop'];
const STATES = ['idle', 'loading', 'playing', 'paused', 'ended', 'error', 'blocked'];

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// Id da TV: 22 letras/números ao acaso, criado uma vez e guardado nela.
function newTvId(bytes) {
  let s = '';
  for (let i = 0; i < 22; i++) s += ID_CHARS[(bytes ? bytes[i] : Math.floor(Math.random() * 256)) % ID_CHARS.length];
  return s;
}
const validTvId = (id) => /^[A-Za-z0-9]{20,40}$/.test(String(id || ''));

function tvName(ua) {
  const u = String(ua || '');
  if (/Web0S|webOS|NetCast/i.test(u)) return 'TV LG';
  if (/Tizen|SMART-TV; .*SAMSUNG/i.test(u)) return 'TV Samsung';
  if (/BRAVIA/i.test(u)) return 'TV Sony';
  if (/Android TV|GoogleTV|AFT[A-Z]/i.test(u)) return 'Android TV';
  return 'TV';
}

// ---- economia do Firestore ----
// Sem ninguém com o Lectern aberto no celular, a TV "dorme": não grava nada e lê só um documento pequeno da conta
// (`wake`), que o celular regrava enquanto está na tela. Vale o documento MUDAR, não a hora escrita nele (os relógios diferem).
const LEASE_MS = 3 * 60000;        // acordada por este tempo depois do último sinal do celular
const START_AWAKE_MS = 10 * 60000; // TV recém-aberta (celular com versão antiga, que não manda sinal, ainda a encontra)
const WAKE_EVERY = 2 * 60000;      // celular na tela: de quanto em quanto tempo renova (menor que LEASE_MS)
const ASLEEP_CHECK = 30000;        // dormindo: leitura do sinal
const STALE_READ = 60000;          // ficou mais que isso sem ler comandos (dormiu, suspendeu): os que achar são velhos
const KEEPALIVE = 24 * 3600000;    // dormindo: grava uma vez por dia, para a TV não ser tomada por abandonada
class Attention {
  constructor(now) { this.until = now + START_AWAKE_MS; this.mark = undefined; this.checkAt = 0; }
  awake(now) { return now < this.until; }
  touch(now) { this.until = Math.max(this.until, now + LEASE_MS); }
  due(now) { return now >= this.checkAt && (this.mark === undefined || !this.awake(now)); } // hora de ler o sinal?
  // Resultado da leitura (null = documento não existe). Devolve true se a TV acabou de acordar.
  see(doc, now) {
    const at = Number(doc && doc.at) || 0, first = this.mark === undefined, was = this.awake(now);
    this.checkAt = now + ASLEEP_CHECK;
    if (!first && at !== this.mark) this.touch(now);
    this.mark = at;
    return !was && this.awake(now);
  }
  failed(now) { this.checkAt = now + ASLEEP_CHECK; }
}

// ---- comandos ----
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
// Monta um comando válido ou devolve null. `n` é o número de ordem (ver nextSeq).
function makeCommand(type, args, n) {
  if (!COMMANDS.includes(type) || !(num(n) > 0)) return null;
  const a = args || {};
  const cmd = { n: Math.floor(n), t: type };
  if (type === 'play') {
    if (a.c == null || a.l == null || a.c === '' || a.l === '') return null;
    cmd.a = { c: String(a.c), l: String(a.l) };
    if (num(a.pos) > 0) cmd.a.pos = Math.floor(a.pos);
  } else if (type === 'seek') {
    if (num(a.to) != null && a.to >= 0) cmd.a = { to: Math.floor(a.to) };
    else if (num(a.by) != null && a.by !== 0) cmd.a = { by: Math.max(-600, Math.min(600, Math.round(a.by))) };
    else return null;
  }
  return cmd;
}
// Número de ordem do próximo comando: o relógio do celular, mas sempre acima de tudo o que já foi visto
// (o último que a TV confirmou e o último enviado daqui). Assim a ordem vale com relógios diferentes e com dois celulares.
function nextSeq(now, ...known) {
  return Math.max(Math.floor(now), ...known.map((k) => (Number(k) || 0) + 1));
}
function pushCommand(list, cmd) {
  return [...(Array.isArray(list) ? list : []), cmd].slice(-KEEP);
}
// TV: do documento de comandos, o que ainda falta executar, em ordem e sem repetir.
// `lastN` null = primeira leitura depois de abrir: nada é executado (comando antigo não dispara sozinho ao ligar a TV).
function takeCommands(doc, lastN) {
  const seenN = new Set();
  const all = ((doc && Array.isArray(doc.cmds) && doc.cmds) || [])
    .map((c) => (c ? makeCommand(c.t, c.a, c.n) : null))
    .filter((c) => c && !seenN.has(c.n) && seenN.add(c.n))
    .sort((x, y) => x.n - y.n);
  const top = all.length ? all[all.length - 1].n : 0;
  if (lastN == null) return { cmds: [], lastN: top };
  return { cmds: all.filter((c) => c.n > lastN), lastN: Math.max(lastN, top) };
}

// ---- estado que a TV publica ----
function cleanState(raw) {
  const s = raw || {};
  const st = STATES.includes(s.st) ? s.st : 'idle';
  if (st === 'idle') return { st };
  const dur = num(s.dur) > 0 ? Math.round(s.dur * 10) / 10 : 0;
  return {
    st, c: String(s.c ?? ''), l: String(s.l ?? ''),
    title: String(s.title || '').slice(0, 200), sub: String(s.sub || '').slice(0, 200),
    pos: Math.max(0, Math.round((num(s.pos) || 0) * 10) / 10), dur,
    rate: num(s.rate) > 0 ? s.rate : 1, next: String(s.next || '').slice(0, 200),
  };
}
// O que faz a TV publicar na hora (a posição andando sozinha não conta; salto conta, pelo `jump`).
function stateSig(s, jump = 0) {
  const c = cleanState(s);
  return c.st === 'idle' ? 'idle' : [c.st, c.c, c.l, Math.round(c.dur), c.rate, c.next, jump].join('|');
}
// Celular: posição agora, a partir do último estado e de quando ele chegou (relógio do celular nas duas pontas).
function estimatePos(state, seenAt, now) {
  const s = cleanState(state);
  if (s.st === 'idle') return 0;
  const pos = s.st === 'playing' ? s.pos + (Math.max(0, now - seenAt) / 1000) * s.rate : s.pos;
  return s.dur ? Math.min(s.dur, pos) : pos;
}

// ---- presença ----
// O celular não confia no relógio da TV para saber se ela continua ligada: conta a partir de quando VIU o
// batimento mudar. Só na primeira vez usa o `at` da TV (limitado ao agora) para ela aparecer logo.
function seeTv(prev, doc, now) {
  const beat = Number(doc && doc.beat) || 0;
  if (prev && prev.beat === beat) return prev;
  if (!prev) return { beat, seenAt: Math.min(now, Number(doc && doc.at) || 0) };
  return { beat, seenAt: now };
}
function isAlive(entry, doc, now, ttl = PRESENCE_TTL) {
  return !!entry && !(doc && doc.off) && now - entry.seenAt < ttl;
}
// Lista inteira: devolve o novo `seen` (só das TVs que vieram) e as vivas, já com o estado limpo.
function trackPresence(seen, docs, now, ttl = PRESENCE_TTL) {
  const out = {}, alive = [];
  for (const d of docs || []) {
    if (!d || !validTvId(d.id) || out[d.id]) continue;
    const prev = (seen || {})[d.id];
    const e = seeTv(prev, d, now);
    out[d.id] = e;
    if (isAlive(e, d, now, ttl)) alive.push({ id: d.id, name: String(d.name || 'TV').slice(0, 60), state: cleanState(d.state), ack: Number(d.ack) || 0, via: String(d.via || ''), beat: e.beat, seenAt: e.seenAt, fresh: e !== prev });
  }
  return { seen: out, alive };
}

module.exports = { PRESENCE_TTL, BEAT_MS, BUSY_BEAT_MS, LEASE_MS, START_AWAKE_MS, WAKE_EVERY, STALE_READ, KEEPALIVE, Attention, KEEP, COMMANDS, STATES, newTvId, validTvId, tvName, makeCommand, nextSeq, pushCommand, takeCommands, cleanState, stateSig, estimatePos, seeTv, isAlive, trackPresence };
