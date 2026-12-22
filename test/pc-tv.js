// Testes dos vídeos do computador e da ponte celular -> computador -> TV (com a TV falsa de fake-tv.js).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Store } = require('../src/store');
const { createMediaServer } = require('../src/server');
const { DlnaCast } = require('../src/cast');
const { startFakeTv, request } = require('./fake-tv');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lectern-pc-'));
const running = [];
const ok = (name, fn) => running.push(Promise.resolve().then(fn).then(() => console.log('✓', name), (e) => { console.error('✗', name, '\n', e); process.exitCode = 1; }));

// ---------------- Vídeos do computador ----------------
const { LocalService, isLocalId } = require('../src/local');
const localFixture = (name) => {
  const root = path.join(tmp, name);
  const put = (rel, bytes) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); };
  return { root, put };
};
ok('pc: pasta vira curso, subpasta vira seção e só vídeo entra', async () => {
  const { root, put } = localFixture('videos-a');
  const bytes = crypto.randomBytes(300000);
  put('10 fim.mp4', bytes); put('2 meio.avi', bytes); put('leia.txt', 'x'); put('.oculto.mp4', bytes); put('vazio.mp4', '');
  put('Viagens/2009/praia_01.wmv', bytes); put('Viagens/serra.MKV', bytes);
  fs.writeFileSync(path.join(tmp, 'segredo.mp4'), bytes);
  const store = new Store(path.join(tmp, 'pc-store'));
  const pc = new LocalService({ store });
  const id = pc.addFolder(root);
  assert.ok(isLocalId(id) && !id.includes('videos-a'), 'o id não leva o nome da pasta (ele vai para a conta com o progresso)');
  assert.strictEqual(pc.addFolder(root), id); assert.strictEqual(pc.folders().length, 1, 'a mesma pasta não entra duas vezes');
  const ls = await pc.getLessons(id);
  assert.deepStrictEqual(ls.map((l) => [l.title, l.section, l.sub, l.mime]), [
    ['2 meio', '', '', 'video/x-msvideo'], ['10 fim', '', '', 'video/mp4'], ['serra', 'Viagens', '', 'video/x-matroska'], ['praia 01', 'Viagens', '2009', 'video/x-ms-wmv'],
  ]);
  assert.strictEqual(pc.listCourses()[0].count, 4);
  assert.throws(() => pc.setKind(id, 'qualquer')); pc.setKind(id, 'movie'); assert.strictEqual(pc.listCourses()[0].kind, 'movie');
  // servidor: Range certo, e nada fora do que a leitura da pasta achou
  const srvPc = createMediaServer(null, null, null, pc);
  const base = await srvPc.start();
  const get = (u, headers) => request('GET', u, headers);
  try {
    const cid = encodeURIComponent(id);
    const r = await get(`${base}/v/${cid}/${ls[1].id}`, { Range: 'bytes=1000-250000' });
    assert.strictEqual(r.status, 206); assert.ok(r.body.equals(bytes.subarray(1000, 250001)));
    for (const bad of ['..%2Fsegredo.mp4', encodeURIComponent('leia.txt'), 'x']) assert.strictEqual((await get(`${base}/v/${cid}/${bad}`)).status, 404);
    assert.strictEqual((await get(`${base}/A/${cid}`)).status, 404);
    fs.unlinkSync(path.join(root, '10 fim.mp4'));
    assert.strictEqual((await get(`${base}/v/${cid}/${ls[1].id}`)).status, 404, 'arquivo apagado depois da leitura');
  } finally { srvPc.stop(); }
  assert.strictEqual((await pc.getLessons(id, { refresh: true })).length, 3);
  fs.renameSync(root, root + '-fora'); // HD externo desligado: a lista guardada continua
  assert.strictEqual((await pc.getLessons(id)).length, 3);
  await assert.rejects(pc.getLessons(id, { refresh: true }), /LOCAL_FOLDER_MISSING/);
  pc.removeFolder(id);
  assert.ok(!pc.listCourses().length && !store.data.lessons[id] && fs.existsSync(path.join(root + '-fora', '2 meio.avi')), 'remover não apaga arquivo');
  store.flush();
});

// ---------------- Vídeos do computador no celular (rede local) ----------------
ok('pc no celular: lista e vídeo chegam cifrados, só para quem tem a chave da conta', async () => {
  const { PcShare, shareId } = require('../src/pc-share');
  const L = require('../core/pc-link'), R = require('../core/tv-remote');
  const { createPcSource } = await import('../mobile/src/adapters/pc.js');
  const { root, put } = localFixture('videos-celular');
  const bytes = crypto.randomBytes(1300000);
  put('Viagens/praia secreta.mp4', bytes); put('1 um.mp4', bytes.subarray(0, 700)); put('senhas.txt', 'x');
  const store = new Store(path.join(tmp, 'share-store')), local = new LocalService({ store });
  const cid = local.addFolder(root); await local.getLessons(cid);
  const docs = {}, active = [];
  let on = false;
  const share = new PcShare({ local, store, ips: () => ['127.0.0.1'], enabled: () => on, onActive: (x) => active.push(x), sync: { remotePut: async (k, id, d) => { docs[`${k}/${id}`] = JSON.parse(JSON.stringify(d)); } } });
  const wire = [], events = [];
  let net = true, clock = 0;
  const transport = async ({ host, port, path: p }) => { if (!net) throw new Error('sem rede'); const r = await request('GET', `http://${host}:${port}${p}`); wire.push(p, r.body.toString('latin1')); return { status: r.status, body: new Uint8Array(r.body) }; };
  const phone = { data: { pcs: {}, lessons: {}, hidden: {} }, save() {} };
  const pc = createPcSource({ store: phone, transport, emit: (e) => events.push(e), now: () => Date.now() + clock });
  const key = 'tv/' + shareId(), list = () => Object.entries(docs).map(([k, d]) => ({ ...d, id: k.slice(3) }));
  const until = async (fn, what) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > 5000) throw new Error('tempo esgotado: ' + what); await new Promise((r) => setTimeout(r, 10)); } };
  const read = async (a, b) => { const out = []; for await (const x of pc.streamRange(cid, vid, a, b)) out.push(x); return Buffer.concat(out); };
  let vid;
  try {
    await share.check();
    assert.ok(!docs[key] && !share.server, 'opção desligada: nada na conta e nenhuma porta aberta');
    on = true; await share.check();
    assert.ok(R.validTvId(shareId()));
    assert.deepStrictEqual(R.trackPresence({}, list(), Date.now()).alive, [], 'celular antigo não vê o computador como TV');
    assert.ok(!/videos-celular|praia|senhas/.test(JSON.stringify(docs)), 'nenhum nome vai para a conta');
    const tvDoc = { id: 'T'.repeat(22), name: 'Sala (PC)', via: shareId() };
    assert.deepStrictEqual(pc.see([...list(), tvDoc]), [tvDoc], 'o registro do computador não aparece entre as TVs');
    await until(() => events.length, 'lista de pastas');
    const [c] = pc.listCourses();
    assert.deepStrictEqual([c.id, c.title, c.kind, c.count, c.pcOn, c.pcId], [cid, 'videos-celular', 'video', 2, true, shareId()]);
    const ls = await pc.getLessons(cid);
    assert.deepStrictEqual(ls.map((l) => [l.title, l.section]), [['1 um', ''], ['praia secreta', 'Viagens']]);
    assert.ok(!JSON.stringify(ls).includes('"rel"'));
    vid = ls[1].id;
    for (const [a, b] of [[0, 1299999], [0, 0], [524287, 524288], [1299990, 1299999]]) assert.ok((await read(a, b)).equals(bytes.subarray(a, b + 1)), `trecho ${a}-${b}`);
    const parts = []; for await (const x of pc.downloadChunks(cid, vid, 1)) parts.push(x);
    assert.deepStrictEqual(parts.map((x) => [x.i, x.size, x.chunk]), [[1, 1300000, L.PIECE], [2, 1300000, L.PIECE]]);
    assert.ok(Buffer.concat(parts.map((x) => x.buf)).equals(bytes.subarray(L.PIECE)), 'download continua de onde parou');
    assert.deepStrictEqual(active, [true], 'o computador não suspende enquanto o celular assiste');
    const seen = wire.join('');
    assert.ok(!/praia|videos-celular/.test(seen) && !seen.includes(bytes.subarray(0, 64).toString('latin1')) && !seen.includes(docs[key].pc.key), 'quem espia a rede não vê títulos, vídeo nem chave');
    // sem a chave certa não há resposta
    const base = `http://127.0.0.1:${docs[key].pc.port}`, good = await L.signedPath(await L.linkKeys(docs[key].pc.key), '/lib', Date.now());
    const bad = await L.signedPath(await L.linkKeys('b'.repeat(64)), '/lib', Date.now());
    for (const u of ['/lib', bad.url, good.url.replace('/lib', `/c/${encodeURIComponent(cid)}`), good.url.replace(/t=\d/, 't=9')]) assert.strictEqual((await request('GET', base + u)).status, 404, u);
    assert.strictEqual((await request('GET', base + good.url)).status, 200);
    await assert.rejects(pc.getLessons('pc:naoexiste'));
    // relógios diferentes
    clock = -3 * 3600000; assert.strictEqual((await pc.getLessons(cid)).length, 2); clock = 0;
    // computador fora do ar: fica a lista guardada; volta sozinho
    net = false; events.length = 0;
    assert.strictEqual((await pc.getLessons(cid)).length, 2); assert.strictEqual(pc.listCourses()[0].pcOn, false);
    assert.ok(events.some((e) => e.type === 'pc-state' && !e.on));
    await assert.rejects(read(0, 10), /PC_OFF/);
    net = true; await pc.getLessons(cid); assert.strictEqual(pc.listCourses()[0].pcOn, true);
    fs.unlinkSync(path.join(root, 'Viagens', 'praia secreta.mp4')); await assert.rejects(read(0, 10), /PC_GONE/);
    // endereço de fora da rede local é ignorado
    assert.deepStrictEqual(['192.168.0.5', '10.1.1.1', '172.20.0.1', '8.8.8.8', '172.40.0.1', '192.168.0.5.x', 'casa'].map(L.isLanIp), [true, true, true, false, false, false, false]);
    // desligar: a chave antiga deixa de valer e o celular esquece a pasta
    const oldKey = docs[key].pc.key;
    on = false; await share.check();
    assert.ok(!docs[key].pc && !share.server);
    pc.see(list()); assert.deepStrictEqual(pc.listCourses(), []);
    on = true; await share.check(); assert.notStrictEqual(docs[key].pc.key, oldKey);
  } finally { share.stop(); store.flush(); }
});

// ---------------- Celular -> computador -> TV ----------------
const { CastBridge, bridgeId } = require('../src/cast-bridge');
ok('ponte: celular manda, o computador repassa à TV DLNA e devolve estado e progresso', async () => {
  const R = require('../core/tv-remote');
  const { root, put } = localFixture('videos-ponte');
  const bytes = crypto.randomBytes(400000);
  put('1 um.mp4', bytes); put('2 dois.mp4', bytes); put('3 tres.avi', bytes);
  const store = new Store(path.join(tmp, 'ponte-store'));
  const pc = new LocalService({ store });
  const cid = pc.addFolder(root);
  const ls = await pc.getLessons(cid);
  const tv = await startFakeTv({ name: 'Samsung da sala', duration: 600 });
  const cast = new DlnaCast();
  const mediaB = createMediaServer(null, null, null, pc);
  await mediaB.start();
  const docs = {}, saved = [], events = [], active = [];
  let on = false;
  const bridge = new CastBridge({
    tickMs: 20, cast: { discover: () => cast.discover(300, { addresses: ['127.0.0.1'], target: { addr: '127.0.0.1', port: tv.ssdpPort } }), status: (i) => cast.status(i), stop: (i) => cast.stop(i), pause: (i) => cast.pause(i), resume: (i) => cast.resume(i), seek: (i, s) => cast.seek(i, s) },
    sync: { remoteGet: async (k, id) => docs[`${k}/${id}`] || null, remotePut: async (k, id, d) => { docs[`${k}/${id}`] = JSON.parse(JSON.stringify(d)); } },
    enabled: () => on, lessons: (c) => pc.getLessons(c), course: async () => ({ title: 'Antigos', kind: 'video' }),
    playOn: async (dev, c, l, title, start) => cast.load(dev, `${await mediaB.startLan(cast.device(dev).localIp)}/v/${encodeURIComponent(c)}/${l}/video.mp4`, { title, mime: (await pc.getMediaInfo(c, l)).mime, start }),
    saveProgress: (c, l, p) => saved.push([c, l, p]), closeMedia: () => mediaB.stopLan(), send: (e) => events.push(e), onActive: (x) => active.push(x),
  });
  const id = bridgeId(tv.udn);
  assert.ok(R.validTvId(id));
  const doc = () => docs[`tv/${id}`];
  let n = 100;
  const phone = (t, a) => { const cur = (docs[`cmd/${id}`] || {}).cmds; docs[`cmd/${id}`] = { cmds: R.pushCommand(cur, R.makeCommand(t, a, ++n)) }; for (const x of bridge.tvs.values()) x.pollAt = 0; };
  const until = async (fn, what, ms = 9000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('tempo esgotado: ' + what + ' ' + JSON.stringify(doc())); await new Promise((r) => setTimeout(r, 20)); } };
  const errored = [];
  try {
    docs[`cmd/${id}`] = { cmds: [{ n: 5, t: 'play', a: { c: cid, l: ls[0].id } }] }; // resto de ontem
    bridge.start();
    await new Promise((r) => setTimeout(r, 150));
    assert.deepStrictEqual(Object.keys(docs).filter((k) => k.startsWith('tv/')), [], 'opção desligada: nada é publicado');
    on = true;
    await until(() => doc() && doc().ack === 5, 'TV na lista');
    assert.strictEqual(doc().name, 'Samsung da sala (PC)');
    assert.ok(!tv.uri, 'comando antigo não dispara sozinho');
    phone('play', { c: cid, l: ls[0].id, pos: 100 });
    await until(() => doc().state.st === 'playing' && doc().state.pos >= 100, 'tocando a partir de onde parou');
    assert.deepStrictEqual([doc().state.title, doc().state.sub, doc().state.next], ['1 um', 'Antigos', '2 dois']);
    assert.ok(tv.fetches[1].body.equals(bytes.subarray(0, 65536)), 'a TV leu o arquivo do computador');
    phone('pause'); await until(() => tv.state === 'PAUSED_PLAYBACK' && doc().state.st === 'paused', 'pausa');
    phone('resume'); await until(() => tv.state === 'PLAYING' && doc().state.st === 'playing', 'continua');
    phone('seek', { by: 30 }); await until(() => tv.pos >= 130 && doc().state.pos >= 130, 'avança');
    phone('next'); await until(() => doc().state.title === '2 dois' && doc().state.st === 'playing', 'próximo');
    assert.ok(saved.some(([c, l, p]) => c === cid && l === ls[0].id && p.pos >= 130 && !p.done), 'guardou onde parou no anterior');
    // chegou ao fim: conclui e emenda no próximo; a TV recusa AVI e o celular vê o erro
    phone('seek', { to: 599 }); await until(() => tv.pos >= 590, 'perto do fim');
    tv.state = 'STOPPED';
    await until(() => saved.some(([, l, p]) => l === ls[1].id && p.done), 'concluído');
    await until(() => doc().state.st === 'error', 'formato recusado');
    assert.strictEqual(doc().state.title, '3 tres');
    // com a TV tocando de novo, parar solta tudo
    phone('play', { c: cid, l: ls[0].id }); await until(() => doc().state.st === 'playing', 'toca de novo');
    phone('stop'); await until(() => doc().state.st === 'idle' && tv.state === 'STOPPED', 'parar');
    assert.strictEqual(active[active.length - 1], false, 'o computador volta a poder suspender');
    assert.ok(events.some((e) => e.type === 'bridge-play' && e.name === 'Samsung da sala'));
    phone('play', { c: cid, l: 'nao-existe' }); await until(() => doc().state.st === 'error', 'vídeo que não existe');
    on = false; await until(() => doc().off, 'desligar a opção tira a TV da lista');
  } catch (e) { errored.push(e); } finally { await bridge.stop(); mediaB.stop(); tv.close(); store.flush(); }
  if (errored.length) throw errored[0];
});

Promise.all(running).then(() => fs.rmSync(tmp, { recursive: true, force: true }));
