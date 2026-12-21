// Ensaio da transmissão na rede de verdade, sem TV: sobe a TV falsa (test/fake-tv.js) no IP da
// rede local, respondendo SSDP por multicast na porta 1900, e passa pelo caminho real do app:
// busca, servidor de vídeo na rede, SetAVTransportURI, Play, Seek, volume e Stop.
//
//   node test/cast-e2e.js            usa a primeira placa de rede
//   node test/cast-e2e.js 192.168.0.105
//   node test/cast-e2e.js --scan     só lista os aparelhos DLNA reais da rede
const assert = require('assert');
const os = require('os');
const crypto = require('crypto');
const { DlnaCast } = require('../src/cast');
const { createMediaServer } = require('../src/server');
const { startFakeTv } = require('./fake-tv');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  if (process.argv.includes('--scan')) {
    const cast = new DlnaCast();
    const list = await cast.discover(5000);
    console.log(list.length ? list.map((d) => `${d.name} — ${d.model || 'modelo não informado'} — ${cast.device(d.id).av.url}`).join('\n') : 'Nenhum aparelho DLNA respondeu.');
    return;
  }
  const ip = process.argv[2] || Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal && /^(192\.168|10\.)/.test(i.address))?.address;
  if (!ip) throw new Error('Sem placa de rede local; passe o IP como argumento.');
  console.log('Rede:', ip);

  // Vídeo de mentira (bytes aleatórios) servido pelo mesmo servidor do app.
  const DATA = crypto.randomBytes(3 * 1024 * 1024 + 777);
  const src = {
    async getMediaInfo() { return { size: DATA.length, mime: 'video/mp4' }; },
    async *streamRange(_c, _m, start, end) { for (let p = start; p <= end; p += 256 * 1024) yield DATA.subarray(p, Math.min(end + 1, p + 256 * 1024)); },
  };
  const media = createMediaServer(src, null);
  await media.start();
  const tv = await startFakeTv({ ip, name: 'TV Falsa (Lectern)', model: 'FAKE-TV 1', ssdp: 'multicast', duration: 600 });
  const cast = new DlnaCast();
  try {
    const list = await cast.discover(3000);
    console.log('Aparelhos encontrados:', list.map((d) => `${d.name} [${d.model}]`).join(', ') || '(nenhum)');
    const dev = list.find((d) => d.id === tv.udn);
    assert.ok(dev, `a busca SSDP por multicast não achou a TV falsa (pedidos recebidos por ela: ${tv.searches}${tv.ssdpError ? ', erro: ' + tv.ssdpError : ''})`);
    console.log('✓ descoberta SSDP por multicast');

    const base = await media.startLan(cast.device(dev.id).localIp);
    const url = `${base}/v/c1/7/video.mp4`;
    await cast.load(dev.id, url, { title: 'Ensaio', mime: 'video/mp4', start: 300 });
    assert.strictEqual(tv.uri, url);
    console.log('✓ SetAVTransportURI + Play');
    for (let i = 0; i < 100 && !tv.actions.includes('Seek'); i++) await sleep(100);
    for (let i = 0; i < 40 && tv.fetches.length < 4; i++) await sleep(50);
    assert.strictEqual(tv.error, undefined);
    assert.deepStrictEqual(tv.fetches.map((f) => [f.method, f.status]), [['HEAD', 200], ['GET', 206], ['GET', 206], ['GET', 206]]);
    assert.ok(tv.fetches[1].body.equals(DATA.subarray(0, 65536)) && tv.fetches[2].body.equals(DATA.subarray(DATA.length - 4096)));
    assert.ok(tv.fetches[3].body.equals(DATA.subarray(Math.floor(DATA.length / 2))));
    console.log(`✓ a TV buscou o vídeo em ${ip} com HEAD e Range (${tv.fetches.map((f) => f.range || f.method).join(' | ')})`);
    let st = await cast.status(dev.id);
    assert.strictEqual(st.state, 'playing'); assert.ok(st.pos >= 300 && st.pos < 310);
    console.log(`✓ Seek para 5:00 depois de começar; GetPositionInfo = ${st.pos}s de ${st.dur}s`);
    await cast.pause(dev.id); assert.strictEqual((await cast.status(dev.id)).state, 'paused');
    await cast.resume(dev.id); assert.strictEqual((await cast.status(dev.id)).state, 'playing');
    console.log('✓ Pause / Play');
    await cast.setVolume(dev.id, 30); assert.strictEqual(await cast.volume(dev.id), 30);
    console.log('✓ volume');
    await cast.stop(dev.id); assert.strictEqual((await cast.status(dev.id)).state, 'stopped');
    console.log('✓ Stop');
    console.log('\nTudo certo com a TV falsa.');
  } finally {
    tv.close(); media.stop();
  }
})().catch((e) => { console.error('✗', e.message); process.exitCode = 1; });
