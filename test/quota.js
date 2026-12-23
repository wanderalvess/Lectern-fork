// Quanto o app gasta do Firestore, com relógio simulado (um dia passa em segundos). Falha se alguém voltar a gastar demais.
const assert = require('assert');
const { CastBridge } = require('../src/cast-bridge');
const { SyncService } = require('../core/sync');
const { TvClient } = require('../src/tv-client');

const realTimeout = global.setTimeout, realClear = global.clearTimeout, realNow = Date.now;
let t = 1.8e12, seq = 0;
const queue = new Map();
global.setTimeout = (fn, ms = 0) => { queue.set(++seq, { at: t + ms, fn }); return seq; };
global.clearTimeout = (id) => { queue.delete(id); };
Date.now = () => t;
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(setImmediate); };
async function run(ms, each, every = 1000) {
  await settle();
  const end = t + ms; let next = t + every;
  while (t < end) {
    let id = null, at = each ? Math.min(next, end) : end;
    for (const [k, v] of queue) if (v.at <= at) { at = v.at; id = k; }
    t = Math.max(t, at);
    if (id != null) { const { fn } = queue.get(id); queue.delete(id); fn(); } else if (each) { next = t + every; await each(); }
    await settle();
  }
}
const H = 3600000;
const docs = {}, use = { r: 0, w: 0 };
const get = async (k) => { use.r++; return docs[k] || null; };
const put = async (k, d) => { use.w++; docs[k] = JSON.parse(JSON.stringify(d)); return true; };
const measure = async (fn) => { use.r = 0; use.w = 0; await fn(); return { ...use }; };
const api = {
  remoteTvPut: (id, d) => put('tv/' + id, d), remoteTvGet: (id) => get('tv/' + id), remoteCmdPut: (id, d) => put('cmd/' + id, d), remoteCmdGet: (id) => get('cmd/' + id),
  remoteWakePut: (d) => put('wake/', d), remoteWakeGet: () => get('wake/'),
  remoteTvList: async () => { const k = Object.keys(docs).filter((x) => x.startsWith('tv/')); use.r += Math.max(1, k.length); return k.map((x) => ({ ...docs[x], id: x.slice(3) })); },
};
const show = (name, u, max) => { console.log(`${u.r <= max[0] && u.w <= max[1] ? '✓' : '✗'} ${name}: ${u.r} leituras, ${u.w} gravações`); assert.ok(u.r <= max[0] && u.w <= max[1], `${name}: teto ${max}`); };

(async () => {
  const listeners = {};
  global.window = { addEventListener() {}, removeEventListener() {} };
  global.document = { hidden: true, addEventListener: (k, f) => { listeners[k] = f; }, removeEventListener() {} };
  const { startTvHost, createRemoteClient } = await import('../mobile/src/ui/remote.js');
  const phone = (hidden) => { document.hidden = hidden; if (listeners.visibilitychange) listeners.visibilitychange(); };

  // celular de quem não tem TV
  document.hidden = false;
  const alone = createRemoteClient({ api }); alone.start();
  show('celular aberto 1 h, conta sem TV', await measure(() => run(H)), [35, 0]);
  phone(true); queue.clear();

  // TV com o Lectern aberto, esquecida ligada
  let playing = { st: 'idle' }; const got = [];
  const id = 'T'.repeat(22);
  const host = startTvHost({ api, tvId: id, name: 'TV LG', enabled: () => true, getState: () => playing, onCommand: async (c) => { got.push(c.t); if (c.t === 'play') playing = { st: 'playing', c: '1', l: '2', pos: 0, dur: 7200 }; if (c.t === 'pause') playing = { ...playing, st: 'paused' }; } });
  show('TV parada, 24 h', await measure(() => run(24 * H)), [3200, 40]);

  // o celular abre: a TV acorda, aparece e obedece
  const client = createRemoteClient({ api });
  document.hidden = false; client.start();
  let took = 0; while (!client.tvs().length && took < 90) { await run(1000); took++; }
  console.log(`✓ TV dormindo aparece no celular em ${took} s`); assert.ok(took <= 45, 'demorou ' + took);
  await client.send(id, 'play', { c: '1', l: '2' }); await run(4000);
  assert.deepStrictEqual(got, ['play'], 'obedece em até 4 s');
  assert.ok(client.tvs().length);
  const open = await measure(() => run(H));
  assert.ok(client.tvs().length === 1, 'continua na lista o tempo todo');
  show('1 h tocando com o celular aberto', open, [3000, 280]);
  phone(true);
  show('2 h de filme com o celular guardado', await measure(() => run(2 * H)), [2000, 310]);
  phone(false); await run(2000);
  assert.strictEqual(client.tvs().length, 1, 'ao pegar o celular de novo, a TV está lá');
  await client.send(id, 'pause'); await run(6000);
  assert.deepStrictEqual(got, ['play', 'pause'], 'e obedece');
  phone(true); playing = { st: 'idle' }; await run(H);
  // comando que ficou no documento enquanto a TV dormia não dispara quando ela acorda
  docs['cmd/' + id].cmds.push({ n: t, t: 'play', a: { c: '1', l: '9' } }); await run(2 * H);
  phone(false); await run(60000);
  assert.deepStrictEqual(got, ['play', 'pause'], 'comando velho não toca sozinho');
  host.stop(); phone(true); queue.clear();

  // este computador como controle de uma TV com o Lectern (src/tv-client.js), com a TV de verdade do outro lado
  for (const k of Object.keys(docs)) delete docs[k];
  const pcSync = { signedIn: true, remoteList: () => api.remoteTvList(), remoteGet: (k, i) => get(`${k}/${i}`), remotePut: (k, i, d) => put(`${k}/${i}`, d) };
  let last = null; const pc = new TvClient({ sync: pcSync, send: (e) => { last = e; } });
  pc.open(); show('computador: seletor esquecido aberto 1 h, conta sem TV', await measure(() => run(H)), [45, 0]);
  pc.close(); queue.clear();
  assert.deepStrictEqual(await measure(() => run(5 * H)), { r: 0, w: 0 }, 'seletor fechado: nenhuma leitura');
  playing = { st: 'idle' }; got.length = 0; document.hidden = true;
  const host2 = startTvHost({ api, tvId: id, name: 'TV LG', enabled: () => true, getState: () => playing, onCommand: async (c) => { got.push(c.t); if (c.t === 'play' && c.a.c === '1') playing = { st: 'playing', c: c.a.c, l: c.a.l, pos: 0, dur: 7200 }; if (c.t === 'stop') playing = { st: 'idle' }; } });
  await run(2 * H); // a TV dormiu
  pc.open(); took = 0; while (!(last && last.tvs.length) && took < 90) { await run(1000); took++; }
  console.log(`✓ TV dormindo aparece no computador em ${took} s`); assert.ok(took <= 45, 'demorou ' + took);
  await pc.command(id, 'play', { c: '1', l: '2' }); await pc.watch(id); pc.close(); await run(8000);
  assert.deepStrictEqual([got, last.pending, last.problem, last.tvs[0].state.st], [['play'], '', null, 'playing'], 'toca e a tela fica sabendo');
  show('computador: 1 h com o controle aberto (com as leituras da própria TV)', await measure(() => run(H)), [3500, 280]); // a TV sozinha faz umas 2.400
  await pc.command(id, 'play', { c: '99', l: '1' }); await run(40000);
  assert.strictEqual(last.problem && last.problem.code, 'NO_CHANNEL', 'canal que a TV não tem');
  pc.unwatch(); host2.stop(); queue.clear();
  assert.deepStrictEqual(await measure(() => run(5 * H)), { r: 0, w: 0 }, 'controle fechado: nenhuma leitura');

  // computador ligado com a ponte e três TVs na rede
  for (const k of Object.keys(docs)) delete docs[k];
  const devs = ['a', 'b', 'c'].map((x) => ({ id: x, name: 'TV ' + x }));
  const bridge = new CastBridge({ cast: { discover: async () => devs }, sync: { remoteGet: (k, i) => get(`${k}/${i}`), remotePut: (k, i, d) => put(`${k}/${i}`, d) }, enabled: () => true });
  show('computador com 3 TVs paradas, 24 h', await measure(() => run(24 * H, () => bridge.tick())), [4000, 130]);
  document.hidden = false;
  const c2 = createRemoteClient({ api }); c2.start();
  took = 0; while (c2.tvs().length < 3 && took < 90) { await run(1000, () => bridge.tick()); took++; }
  console.log(`✓ TVs do computador aparecem em ${took} s`); assert.ok(took <= 45, 'demorou ' + took);
  document.hidden = true; queue.clear();

  // sincronização do progresso durante um vídeo (a posição é gravada a cada 5 s)
  let doc = null; use.r = use.w = 0; let status = 200;
  global.fetch = async (u, o = {}) => {
    if (o.method === 'PATCH') use.w++; else use.r++;
    if (status !== 200) return { ok: false, status, json: async () => ({}) };
    if (o.method === 'PATCH') { doc = { fields: { ...(doc ? doc.fields : {}), ...JSON.parse(o.body).fields } }; return { ok: true, status: 200, json: async () => ({}) }; }
    return doc ? { ok: true, status: 200, json: async () => doc } : { ok: false, status: 404, json: async () => ({}) };
  };
  const secrets = { syncRefresh: 'r', syncUid: 'u' };
  const data = { progress: { 1: { 2: {} } }, notes: {}, last: null, dismissed: {}, library: {}, hidden: {}, kinds: {}, sync: {} };
  const s = new SyncService({ data, getSecret: (k) => secrets[k] || null, setSecret() {}, delSecret() {}, save() {}, flush() {} });
  s._idToken = 't'; s._expires = Infinity;
  const save = async () => { data.progress[1][2] = { pos: t, updated: t }; s.schedule(); };
  show('1 h de vídeo sincronizando', await measure(() => run(H, save, 5000)), [42, 42]);
  await save(); await s.flush();
  assert.strictEqual(JSON.parse(doc.fields.json.stringValue).progress[1][2].pos, data.progress[1][2].pos, 'ao sair, a última posição sobe');
  const same = await measure(() => s.sync()); assert.deepStrictEqual(same, { r: 1, w: 0 }, 'nada mudou: não grava');
  status = 429;
  show('1 h com o limite do Firestore atingido', await measure(() => run(H, save, 5000)), [6, 0]);
  status = 200; await run(4 * H, save, 60000);
  assert.strictEqual(data.sync.error, '', 'volta sozinho quando o limite reabre');
  console.log('✓ limite atingido: para de insistir e volta sozinho');

  // rede caiu no meio: tenta de novo sozinho, sem mudança nova, e avisa a tela
  queue.clear(); s._timer = s._retryT = null;
  const ok200 = global.fetch, seen = [];
  s.onStatus = (st) => seen.push(st.error);
  let calls = 0;
  global.fetch = async () => { calls++; throw new TypeError('Failed to fetch'); };
  await s.sync().catch(() => {});
  assert.strictEqual(data.sync.error, 'Failed to fetch');
  await run(2 * H);
  assert.ok(calls >= 5 && calls <= 16, 'espaçado: ' + calls + ' tentativas em 2 h');
  global.fetch = ok200; await run(16 * 60000);
  assert.strictEqual(data.sync.error, '', 'recupera sozinho');
  assert.strictEqual(seen[seen.length - 1], '', 'a tela fica sabendo');
  assert.strictEqual(s._retryT, null, 'e para de tentar');
  global.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await s.sync().catch(() => {}); global.fetch = ok200; s.retryNow(); await settle(); await settle();
  assert.strictEqual(data.sync.error, '', 'internet de volta: sincroniza na hora');
  data.notes = { 1: { 2: 'x'.repeat(950 * 1024) } };
  await s.sync().catch(() => {});
  assert.strictEqual(data.sync.error, 'STATE_TOO_LARGE'); assert.strictEqual(s._retryT, null, 'erro sem solução não fica tentando');
  console.log(`✓ falha de rede: ${calls} tentativas em 2 h e volta sozinho`);
})().then(() => realExit(0), (e) => { console.error('✗', e); realExit(1); });
function realExit(c) { Date.now = realNow; global.setTimeout = realTimeout; global.clearTimeout = realClear; process.exit(c); }
