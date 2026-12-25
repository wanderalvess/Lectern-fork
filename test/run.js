// Testes offline (sem Telegram): lógica de títulos, store e streaming com Range.
const assert = require('assert');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { cleanTitle, sortLessons, messageToLesson, comicFormat, messageToComic, messageToNews, messageToAudio, messageToPhoto } = require('../core/lessons');
const { Store } = require('../src/store');
const { TelegramService, REQ } = require('../src/telegram');
const { createMediaServer } = require('../src/server');
const { DlnaCast, parseDevice, parseSsdp, buildSearch, buildDidl, buildSoap, parseFault, toClock, fromClock } = require('../src/cast');
const { startFakeTv, request } = require('./fake-tv');
const { DriveService } = require('../src/drive');
const { isIndexText, parseIndex, lessonTag } = require('../core/course-index');
const { isMoviePost, parseMoviePost, matchPosts, parseEpisode, episodeTitle, episodeSection } = require('../core/movies');
const { STRINGS, translate, resolveLang } = require('../renderer/i18n');

let passed = 0;
const MOVIE = `Missão No Mar Vermelho

📆 Ano: 2019

📣 Áudio: DUB

✍️ Gênero: #Drama #Suspense

🧑‍💻 Sinopse: Agentes disfarçados abrem um hotel falso.

Filme aqui em baixo`;

const ok = (name, fn) => Promise.resolve().then(fn).then(() => { passed++; console.log('✓', name); }, (e) => { console.error('✗', name, '\n', e); process.exitCode = 1; });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'telecursos-'));

// ---- dados simulados
const DATA = crypto.randomBytes(REQ * 5 + 12345); // ~2,6 MB, tamanho não alinhado
const doc = { size: DATA.length, mimeType: 'video/mp4', thumbs: [], attributes: [{ className: 'DocumentAttributeVideo', duration: 61.4 }, { className: 'DocumentAttributeFilename', fileName: 'aula_01.mp4' }] };
const fakeMsg = { id: 7, date: 1700000000, message: 'Aula 1 - Introdução\n#curso https://x.com', media: { document: doc } };

const mockClient = {
  iterDownload({ offset, limit, requestSize }) {
    const off = Number(offset.toString());
    assert.strictEqual(off % 4096, 0, 'offset deve ser múltiplo de 4096');
    assert.strictEqual((1024 * 1024) % requestSize, 0, 'requestSize deve dividir 1MB');
    return (async function* () {
      for (let i = 0; i < limit; i++) {
        const s = off + i * requestSize;
        if (s >= DATA.length) return;
        yield DATA.subarray(s, Math.min(s + requestSize, DATA.length));
      }
    })();
  },
};

function get(url, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

(async () => {
  await ok('cleanTitle usa a 1ª linha sem hashtags/links', () => {
    assert.strictEqual(cleanTitle(fakeMsg.message, '', ''), 'Aula 1 - Introdução');
    assert.strictEqual(cleanTitle('#a #b', 'meu_video.final.mp4', ''), 'meu video final');
    assert.strictEqual(cleanTitle('', '', 'Aula 3'), 'Aula 3');
  });

  await ok('messageToNews: título, resumo, links e foto; ignora mensagem de serviço', () => {
    const text = '🔥 Governo anuncia novo pacote\nDetalhes do pacote em https://exemplo.com/a/b. Leia mais.';
    const m = { id: 9, date: 100, message: text, views: 5, entities: [{ className: 'MessageEntityUrl', offset: text.indexOf('https'), length: 'https://exemplo.com/a/b.'.length }], media: { className: 'MessageMediaPhoto', photo: {} } };
    const n = messageToNews(m, 'c');
    assert.strictEqual(n.title, 'Governo anuncia novo pacote');
    assert.deepStrictEqual(n.links, ['https://exemplo.com/a/b']);
    assert.strictEqual(n.host, 'exemplo.com');
    assert.strictEqual(n.hasPhoto, true);
    assert.ok(n.summary.startsWith('Detalhes do pacote'));
    assert.strictEqual(messageToNews({ id: 1, date: 1, message: '', action: {} }, 'c'), null);
    assert.strictEqual(messageToNews({ id: 2, date: 1, message: '' }, 'c'), null);
  });
  await ok('messageToAudio e messageToPhoto: faixa, recado de voz, foto e imagem como arquivo', () => {
    const aud = (attrs, mime = 'audio/mpeg') => ({ id: 3, date: 1, message: '', media: { document: { mimeType: mime, size: 10, attributes: attrs } } });
    const a = messageToAudio(aud([{ className: 'DocumentAttributeAudio', title: 'Episódio 12', performer: 'Podcast X', duration: 1800 }]), 'c');
    assert.strictEqual(a.title, 'Episódio 12'); assert.strictEqual(a.artist, 'Podcast X'); assert.strictEqual(a.duration, 1800);
    assert.strictEqual(messageToAudio(aud([{ className: 'DocumentAttributeAudio', voice: true, duration: 5 }], 'audio/ogg'), 'c'), null);
    assert.strictEqual(messageToAudio({ id: 1, date: 1, message: 'x', media: { document: { mimeType: 'video/mp4', attributes: [] } } }, 'c'), null);
    const ph = messageToPhoto({ id: 7, date: 2, message: 'Praia', photo: { sizes: [{ className: 'PhotoSize', w: 90, h: 60 }, { className: 'PhotoSize', w: 1280, h: 853 }] }, media: { className: 'MessageMediaPhoto', photo: {} } }, 'c');
    assert.strictEqual(ph.w, 1280); assert.strictEqual(ph.caption, 'Praia'); assert.strictEqual(ph.file, false);
    const img = messageToPhoto({ id: 8, date: 2, message: '', media: { document: { mimeType: 'image/png', size: 99, attributes: [{ className: 'DocumentAttributeImageSize', w: 3000, h: 2000 }] } } }, 'c');
    assert.strictEqual(img.file, true); assert.strictEqual(img.w, 3000);
    assert.strictEqual(messageToPhoto({ id: 9, date: 2, message: 'oi' }, 'c'), null);
  });
  await ok('messageToComic reconhece cbz, cbr e pdf e ignora vídeo', () => {
    const doc = (fileName, mimeType) => ({ id: 5, date: 1, message: 'Naruto Vol. 1', media: { document: { mimeType, size: 100, attributes: [{ className: 'DocumentAttributeFilename', fileName }] } } });
    assert.strictEqual(messageToComic(doc('Naruto 01.cbz', 'application/zip'), 'c').format, 'cbz');
    assert.strictEqual(messageToComic(doc('Naruto 01.CBR', 'application/x-rar'), 'c').format, 'cbr');
    assert.strictEqual(messageToComic(doc('manga.pdf', 'application/pdf'), 'c').format, 'pdf');
    assert.strictEqual(messageToComic(doc('filme.mp4', 'video/mp4'), 'c'), null);
    assert.strictEqual(comicFormat('', 'application/pdf'), 'pdf');
    assert.strictEqual(comicFormat('livro.epub', ''), 'epub');
    const { episodeInfo, episodeLabel } = require('../core/movies');
    const { mergeState } = require('../core/sync');
    const mf = mergeState({ favorites: { 'c:1': { on: true, at: 5 }, 'c:2': { on: true, at: 1 } } }, { favorites: { 'c:1': { on: false, at: 9 }, 'c:3': { on: true, at: 2 } } });
    assert.strictEqual(mf.favorites['c:1'].on, false); // o toque mais recente vence
    assert.strictEqual(mf.favorites['c:2'].on && mf.favorites['c:3'].on, true);
    assert.strictEqual(episodeLabel(episodeInfo('Episódio 13 - Chuck Contra o Adeus', 'Chuck T05E13 Dublado.mp4')), 'Episódio 13 · Chuck Contra o Adeus');
    assert.strictEqual(episodeInfo('Black clover (S02)\n• Episode : 177', '').season, 2);
    assert.strictEqual(episodeInfo('01', 'x.mp4').episode, 1);
    assert.strictEqual(episodeInfo('Aula 1 - Introdução', 'a.mp4'), null);
    assert.strictEqual(comicFormat('', 'application/epub+zip'), 'epub');
    assert.strictEqual(messageToComic(doc('livro.epub', 'application/epub+zip'), 'c').format, 'epub');
    assert.strictEqual(messageToComic({ id: 1 }, 'c'), null);
  });

  await ok('messageToLesson extrai duração, nome e tamanho', () => {
    const l = messageToLesson(fakeMsg, '-100123');
    assert.strictEqual(l.duration, 61);
    assert.strictEqual(l.fileName, 'aula_01.mp4');
    assert.strictEqual(l.size, DATA.length);
    assert.strictEqual(messageToLesson({ id: 1, media: { document: { attributes: [], mimeType: 'application/pdf' } } }, 'x'), null);
  });

  await ok('sortLessons natural: Aula 2 antes de Aula 10', () => {
    const r = sortLessons([{ id: 1, title: 'Aula 10' }, { id: 2, title: 'Aula 2' }], 'natural');
    assert.deepStrictEqual(r.map((x) => x.title), ['Aula 2', 'Aula 10']);
    assert.deepStrictEqual(sortLessons([{ id: 5, title: 'a' }, { id: 3, title: 'b' }], 'chrono').map((x) => x.id), [3, 5]);
  });

  await ok('Store persiste progresso, notas e segredos', () => {
    const s = new Store(path.join(tmp, 's'), null);
    s.setProgress('c1', '10', { pos: 30, dur: 100 });
    s.setNote('c1', '10', 'oi');
    s.setSecret('session', 'abc123');
    s.flush();
    const s2 = new Store(path.join(tmp, 's'), null);
    assert.strictEqual(s2.getProgress().c1['10'].pos, 30);
    assert.strictEqual(s2.getNote('c1', '10'), 'oi');
    assert.strictEqual(s2.getSecret('session'), 'abc123');
    assert.strictEqual(s2.data.last.lessonId, '10');
    assert.strictEqual(s2.data.settings.autoNext, true);
  });

  await ok('Store: remover de Em andamento mantém o progresso', () => {
    const s = new Store(path.join(tmp, 'dis'), null);
    s.setProgress('c9', '1', { pos: 30, dur: 100, done: true });
    const at = s.dismissCourse('c9');
    s.flush();
    const s2 = new Store(path.join(tmp, 'dis'), null);
    assert.strictEqual(s2.data.dismissed.c9, at);
    assert.strictEqual(s2.getProgress().c9['1'].done, true, 'progresso continua salvo');
  });


  await ok('índice: reconhece mensagem de índice e ignora fixados comuns', () => {
    const ix = ['Clique aqui para ver o Menu.', '', 'Documents', '#Doc001', '', '= 01 VÍDEO OBRIGATÓRIO', '#F001', '', '= 02 O Método GUIA', '== Os Fundamentos', '#F002 #F003 #F004'].join('\n');
    assert.ok(isIndexText(ix));
    assert.ok(isIndexText('== 3 Aulas práticas\n#F123 #F124 #F125'));
    assert.ok(!isIndexText('Tudo em um único aplicativo. Ouça músicas com o Amazon Music Unlimited.'));
    assert.ok(!isIndexText('#cafeina | Dicas para currículos #vagas #ti'));
  });

  await ok('índice: mapeia tags para seção e submódulo (inclusive "🪿=>")', () => {
    const m = parseIndex(['Documents', '#Doc001', '= 01 Comece', '#F001', '= 06 Execução', '== 1. O Início', '=== 1. Motivação', '#F013', '== 2. Armas', '#F017 #F018'].join('\n'));
    assert.deepStrictEqual(m.F001, { section: '01 Comece', sub: '' });
    assert.deepStrictEqual(m.F013, { section: '06 Execução', sub: '1. O Início' });
    assert.deepStrictEqual(m.F018, { section: '06 Execução', sub: '2. Armas' });
    assert.strictEqual(m.DOC001, undefined);
    const g = parseIndex('🪿=> 01 - Fundação\n🪿=>🪿=> Módulo 1\n#A001 #A002');
    assert.deepStrictEqual(g.A002, { section: '01 - Fundação', sub: 'Módulo 1' });
    assert.strictEqual(lessonTag('#F013 1. Motivação #curso'), 'F013');
  });

  await ok('i18n: EN, ES e PT-BR têm as mesmas chaves', () => {
    const en = Object.keys(STRINGS.en).sort();
    assert.deepStrictEqual(Object.keys(STRINGS.es).sort(), en);
    assert.deepStrictEqual(Object.keys(STRINGS['pt-BR']).sort(), en);
  });

  await ok('i18n: plural, variáveis, nome do app e idioma do sistema', () => {
    assert.strictEqual(translate('en', 'card.lessons', { n: 1 }), '1 lesson');
    assert.strictEqual(translate('pt-BR', 'card.lessons', { n: 3 }), '3 aulas');
    assert.strictEqual(translate('es', 'resume.done', { done: 2, total: 9 }), '2 de 9 clases completadas');
    assert.match(translate('pt-BR', 'oauth.okText'), /Lectern/);
    assert.strictEqual(translate('xx', 'nav.home'), 'Home', 'idioma desconhecido cai no inglês');
    assert.deepStrictEqual(['pt-PT', 'pt-BR', 'es-MX', 'en-US', 'fr', ''].map(resolveLang), ['pt-BR', 'pt-BR', 'es', 'en', 'en', 'en']);
  });

  await ok('i18n: mensagens do backend seguem o idioma escolhido', () => {
    const s = new Store(path.join(tmp, 'lang'), null);
    const d = new DriveService({ store: s, dataDir: path.join(tmp, 'lang') });
    s.data.settings.lang = 'es';
    assert.throws(() => d.saveCredentials('x', 'GOCSPX-1234567'), /Client ID inválido: termina/);
    s.data.settings.lang = 'pt-BR';
    assert.throws(() => d.saveCredentials('x', 'GOCSPX-1234567'), /ele termina/);
  });

  const store = new Store(path.join(tmp, 'srv'), null);
  const tg = new TelegramService({ store, dataDir: path.join(tmp, 'srv') });
  tg.client = mockClient;
  tg._msgCache.set('c1:7', { t: Date.now(), m: fakeMsg });
  const srv = createMediaServer(tg);
  const base = await srv.start();
  const url = `${base}/v/c1/7`;

  const cases = [
    ['sem Range (arquivo todo)', undefined, 0, DATA.length - 1, 200],
    ['bytes=0-99', 'bytes=0-99', 0, 99, 206],
    ['começo não alinhado', 'bytes=1000-5000', 1000, 5000, 206],
    ['cruza fronteira de chunk', `bytes=${REQ - 10}-${REQ + 10}`, REQ - 10, REQ + 10, 206],
    ['meio do arquivo', `bytes=${REQ * 2 + 777}-${REQ * 3 + 5}`, REQ * 2 + 777, REQ * 3 + 5, 206],
    ['até o fim', `bytes=${DATA.length - 500}-`, DATA.length - 500, DATA.length - 1, 206],
    ['sufixo (últimos 321 bytes)', 'bytes=-321', DATA.length - 321, DATA.length - 1, 206],
    ['fim além do tamanho', `bytes=${DATA.length - 10}-${DATA.length + 999}`, DATA.length - 10, DATA.length - 1, 206],
  ];
  for (const [name, range, s, e, status] of cases) {
    await ok(`stream: ${name}`, async () => {
      const r = await get(url, range ? { Range: range } : {});
      assert.strictEqual(r.status, status);
      assert.strictEqual(r.body.length, e - s + 1);
      assert.ok(r.body.equals(DATA.subarray(s, e + 1)), 'conteúdo difere');
      if (status === 206) assert.strictEqual(r.headers['content-range'], `bytes ${s}-${e}/${DATA.length}`);
    });
  }


  await ok('transmitir: servidor da rede usa token próprio, só serve vídeo e fecha ao parar', async () => {
    const lanBase = await srv.startLan('127.0.0.1');
    assert.notStrictEqual(lanBase.split('/').pop(), base.split('/').pop(), 'token deveria ser outro');
    const r = await get(`${lanBase}/v/c1/7/video.mp4`, { Range: 'bytes=100-' });
    assert.strictEqual(r.status, 206);
    assert.ok(r.body.equals(DATA.subarray(100)), 'pedido aberto vai até o fim do arquivo');
    assert.strictEqual(r.headers['transfermode.dlna.org'], 'Streaming');
    assert.ok(/DLNA\.ORG_OP=01/.test(r.headers['contentfeatures.dlna.org']));
    const lanOrigin = lanBase.slice(0, lanBase.lastIndexOf('/'));
    assert.strictEqual((await get(`${lanOrigin}/${base.split('/').pop()}/v/c1/7`)).status, 404, 'token local não vale na rede');
    assert.strictEqual((await get(`${lanBase}/t/c1/7`)).status, 404, 'só vídeo');
    assert.strictEqual((await get(url, { Range: 'bytes=0-9' })).headers['transfermode.dlna.org'], undefined);
    srv.stopLan();
    await assert.rejects(get(`${lanBase}/v/c1/7`));
  });

  await ok('transmitir: fala DLNA com a TV (descrição, tocar, posição, avançar)', async () => {
    const calls = [];
    const tv = http.createServer((req, res) => {
      if (req.url === '/desc.xml') return res.end(`<root><device><friendlyName>TV da Sala &amp; Cia</friendlyName><UDN>uuid:tv-1</UDN><serviceList>
        <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/rc</controlURL></service>
        <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>ctl/av</controlURL></service></serviceList></device></root>`);
      let body = '';
      req.on('data', (c) => { body += c; }).on('end', () => {
        const action = /#(\w+)"/.exec(req.headers.soapaction)[1];
        calls.push({ url: req.url, action, body });
        if (action === 'Seek' && /9:99:99/.test(body)) { res.writeHead(500); return res.end('<s:Fault><errorDescription>Seek mode not supported</errorDescription></s:Fault>'); }
        const out = action === 'GetTransportInfo' ? '<CurrentTransportState>PAUSED_PLAYBACK</CurrentTransportState>'
          : action === 'GetPositionInfo' ? '<TrackDuration>1:02:03</TrackDuration><RelTime>0:01:05</RelTime>' : '';
        res.end(`<s:Envelope><s:Body><u:${action}Response>${out}</u:${action}Response></s:Body></s:Envelope>`);
      });
    });
    await new Promise((r) => tv.listen(0, '127.0.0.1', r));
    const loc = `http://127.0.0.1:${tv.address().port}/desc.xml`;
    const dev = parseDevice(await (await fetch(loc)).text(), loc);
    assert.strictEqual(dev.name, 'TV da Sala & Cia');
    assert.strictEqual(dev.av.url, `http://127.0.0.1:${tv.address().port}/ctl/av`);
    const cast = new DlnaCast();
    cast.devices.set('tv', { id: 'tv', name: dev.name, av: dev.av, localIp: '127.0.0.1' });
    await cast.load('tv', 'http://192.168.0.5:1234/tok/v/c1/7/video.mp4?a=1&b=2', { title: 'Aula <1>', mime: 'video/mp4' });
    assert.deepStrictEqual(calls.map((c) => c.action), ['Stop', 'SetAVTransportURI', 'Play']);
    assert.ok(calls[1].body.includes('<CurrentURI>http://192.168.0.5:1234/tok/v/c1/7/video.mp4?a=1&amp;b=2</CurrentURI>'));
    assert.ok(calls[1].body.includes('&lt;dc:title&gt;Aula &amp;lt;1&amp;gt;&lt;/dc:title&gt;'), 'metadados escapados duas vezes');
    assert.deepStrictEqual(await cast.status('tv'), { state: 'paused', pos: 65, dur: 3723 });
    await cast.seek('tv', 3725);
    assert.ok(calls.at(-1).body.includes('<Target>1:02:05</Target>'));
    await assert.rejects(cast._soap('tv', 'Seek', { Unit: 'REL_TIME', Target: '9:99:99' }), /Seek mode not supported/);
    assert.throws(() => cast.device('outra'), /TV not found/);
    assert.strictEqual(toClock(59), '0:00:59');
    assert.strictEqual(fromClock('NOT_IMPLEMENTED'), 0);
    tv.close(); tv.closeAllConnections();
  });

  await ok('transmitir: lê respostas SSDP e ignora o que não serve', () => {
    const r = parseSsdp('HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nLocation:   http://192.168.0.20:1754/desc.xml  \r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\nUSN: uuid:abc::urn:schemas-upnp-org:device:MediaRenderer:1\r\nSERVER: WebOS/4.1 UPnP/1.0\r\n\r\n');
    assert.deepStrictEqual(r, { location: 'http://192.168.0.20:1754/desc.xml', st: 'urn:schemas-upnp-org:device:MediaRenderer:1', usn: 'uuid:abc::urn:schemas-upnp-org:device:MediaRenderer:1', server: 'WebOS/4.1 UPnP/1.0' });
    assert.strictEqual(parseSsdp('NOTIFY * HTTP/1.1\nNT: upnp:rootdevice\nNTS: ssdp:alive\nLOCATION: http://10.0.0.2/d.xml\n\n').st, 'upnp:rootdevice', 'anúncio com LF simples');
    assert.strictEqual(parseSsdp('NOTIFY * HTTP/1.1\r\nNTS: ssdp:byebye\r\nLOCATION: http://10.0.0.2/d.xml\r\n\r\n'), null, 'aparelho saindo');
    assert.strictEqual(parseSsdp('M-SEARCH * HTTP/1.1\r\nST: ssdp:all\r\n\r\n'), null, 'pergunta de outro aparelho');
    assert.strictEqual(parseSsdp('HTTP/1.1 200 OK\r\nST: x\r\n\r\n'), null, 'sem LOCATION');
    assert.strictEqual(parseSsdp('HTTP/1.1 200 OK\r\nLOCATION: file:///etc/passwd\r\n\r\n'), null, 'só http(s)');
    assert.strictEqual(parseSsdp('HTTP/1.1 404 Not Found\r\nLOCATION: http://x/d.xml\r\n\r\n'), null);
    assert.strictEqual(parseSsdp(''), null);
    const q = buildSearch();
    assert.ok(q.startsWith('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\n') && q.endsWith('\r\n\r\n'));
    assert.ok(q.includes('MAN: "ssdp:discover"\r\n') && q.includes('ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n'));
  });

  await ok('transmitir: descritor da TV (nome, modelo, controles, URLBase)', () => {
    const xml = `<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><URLBase>http://192.168.0.20:9197/base/</URLBase><device>
      <friendlyName>[LG] webOS TV UK6520</friendlyName><manufacturer>LG Electronics</manufacturer><modelName>43UK6520PSA</modelName><UDN>uuid:lg-1</UDN>
      <serviceList><service><serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType><controlURL>/cm</controlURL></service>
      <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/RenderingControl/ctl</controlURL></service>
      <service><serviceType>urn:schemas-upnp-org:service:AVTransport:2</serviceType><controlURL>av/ctl</controlURL></service></serviceList></device></root>`;
    const d = parseDevice(xml, 'http://192.168.0.20:1754/desc.xml');
    assert.strictEqual(d.name, '[LG] webOS TV UK6520'); assert.strictEqual(d.model, '43UK6520PSA'); assert.strictEqual(d.manufacturer, 'LG Electronics'); assert.strictEqual(d.udn, 'uuid:lg-1');
    assert.deepStrictEqual(d.av, { type: 'urn:schemas-upnp-org:service:AVTransport:2', url: 'http://192.168.0.20:9197/base/av/ctl' });
    assert.strictEqual(d.rc.url, 'http://192.168.0.20:9197/RenderingControl/ctl');
    assert.strictEqual(parseDevice('<root><device><friendlyName>Impressora</friendlyName><serviceList><service><serviceType>urn:x:service:Print:1</serviceType><controlURL>/p</controlURL></service></serviceList></device></root>', 'http://10.0.0.9/d.xml'), null, 'sem AVTransport não é TV');
    const semNome = parseDevice('<root><device><serviceList><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/av</controlURL></service></serviceList></device></root>', 'http://10.0.0.7:80/d.xml');
    assert.strictEqual(semNome.name, '10.0.0.7'); assert.strictEqual(semNome.rc, null); assert.strictEqual(semNome.model, '');
  });

  await ok('transmitir: monta o SOAP e os metadados DIDL-Lite', () => {
    const didl = buildDidl('http://192.168.0.5:1234/tok/v/c1/7/video.mp4?a=1&b=2', { title: 'Tom & Jerry <1>', mime: 'video/mp4' });
    assert.ok(didl.startsWith('<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"'));
    assert.ok(didl.includes('<dc:title>Tom &amp; Jerry &lt;1&gt;</dc:title>'));
    assert.ok(didl.includes('<upnp:class>object.item.videoItem</upnp:class>'));
    assert.ok(didl.includes('<res protocolInfo="http-get:*:video/mp4:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000">http://192.168.0.5:1234/tok/v/c1/7/video.mp4?a=1&amp;b=2</res>'));
    const av = 'urn:schemas-upnp-org:service:AVTransport:1';
    const s = buildSoap(av, 'Seek', { Unit: 'REL_TIME', Target: '0:10:00' });
    assert.strictEqual(s.headers.SOAPACTION, `"${av}#Seek"`);
    assert.strictEqual(s.headers['Content-Type'], 'text/xml; charset="utf-8"');
    assert.ok(s.body.includes(`<s:Body><u:Seek xmlns:u="${av}"><InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>0:10:00</Target></u:Seek></s:Body>`));
    assert.ok(buildSoap(av, 'SetAVTransportURI', { CurrentURI: 'http://x/v', CurrentURIMetaData: didl }).body.includes('<CurrentURIMetaData>&lt;DIDL-Lite xmlns=&quot;urn:'), 'DIDL vai escapado dentro do SOAP');
    assert.ok(buildSoap(av, 'Stop').body.includes('<u:Stop xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID></u:Stop>'));
    assert.deepStrictEqual(parseFault('<s:Fault><detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>714</errorCode><errorDescription>Illegal MIME-type</errorDescription></UPnPError></detail></s:Fault>'), { code: 714, description: 'Illegal MIME-type' });
    assert.deepStrictEqual(parseFault('<html>erro</html>'), { code: 0, description: '' });
  });

  await ok('transmitir: servidor da rede responde HEAD, recusa escrita e conta os pedidos da TV', async () => {
    const lanBase = await srv.startLan('127.0.0.1');
    assert.strictEqual(srv.lanHits(), 0);
    const h = await request('HEAD', `${lanBase}/v/c1/7/video.mp4`);
    assert.strictEqual(h.status, 200); assert.strictEqual(h.body.length, 0);
    assert.strictEqual(h.headers['content-type'], 'video/mp4'); assert.strictEqual(h.headers['accept-ranges'], 'bytes');
    assert.strictEqual(Number(h.headers['content-length']), DATA.length);
    assert.strictEqual(h.headers['transfermode.dlna.org'], 'Streaming'); assert.ok(/DLNA\.ORG_OP=01/.test(h.headers['contentfeatures.dlna.org']));
    const hr = await request('HEAD', `${lanBase}/v/c1/7/video.mp4`, { Range: 'bytes=10-19' });
    assert.strictEqual(hr.status, 206); assert.strictEqual(hr.headers['content-range'], `bytes 10-19/${DATA.length}`); assert.strictEqual(hr.body.length, 0);
    assert.strictEqual((await request('POST', `${lanBase}/v/c1/7/video.mp4`)).status, 405);
    assert.strictEqual((await request('DELETE', `${lanBase}/v/c1/7/video.mp4`)).status, 405);
    assert.strictEqual(srv.lanHits(), 2, 'só os pedidos válidos contam');
    const origin = lanBase.slice(0, lanBase.lastIndexOf('/'));
    assert.strictEqual((await request('HEAD', `${origin}/errado/v/c1/7/video.mp4`)).status, 404, 'sem token, nada');
    assert.strictEqual((await request('GET', `${lanBase}/a/c1`)).status, 404, 'avatar não sai pela rede');
    assert.strictEqual((await request('GET', `${lanBase}/v/c1/7/video.mp4`, { Host: 'evil.example:80' })).status, 403, 'Host estranho');
    assert.strictEqual(srv.lanHits(), 2);
    srv.stopLan();
    assert.strictEqual(srv.lanHits(), 0);
  });

  await ok('transmitir: fluxo completo com a TV falsa (busca, tocar, Range, avançar, volume, parar)', async () => {
    const tv = await startFakeTv({ name: 'TV Falsa & Cia', model: 'FK-55', duration: 600 });
    const lanBase = await srv.startLan('127.0.0.1');
    const cast = new DlnaCast();
    const list = await cast.discover(400, { addresses: ['127.0.0.1'], target: { addr: '127.0.0.1', port: tv.ssdpPort } });
    assert.deepStrictEqual(list, [{ id: 'uuid:lectern-fake-tv', name: 'TV Falsa & Cia', model: 'Lectern Test FK-55' }]);
    assert.ok(tv.searches >= 1);
    assert.strictEqual(cast.device(list[0].id).localIp, '127.0.0.1');
    const url = `${lanBase}/v/c1/7/video.mp4`;
    await cast.load(list[0].id, url, { title: 'Aula 1', mime: 'video/mp4', start: 300 });
    assert.strictEqual(tv.uri, url); assert.strictEqual(tv.title, 'Aula 1'); assert.strictEqual(tv.mime, 'video/mp4');
    // A TV buscou o arquivo no servidor da rede: HEAD, começo e fim, e depois o trecho do avanço.
    for (let i = 0; i < 100 && !tv.actions.includes('Seek'); i++) await new Promise((r) => setTimeout(r, 50));
    for (let i = 0; i < 40 && tv.fetches.length < 4; i++) await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(tv.error, undefined);
    assert.deepStrictEqual(tv.fetches.map((x) => [x.method, x.status]), [['HEAD', 200], ['GET', 206], ['GET', 206], ['GET', 206]]);
    assert.ok(tv.fetches[1].body.equals(DATA.subarray(0, 65536)), 'começo do arquivo');
    assert.ok(tv.fetches[2].body.equals(DATA.subarray(DATA.length - 4096)), 'fim do arquivo');
    const mid = Math.floor(DATA.length / 2);
    assert.strictEqual(tv.fetches[3].headers['content-range'], `bytes ${mid}-${DATA.length - 1}/${DATA.length}`);
    assert.ok(tv.fetches[3].body.equals(DATA.subarray(mid)), 'trecho depois do avanço');
    assert.ok(srv.lanHits() >= 4);
    let st = await cast.status(list[0].id);
    assert.strictEqual(st.state, 'playing'); assert.strictEqual(st.dur, 600); assert.ok(st.pos >= 300 && st.pos <= 303, 'posição ' + st.pos);
    await cast.pause(list[0].id);
    assert.strictEqual((await cast.status(list[0].id)).state, 'paused');
    await cast.resume(list[0].id);
    await cast.seek(list[0].id, 30);
    st = await cast.status(list[0].id);
    assert.strictEqual(st.state, 'playing'); assert.ok(st.pos >= 30 && st.pos <= 33);
    assert.strictEqual(await cast.volume(list[0].id), 12);
    assert.strictEqual(await cast.setVolume(list[0].id, 140), 100); assert.strictEqual(tv.volume, 100);
    await cast.setVolume(list[0].id, 25);
    assert.strictEqual(await cast.volume(list[0].id), 25);
    await assert.rejects(cast.seek(list[0].id, 99999), (e) => e.upnp === 711 && /Illegal seek target/.test(e.message));
    await cast.stop(list[0].id);
    assert.strictEqual((await cast.status(list[0].id)).state, 'stopped');
    // Formato que a TV não aceita: erro identificado, para o app avisar com clareza.
    await assert.rejects(cast.load(list[0].id, url, { title: 'x', mime: 'video/x-matroska' }), (e) => e.upnp === 714 && e.kind === 'format');
    // Aparelho sem controle de volume: null em vez de erro.
    cast.devices.get(list[0].id).rc = null;
    assert.strictEqual(await cast.volume(list[0].id), null);
    tv.close(); srv.stopLan();
    assert.deepStrictEqual(await cast.discover(300, { addresses: ['127.0.0.1'], target: { addr: '127.0.0.1', port: tv.ssdpPort } }), [], 'TV desligada: lista vazia');
  });

  await ok('stream: pedaços em cache não são baixados de novo', async () => {
    let calls = 0;
    const counting = { iterDownload: (o) => { calls++; return mockClient.iterDownload(o); } };
    tg.client = counting;
    tg._chunks.clear(); tg._chunkBytes = 0;
    const a = await get(url, { Range: `bytes=0-${REQ * 3 - 1}` });
    assert.ok(a.body.equals(DATA.subarray(0, REQ * 3)));
    assert.strictEqual(calls, 3);
    const b = await get(url, { Range: `bytes=${REQ + 5}-${REQ * 2 + 5}` });
    assert.ok(b.body.equals(DATA.subarray(REQ + 5, REQ * 2 + 6)));
    assert.strictEqual(calls, 3, 'não deveria baixar de novo');
    tg.client = mockClient;
  });

  await ok('Range inválido retorna 416', async () => {
    const r = await get(url, { Range: `bytes=${DATA.length + 5}-` });
    assert.strictEqual(r.status, 416);
  });

  await ok('rejeita token errado e Host estranho', async () => {
    const r = await get(base.replace(/\/[0-9a-f]{32}$/, '/deadbeef') + '/v/c1/7');
    assert.strictEqual(r.status, 404);
    const r2 = await get(url, { Host: 'evil.example.com' });
    assert.strictEqual(r2.status, 403);
  });

  await ok('retoma após FILE_REFERENCE_EXPIRED', async () => {
    let calls = 0;
    const flaky = { iterDownload: (o) => { if (calls++ === 0) return (async function* () { throw new Error('FILE_REFERENCE_EXPIRED'); })(); return mockClient.iterDownload(o); } };
    tg.client = flaky;
    tg.getMessage = async () => fakeMsg;
    tg._chunks.clear(); tg._chunkBytes = 0;
    const r = await get(url, { Range: 'bytes=100-200' });
    assert.ok(r.body.equals(DATA.subarray(100, 201)));
    assert.strictEqual(calls, 2);
  });


  // ---------------- Google Drive (respostas do Google simuladas)
  const VIDEO = crypto.randomBytes(300000);
  const FOLDER_MT = 'application/vnd.google-apps.folder';
  const tree = {
    ROOT: [
      { id: 'v2', name: 'Aula 10 - Fim.mp4', mimeType: 'video/mp4', size: '300000', thumbnailLink: 'https://lh3.example/t2=s220', videoMediaMetadata: { durationMillis: '61000' } },
      { id: 'v1', name: 'Aula 2 - Começo.mp4', mimeType: 'video/mp4', size: '300000' },
      { id: 'm2', name: 'Módulo 2', mimeType: FOLDER_MT },
      { id: 'm1', name: 'Módulo 1', mimeType: FOLDER_MT },
      { id: 'pdf', name: 'apostila.pdf', mimeType: 'application/pdf', size: '1234' },
      { id: 'gdoc', name: 'Notas', mimeType: 'application/vnd.google-apps.document' },
    ],
    m1: [
      { id: 'v3', name: 'intro.mp4', mimeType: 'video/mp4', size: '300000', capabilities: { canDownload: false } },
      { id: 'sc', name: 'Extras (atalho)', mimeType: 'application/vnd.google-apps.shortcut', shortcutDetails: { targetId: 'ex', targetMimeType: FOLDER_MT } },
    ],
    m2: [{ id: 'z', name: 'arquivos.zip', mimeType: 'application/zip', size: '99' }],
    ex: [{ id: 'v4', name: 'bonus.mkv', mimeType: 'video/x-matroska', size: '10' }],
  };
  const calls = [];
  let accessOk = 'tok1';
  const fakeFetch = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push({ url: u, opts });
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    if (u.href === 'https://oauth2.googleapis.com/token') {
      const p = new URLSearchParams(String(opts.body));
      if (p.get('grant_type') === 'authorization_code') return json({ access_token: 'tok1', refresh_token: 'rt1', expires_in: 3600, _p: [...p] });
      if (p.get('refresh_token') === 'revogado') return json({ error: 'invalid_grant' }, 400);
      accessOk = 'tok2';
      return json({ access_token: 'tok2', expires_in: 3600 });
    }
    if ((opts.headers || {}).Authorization !== `Bearer ${accessOk}`) return json({ error: { message: 'Invalid Credentials' } }, 401);
    if (u.pathname === '/drive/v3/about') return json({ user: { emailAddress: 'eu@exemplo.com' } });
    if (u.pathname === '/drive/v3/files') {
      const qq = u.searchParams.get('q');
      if (qq.startsWith('sharedWithMe')) return json({ files: [{ id: 'sh1', name: 'Curso compartilhado', mimeType: FOLDER_MT }] });
      // consultas em lote: "('a' in parents or 'b' in parents)"
      const ids = [...qq.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
      return json({ files: ids.flatMap((id) => (tree[id] || []).map((x) => ({ ...x, parents: [id] }))) });
    }
    if (u.pathname.startsWith('/drive/v3/files/') && u.searchParams.get('alt') === 'media') {
      const m = /bytes=(\d+)-(\d*)/.exec((opts.headers || {}).Range || '');
      const s = m ? Number(m[1]) : 0;
      const e = m && m[2] ? Number(m[2]) : VIDEO.length - 1;
      if (u.pathname.endsWith('/v3')) return json({ error: { errors: [{ reason: 'cannotDownloadFile' }] } }, 403);
      return new Response(VIDEO.subarray(s, e + 1), {
        status: m ? 206 : 200,
        headers: { 'content-type': 'video/mp4', 'content-length': String(e - s + 1), ...(m ? { 'content-range': `bytes ${s}-${e}/${VIDEO.length}` } : {}) },
      });
    }
    return json({ error: { message: 'não simulado ' + u.href } }, 404);
  };

  const dstore = new Store(path.join(tmp, 'drive'), null);
  dstore.save = () => {};
  const drive = new DriveService({ store: dstore, dataDir: path.join(tmp, 'drive'), fetchImpl: fakeFetch });

  await ok('drive: valida credenciais', () => {
    assert.throws(() => drive.saveCredentials('abc', 'GOCSPX-123456'), /Client ID/);
    drive.saveCredentials('123-abc.apps.googleusercontent.com', 'GOCSPX-segredo123');
    assert.ok(drive.hasCredentials());
    assert.ok(!drive.connected());
  });

  await ok('drive: login OAuth no navegador com PKCE', async () => {
    drive.openBrowser = (authUrl) => {
      const a = new URL(authUrl);
      assert.strictEqual(a.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.readonly');
      assert.strictEqual(a.searchParams.get('code_challenge_method'), 'S256');
      drive._challenge = a.searchParams.get('code_challenge');
      // simula o Google redirecionando o navegador de volta ao app
      get(`${a.searchParams.get('redirect_uri')}/?state=${a.searchParams.get('state')}&code=CODE123`);
    };
    const st = await drive.connect();
    assert.ok(st.connected);
    assert.strictEqual(st.email, 'eu@exemplo.com');
    assert.strictEqual(dstore.getSecret('gRefresh'), 'rt1');
    const tokCall = calls.find((c) => c.url.href.includes('oauth2') && String(c.opts.body).includes('authorization_code'));
    const verifier = new URLSearchParams(String(tokCall.opts.body)).get('code_verifier');
    const expected = crypto.createHash('sha256').update(verifier).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    assert.strictEqual(drive._challenge, expected, 'code_verifier não bate com o code_challenge');
  });

  await ok('drive: login rejeita retorno com state errado', async () => {
    const d2 = new DriveService({ store: dstore, dataDir: path.join(tmp, 'drive'), fetchImpl: fakeFetch });
    let redirect;
    d2.openBrowser = (authUrl) => { redirect = new URL(authUrl).searchParams.get('redirect_uri'); };
    const p = d2.connect({ timeoutMs: 400 });
    await new Promise((r) => setTimeout(r, 50));
    const r = await get(`${redirect}/?state=errado&code=X`);
    assert.match(r.body.toString(), /Invalid link/);
    await assert.rejects(p, /Timed out/);
  });

  await ok('drive: "Compartilhados comigo" lista só pastas', async () => {
    const r = await drive.browse('shared');
    assert.deepStrictEqual(r.map((x) => x.name), ['Curso compartilhado']);
    const root = await drive.browse('m1');
    assert.deepStrictEqual(root.map((x) => [x.kind, x.name]), [['folder', 'Extras (atalho)'], ['video', 'intro.mp4']]);
    assert.strictEqual(root[0].id, 'ex', 'atalho de pasta aponta para a pasta real');
  });

  await ok('drive: pasta vira módulo (aulas em ordem, seções, materiais)', async () => {
    drive.addFolder('ROOT', 'Meu Curso');
    const courses = drive.listCourses();
    assert.deepStrictEqual(courses.map((c) => [c.id, c.title, c.source]), [['gd:ROOT', 'Meu Curso', 'drive']]);
    const lessons = await drive.getLessons('gd:ROOT');
    assert.deepStrictEqual(lessons.map((l) => l.fileName), ['Aula 2 - Começo.mp4', 'Aula 10 - Fim.mp4', 'intro.mp4', 'bonus.mkv']);
    assert.deepStrictEqual(lessons.map((l) => l.section), ['', '', 'Módulo 1', 'Módulo 1']);
    assert.strictEqual(lessons[3].sub, 'Extras (atalho)');
    assert.strictEqual(lessons[1].duration, 61);
    assert.strictEqual(lessons[2].blocked, true);
    assert.deepStrictEqual(lessons.map((l) => l.order), [0, 1, 2, 3]);
    const mats = await drive.getMaterials('gd:ROOT');
    assert.deepStrictEqual(mats.map((m) => m.fileName), ['apostila.pdf', 'arquivos.zip'], 'Docs nativos ficam de fora');
  });

  await ok('drive: pasta com 100 subpastas é lida em paralelo, completa e em ordem', async () => {
    tree.BIG = Array.from({ length: 100 }, (_, i) => ({ id: 'f' + i, name: 'Módulo ' + (i + 1), mimeType: FOLDER_MT }));
    for (let i = 0; i < 100; i++) tree['f' + i] = [{ id: 'bv' + i, name: 'aula.mp4', mimeType: 'video/mp4', size: '1' }];
    drive.addFolder('BIG', 'Curso grande');
    const before = calls.filter((c) => c.url.pathname === '/drive/v3/files').length;
    const progress = [];
    const onEv = (e) => { if (e.type === 'drive-progress') progress.push(e); };
    drive.on('event', onEv);
    const lessons = await drive.getLessons('gd:BIG');
    drive.off('event', onEv);
    const used = calls.filter((c) => c.url.pathname === '/drive/v3/files').length - before;
    assert.strictEqual(lessons.length, 100);
    assert.deepStrictEqual(lessons.slice(0, 3).map((l) => l.section), ['Módulo 1', 'Módulo 2', 'Módulo 3']);
    assert.strictEqual(lessons[99].section, 'Módulo 100', 'ordem natural das pastas');
    assert.strictEqual(used, 101, 'uma consulta por pasta');
    assert.ok(progress.length && progress[progress.length - 1].videos === 100);
  });

  await ok('drive: pasta invólucro ("Cursos") não vira módulo único', async () => {
    tree.WRAP = [{ id: 'cur', name: 'Cursos', mimeType: FOLDER_MT }, { id: 'leia', name: 'LEIA.pdf', mimeType: 'application/pdf', size: '5' }];
    tree.cur = [{ id: 'ca', name: '01 - Python', mimeType: FOLDER_MT }, { id: 'cb', name: '02 - SQL', mimeType: FOLDER_MT }];
    tree.ca = [{ id: 'p1', name: 'a.mp4', mimeType: 'video/mp4', size: '1' }];
    tree.cb = [{ id: 's1', name: 'b.mp4', mimeType: 'video/mp4', size: '1' }];
    drive.addFolder('WRAP', 'Pacote');
    const lessons = await drive.getLessons('gd:WRAP');
    assert.deepStrictEqual(lessons.map((l) => l.section), ['01 - Python', '02 - SQL']);
  });

  await ok('drive: pacote de cursos vira categorias com módulos', async () => {
    tree.PACK = [{ id: 'k1', name: 'Cursos', mimeType: FOLDER_MT }, { id: 'k2', name: 'Trilhas', mimeType: FOLDER_MT }];
    tree.k1 = [{ id: 'k1a', name: '01 - Dash', mimeType: FOLDER_MT }, { id: 'k1b', name: '02 - Pandas', mimeType: FOLDER_MT }];
    tree.k2 = [{ id: 'k2a', name: 'Trilha IA', mimeType: FOLDER_MT }];
    tree.k1a = [{ id: 'd1', name: '1 Intro - Catálogo no Telegram @canal.mp4', mimeType: 'video/mp4', size: '1' }, { id: 'k1aa', name: 'Projeto 1', mimeType: FOLDER_MT }];
    tree.k1aa = [{ id: 'd2', name: 'p.mp4', mimeType: 'video/mp4', size: '1' }];
    tree.k1b = [{ id: 'd3', name: 'x.mp4', mimeType: 'video/mp4', size: '1' }];
    tree.k2a = [{ id: 'd4', name: 'y.mp4', mimeType: 'video/mp4', size: '1' }];
    drive.addFolder('PACK', 'Pacote 2026');
    const ls = await drive.getLessons('gd:PACK');
    assert.deepStrictEqual(ls.map((l) => [l.cat, l.section, l.sub]), [['Cursos', '01 - Dash', ''], ['Cursos', '01 - Dash', 'Projeto 1'], ['Cursos', '02 - Pandas', ''], ['Trilhas', 'Trilha IA', '']]);
  });

  await ok('drive: renova token vencido (401) e repete', async () => {
    drive._token = { access: 'velho', exp: Date.now() + 3600000 };
    const r = await drive.browse('shared');
    assert.strictEqual(r.length, 1);
    assert.strictEqual(drive._token.access, 'tok2');
  });

  await ok('drive: streaming com Range pelo servidor local', async () => {
    const dsrv = createMediaServer(tg, drive);
    const dbase = await dsrv.start();
    const r = await get(`${dbase}/v/${encodeURIComponent('gd:ROOT')}/v1`, { Range: 'bytes=1000-1999' });
    assert.strictEqual(r.status, 206);
    assert.strictEqual(r.headers['content-range'], `bytes 1000-1999/${VIDEO.length}`);
    assert.ok(r.body.equals(VIDEO.subarray(1000, 2000)));
    const b = await get(`${dbase}/v/${encodeURIComponent('gd:ROOT')}/v3`, { Range: 'bytes=0-' });
    assert.strictEqual(b.status, 403, 'download bloqueado pelo dono');
    dsrv.stop();
  });

  await ok('drive: token revogado desconecta e avisa', async () => {
    dstore.setSecret('gRefresh', 'revogado');
    drive._token = null;
    let ev = null;
    drive.once('event', (e) => { ev = e; });
    await assert.rejects(drive.browse('shared'), /expired/);
    assert.strictEqual(ev && ev.type, 'drive-disconnected');
    assert.ok(!drive.connected());
  });

  await ok('conta: API ID/Hash sobem para a conta e chegam em outro aparelho sem digitar', async () => {
    const { SyncService } = require('../core/sync');
    let doc = null;
    const realFetch = global.fetch;
    global.fetch = async (url, o = {}) => {
      const body = o.body ? JSON.parse(o.body) : null;
      if (o.method === 'PATCH') { doc = { fields: { ...(doc ? doc.fields : {}), ...body.fields } }; return { ok: true, status: 200, json: async () => ({}) }; }
      return doc ? { ok: true, status: 200, json: async () => doc } : { ok: false, status: 404, json: async () => ({}) };
    };
    const mk = () => {
      const secrets = { syncRefresh: 'r', syncUid: 'u' };
      const store = { data: { progress: {}, notes: {}, last: null, dismissed: {}, library: {}, hidden: {}, kinds: {}, sync: {} }, file: 'x',
        getSecret: (k) => secrets[k] || null, setSecret: (k, v) => { secrets[k] = String(v); }, delSecret() {}, save() {}, flush() {} };
      const s = new SyncService(store); s._idToken = 't'; s._expires = Date.now() + 1e6;
      return { s, store };
    };
    try {
      const a = mk(); a.store.setSecret('apiId', 12345); a.store.setSecret('apiHash', 'a'.repeat(32));
      await a.s.sync();
      const b = mk();
      await b.s.sync();
      assert.strictEqual(b.store.getSecret('apiId'), '12345');
      assert.strictEqual(b.store.getSecret('apiHash'), 'a'.repeat(32));
      assert.ok(!('session' in doc.fields), 'a sessão do Telegram não sobe');
    } finally { global.fetch = realFetch; }
  });

  await ok('conta: telefone do Telegram sobe, chega em outro aparelho e pode ser esquecido', async () => {
    const { SyncService } = require('../core/sync');
    let doc = null;
    const realFetch = global.fetch;
    global.fetch = async (url, o = {}) => {
      const body = o.body ? JSON.parse(o.body) : null;
      if (o.method === 'PATCH') { doc = { fields: { ...(doc ? doc.fields : {}), ...body.fields } }; return { ok: true, status: 200, json: async () => ({}) }; }
      return doc ? { ok: true, status: 200, json: async () => doc } : { ok: false, status: 404, json: async () => ({}) };
    };
    const mk = () => {
      const secrets = { syncRefresh: 'r', syncUid: 'u' };
      const store = { data: { progress: {}, notes: {}, last: null, dismissed: {}, library: {}, hidden: {}, kinds: {}, sync: {} }, file: 'x',
        getSecret: (k) => secrets[k] || null, setSecret: (k, v) => { secrets[k] = String(v); }, delSecret: (k) => { delete secrets[k]; }, save() {}, flush() {} };
      const s = new SyncService(store); s._idToken = 't'; s._expires = Date.now() + 1e6;
      return { s, store };
    };
    try {
      const a = mk(); a.store.setSecret('phone', '+5511999990000');
      await a.s.sync();
      const b = mk();
      await b.s.sync();
      assert.strictEqual(b.store.getSecret('phone'), '+5511999990000');
      assert.ok(!('session' in doc.fields), 'a sessão do Telegram não sobe');
      await b.s.forgetPhone();
      assert.strictEqual(b.store.getSecret('phone'), null);
      const c = mk(); await c.s.sync();
      assert.strictEqual(c.store.getSecret('phone'), null, 'apagado na conta');
      b.store.setSecret('phone', 'x'); b.s.signOut();
      assert.strictEqual(b.store.getSecret('phone'), null, 'sair da conta apaga o telefone local');
    } finally { global.fetch = realFetch; }
  });

  await ok('telegram: falha de conexão ao abrir não vira pedido de login; só sessão recusada', async () => {
    const { MemoryStorage } = require('../core/storage');
    const { TelegramService } = require('../core/telegram');
    const mk = (invoke, connect = async () => true) => {
      const store = new MemoryStorage();
      store.setSecret('apiId', 1); store.setSecret('apiHash', '0'.repeat(32)); store.setSecret('session', 'x');
      const tg = new TelegramService({ store });
      tg._newClient = () => ({ connect, invoke, disconnect: async () => {} });
      return { tg, store };
    };
    const rpc = (code, errorMessage) => async () => { throw Object.assign(new Error(errorMessage), { code, errorMessage }); };
    const run = async (...a) => { const { tg, store } = mk(...a); const ok = await tg.init(); assert.strictEqual(ok, tg.loggedIn); assert.strictEqual(store.getSecret('session'), 'x'); return tg.auth; };
    assert.strictEqual(await run(async () => ({})), 'ok');
    assert.strictEqual(await run(async () => { throw new Error('Cannot send requests while disconnected'); }), 'unreachable');
    assert.strictEqual(await run(async () => ({}), async () => { throw new Error('ECONNRESET'); }), 'unreachable');
    assert.strictEqual(await run(rpc(420, 'FLOOD_WAIT_30')), 'unreachable');
    assert.strictEqual(await run(rpc(500, 'RPC_CALL_FAIL')), 'unreachable');
    for (const [c, m] of [[401, 'AUTH_KEY_UNREGISTERED'], [401, 'SESSION_REVOKED'], [406, 'AUTH_KEY_DUPLICATED'], [400, 'API_ID_INVALID']]) assert.strictEqual(await run(rpc(c, m)), 'ended', m);

    // a rede volta: a próxima tentativa entra; uma tentativa velha que termina depois não desfaz a nova
    let fail; const { tg, store } = mk(null); let n = 0;
    tg._newClient = () => (++n === 1 ? { connect: () => new Promise((_, no) => { fail = no; }), disconnect: async () => {} } : { connect: async () => true, invoke: async () => ({}), disconnect: async () => {} });
    const old = tg.init();
    assert.strictEqual(await tg.init(), true);
    fail(new Error('TIMEOUT')); await old;
    assert.strictEqual(tg.auth, 'ok'); assert.strictEqual(tg.loggedIn, true);

    // entrar de novo por escolha: apaga só a sessão
    await tg.forgetSession();
    assert.strictEqual(store.getSecret('session'), null);
    assert.ok(tg.hasCredentials());
    assert.strictEqual(await tg.init(), false); assert.strictEqual(tg.auth, '');
  });

  await ok('conta: trocar senha, confirmar e-mail, excluir conta e validar telefone', async () => {
    const { SyncService, normalizePhone } = require('../core/sync');
    assert.strictEqual(normalizePhone('+55 (11) 99999-0000'), '+5511999990000');
    assert.strictEqual(normalizePhone('11999990000'), '');
    const calls = [];
    const realFetch = global.fetch;
    global.fetch = async (url, o = {}) => {
      calls.push((o.method || 'GET') + ' ' + url.replace(/\?.*/, '').split('/').slice(-2).join('/'));
      if (/accounts:lookup/.test(url)) return { ok: true, status: 200, json: async () => ({ users: [{ emailVerified: true }] }) };
      if (/accounts:update/.test(url)) return { ok: true, status: 200, json: async () => ({ idToken: 'n', refreshToken: 'novo', localId: 'u', expiresIn: '3600' }) };
      return { ok: true, status: 200, json: async () => ({}) };
    };
    const secrets = { syncRefresh: 'r', syncUid: 'u', phone: '+5511999990000', tmdb: 'k' };
    const store = { data: { sync: { email: 'a@b.c' } }, file: 'x', getSecret: (k) => secrets[k] || null, setSecret: (k, v) => { secrets[k] = String(v); }, delSecret: (k) => { delete secrets[k]; }, save() {}, flush() {} };
    try {
      const s = new SyncService(store); s._idToken = 't'; s._expires = Date.now() + 1e6;
      assert.deepStrictEqual(s.summary(), { progress: true, tmdb: true, telegramKeys: false, phone: true });
      await assert.rejects(() => s.changePassword('123'));
      await s.changePassword('123456');
      assert.strictEqual(secrets.syncRefresh, 'novo');
      assert.strictEqual(await s.refreshVerified(), true);
      assert.strictEqual(s.status().verified, true);
      await s.deleteAccount();
      assert.ok(calls.some((c) => c.startsWith('DELETE ')), 'apaga o documento');
      assert.ok(calls.some((c) => /accounts:delete/.test(c)), 'apaga a conta de login');
      assert.strictEqual(s.signedIn, false);
      assert.strictEqual(secrets.phone, undefined);
    } finally { global.fetch = realFetch; }
  });

  await ok('quadrinhos: página lida de cada edição se junta pela mais recente', async () => {
    const { mergeState } = require('../core/sync');
    const m = mergeState({ comics: { c: { 1: { page: 5, at: 10 } } } }, { comics: { c: { 1: { page: 9, at: 20 }, 2: { page: 1, at: 5 } } } }, 0, 0);
    assert.strictEqual(m.comics.c[1].page, 9);
    assert.strictEqual(m.comics.c[2].page, 1);
  });

  await ok('conta: renovar o token guarda o novo refresh_token (não apaga a sessão)', async () => {
    const { SyncService } = require('../core/sync');
    const secrets = { syncRefresh: 'velho', syncUid: 'u' };
    const store = { data: { sync: { email: 'a@b.c' } }, file: 'x', getSecret: (k) => secrets[k] || null, setSecret: (k, v) => { secrets[k] = String(v); }, delSecret() {}, save() {}, flush() {} };
    const s = new SyncService(store);
    s._saveSession({ access_token: 'T', id_token: 'T', refresh_token: 'novo', user_id: 'u', expires_in: '3600' });
    assert.strictEqual(secrets.syncRefresh, 'novo');
    s._saveSession({ idToken: 'T2', refreshToken: 'login', localId: 'u', expiresIn: '3600' }, 'a@b.c');
    assert.strictEqual(secrets.syncRefresh, 'login');
  });

  srv.stop();
  console.log(`\n${passed} testes passaram`);
  fs.rmSync(tmp, { recursive: true, force: true });
})();

ok('filmes: reconhece e lê o post', () => {
  assert.ok(isMoviePost(MOVIE));
  assert.ok(!isMoviePost('Bom dia pessoal'));
  const m = parseMoviePost(MOVIE);
  assert.strictEqual(m.title, 'Missão No Mar Vermelho');
  assert.strictEqual(m.year, '2019');
  assert.strictEqual(m.audio, 'DUB');
  assert.deepStrictEqual(m.genres, ['Drama', 'Suspense']);
  assert.ok(m.plot.startsWith('Agentes'));
});
ok('filmes: liga cada vídeo ao post anterior', () => {
  const r = matchPosts([{ id: 1, text: 'a' }, { id: 3, text: 'b' }], [2, 4, 5]);
  assert.strictEqual(r.get(2).id, 1);
  assert.strictEqual(r.get(4).id, 3);
  assert.ok(!r.has(5));
});

ok('séries: lê temporada e episódio das legendas', () => {
  const a = parseEpisode('Chaotic T02 E26 Dublado');
  assert.strictEqual(episodeSection(a), 'Chaotic · Temporada 2');
  assert.strictEqual(episodeTitle(a), 'Episódio 26 · Dublado');
  const b = parseEpisode('🇧🇷 | Dublado • 2ª Temporada Episódio 08 @Canal');
  assert.strictEqual(episodeSection(b), 'Temporada 2');
  assert.strictEqual(b.episode, 8);
  assert.strictEqual(parseEpisode('Batman: A Queda do Morcego - Parte 1 (2026) 1080p'), null);
});
ok('biblioteca: canal sem marca continua como antes', () => {
  const st = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'lib-')));
  const tg = new TelegramService({ store: st, dataDir: tmp });
  assert.strictEqual(tg._isLibrary('1'), false);
  tg.setLibrary('1', true);
  assert.strictEqual(tg._isLibrary('1'), true);
  tg.setLibrary('1', false);
  assert.strictEqual(tg._isLibrary('1'), false);
});

ok('sync: junta progresso, anotações, último e biblioteca sem perder nada', () => {
  const { mergeState } = require('../core/sync');
  const local = { progress: { a: { 1: { pos: 50, updated: 100 }, 2: { pos: 5, updated: 300 } } }, notes: { a: { 1: 'local' } }, last: { courseId: 'a', lessonId: 2, updated: 300 }, dismissed: { x: 10 }, library: { a: true } };
  const remote = { progress: { a: { 1: { pos: 90, updated: 200 }, 3: { pos: 1, updated: 50 } } }, notes: { a: { 1: 'nuvem', 2: 'só nuvem' } }, last: { courseId: 'a', lessonId: 1, updated: 200 }, dismissed: { x: 20 }, library: { b: true } };
  const m = mergeState(local, remote, 0, 10);
  assert.strictEqual(m.progress.a[1].pos, 90); // nuvem mais nova
  assert.strictEqual(m.progress.a[2].pos, 5); // só local
  assert.strictEqual(m.progress.a[3].pos, 1); // só nuvem
  assert.strictEqual(m.last.lessonId, 2);
  assert.strictEqual(m.notes.a[1], 'local'); // local mais novo
  assert.strictEqual(m.notes.a[2], 'só nuvem');
  assert.strictEqual(m.dismissed.x, 20);
  assert.deepStrictEqual(m.library, { a: true, b: true });
  assert.strictEqual(mergeState(local, remote, 99, 10).notes.a[1], 'nuvem');
});

ok('mp4: cabeçalho do primeiro mdat passa a cobrir o resto do arquivo', () => {
  const box = (type, size) => { const b = Buffer.alloc(size); b.writeUInt32BE(size, 0); b.write(type, 4, 'latin1'); return b; };
  const file = Buffer.concat([box('ftyp', 24), box('moov', 40), box('mdat', 100), box('mdat', 100)]); // 264 bytes
  const st = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'mdat-')));
  const svc = new TelegramService({ store: st, dataDir: tmp, patchMdat: true });
  svc._msgCache.set('c:1', { t: Date.now(), m: { media: { document: { size: file.length } } } });
  svc._maybePatchMdat('c', 1, 0, file);
  assert.strictEqual(file.readUInt32BE(64), file.length - 64); // 1º mdat agora vai até o fim
  assert.strictEqual(file.readUInt32BE(164), 100); // o resto não muda
  // mdat único (já é um bloco só): não mexe
  const one = Buffer.concat([box('ftyp', 24), box('moov', 40), box('mdat', 100)]);
  svc._msgCache.set('c:2', { t: Date.now(), m: { media: { document: { size: one.length } } } });
  svc._maybePatchMdat('c', 2, 0, one);
  assert.strictEqual(one.readUInt32BE(64), 100);
  // fMP4 (mvex): não mexe
  const moov = box('moov', 48); moov.write('mvex', 20, 'latin1');
  const frag = Buffer.concat([box('ftyp', 24), moov, box('mdat', 100), box('mdat', 100)]);
  svc._msgCache.set('c:3', { t: Date.now(), m: { media: { document: { size: frag.length } } } });
  svc._maybePatchMdat('c', 3, 0, frag);
  assert.strictEqual(frag.readUInt32BE(72), 100);
});

ok('mp4: corrige o pedaço do mdat que chegou antes do pedaço 0 (moov maior que um pedaço)', () => {
  const { REQ } = require('../src/telegram');
  const box = (type, size) => { const b = Buffer.alloc(size); b.writeUInt32BE(size, 0); b.write(type, 4, 'latin1'); return b; };
  const moovSize = REQ + 4096; // maior que um pedaço
  const file = Buffer.concat([box('ftyp', 24), box('moov', moovSize), box('mdat', 5000), box('mdat', 5000)]);
  const mdatAt = 24 + moovSize;
  const st = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'mdat2-')));
  const svc = new TelegramService({ store: st, dataDir: tmp, patchMdat: true });
  svc._msgCache.set('c:9', { t: Date.now(), m: { media: { document: { size: file.length } } } });
  const c0 = Buffer.from(file.subarray(0, REQ));
  const c1 = Buffer.from(file.subarray(REQ, REQ * 2));
  svc._maybePatchMdat('c', 9, 1, c1); // o pedaço 1 chega primeiro: ainda não dá para saber onde está o mdat
  svc._chunks.set('c:9:1', c1);
  svc._maybePatchMdat('c', 9, 0, c0); // o pedaço 0 revela a posição e corrige o que já está em cache
  assert.strictEqual(c1.readUInt32BE(mdatAt - REQ), file.length - mdatAt);
});

ok('ocultar canal: vence o mais recente e sincroniza entre aparelhos', () => {
  const { mergeState } = require('../core/sync');
  const local = { hidden: { a: { on: true, at: 100 }, b: { on: true, at: 100 } } };
  const remote = { hidden: { a: { on: false, at: 200 }, c: { on: true, at: 50 } } };
  const m = mergeState(local, remote, 0, 0);
  assert.strictEqual(m.hidden.a.on, false); // mostrar de novo, mais recente, vence
  assert.strictEqual(m.hidden.b.on, true);
  assert.strictEqual(m.hidden.c.on, true);
  const st = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'hid-')));
  assert.strictEqual(st.setHidden('x', true), true);
  assert.strictEqual(st.data.hidden.x.on, true);
});

ok('tipos de feed (notícias, promoções, receitas, vagas) são aceitos e ficam fora da biblioteca de vídeo', () => {
  const st = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'feedkind-')));
  const svc = new TelegramService({ store: st, dataDir: tmp });
  for (const k of ['news', 'deals', 'recipes', 'jobs', 'photos', 'audio']) {
    svc.setKind('9', k);
    assert.strictEqual(svc._isLibrary('9'), false, k);
    assert.strictEqual(st.data.kinds['9'].kind, k);
  }
});

ok('foto em cache: lê do cache de arquivos (sem get) e do cache em memória (com get)', async () => {
  const st = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'phcache-')));
  const svc = new TelegramService({ store: st, dataDir: tmp });
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const file = path.join(os.tmpdir(), 'ph-' + Date.now() + '.jpg');
  fs.writeFileSync(file, bytes);
  svc.thumbCache = { has: () => file, set() {} }; // forma do desktop: has devolve o caminho
  assert.deepStrictEqual(await svc.getPhotoBytes('1', 5), bytes);
  svc.thumbCache = { has: () => true, get: () => bytes, set() {} }; // forma do celular: Map com get
  assert.deepStrictEqual(await svc.getPhotoBytes('1', 5), bytes);
  fs.unlinkSync(file);
});

ok('tipos: escolha explícita define biblioteca, e sincroniza pelo mais recente', () => {
  const { mergeState } = require('../core/sync');
  const st = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'kind-')));
  const svc = new TelegramService({ store: st, dataDir: tmp });
  assert.strictEqual(svc._isLibrary('1'), false);
  svc.setKind('1', 'anime');
  assert.strictEqual(svc._isLibrary('1'), true);
  assert.strictEqual(svc._kindOf('1', 'x'), 'anime');
  svc.setKind('1', 'none');
  assert.strictEqual(svc._isLibrary('1'), false);
  assert.throws(() => svc.setKind('1', 'qualquer'));
  // sugestão pelo conteúdo já carregado
  st.data.library['2'] = true;
  st.data.lessons['2'] = { items: [{ section: 'Chaotic · Temporada 1' }, { section: 'Chaotic · Temporada 2' }] };
  assert.strictEqual(svc._kindOf('2', 'Chaotic'), 'series');
  assert.strictEqual(svc._kindOf('2', 'Animes AniCat'), 'anime');
  const m = mergeState({ kinds: { a: { kind: 'movie', at: 1 } } }, { kinds: { a: { kind: 'series', at: 2 } } }, 0, 0);
  assert.strictEqual(m.kinds.a.kind, 'series');
});

ok('zip por trechos: índice lido só do fim do arquivo (comentário, arquivo pequeno, índice fora do trecho)', async () => {
  const JSZip = require('jszip');
  const { parseCentralDirectory, localDataStart } = require('../core/zip-index');
  const zlib = require('zlib');
  const mk = async (n, comment, store) => {
    const z = new JSZip();
    for (let i = 0; i < n; i++) z.file(`p/${i + 1}.jpg`, crypto.randomBytes(300 + i), store ? { compression: 'STORE' } : { compression: 'DEFLATE' });
    z.file('p/', null, { dir: true });
    return z.generateAsync({ type: 'uint8array', comment });
  };
  // pequeno, com comentário, trecho = arquivo inteiro
  const a = await mk(3, 'um comentário qualquer', true);
  let r = parseCentralDirectory(a, a.length);
  assert.deepStrictEqual(r.entries.filter((e) => !e.dir).map((e) => e.name), ['p/1.jpg', 'p/2.jpg', 'p/3.jpg']);
  // cada entrada aponta para os dados certos
  const e1 = r.entries.find((e) => e.name === 'p/2.jpg');
  const ds = localDataStart(a.subarray(e1.offset, e1.offset + 30 + e1.nameLen + e1.extraLen + 100));
  assert.strictEqual(e1.size, 301);
  assert.strictEqual(a.subarray(e1.offset + ds, e1.offset + ds + e1.comp).length, 301);
  // arquivo maior, trecho curto: pede mais; depois com o trecho certo lê tudo (deflate confere)
  const b = await mk(400, 'c'.repeat(100), false);
  const small = parseCentralDirectory(b.subarray(b.length - 200), b.length);
  assert.ok(small.need > 200 && !small.entries);
  r = parseCentralDirectory(b.subarray(b.length - small.need), b.length);
  assert.strictEqual(r.entries.filter((e) => !e.dir).length, 400);
  const e = r.entries.find((x) => x.name === 'p/10.jpg');
  const start = e.offset + localDataStart(b.subarray(e.offset, e.offset + 30 + e.nameLen + e.extraLen + 64));
  const raw = e.method === 8 ? zlib.inflateRawSync(Buffer.from(b.subarray(start, start + e.comp))) : b.subarray(start, start + e.comp);
  assert.strictEqual(raw.length, 309);
  // não é ZIP
  assert.throws(() => parseCentralDirectory(new Uint8Array(1000), 1000), /NOT_ZIP/);
});

ok('quadrinhos: agrupa edições pela série a partir do nome do arquivo', async () => {
  const { parseSeries, groupSeries } = await import('../mobile/src/ui/series.js');
  const d = parseSeries('Dominó - Prodígios (2019) (Completa) (#05 ed).cbr');
  assert.strictEqual(d.name, 'Dominó - Prodígios (2019)');
  assert.strictEqual(d.num, null); // "Completa": o arquivo é a série inteira
  const e = parseSeries('Dominó - Prodígios (2019) (#03 ed).cbr');
  assert.strictEqual(e.key, d.key);
  assert.strictEqual(e.num, 3);
  assert.strictEqual(parseSeries('O Que Aconteceria Se Magia (2018) (MdHQ-Renegados).cbr').name, 'O Que Aconteceria Se Magia (2018)');
  assert.strictEqual(parseSeries('Saga_Vol. 2.cbz').num, 2);
  assert.strictEqual(parseSeries('Turma da Monica nº 12.pdf').name, 'Turma da Monica');
  const g = groupSeries([
    { title: 'Batman #2.cbz' }, { title: 'Matteo Ricci Na Cidade Proibida.cbr' }, { title: 'BATMAN #1.cbz' }, { title: 'Batman #10.cbz' },
  ]);
  assert.deepStrictEqual(g.map((x) => x.items.length), [3, 1]);
  assert.deepStrictEqual(g[0].items.map((x) => x.num), [1, 2, 10]);
});

ok('miniatura das aulas: vídeo sem miniatura não é pedido de novo; falha de rede é', async () => {
  const { retryAt } = await import('../mobile/src/ui/lesson-thumbs.js');
  assert.strictEqual(retryAt(new Error('sem miniatura'), 1000), Infinity);
  assert.strictEqual(retryAt(new Error('TIMEOUT'), 1000), 61000);
});

ok('capas desenhadas: estáveis, diferentes por título e seguras dentro de style="…"', async () => {
  const { coverArt, coverTint } = await import('../mobile/src/ui/covers.js');
  const kinds = ['movie', 'series', 'anime', 'course', 'video', 'sports', 'comic', 'book', 'news', 'photos', 'audio', 'jobs', undefined];
  const titles = Array.from({ length: 60 }, (_, i) => 'Canal ' + i).concat(['', '"><img src=x onerror=alert(1)>', "d'água (1)", '日本 🎬']);
  for (const k of kinds) for (const title of titles) {
    const bg = coverArt(title, k);
    const m = /^#[0-9A-F]{6} url\('data:image\/svg\+xml,([^'"()<>\s]+)'\) center \/ cover no-repeat$/.exec(bg);
    assert.ok(m, k + ': ' + title);
    assert.ok(!/NaN|undefined/.test(decodeURIComponent(m[1])), k + ': ' + title);
    assert.strictEqual(coverArt(title, k), bg);
  }
  for (const k of ['movie', 'series', 'course']) assert.ok(new Set(titles.map((x) => coverArt(x, k))).size > 25, k); // pouca repetição
  assert.ok(/^linear-gradient\(120deg, #[0-9A-F]{6}, #[0-9A-F]{6}\)$/.test(coverTint('Canal')));
});

ok('primeiro acesso: sugere o tipo do canal e resume por grupo', async () => {
  const { suggestKind, summarize } = await import('../mobile/src/ui/suggest-kind.js');
  const s = (title, extra = {}, cur) => suggestKind({ title, ...extra }, cur);
  assert.strictEqual(s('Qualquer nome', {}, 'movie'), 'movie'); // o que a pessoa já escolheu vale mais
  assert.strictEqual(s('Formação Engenheiro de IA', { hasIndex: true }), 'course');
  assert.strictEqual(s('Formação Engenheiro de IA'), 'video'); // sem índice não é curso
  assert.strictEqual(s('Animes AniCat'), 'anime');
  assert.strictEqual(s('Quadrinhos Marvel PT'), 'comic');
  assert.strictEqual(s('Livros e eBooks grátis'), 'book');
  assert.strictEqual(s('Filmes HD Dublados'), 'movie');
  assert.strictEqual(s('Séries HD Dubladas'), 'series');
  assert.strictEqual(s('TrailersBR | Filmes e Séries'), 'video');
  assert.strictEqual(s('Promos Tech - Cupons e ofertas'), 'deals');
  assert.strictEqual(s('g1 Notícias'), 'news');
  assert.strictEqual(s('Receitas da Vó'), 'recipes');
  assert.strictEqual(s('Vagas de TI Remoto'), 'jobs');
  assert.strictEqual(s('Telegram Brasil'), 'none');
  assert.strictEqual(s('Filmes HD', { hidden: true }), 'none');
  assert.deepStrictEqual(summarize({ a: 'movie', b: 'course', c: 'book', d: 'news', e: 'none', f: 'none' }), { video: 2, reading: 1, explore: 1, none: 2 });
});

// ---- Modo TV: foco espacial, QR de login e pareamento ----
ok('tv: foco espacial escolhe o vizinho certo em cada direção', async () => {
  const { pickNext, keyAction, seekStep, decideTv, isTvUserAgent } = await import('../mobile/src/ui/tv-focus.js');
  const box = (x, y, w = 100, h = 150) => ({ left: x, top: y, right: x + w, bottom: y + h });
  // destaque (botão) em cima, duas prateleiras de 4 cartões embaixo, a segunda mais longa (rola para o lado)
  const hero = { left: 40, top: 300, right: 240, bottom: 360 };
  const row1 = [0, 1, 2, 3].map((i) => box(40 + i * 120, 420));
  const row2 = [0, 1, 2, 3, 4, 5].map((i) => box(40 + i * 120, 640));
  const all = [hero, ...row1, ...row2];
  const go = (from, dir) => all[pickNext(from, all, dir)];
  assert.strictEqual(go(hero, 'down'), row1[0]);
  assert.strictEqual(go(row1[0], 'up'), hero);
  assert.strictEqual(go(row1[1], 'right'), row1[2]);
  assert.strictEqual(go(row1[2], 'left'), row1[1]);
  assert.strictEqual(go(row1[2], 'down'), row2[2], 'desce para o cartão alinhado, não para o primeiro');
  assert.strictEqual(go(row2[5], 'up'), row1[3], 'sem nada alinhado acima, vai ao mais próximo');
  assert.strictEqual(pickNext(row1[3], all, 'right'), -1, 'fim da prateleira: a seta para o lado não pula de fileira');
  assert.strictEqual(pickNext(hero, all, 'up'), -1);
  assert.strictEqual(pickNext(row2[0], all, 'down'), -1);
  assert.strictEqual(pickNext(row1[0], all, 'left'), -1, 'borda esquerda: quem decide é o menu lateral');
  // lista de ajustes: do botão à esquerda desce para o controle da linha seguinte (à direita), sem pular linhas
  const rows = [{ left: 40, top: 0, right: 240, bottom: 50 }, { left: 700, top: 90, right: 800, bottom: 140 }, { left: 700, top: 180, right: 800, bottom: 230 }, { left: 40, top: 270, right: 240, bottom: 320 }];
  assert.deepStrictEqual([0, 1, 2].map((i) => pickNext(rows[i], rows, 'down')), [1, 2, 3]);
  assert.deepStrictEqual([3, 2, 1].map((i) => pickNext(rows[i], rows, 'up')), [2, 1, 0]);
  // vizinhos encostados (teclas do teclado na tela) e itens de larguras diferentes
  const keys = [0, 1, 2].map((i) => box(i * 60, 0, 60, 56)).concat([{ left: 0, top: 56, right: 180, bottom: 112 }]);
  assert.strictEqual(pickNext(keys[0], keys, 'right'), 1);
  assert.strictEqual(pickNext(keys[2], keys, 'down'), 3);
  assert.strictEqual(pickNext(keys[3], keys, 'up'), 1, 'da tecla larga sobe para a que está no meio dela');
  // teclas do controle
  assert.strictEqual(keyAction({ keyCode: 461 }), 'back'); // voltar do webOS
  assert.strictEqual(keyAction({ keyCode: 10009 }), 'back'); // Tizen
  assert.strictEqual(keyAction({ key: 'Escape', keyCode: 27 }), 'back');
  assert.strictEqual(keyAction({ key: 'Backspace', keyCode: 8 }), 'backspace');
  assert.strictEqual(keyAction({ key: 'Enter', keyCode: 13 }), 'ok');
  assert.strictEqual(keyAction({ keyCode: 39 }), 'right');
  assert.strictEqual(keyAction({ keyCode: 415 }), 'play');
  assert.strictEqual(keyAction({ key: 'a', keyCode: 65 }), '');
  assert.ok(seekStep(0) === 10 && seekStep(8) > seekStep(0) && seekStep(40) > seekStep(8), 'segurar acelera o avanço');
  // detecção
  assert.ok(isTvUserAgent('Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/87.0.4280.88 Safari/537.36 WebAppManager'));
  assert.ok(isTvUserAgent('Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36'));
  assert.ok(!isTvUserAgent('Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 Chrome/126 Safari/537.36'), 'tablet não é TV');
  assert.ok(!isTvUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'));
  assert.deepStrictEqual(decideTv('?tv=1', null, 'iPhone'), { tv: true, save: '1' });
  assert.deepStrictEqual(decideTv('?x=1&tv=0', '1', 'Web0S'), { tv: false, save: '0' });
  assert.deepStrictEqual(decideTv('', '1', 'iPhone'), { tv: true }, 'a escolha fica guardada');
  assert.deepStrictEqual(decideTv('', '0', 'Web0S'), { tv: false });
  assert.deepStrictEqual(decideTv('', null, 'Web0S'), { tv: true });
  assert.deepStrictEqual(decideTv('?login', null, 'Android 14'), { tv: false });
});

ok('tv: QR de login — montagem do link, matriz do QR e leitura no celular', async () => {
  const { qrEncode, qrSvg } = await import('../mobile/src/ui/qr.js');
  const { buildLoginUrl, parseLoginUrl, bytesToB64url, b64urlToBytes, readPairToken, readPairCode, newPairCode } = await import('../mobile/src/ui/tv-pair.js');
  const token = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
  const url = buildLoginUrl(token);
  assert.strictEqual(url, 'tg://login?token=AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA');
  assert.strictEqual(buildLoginUrl(bytesToB64url(token)), url, 'aceita o token já em base64url');
  assert.deepStrictEqual([...parseLoginUrl(url)], [...token]);
  assert.deepStrictEqual([...parseLoginUrl('  ' + url + '\n')], [...token]);
  assert.deepStrictEqual([...parseLoginUrl(url + '%3D')], [...token], 'com enchimento codificado');
  const odd = Uint8Array.from([251, 255, 254, 250, 3, 9, 200, 201, 77, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(/[-_]/.test(bytesToB64url(odd)) && !/[+/=]/.test(bytesToB64url(odd)), 'base64 seguro para URL');
  assert.deepStrictEqual([...parseLoginUrl(buildLoginUrl(odd))], [...odd]);
  assert.deepStrictEqual([...readPairToken(bytesToB64url(odd))], [...odd], 'o token colado sem o link também vale');
  for (const bad of ['', 'https://t.me/login?token=AAAA', 'tg://login?code=1', 'tg://login?token=', 'tg://login?token=AAAA', 'tg://resolve?domain=x', '1234']) assert.strictEqual(parseLoginUrl(bad), null, bad);
  assert.strictEqual(readPairToken('1234'), null);
  assert.strictEqual(b64urlToBytes('a b'), null);
  assert.strictEqual(readPairCode(' 48 21 '), '4821');
  assert.strictEqual(readPairCode('482'), '');
  assert.strictEqual(readPairCode(url), '');
  assert.ok(/^\d{4}$/.test(newPairCode()) && newPairCode(() => 0.00071) === '0007');
  // a matriz confere com a de um gerador de referência (mesmo texto, correção M, máscara 4) e foi lida por um decodificador
  const q = qrEncode(url);
  assert.strictEqual(q.version, 4);
  assert.strictEqual(q.size, 33);
  assert.strictEqual(q.mask, 4);
  const flat = q.modules.map((r) => r.map((c) => (c ? 1 : 0)).join('')).join('\n');
  assert.strictEqual(crypto.createHash('sha256').update(flat).digest('hex'), 'e5fbb945f8a0a7f900397646b23be05260f63c2ef9a7af37febbdaa4df37aca9');
  // os três cantos de localização e a linha de sincronismo
  const finder = (x0, y0) => { for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) { const edge = x === 0 || y === 0 || x === 6 || y === 6, core = x >= 2 && x <= 4 && y >= 2 && y <= 4; assert.strictEqual(q.modules[y0 + y][x0 + x], edge || core); } };
  finder(0, 0); finder(26, 0); finder(0, 26);
  for (let i = 8; i < 25; i++) assert.strictEqual(q.modules[6][i], i % 2 === 0);
  // tamanhos: de um token curto até o limite; acima disso, erro claro em vez de QR errado
  assert.strictEqual(qrEncode('a').version, 1);
  assert.strictEqual(qrEncode('x'.repeat(213)).version, 10);
  assert.throws(() => qrEncode('x'.repeat(300)), /longo/);
  const svg = qrSvg(url);
  assert.ok(svg.startsWith('<svg') && svg.includes('viewBox="0 0 41 41"'), 'margem de 4 módulos em volta');
});

ok('tv: login por QR troca de data center, pede a senha de duas etapas e o celular aprova', async () => {
  const { Api } = require('telegram');
  const mkStore = () => { const sec = { apiId: 12345, apiHash: 'a'.repeat(32) }; return { data: { settings: { lang: 'pt' }, kinds: {}, library: {}, hidden: {} }, getSecret: (k) => sec[k] || null, setSecret: (k, v) => { sec[k] = v; }, delSecret: (k) => { delete sec[k]; }, save() {} }; };
  const mkClient = (answers) => {
    const c = { calls: [], connected: true, handlers: [], session: { save: () => 'SESSAO' }, switched: 0 };
    c.addEventHandler = (fn) => c.handlers.push(fn);
    c.removeEventHandler = (fn) => { c.handlers = c.handlers.filter((x) => x !== fn); };
    c._switchDC = async (dc) => { c.switched = dc; };
    c.invoke = async (req) => { c.calls.push(req.className); const a = answers.shift(); if (a instanceof Error) throw a; return typeof a === 'function' ? a(req) : a; };
    return c;
  };
  const token = Buffer.from([251, 255, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  const success = new Api.auth.LoginTokenSuccess({ authorization: {} });

  // 1) token na tela → o celular aprova → a conta mora em outro DC → importa lá → entrou
  {
    const tg = new TelegramService({ store: mkStore(), dataDir: os.tmpdir() });
    const client = mkClient([
      new Api.auth.LoginToken({ expires: Math.floor(Date.now() / 1000) + 30, token }),
      new Api.auth.LoginTokenMigrateTo({ dcId: 4, token: Buffer.from('migra') }),
      (req) => { assert.strictEqual(Buffer.from(req.token).toString(), 'migra'); return success; },
    ]);
    tg.client = client;
    const evs = [];
    tg.on('event', (e) => { evs.push(e); if (e.type === 'login-qr') setTimeout(() => client.handlers.forEach((fn) => fn(new Api.UpdateLoginToken())), 5); });
    assert.strictEqual(await tg.qrLogin(), true);
    assert.deepStrictEqual(client.calls, ['auth.ExportLoginToken', 'auth.ExportLoginToken', 'auth.ImportLoginToken']);
    assert.strictEqual(client.switched, 4);
    assert.deepStrictEqual(evs.map((e) => e.type), ['login-qr', 'login-done']);
    assert.strictEqual(evs[0].token, token.toString('base64url'), 'o token vai para a tela em base64url');
    assert.ok(evs[0].ttl >= 5000 && evs[0].ttl <= 30000);
    assert.strictEqual(tg.store.getSecret('session'), 'SESSAO');
    assert.strictEqual(tg.loggedIn, true);
    assert.strictEqual(client.handlers.length, 0, 'para de ouvir as atualizações');
  }
  // 2) conta com senha de duas etapas: pede a senha pelo mesmo caminho do login por número
  {
    const tg = new TelegramService({ store: mkStore(), dataDir: os.tmpdir() });
    const err = new Error('SESSION_PASSWORD_NEEDED'); err.errorMessage = 'SESSION_PASSWORD_NEEDED';
    const client = mkClient([new Api.auth.LoginToken({ expires: Math.floor(Date.now() / 1000) + 30, token }), err]);
    let asked = '';
    client.signInWithPassword = async (creds, p) => { assert.strictEqual(creds.apiId, 12345); asked = await p.password('dica'); return {}; };
    tg.client = client;
    const evs = [];
    tg.on('event', (e) => {
      evs.push(e);
      if (e.type === 'login-qr') setTimeout(() => client.handlers.forEach((fn) => fn(new Api.UpdateLoginToken())), 5);
      if (e.type === 'login-ask') setTimeout(() => tg.submit('password', 'minha-senha'), 5);
    });
    assert.strictEqual(await tg.qrLogin(), true);
    assert.strictEqual(asked, 'minha-senha');
    assert.deepStrictEqual(evs.map((e) => e.type), ['login-qr', 'login-ask', 'login-done']);
    assert.strictEqual(evs[1].kind, 'password');
    assert.strictEqual(evs[1].hint, 'dica');
  }
  // 3) desistir (entrar com o número) para de renovar o QR sem marcar login; erro de rede vira aviso na tela
  {
    const tg = new TelegramService({ store: mkStore(), dataDir: os.tmpdir() });
    tg.client = mkClient([new Api.auth.LoginToken({ expires: Math.floor(Date.now() / 1000) + 30, token })]);
    tg.on('event', (e) => { if (e.type === 'login-qr') setTimeout(() => tg.qrLoginStop(), 5); });
    assert.strictEqual(await tg.qrLogin(), false);
    assert.strictEqual(tg.loggedIn, false);
    assert.strictEqual(tg.store.getSecret('session'), null);
    const tg2 = new TelegramService({ store: mkStore(), dataDir: os.tmpdir() });
    tg2.client = mkClient([new Error('API_ID_INVALID')]);
    const evs = []; tg2.on('event', (e) => evs.push(e));
    assert.strictEqual(await tg2.qrLogin(), false);
    assert.deepStrictEqual(evs, [{ type: 'login-qr-error', message: 'API_ID_INVALID' }]);
  }
  // 4) o celular: aprova o token lido do QR e lista/encerra a sessão da TV
  {
    const tg = new TelegramService({ store: mkStore(), dataDir: os.tmpdir() });
    const auth = { hash: 987654321012345678n, deviceModel: 'Lectern TV', platform: 'Web', appName: 'Lectern', country: 'Brasil', region: 'SP', dateActive: 5 };
    const client = mkClient([
      (req) => { assert.ok(Buffer.from(req.token).equals(token), 'o token chega inteiro, vindo de base64url'); return auth; },
      { authorizations: [{ ...auth, current: false }, { hash: 0n, deviceModel: 'Celular', current: true }] },
      (req) => { assert.strictEqual(String(req.hash), '987654321012345678'); return true; },
    ]);
    tg.client = client;
    const s = await tg.acceptLoginToken(token.toString('base64url'));
    assert.deepStrictEqual(s, { hash: '987654321012345678', device: 'Lectern TV', platform: 'Web', app: 'Lectern', current: false, active: 5, where: 'Brasil, SP' });
    assert.deepStrictEqual((await tg.listSessions()).map((x) => x.device), ['Lectern TV', 'Celular']);
    assert.strictEqual(await tg.endSession(s.hash), true);
    assert.deepStrictEqual(client.calls, ['auth.AcceptLoginToken', 'account.GetAuthorizations', 'account.ResetAuthorization']);
  }
});

ok('tv: código de 4 números — a TV publica o token na conta Lectern e o celular busca', async () => {
  const { SyncService } = require('../core/sync');
  let doc = null; const urls = [];
  const realFetch = global.fetch;
  global.fetch = async (url, o = {}) => {
    urls.push((o.method || 'GET') + ' ' + url);
    if (o.method === 'PATCH') { doc = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({}) }; }
    if (o.method === 'DELETE') { doc = null; return { ok: true, status: 200, json: async () => ({}) }; }
    return doc ? { ok: true, status: 200, json: async () => doc } : { ok: false, status: 404, json: async () => ({}) };
  };
  const mk = (uid) => {
    const secrets = uid ? { syncRefresh: 'r', syncUid: uid } : {};
    const s = new SyncService({ data: { sync: {} }, getSecret: (k) => secrets[k] || null, setSecret() {}, delSecret() {}, save() {} });
    s._idToken = 't'; s._expires = Date.now() + 1e6;
    return s;
  };
  try {
    const tv = mk('u1'), phone = mk('u1');
    assert.strictEqual(await phone.pairFetch('4821'), null, 'nenhuma TV esperando');
    assert.strictEqual(await tv.pairPublish('TOKEN-1', '4821'), true);
    assert.ok(urls[urls.length - 1].endsWith('/documents/users/u1/tv/pair'), 'fica dentro da própria conta (regras atuais já permitem)');
    assert.strictEqual(await phone.pairFetch('4821'), 'TOKEN-1');
    assert.strictEqual(await phone.pairFetch('48 21'), 'TOKEN-1');
    assert.strictEqual(await phone.pairFetch('0000'), null, 'código errado');
    assert.strictEqual(await phone.pairFetch(''), null);
    assert.strictEqual(await phone.pairFetch('4821', Date.now() + 5 * 60 * 1000), null, 'token velho não serve');
    await tv.pairPublish('TOKEN-2', '4821');
    assert.strictEqual(await phone.pairFetch('4821'), 'TOKEN-2', 'o token renovado substitui o anterior');
    await tv.pairClear();
    assert.strictEqual(await phone.pairFetch('4821'), null, 'apagado depois que a TV entra');
    assert.strictEqual(await mk(null).pairPublish('X', '1'), false, 'sem conta Lectern não publica nada');
    await assert.rejects(() => mk(null).pairFetch('4821'), /NOT_SIGNED_IN/);
  } finally { global.fetch = realFetch; }
});

ok('tv: MP4 vira fMP4 para o Media Source — caixas, pedaços, bytes a buscar e política de buffer', async () => {
  const R = await import('../mobile/src/ui/mp4-remux.js');
  const { box, u32s } = R;
  const bytes = (...n) => Uint8Array.from(n);
  const pad = (n) => new Uint8Array(n);
  const txt = (t) => Uint8Array.from(t, (c) => c.charCodeAt(0));
  // Um MP4 de mentira, mas com as tabelas de verdade: 10 quadros de vídeo de 0,5 s (quadro-chave a cada 4, com
  // reordenação) e 20 de áudio de 0,25 s. `layout` diz onde cada quadro fica no arquivo.
  const mkTrak = ({ id, handler, entry, n, delta, sizes, offsets, sync, ctts, elst }) => box('trak',
    box('tkhd', u32s(0, 0, 0, id, 0, n * delta), pad(60)),
    ...(elst != null ? [box('edts', box('elst', u32s(0, 1, n * delta, elst, 0x10000)))] : []),
    box('mdia',
      box('mdhd', u32s(0, 0, 0, 1000, n * delta, 0)),
      box('hdlr', u32s(0, 0), txt(handler), pad(13)),
      box('minf', box(handler === 'vide' ? 'vmhd' : 'smhd', pad(handler === 'vide' ? 12 : 8)), box('dinf', pad(4)),
        box('stbl',
          box('stsd', u32s(0, 1), entry),
          box('stts', u32s(0, 1, n, delta)),
          ...(ctts ? [box('ctts', u32s(0, ctts.length, ...ctts.flatMap((c) => [1, c])))] : []),
          box('stsc', u32s(0, 1, 1, 1, 1)),
          box('stsz', u32s(0, 0, n, ...sizes)),
          box('stco', u32s(0, n, ...offsets)),
          ...(sync ? [box('stss', u32s(0, sync.length, ...sync.map((i) => i + 1)))] : [])))));
  const avc1 = box('avc1', pad(78), box('avcC', bytes(1, 0x64, 0x00, 0x1f, 0xff, 0xe0, 0)));
  const mp4a = box('mp4a', pad(28), box('esds', bytes(0, 0, 0, 0, 0x03, 0x19, 0, 1, 0, 0x04, 0x11, 0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x05, 0x02, 0x12, 0x10)));
  const mkFile = (interleaved) => {
    const vSizes = Array.from({ length: 10 }, (_, i) => 100 + i), aSizes = Array.from({ length: 20 }, () => 10);
    const file = new Uint8Array(4000);
    const vOff = [], aOff = [];
    let o = 64;
    const putV = (i) => { vOff[i] = o; file.fill(i + 1, o, o + vSizes[i]); o += vSizes[i]; };
    const putA = (j) => { aOff[j] = o; file.fill(100 + j, o, o + 10); o += 10; };
    if (interleaved) for (let i = 0; i < 10; i++) { putV(i); putA(i * 2); putA(i * 2 + 1); }
    else { for (let i = 0; i < 10; i++) putV(i); o = 3000; for (let j = 0; j < 20; j++) putA(j); }
    const moov = box('moov', box('mvhd', u32s(0, 0, 0, 1000, 5000), pad(80)),
      mkTrak({ id: 1, handler: 'vide', entry: avc1, n: 10, delta: 500, sizes: vSizes, offsets: vOff, sync: [0, 4, 8], ctts: [1000, 1500, 500, 500, 1000, 1500, 500, 500, 1000, 1000] }),
      mkTrak({ id: 2, handler: 'soun', entry: mp4a, n: 20, delta: 250, sizes: aSizes, offsets: aOff, elst: 0 }),
      mkTrak({ id: 3, handler: 'text', entry: box('tx3g', pad(8)), n: 1, delta: 5000, sizes: [4], offsets: [0] }));
    return { file, moov, vOff, aOff };
  };
  const { file, moov, vOff, aOff } = mkFile(true);

  // cabeçalhos de caixa (inclusive tamanho de 64 bits) e reconhecimento do contêiner
  assert.deepStrictEqual(R.readBoxHeader(moov), { type: 'moov', size: moov.length, head: 8 });
  assert.deepStrictEqual(R.readBoxHeader(bytes(0, 0, 0, 1, 0x6d, 0x64, 0x61, 0x74, 0, 0, 0, 2, 0, 0, 0, 16)), { type: 'mdat', size: 2 * 4294967296 + 16, head: 16 });
  assert.strictEqual(R.readBoxHeader(bytes(0, 0, 0, 8)), null);
  assert.strictEqual(R.sniffContainer(bytes(0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4)), 'mkv');
  assert.strictEqual(R.sniffContainer(box('ftyp', txt('isom'))), 'mp4');
  assert.strictEqual(R.sniffContainer(txt('RIFF....AVI ')), 'avi');
  assert.throws(() => R.parseMoov(box('free', pad(8))), (e) => e.kind === 'container');

  // moov → faixas
  const info = R.parseMoov(moov);
  assert.strictEqual(info.duration, 5);
  assert.strictEqual(info.video.id, 1);
  assert.strictEqual(info.audio.id, 2, 'faixa de texto fica de fora');
  assert.strictEqual(R.mimeOf(info), 'video/mp4; codecs="avc1.64001f, mp4a.40.2"');
  assert.strictEqual(info.video.count, 10);
  assert.deepStrictEqual([...info.video.offset], vOff);
  assert.deepStrictEqual([...info.audio.offset], aOff);
  assert.deepStrictEqual([...info.video.dts].slice(0, 3), [0, 500, 1000]);
  assert.deepStrictEqual([...info.video.sync], [1, 0, 0, 0, 1, 0, 0, 0, 1, 0]);
  assert.strictEqual(info.video.shift, 1000, 'sem lista de edição, o 1º quadro mostrado vira o tempo zero');
  assert.strictEqual(info.audio.shift, 0);
  assert.strictEqual(info.audio.sync, null, 'áudio: todo quadro é ponto de entrada');

  // pedaços: começam em quadro-chave, com o áudio do mesmo trecho
  const frags = R.planFragments(info, 1.5);
  assert.deepStrictEqual(frags.map((f) => f.main), [[0, 4], [4, 8], [8, 10]]);
  assert.deepStrictEqual(frags.map((f) => f.other), [[0, 8], [8, 16], [16, 20]]);
  assert.deepStrictEqual(frags.map((f) => f.start), [0, 2, 4]);
  assert.deepStrictEqual(frags.map((f) => f.end), [2, 4, 5]);
  assert.deepStrictEqual(frags[0].spans, [[vOff[0], aOff[7] + 10]], 'intercalado: um pedido só');
  assert.strictEqual(frags[0].bytes, 100 + 101 + 102 + 103 + 80);
  assert.strictEqual(R.planFragments(info, 0.1).length, 3, 'nunca corta fora de um quadro-chave');
  assert.deepStrictEqual([0, 1.9, 2, 3.5, 4.2, 99].map((t) => R.fragmentAt(frags, t)), [0, 0, 1, 1, 2, 2]);

  // segmento inicial
  const init = R.buildInit(info);
  const top = R.listBoxes(init);
  assert.deepStrictEqual(top.map((b) => b.type), ['ftyp', 'moov']);
  const mk = R.listBoxes(init, top[1].data, top[1].end);
  assert.deepStrictEqual(mk.map((b) => b.type), ['mvhd', 'trak', 'trak', 'mvex']);
  assert.deepStrictEqual(R.listBoxes(init, mk[3].data, mk[3].end).map((b) => b.type), ['trex', 'trex']);
  assert.ok(!Buffer.from(init).includes('edts') && !Buffer.from(init).includes('stss') && Buffer.from(init).includes('avcC'), 'leva o codec, não as tabelas');

  // um pedaço: moof + mdat, com os bytes de cada quadro no lugar que o `trun` aponta
  const f1 = frags[1];
  const seg = R.buildFragment(info, f1, 7, f1.spans.map(([a, b]) => ({ start: a, data: file.subarray(a, b) })));
  const [moof, mdat] = R.listBoxes(seg);
  assert.deepStrictEqual([moof.type, mdat.type, mdat.end], ['moof', 'mdat', seg.length]);
  const dvw = new DataView(seg.buffer);
  const mf = R.listBoxes(seg, moof.data, moof.end);
  assert.deepStrictEqual(mf.map((b) => b.type), ['mfhd', 'traf', 'traf']);
  assert.strictEqual(dvw.getUint32(mf[0].data + 4), 7);
  const readTraf = (tr) => {
    const [tfhd, tfdt, trun] = R.listBoxes(seg, tr.data, tr.end);
    const flags = dvw.getUint32(trun.data) & 0xffffff, n = dvw.getUint32(trun.data + 4), per = flags & 0x800 ? 16 : 12;
    let at = dvw.getInt32(trun.data + 8); // contado do início do moof
    const samples = [];
    for (let i = 0; i < n; i++) {
      const p = trun.data + 12 + i * per, size = dvw.getUint32(p + 4);
      samples.push({ dur: dvw.getUint32(p), size, key: dvw.getUint32(p + 8) === 0x02000000, cts: per === 16 ? dvw.getInt32(p + 12) : 0, first: seg[at], last: seg[at + size - 1] });
      at += size;
    }
    return { id: dvw.getUint32(tfhd.data + 4), baseIsMoof: (dvw.getUint32(tfhd.data) & 0x020000) !== 0, base: dvw.getUint32(tfdt.data + 4) * 4294967296 + dvw.getUint32(tfdt.data + 8), samples };
  };
  const tv = readTraf(mf[1]), ta = readTraf(mf[2]);
  assert.deepStrictEqual([tv.id, tv.baseIsMoof, tv.base, tv.samples.length], [1, true, 2000, 4]);
  assert.deepStrictEqual(tv.samples.map((x) => x.key), [true, false, false, false]);
  assert.deepStrictEqual(tv.samples.map((x) => [x.first, x.last, x.size]), [[5, 5, 104], [6, 6, 105], [7, 7, 106], [8, 8, 107]], 'bytes dos quadros 5 a 8');
  assert.deepStrictEqual(tv.samples.map((x) => x.cts), [0, 500, -500, -500], 'tempo de exibição já descontado do ajuste');
  assert.deepStrictEqual(tv.samples.map((x) => x.dur), [500, 500, 500, 500]);
  assert.deepStrictEqual([ta.id, ta.base, ta.samples.length], [2, 2000, 8]);
  assert.deepStrictEqual(ta.samples.map((x) => x.first), [108, 109, 110, 111, 112, 113, 114, 115]);
  assert.throws(() => R.buildFragment(info, f1, 1, [{ start: f1.spans[0][0], data: file.subarray(f1.spans[0][0], f1.spans[0][0] + 50) }]), /faltam bytes/);

  // arquivo mal intercalado (áudio longe do vídeo): dois pedidos pequenos em vez de um enorme
  const far = mkFile(false);
  const infoFar = R.parseMoov(far.moov), fragsFar = R.planFragments(infoFar, 1.5, 0);
  assert.deepStrictEqual(fragsFar[0].spans, [[far.vOff[0], far.vOff[3] + 103], [3000, 3080]]);
  assert.deepStrictEqual(fragsFar[0].spans.map(([a, b]) => b - a), [406, 80]);
  const segFar = R.buildFragment(infoFar, fragsFar[0], 1, fragsFar[0].spans.map(([a, b]) => ({ start: a, data: far.file.subarray(a, b) })));
  assert.strictEqual(segFar.length, R.listBoxes(segFar)[0].end + 8 + fragsFar[0].bytes);

  // buffer: baixa até ter ~40 s à frente, para quando enche, e solta o que ficou para trás
  const plan = (now, ranges, o) => R.bufferPlan({ now, ranges, ...o });
  assert.deepStrictEqual(plan(0, []), { ahead: 0, want: true, remove: null });
  assert.strictEqual(plan(10, [[0, 30]]).want, true);
  assert.strictEqual(plan(10, [[0, 55]]).want, false, 'buffer cheio: o download espera');
  assert.strictEqual(plan(10, [[0, 55]]).ahead, 45);
  assert.strictEqual(plan(10, [[0, 30]], { ahead: 8 }).want, false, 'depois de faltar memória, guarda menos');
  assert.strictEqual(plan(100, [[60, 90], [200, 240]]).want, true, 'o que está longe à frente não conta');
  assert.strictEqual(plan(100, [[60, 99.9], [100, 150]]).ahead, 50, 'trechos colados contam juntos');
  assert.deepStrictEqual(plan(100, [[60, 150]]).remove, [0, 88], 'passou de 12 s para trás: remove');
  assert.strictEqual(plan(100, [[90, 150]]).remove, null, 'com folga, para não remover a toda hora');
});

// ---- Design system: contraste dos tokens (WCAG AA) nos dois temas, e CSS sem cor solta de marca ----
ok('design: tokens com contraste AA nos dois temas', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'design', 'tokens.css'), 'utf8');
  const block = (re) => css.match(re)[1];
  const dark = block(/:root \{([\s\S]*?)\n\}/), light = block(/:root\[data-theme="light"\] \{([\s\S]*?)\n\}/);
  const get = (b, k, base = {}) => { const m = b.match(new RegExp('--' + k + ':\\s*(#[0-9A-Fa-f]{6})')); return m ? m[1] : base[k]; };
  const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const d = {}; for (const k of ['ds-ink-1', 'ds-ink-2', 'ds-ink-3', 'ds-fg-1', 'ds-fg-2', 'ds-fg-3', 'ds-brand', 'ds-brand-hi', 'ds-brand-ink', 'ds-ok', 'ds-danger']) d[k] = get(dark, k);
  const l = {}; for (const k of Object.keys(d)) l[k] = get(light, k, d);
  for (const [name, th] of [['escuro', d], ['claro', l]]) {
    for (const bg of ['ds-ink-1', 'ds-ink-2', 'ds-ink-3']) {
      for (const fg of ['ds-fg-1', 'ds-fg-2', 'ds-fg-3', 'ds-brand', 'ds-brand-hi', 'ds-danger']) {
        assert.ok(ratio(th[fg], th[bg]) >= 4.5, `${name}: ${fg} sobre ${bg} = ${ratio(th[fg], th[bg]).toFixed(2)}`);
      }
    }
    assert.ok(ratio(th['ds-brand-ink'], th['ds-brand']) >= 4.5, `${name}: texto sobre a marca`);
  }
});

// ---------------- Celular como controle remoto da TV ----------------
const REAL_FETCH = global.fetch;
ok('remoto: formato dos comandos e número de ordem', async () => {
  const R = await import('../mobile/src/ui/tv-remote.js');
  assert.deepStrictEqual(R.makeCommand('play', { c: 12, l: 345, pos: 61.7 }, 1000), { n: 1000, t: 'play', a: { c: '12', l: '345', pos: 61 } });
  assert.deepStrictEqual(R.makeCommand('play', { c: '12', l: '345' }, 5), { n: 5, t: 'play', a: { c: '12', l: '345' } }, 'sem posição: a TV usa a que tem guardada');
  assert.strictEqual(R.makeCommand('play', { c: '12' }, 5), null, 'tocar sem dizer o vídeo não vale');
  assert.deepStrictEqual(R.makeCommand('seek', { to: 90.9 }, 6), { n: 6, t: 'seek', a: { to: 90 } });
  assert.deepStrictEqual(R.makeCommand('seek', { by: -10 }, 7), { n: 7, t: 'seek', a: { by: -10 } });
  assert.deepStrictEqual(R.makeCommand('seek', { by: 99999 }, 7).a, { by: 600 }, 'salto relativo tem teto');
  assert.strictEqual(R.makeCommand('seek', {}, 7), null);
  assert.strictEqual(R.makeCommand('seek', { to: -3 }, 7), null);
  assert.deepStrictEqual(R.makeCommand('pause', { lixo: 1 }, 8), { n: 8, t: 'pause' }, 'argumento a mais é descartado');
  for (const t of ['toggle', 'resume', 'next', 'stop']) assert.ok(R.makeCommand(t, null, 9));
  assert.strictEqual(R.makeCommand('formatar', null, 9), null, 'comando desconhecido');
  assert.strictEqual(R.makeCommand('pause', null, 0), null, 'sem número de ordem');
  assert.strictEqual(R.makeCommand('pause', null, 'x'), null);
  // ordem: relógio do celular, mas nunca abaixo do que a TV já confirmou nem do último enviado
  assert.strictEqual(R.nextSeq(5000, 0, undefined), 5000);
  assert.strictEqual(R.nextSeq(5000, 9000, 100), 9001, 'celular com relógio atrasado continua na frente do que a TV já viu');
  assert.strictEqual(R.nextSeq(5000, 0, 5000), 5001, 'dois toques no mesmo milissegundo');
  let list = [];
  for (let i = 1; i <= 9; i++) list = R.pushCommand(list, R.makeCommand('pause', null, i));
  assert.deepStrictEqual(list.map((c) => c.n), [4, 5, 6, 7, 8, 9], 'o documento guarda só os últimos');
  const id = R.newTvId(Uint8Array.from({ length: 22 }, (_, i) => i * 11));
  assert.ok(R.validTvId(id) && id.length === 22);
  assert.ok(!R.validTvId('curto') && !R.validTvId('../../users/x/sync/state00'), 'id não pode virar caminho');
  assert.strictEqual(R.tvName('Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/87'), 'TV LG');
  assert.strictEqual(R.tvName('Mozilla/5.0 (Windows NT 10.0)'), 'TV');
});

ok('remoto: a TV executa cada comando uma vez, na ordem, e ignora o que é anterior a ela ligar', async () => {
  const { takeCommands, makeCommand } = await import('../mobile/src/ui/tv-remote.js');
  const c = (t, n, a) => makeCommand(t, a, n);
  assert.deepStrictEqual(takeCommands(null, null), { cmds: [], lastN: 0 });
  // TV acabou de abrir e o documento tem um "tocar" de ontem: não dispara
  let r = takeCommands({ cmds: [c('play', 100, { c: '1', l: '2' }), c('pause', 101)] }, null);
  assert.deepStrictEqual(r, { cmds: [], lastN: 101 });
  // chegam dois novos fora de ordem, junto com os antigos
  r = takeCommands({ cmds: [c('pause', 101), c('seek', 103, { by: 10 }), c('resume', 102)] }, r.lastN);
  assert.deepStrictEqual(r.cmds.map((x) => x.n + x.t), ['102resume', '103seek']);
  assert.strictEqual(r.lastN, 103);
  // a mesma leitura de novo (o celular não escreveu nada): nada a fazer
  assert.deepStrictEqual(takeCommands({ cmds: [c('pause', 101), c('seek', 103, { by: 10 }), c('resume', 102)] }, r.lastN).cmds, []);
  // número repetido no mesmo documento vale uma vez; lixo e comando inválido são pulados
  r = takeCommands({ cmds: [c('next', 110), c('next', 110), null, { n: 111, t: 'apagar' }, { n: 112, t: 'seek', a: {} }, { t: 'pause' }, c('stop', 113)] }, 103);
  assert.deepStrictEqual(r.cmds.map((x) => x.n + x.t), ['110next', '113stop']);
  assert.strictEqual(r.lastN, 113);
  // outro celular sobrescreve o documento com uma lista só dele, de número menor: nada é reexecutado
  r = takeCommands({ cmds: [c('pause', 50)] }, 113);
  assert.deepStrictEqual(r, { cmds: [], lastN: 113 });
  assert.deepStrictEqual(takeCommands({ cmds: 'x' }, 5), { cmds: [], lastN: 5 });
});

ok('remoto: presença da TV (some depois de 1 min sem sinal) e posição estimada no celular', async () => {
  const R = await import('../mobile/src/ui/tv-remote.js');
  const id = 'A'.repeat(22), id2 = 'B'.repeat(22);
  const t0 = 1_000_000;
  const tv = (beat, extra) => ({ id, name: 'TV LG', beat, at: t0, state: { st: 'idle' }, ...extra });
  let r = R.trackPresence({}, [tv(1)], t0 + 2000);
  assert.strictEqual(r.alive.length, 1, 'TV com sinal recente aparece na primeira leitura');
  assert.strictEqual(r.alive[0].name, 'TV LG');
  r = R.trackPresence(r.seen, [tv(1)], t0 + 59000);
  assert.strictEqual(r.alive.length, 1);
  r = R.trackPresence(r.seen, [tv(1)], t0 + 61000);
  assert.strictEqual(r.alive.length, 0, 'mesmo batimento há mais de 1 min: sumiu');
  r = R.trackPresence(r.seen, [tv(2)], t0 + 200000);
  assert.strictEqual(r.alive.length, 1, 'batimento novo: voltou');
  assert.strictEqual(r.alive[0].seenAt, t0 + 200000, 'conta a partir de quando o celular viu, não do relógio da TV');
  // TV desligada há horas (documento velho na conta): não aparece
  assert.strictEqual(R.trackPresence({}, [tv(1)], t0 + 3 * 3600 * 1000).alive.length, 0);
  // relógio da TV adiantado um dia: aparece, mas some se o batimento não mudar
  r = R.trackPresence({}, [tv(1, { at: t0 + 86400000 })], t0);
  assert.strictEqual(r.alive.length, 1);
  assert.strictEqual(R.trackPresence(r.seen, [tv(1, { at: t0 + 86400000 })], t0 + 61000).alive.length, 0);
  // relógio da TV atrasado um dia: aparece assim que o celular vê o batimento mudar
  r = R.trackPresence({}, [tv(1, { at: t0 - 86400000 })], t0);
  assert.strictEqual(r.alive.length, 0);
  assert.strictEqual(R.trackPresence(r.seen, [tv(2, { at: t0 - 86400000 + 20000 })], t0 + 20000).alive.length, 1);
  // a TV avisou que fechou; id inválido e repetido não entram
  assert.strictEqual(R.trackPresence({}, [tv(1, { off: true })], t0).alive.length, 0);
  r = R.trackPresence({}, [tv(1), tv(1), { ...tv(1), id: 'x' }, { ...tv(1), id: id2 }], t0);
  assert.deepStrictEqual(r.alive.map((x) => x.id), [id, id2]);
  // estado: o que vier torto vira "nada tocando"; posição anda sozinha só enquanto toca
  assert.deepStrictEqual(R.cleanState(null), { st: 'idle' });
  assert.deepStrictEqual(R.cleanState({ st: 'voando', title: 'x' }), { st: 'idle' });
  const playing = { st: 'playing', c: 1, l: 2, title: 'Ep 1', sub: 'Série', pos: 100, dur: 600, rate: 1.5, next: 'Ep 2' };
  assert.deepStrictEqual(R.cleanState(playing), { ...playing, c: '1', l: '2' });
  assert.strictEqual(R.estimatePos(playing, t0, t0 + 4000), 106, 'tocando a 1,5x: 4 s depois são 6 s de vídeo');
  assert.strictEqual(R.estimatePos({ ...playing, st: 'paused' }, t0, t0 + 4000), 100);
  assert.strictEqual(R.estimatePos(playing, t0, t0 + 3600000), 600, 'não passa do fim');
  assert.strictEqual(R.estimatePos({ st: 'idle' }, t0, t0 + 4000), 0);
  // a TV publica na hora quando o estado muda ou quando salta; a posição andando não conta
  assert.strictEqual(R.stateSig(playing), R.stateSig({ ...playing, pos: 130 }));
  assert.notStrictEqual(R.stateSig(playing), R.stateSig({ ...playing, st: 'paused' }));
  assert.notStrictEqual(R.stateSig(playing, 0), R.stateSig(playing, 1));
});

ok('remoto: TV e celular de ponta a ponta sobre documentos em memória', async () => {
  const docs = {};
  let account = true; // a TV está numa conta Lectern?
  const api = {
    remoteTvPut: async (id, d) => { docs[`tv/${id}`] = JSON.parse(JSON.stringify(d)); return true; },
    remoteTvGet: async (id) => docs[`tv/${id}`] || null,
    remoteTvList: async () => Object.keys(docs).filter((k) => k.startsWith('tv/')).map((k) => ({ ...docs[k], id: k.split('/').pop() })),
    remoteCmdPut: async (id, d) => { docs[`cmd/${id}`] = JSON.parse(JSON.stringify(d)); return true; },
    remoteCmdGet: async (id) => docs[`cmd/${id}`] || null,
  };
  const saved = { window: global.window, document: global.document, localStorage: global.localStorage };
  const ls = {};
  global.window = { addEventListener() {}, removeEventListener() {} };
  global.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
  global.localStorage = { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } };
  const { startTvHost, createRemoteClient } = await import('../mobile/src/ui/remote.js');
  const tvId = 'T'.repeat(22);
  docs[`cmd/${tvId}`] = { cmds: [{ n: 5, t: 'play', a: { c: '9', l: '9' } }] }; // resto de uma sessão antiga
  let playing = { st: 'idle' };
  const got = [];
  const host = startTvHost({
    api, tvId, name: 'TV LG', enabled: () => account, getState: () => playing,
    onCommand: async (cmd) => {
      got.push(cmd.t + (cmd.a ? JSON.stringify(cmd.a) : ''));
      if (cmd.t === 'play') playing = { st: 'playing', c: cmd.a.c, l: cmd.a.l, title: 'Aula 3', sub: 'Curso', pos: cmd.a.pos || 0, dur: 600, next: 'Aula 4' };
      if (cmd.t === 'pause') playing = { ...playing, st: 'paused' };
      if (cmd.t === 'stop') playing = { st: 'idle' };
    },
  });
  const events = [];
  const client = createRemoteClient({ api, onChange: (k) => events.push(k) });
  const until = async (fn, ms = 4000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('tempo esgotado'); await new Promise((r) => setTimeout(r, 25)); } };
  try {
    await until(() => docs[`tv/${tvId}`]);
    assert.deepStrictEqual(got, [], 'comando antigo não dispara ao ligar a TV');
    assert.strictEqual(docs[`tv/${tvId}`].ack, 5);
    await client.refresh();
    assert.deepStrictEqual(client.tvs().map((x) => [x.name, x.state.st]), [['TV LG', 'idle']], 'a TV aparece sozinha no celular da mesma conta');
    assert.ok(events.includes('list'));
    await client.send(tvId, 'play', { c: '1', l: '12', pos: 300 });
    await client.send(tvId, 'seek', { by: 10 });
    await client.send(tvId, 'pause');
    await until(() => got.length === 3);
    assert.deepStrictEqual(got, ['play{"c":"1","l":"12","pos":300}', 'seek{"by":10}', 'pause'], 'três toques entre duas leituras da TV chegam todos, na ordem');
    await until(() => docs[`tv/${tvId}`].state.st === 'paused');
    await client.refresh();
    assert.deepStrictEqual([client.get(tvId).state.st, client.get(tvId).state.title, client.get(tvId).state.next], ['paused', 'Aula 3', 'Aula 4'], 'o celular vê o que a TV está tocando');
    await assert.rejects(() => client.send(tvId, 'dançar'), /BAD_COMMAND/);
    await assert.rejects(() => client.send('Z'.repeat(22), 'pause'), /TV_GONE/);
    await client.send(tvId, 'stop');
    await until(() => got.length === 4 && docs[`tv/${tvId}`].state.st === 'idle');
    // a TV saiu da conta Lectern: para de publicar e de obedecer
    account = false;
    const beat = docs[`tv/${tvId}`].beat;
    docs[`cmd/${tvId}`] = { cmds: [{ n: Date.now() + 5000, t: 'play', a: { c: '1', l: '13' } }] };
    await new Promise((r) => setTimeout(r, 1300));
    assert.strictEqual(got.length, 4, 'sem conta a TV não executa nada');
    assert.strictEqual(docs[`tv/${tvId}`].beat, beat, 'e não publica presença');
  } finally {
    host.stop();
    Object.assign(global, saved);
    for (const k of Object.keys(saved)) if (saved[k] === undefined) delete global[k];
  }
});

ok('remoto: documentos no Firestore ficam dentro da conta Lectern; sem conta nada é lido nem escrito', async () => {
  const { SyncService } = require('../core/sync');
  const store = {}; const calls = [];
  // outros testes também trocam o `fetch` global e rodam ao mesmo tempo: espera a vez
  while (global.fetch !== REAL_FETCH) await new Promise((r) => setTimeout(r, 5));
  const realFetch = global.fetch;
  global.fetch = async (url, o = {}) => {
    const method = o.method || 'GET';
    const path = String(url).split('/documents/')[1];
    calls.push({ method, path, auth: !!(o.headers && o.headers.Authorization) });
    if (method === 'PATCH') { store[path] = { name: 'x/' + path, fields: JSON.parse(o.body).fields }; return { ok: true, status: 200, json: async () => ({}) }; }
    if (method === 'DELETE') { delete store[path]; return { ok: true, status: 200, json: async () => ({}) }; }
    if (path.includes('?pageSize')) { const base = path.split('?')[0] + '/'; return { ok: true, status: 200, json: async () => ({ documents: Object.keys(store).filter((k) => k.startsWith(base)).map((k) => store[k]) }) }; }
    return store[path] ? { ok: true, status: 200, json: async () => store[path] } : { ok: false, status: 404, json: async () => ({}) };
  };
  const mk = (uid) => {
    const secrets = uid ? { syncRefresh: 'r', syncUid: uid } : {};
    const s = new SyncService({ data: { sync: {} }, getSecret: (k) => secrets[k] || null, setSecret() {}, delSecret() {}, save() {} });
    s._idToken = 't'; s._expires = Date.now() + 1e6;
    return s;
  };
  const tvId = 'Ab3'.repeat(7) + 'Z';
  try {
    const tv = mk('u1'), phone = mk('u1'), other = mk('u2'), anon = mk(null);
    assert.strictEqual(await tv.remotePut('tv', tvId, { name: 'TV LG', beat: 7, state: { st: 'idle' } }), true);
    assert.deepStrictEqual(calls.pop(), { method: 'PATCH', path: `users/u1/tvs/${tvId}`, auth: true });
    assert.deepStrictEqual(await phone.remoteList(), [{ name: 'TV LG', beat: 7, state: { st: 'idle' }, id: tvId }]);
    assert.deepStrictEqual(await other.remoteList(), [], 'outra conta não vê a TV');
    assert.deepStrictEqual(await anon.remoteList(), [], 'sem conta não lista nada (nem chama a rede)');
    await phone.remotePut('cmd', tvId, { cmds: [{ n: 1, t: 'pause' }] });
    assert.deepStrictEqual(calls.pop(), { method: 'PATCH', path: `users/u1/tvcmd/${tvId}`, auth: true });
    assert.deepStrictEqual(await tv.remoteGet('cmd', tvId), { cmds: [{ n: 1, t: 'pause' }] });
    assert.strictEqual(await other.remoteGet('cmd', tvId), null);
    const n = calls.length;
    assert.strictEqual(await anon.remotePut('tv', tvId, {}), false, 'sem conta a TV não publica');
    assert.strictEqual(await anon.remotePut('cmd', tvId, { cmds: [] }), false);
    assert.strictEqual(await anon.remoteGet('tv', tvId), null);
    assert.strictEqual(await tv.remotePut('tv', '../sync/state', {}), false, 'id fora do formato não vira caminho');
    assert.strictEqual(calls.length, n, 'nenhuma dessas chamou a rede');
    assert.ok(calls.every((c) => c.auth && /^users\/u[12]\/(tvs|tvcmd)(\/|\?)/.test(c.path)), 'tudo autenticado e dentro de users/{uid}');
  } finally { global.fetch = realFetch; }
});

// ---- Desktop: favoritos, filmes (filtros/ordenação), baixar para ver offline
const ML = require('../renderer/media-logic');

ok('favoritos: chaves c:/l: viram canais e aulas (id do Drive tem ":")', () => {
  assert.deepStrictEqual(ML.parseFavKey('c:123'), { type: 'c', courseId: '123' });
  assert.deepStrictEqual(ML.parseFavKey('l:123:45'), { type: 'l', courseId: '123', lessonId: '45' });
  assert.deepStrictEqual(ML.parseFavKey('l:gd:abc:xyz'), { type: 'l', courseId: 'gd:abc', lessonId: 'xyz' });
  assert.strictEqual(ML.parseFavKey('m:1:2'), null);
  assert.strictEqual(ML.parseFavKey('l:123'), null);
  assert.deepStrictEqual(ML.groupFavs({ 'c:1': 1, 'l:1:7': 1, 'l:1:8': 1, 'l:2:3': 1, 'x': 1 }), { channels: ['1'], lessons: { 1: ['7', '8'], 2: ['3'] } });
});

ok('filmes: ano, idioma e qualidade; filtros e ordenação como no celular', () => {
  assert.strictEqual(ML.cleanName('Matrix (1999) Dublado 1080p'), 'Matrix');
  const L = (id, title, extra = {}) => ({ id, title, duration: 100 + id, size: 10 * id, ...extra });
  const list = [L(1, 'Alfa 2001 Dublado 720p', { h: 720 }), L(2, 'Beta 2015 Legendado 4K'), L(3, 'Gama 2010 Dublado 1080p', { genres: ['Drama'] })];
  assert.deepStrictEqual(ML.lessonInfo(list[0]), { year: 2001, lang: 'dub', q: '720' });
  assert.deepStrictEqual(ML.lessonInfo(list[1]), { year: 2015, lang: 'leg', q: '4k' });
  const tm = (l) => ({ 1: { g: ['Ação'], r: 7 }, 2: { g: ['Drama'], r: 9 } })[l.id] || null;
  const ids = (a) => a.map((l) => l.id);
  assert.deepStrictEqual(ids(ML.filterFilms(list, { lang: 'dub' }, tm)), [1, 3]);
  assert.deepStrictEqual(ids(ML.filterFilms(list, { q: '4k' }, tm)), [2]);
  assert.deepStrictEqual(ids(ML.filterFilms(list, { year: '2010' }, tm)), [3]);
  assert.deepStrictEqual(ids(ML.filterFilms(list, { genre: 'Drama' }, tm)), [2, 3], 'gênero vem do TMDB e do post do canal');
  assert.deepStrictEqual(ids(ML.sortFilms(list, 'new', tm)), [3, 2, 1]);
  assert.deepStrictEqual(ids(ML.sortFilms(list, 'old', tm)), [1, 2, 3]);
  assert.deepStrictEqual(ids(ML.sortFilms(list, 'az', tm)), [1, 2, 3]);
  assert.deepStrictEqual(ids(ML.sortFilms(list, 'year', tm)), [2, 3, 1]);
  assert.deepStrictEqual(ids(ML.sortFilms(list, 'rate', tm)), [2, 1, 3]);
  assert.deepStrictEqual(ML.yearsOf(list), [2015, 2010, 2001]);
  assert.deepStrictEqual(ML.allGenres(list, tm), ['Ação', 'Drama']);
  assert.ok(ML.isFilmKind('movie') && ML.isFilmKind('video') && !ML.isFilmKind('series'));
});

ok('segurança: PDF não executa código (CVE-2024-4367) e o Android não copia a sessão no backup', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  for (const p of ['mobile/src/ui/comics.js', 'renderer/comics.js']) {
    const calls = read(p).match(/getDocument\([^)]*\)/g) || [];
    assert.ok(calls.length, p);
    for (const c of calls) assert.ok(/isEvalSupported: false/.test(c), p + ': ' + c);
  }
  assert.ok(/android:allowBackup="false"/.test(read('mobile/android/app/src/main/AndroidManifest.xml')));
});

ok('canal de vídeos: sinopses lidas só perto dos vídeos, e a lista aparece antes delas', async () => {
  const { postRanges } = require('../core/movies');
  assert.deepStrictEqual(postRanges([500, 5000, 5050]), [[400, 500], [4900, 5050]]);
  assert.deepStrictEqual(postRanges([3]), [[1, 3]]);
  assert.deepStrictEqual(postRanges([]), []);
  // canal com 9 mil mensagens e 3 vídeos: antes lia 8 mil mensagens (1 s de espera a cada 100)
  const vids = [500, 5000, 9000];
  const video = (id) => ({ id, date: 1, message: '', media: { document: { id, size: 1000, mimeType: 'video/mp4', attributes: [{ className: 'DocumentAttributeVideo', duration: 60 }, { className: 'DocumentAttributeFilename', fileName: id + '.mp4' }] } } });
  const store = { data: require('../core/storage').createDefaultData({ kinds: { 77: { kind: 'video' } } }), save() {}, getSecret() { return null; } };
  const tg = new TelegramService({ store, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'lec-')) });
  tg.dialogs = new Map([['77', { input: {} }]]);
  let read = 0, partialAt = -1;
  tg.client = {
    async *iterMessages(peer, o) {
      if (o.filter) { for (const id of vids) yield video(id); return; }
      assert.ok(o.limit <= 3000, 'acima de 3000 a biblioteca espera 1 s por página');
      for (let id = o.maxId - 1, n = 0; id > o.minId && n < o.limit; id--, n++) { read++; yield vids.includes(id) ? video(id) : { id, message: vids.includes(id + 1) ? MOVIE : 'conversa' }; }
    },
    async getMessages() { return []; },
  };
  const ls = await tg.getLessons('77', { onPartial: (l) => { if (partialAt < 0 && l.length === 3) partialAt = read; } });
  assert.strictEqual(partialAt, 0, 'a lista aparece antes de ler as sinopses');
  assert.ok(read <= 310, 'mensagens lidas: ' + read);
  assert.deepStrictEqual(ls.map((l) => l.title), ['Missão No Mar Vermelho', 'Missão No Mar Vermelho', 'Missão No Mar Vermelho']);
});

ok('celular: PDF só abre invertido em canal de livros, e o topo conta a barra de status uma vez', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  assert.ok(/invert: c\.format === 'pdf' && prefs\.theme === 'dark' && course\.reading === 'book'/.test(read('mobile/src/ui/comics.js')));
  assert.ok(/\.hh, \.sv-hero, \.m-detail-hero \{ margin-top: calc\(-1 \* var\(--safe-top\)\); \}/.test(read('mobile/src/ui/styles.css')));
});

ok('downloads: nome seguro para o Windows', () => {
  assert.strictEqual(ML.safeFileName('Aula 1: "Intro"/parte?'), 'Aula 1 Intro parte');
  assert.strictEqual(ML.safeFileName('CON'), 'video');
  assert.strictEqual(ML.safeFileName('...'), 'video');
  assert.ok(ML.safeFileName('x'.repeat(300)).length <= 90);
});

ok('downloads: baixa em pedaços, toca do disco com Range, retoma, remove e explica erro de disco', async () => {
  const { Downloads, diskError } = require('../src/downloads');
  const dir = path.join(tmp, 'dl'), idxFile = path.join(tmp, 'dl-index.json');
  const bytes = crypto.randomBytes(REQ * 3 + 1234);
  const lastChunk = Math.floor((bytes.length - 1) / REQ);
  const mkTg = (failAt = -1, code = 'EIO') => ({
    async getMediaInfo() { return { size: bytes.length, mime: 'video/mp4' }; },
    async *downloadChunks(cid, id, from = 0) {
      for (let i = from; i <= lastChunk; i++) {
        if (i === failAt) { const e = new Error('disco'); e.code = code; throw e; }
        yield { i, buf: bytes.subarray(i * REQ, (i + 1) * REQ), size: bytes.length, chunk: REQ };
      }
    },
  });
  const until2 = async (fn) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > 5000) throw new Error('tempo esgotado'); await new Promise((r) => setTimeout(r, 15)); } };
  const events = [];
  const tg = { cur: mkTg(2), getMediaInfo(...a) { return this.cur.getMediaInfo(...a); }, downloadChunks(...a) { return this.cur.downloadChunks(...a); } };
  const d = new Downloads({ tg, drive: null, dir, indexFile: idxFile, send: (ev) => events.push(ev) });
  d.add([{ cid: '99', id: 5, title: 'Aula: 1/2?', course: 'Curso', size: bytes.length }]);
  await until2(() => d.get('99', 5) && d.get('99', 5).st === 'err');
  assert.strictEqual(d.get('99', 5).err, 'DL_DISK');
  assert.strictEqual(diskError({ code: 'ENOSPC' }), 'DL_SPACE');
  assert.strictEqual(diskError({ code: 'EACCES' }), 'DL_PERM');
  const part = path.join(dir, d.get('99', 5).file + '.part');
  assert.ok(fs.existsSync(part), 'o que veio fica guardado');
  assert.ok(!/[:?/"]/.test(d.get('99', 5).file));
  // retoma do pedaço onde parou
  tg.cur = mkTg(-1);
  d.retry('99:5');
  await until2(() => d.get('99', 5).st === 'done');
  const e = d.get('99', 5), full = path.join(dir, e.file);
  assert.ok(fs.readFileSync(full).equals(bytes), 'arquivo idêntico ao original');
  assert.ok(!fs.existsSync(part));
  assert.ok(events.some((x) => x.type === 'dl-update' && x.entry && x.entry.st === 'done'));
  // o índice sobrevive a reiniciar o app
  const d2 = new Downloads({ tg, drive: null, dir, indexFile: idxFile, send() {} });
  assert.strictEqual(d2.get('99', 5).st, 'done');
  assert.strictEqual(d2.local('99', 5).size, bytes.length);
  // o servidor local toca o arquivo baixado sem ir ao Telegram
  const dead = { async getMediaInfo() { throw new Error('não deveria ir à rede'); }, async *streamRange() { throw new Error('não deveria ir à rede'); } };
  const srv2 = createMediaServer(dead, null, d2);
  const base2 = await srv2.start();
  try {
    const r1 = await get(`${base2}/v/99/5`, { Range: 'bytes=10-99' });
    assert.strictEqual(r1.status, 206);
    assert.ok(r1.body.equals(bytes.subarray(10, 100)));
    const r2 = await get(`${base2}/v/99/5`, { Range: `bytes=${REQ - 5}-${REQ + 5}` });
    assert.ok(r2.body.equals(bytes.subarray(REQ - 5, REQ + 6)));
    const r3 = await get(`${base2}/v/99/5`);
    assert.strictEqual(r3.status, 200); assert.ok(r3.body.equals(bytes));
    assert.strictEqual(r3.headers['content-type'], 'video/mp4');
  } finally { srv2.stop(); }
  // espaço em disco cheio: erro claro, sem arquivo pela metade registrado como pronto
  tg.cur = mkTg(1, 'ENOSPC');
  d.add([{ cid: '99', id: 6, title: 'Cheio', course: 'Curso', size: bytes.length }]);
  await until2(() => d.get('99', 6) && d.get('99', 6).st === 'err');
  assert.strictEqual(d.get('99', 6).err, 'DL_SPACE');
  // apagar: tira o arquivo e do índice
  await d.remove('99:5'); await d.remove('99:6');
  assert.ok(!fs.existsSync(full));
  assert.strictEqual(d.local('99', 5), null);
  assert.strictEqual(d.list().length, 0);
  const sp = await d.space();
  assert.ok(sp.used === 0 && sp.dir === dir);
});

// ---- Desktop 1.7.0: abas Vídeos e Leitura, leitor e abrir sem internet
const VL = require('../renderer/video-logic');
const SL = require('../renderer/series-logic');
const library = require('../src/library');
const { ReadingService } = require('../src/reading');

ok('vídeos: a palavra certa por tipo, e os textos existem nos três idiomas', () => {
  assert.deepStrictEqual(['course', 'movie', 'series', 'anime', 'video', 'sports', undefined].map(VL.unitOf), ['', 'mov', 'ep', 'ep', 'vid', 'vid', '']);
  for (const [lang, bad] of [['pt-BR', /\baulas?\b/i], ['es', /\bclases?\b/i], ['en', /\blessons?\b/i]]) {
    for (const [k, v] of Object.entries(STRINGS[lang])) if (/\.(ep|mov|vid)$|^(v|sv|rd|off)\./.test(k)) assert.ok(!bad.test(JSON.stringify(v)), `${lang} ${k}`);
  }
  assert.strictEqual(translate('pt-BR', 'card.lessons.ep', { n: 1 }), '1 episódio');
  assert.strictEqual(translate('pt-BR', 'card.lessons.mov', { n: 11000 }), '11000 filmes');
});

ok('filmes: versões do mesmo título num cartaz só, filtros, busca e escolha da versão', () => {
  const L = (id, title, x = {}) => ({ id, title, duration: 100, size: 10, ...x });
  const list = [L(1, 'Lua Nova (2010) Dublado 720p'), L(2, 'Lua Nova (2010) Legendado 1080p'), L(3, 'Lua Nova (1995) Dublado'), L(4, 'Vento Sul Dublado 1080p'), L(5, 'VENTO SUL (2003) Legendado 4K'), L(6, 'Ação & Reação (2020)')];
  const g = VL.groupTitles(list);
  assert.deepStrictEqual(g.map((e) => [e.name, e.year, e.vs.length]), [['Lua Nova', 2010, 2], ['Lua Nova', 1995, 1], ['VENTO SUL', 2003, 2], ['Ação & Reação', 2020, 1]], 'refilmagem fica separada; sem ano entra no único que existe');
  assert.strictEqual(VL.pickVersion(g[0]).id, 1, 'dublado primeiro');
  assert.strictEqual(VL.pickVersion(g[0], 'leg').id, 2);
  const prog = { 2: { pos: 30, dur: 100, updated: 5 }, 6: { done: true, updated: 9 } };
  assert.strictEqual(VL.titleProgress(g[0], prog).state, 'doing');
  const f = (o, x) => VL.filterTitles(g, o, { prog, ...x }).map((e) => e.name + e.year);
  assert.deepStrictEqual(f({ text: 'acao reac' }), ['Ação & Reação2020'], 'busca ignora acento');
  assert.deepStrictEqual(f({ cat: 'cont' }), ['Lua Nova2010']);
  assert.deepStrictEqual(f({ cat: 'done' }), ['Ação & Reação2020']);
  assert.deepStrictEqual(f({ lang: 'leg' }).sort(), ['Lua Nova2010', 'VENTO SUL2003']);
  assert.deepStrictEqual(f({ year: '2003', lang: 'dub' }), ['VENTO SUL2003'], 'versão sem ano herda o ano do título');
  assert.deepStrictEqual(f({ sort: 'new' })[0], 'Ação & Reação2020');
  // canal enorme: agrupa e filtra rápido, e cada vídeo aparece uma vez só
  const big = Array.from({ length: 11000 }, (_, i) => L(i + 1, `Título ${i % 4000} (${1980 + (i % 40)}) ${i % 2 ? 'Dublado' : 'Legendado'}`));
  const t0 = Date.now(), G = VL.groupTitles(big); VL.filterTitles(G, { lang: 'dub', text: 'titulo 12' }, {});
  assert.strictEqual(G.reduce((n, e) => n + e.vs.length, 0), 11000);
  assert.ok(Date.now() - t0 < 20000, 'lento: ' + (Date.now() - t0));
  assert.deepStrictEqual(VL.windowOf(11000, 5000), [4980, 5100]);
  assert.deepStrictEqual(VL.windowOf(11000, 10999), [10880, 11000]);
  assert.deepStrictEqual(VL.windowOf(50, 10), [0, 50]);
});

ok('série: temporadas em ordem e o episódio certo para continuar', () => {
  const E = (id, section, order = id) => ({ id, title: 'Ep ' + id, section, order });
  const s = VL.seasonsOf([E(5, 'Temporada 10'), E(3, 'Temporada 2'), E(9, 'OVAs'), E(2, 'Season 1', 2), E(1, 'Temporada 1', 1), E(7, '')]);
  assert.deepStrictEqual(s.map((x) => [x.num, x.name, x.items.map((l) => l.id).join()]), [[1, 'Season 1', '1,2'], [2, 'Temporada 2', '3'], [10, 'Temporada 10', '5'], [null, 'OVAs', '9'], [null, '', '7']]);
  const at = (p) => { const r = VL.resumeTarget(s, p); return [r.l.id, r.mode]; };
  assert.deepStrictEqual(at({}), [1, 'start']);
  assert.deepStrictEqual(at({ 1: { done: true, updated: 1 }, 2: { pos: 9, updated: 2 } }), [2, 'resume']);
  assert.deepStrictEqual(at({ 2: { done: true, updated: 5 }, 3: { done: true, updated: 4 } }), [5, 'next'], 'pula o que já foi visto');
  assert.deepStrictEqual(at({ 7: { done: true, updated: 5 } }), [1, 'next'], 'no fim, volta para o que ficou faltando');
  assert.deepStrictEqual(at(Object.fromEntries([1, 2, 3, 5, 9, 7].map((id) => [id, { done: true, updated: id }]))), [1, 'again']);
  assert.strictEqual(VL.resumeTarget([], {}), null);
  // sem internet só parte da temporada aparece: o número vem do título, não da posição
  const N = (title) => { const l = { title }; return VL.episodeNumber(l, [{}, {}, l]); };
  assert.deepStrictEqual(['Episódio 12', 'Serie S02E07 Dublado', 'Ep. 5 - Final', '08 - A volta', 'A volta', '1080p Final', 'Episodio 3: x'].map(N), [12, 7, 5, 8, 3, 3, 3]);
});

ok('leitura: agrupar por série dá o mesmo resultado no computador e no celular', async () => {
  const M = await import('../mobile/src/ui/series.js');
  const names = ['Dominó - Prodígios (2019) (Completa) (#05 ed).cbr', 'Batman #2.cbz', 'BATMAN #1.cbz', 'Batman nº 10.pdf', 'Saga_Vol. 2.cbz', 'Um Livro.epub', '[Scan] X (2001) 003.cbz', '', '#1.cbz'];
  for (const n of names) assert.deepStrictEqual(SL.parseSeries(n), M.parseSeries(n), n);
  const items = names.map((title) => ({ title }));
  assert.deepStrictEqual(SL.groupSeries(items), M.groupSeries(items));
  assert.strictEqual(SL.bookTitle('Um_Livro  Bom.epub'), 'Um Livro Bom');
});

const libFixture = () => {
  const store = { data: require('../core/storage').createDefaultData({ kinds: { 10: { kind: 'series' }, 20: { kind: 'movie' }, 40: { kind: 'book' } } }), save() {}, getSecret() { return null; } };
  const tg = new TelegramService({ store, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'lec-')) });
  const V = (cid, id, title, x = {}) => ({ id, courseId: cid, title, caption: title, fileName: title + '.mp4', duration: 100, size: 5, date: id, ...x });
  store.data.lessons['10'] = { items: [V('10', 1, 'Serie S01E01'), V('10', 2, 'Serie S01E02'), V('10', 3, 'Serie S02E01')], syncedAt: 1 };
  store.data.lessons['20'] = { items: [V('20', 7, 'Filme A'), V('20', 8, 'Filme B')], syncedAt: 1 };
  return { store, tg };
};

ok('sem internet: canais e vídeos baixados aparecem sem falar com o Telegram', () => {
  const { store, tg } = libFixture();
  const dl = [
    { key: '10:2', cid: '10', id: 2, kind: 'video', title: 'Ep', course: 'Minha Série', st: 'done', size: 5 },
    { key: '20:7', cid: '20', id: 7, kind: 'video', title: 'Filme A', course: 'Filmes', st: 'run', size: 5 },
    { key: '30:4', cid: '30', id: 4, kind: 'video', title: 'Aula 4', course: 'Curso Sem Cache', st: 'done', size: 9 },
    { key: '30:5', cid: '30', id: 5, kind: 'audio', title: 'Som', course: 'Curso Sem Cache', st: 'done', size: 9 },
    { key: 'gd:x:f', cid: 'gd:x', id: 'f', kind: 'video', title: 'D', course: 'Drive', st: 'done', size: 9 },
  ];
  const cs = library.offlineCourses(dl, store, tg);
  assert.deepStrictEqual(cs.map((c) => [c.id, c.title, c.kind, c.saved, c.index, c.hidden]), [['10', 'Minha Série', 'series', 1, true, false], ['30', 'Curso Sem Cache', 'course', 1, true, false]], 'só o que terminou de baixar; Drive tem lista própria');
  const ep = library.offlineLessons(dl, store, tg, '10');
  assert.strictEqual(ep.length, 1); assert.strictEqual(ep[0].id, 2); assert.strictEqual(ep[0].section, 'Temporada 1', 'mantém a temporada');
  assert.deepStrictEqual(library.offlineLessons(dl, store, tg, '30').map((l) => [l.id, l.title]), [[4, 'Aula 4']], 'sem lista em cache usa o que o download guardou');
  store.data.hidden['30'] = { on: true, at: 1 };
  assert.strictEqual(library.offlineCourses(dl, store, tg).length, 1, 'canal escondido continua escondido');
});

ok('continuar assistindo e lendo: ordem, próximo episódio e o que foi dispensado', () => {
  const { store, tg } = libFixture();
  store.data.progress = { 10: { 1: { done: true, updated: 50 } }, 20: { 7: { pos: 10, dur: 100, updated: 90 }, 8: { done: true, updated: 95 } }, 99: { 1: { pos: 1, updated: 99 } } };
  const c = library.continueList(store, tg);
  assert.deepStrictEqual(c.map((x) => [x.courseId, x.lessonId, x.kind, x.pos]), [['20', 7, 'movie', 10], ['10', 2, 'series', 0]], 'filme visto não volta; série vai para o próximo; canal sem lista fica fora');
  store.data.dismissed = { 10: 60 };
  assert.deepStrictEqual(library.continueList(store, tg).map((x) => x.courseId), ['20']);
  store.data.comics = { 40: { 1: { page: 3, t: 'Livro', pos: 0.4, at: 5 }, 2: { page: 1, at: 9 } }, 50: { 8: { page: 0, t: 'HQ', at: 7 } } };
  assert.deepStrictEqual(library.recentReads(store).map((r) => [r.courseId, r.id, r.title, r.page, r.format]), [['50', '8', 'HQ', 0, undefined], ['40', '1', 'Livro', 3, 'epub']]);
  store.data.favorites = { 'm:gd:x:7': { on: true, t: 'Drive', at: 1 }, 'm:40:1': { on: true, t: 'Livro', at: 2 }, 'm:40:2': { on: false, t: 'Não', at: 3 }, 'c:40': { on: true, at: 4 } };
  assert.deepStrictEqual(library.favoriteReads(store).map((r) => [r.courseId, r.id]), [['40', '1'], ['gd:x', '7']]);
});

ok('leitura no computador: CBZ grande abre por trechos, o resto fica guardado e reabre sem internet', async () => {
  const JSZip = require('jszip');
  const zip = new JSZip();
  const pages = ['10.jpg', '2.jpg', '1.jpg'].map((n) => [n, crypto.randomBytes(900 * 1024)]);
  zip.file('leia.txt', 'x'); for (const [n, b] of pages) zip.file(n, b);
  const big = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const small = await new JSZip().file('a.png', Buffer.from('PNG!')).generateAsync({ type: 'nodebuffer' });
  const calls = { range: 0, bytes: 0, full: 0 };
  const files = { 1: big, 2: small, 3: small };
  const tg = {
    loggedIn: true,
    async getComicRange(c, id, off, len) { calls.range++; calls.bytes += len; return new Uint8Array(files[id].subarray(off, off + len)); },
    async getComicFile(c, id, fmt, pct) { assert.strictEqual(fmt, 'raw'); calls.full++; if (pct) pct(1, 2); await new Promise((r) => setTimeout(r, 5)); return files[id]; },
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lec-read-'));
  const events = [];
  const mk = (o) => new ReadingService({ tg, drive: null, dir, send: (e) => events.push(e), ...o });
  let R = mk();
  const item = (id, format = 'cbz') => ({ id, title: 'Edição ' + id, fileName: id + '.cbz', format, size: files[id].length, date: id });
  const a = await R.open('77', item(1), 'Canal');
  assert.deepStrictEqual([a.mode, a.names], ['pages', ['1.jpg', '2.jpg', '10.jpg']]);
  const p = await R.page('77', 1, 2);
  assert.ok(Buffer.from(p.bytes).equals(pages[0][1]), 'página certa, na ordem natural');
  assert.ok(calls.full === 0 && calls.bytes < big.length, 'não baixou o arquivo inteiro');
  // pequeno: baixa uma vez só, mesmo pedido duas vezes ao mesmo tempo (leitor e capa)
  const [x, y] = await Promise.all([R.open('77', item(2, 'cbr'), 'Canal'), R.coverSource('77', item(2, 'cbr'), 'Canal')]);
  assert.strictEqual(calls.full, 1); assert.strictEqual(x.format, 'cbz', '.cbr que é ZIP abre como CBZ'); assert.ok(y.bytes.equals(small));
  assert.ok(events.some((e) => e.type === 'comic-progress' && e.pct === 50));
  // outra abertura do app, sem internet
  tg.loggedIn = false; R = mk();
  assert.ok((await R.open('77', item(2, 'cbr'), 'Canal')).bytes.equals(small));
  await assert.rejects(R.open('77', item(3), 'Canal'), /OFFLINE/);
  assert.deepStrictEqual(R.offlineItems('77').map((i) => [i.id, i.format]), [[2, 'cbr']]);
  assert.deepStrictEqual(R.offlineCourses({ data: { kinds: { 77: { kind: 'book' } } } }).map((c) => [c.id, c.title, c.kind, c.reading]), [['77', 'Canal', 'comic', 'book']]);
  // capas: só JPEG pequeno; limpar apaga tudo
  await assert.rejects(R.setCover('77', 2, Buffer.from('<svg>')), /BAD_COVER/);
  await R.setCover('77', 2, Buffer.from([0xff, 0xd8, 1, 2]));
  assert.match(await R.cover('77', 2), /^data:image\/jpeg;base64,/);
  assert.strictEqual(await R.cover('77', 3), null);
  assert.strictEqual((await R.clear()).used, 0);
  assert.strictEqual(await R.cover('77', 2), null);
  // limite: as mais antigas saem primeiro
  tg.loggedIn = true; R = mk({ limit: small.length * 2 });
  await R.open('77', item(2), 'C'); await new Promise((r) => setTimeout(r, 5)); await R.open('77', item(3), 'C'); files[4] = small; await new Promise((r) => setTimeout(r, 5)); await R.open('77', item(4), 'C');
  assert.deepStrictEqual(R.offlineItems('77').map((i) => i.id), [4, 3]);
});

ok('sem internet: download do Telegram espera em vez de falhar, e a miniatura não trava a fila', async () => {
  const { Downloads } = require('../src/downloads');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lec-off-')), indexFile = path.join(dir, 'i.json');
  fs.writeFileSync(indexFile, JSON.stringify({ '5:1': { cid: '5', id: 1, title: 'A', st: 'paused', at: 1, size: 9, got: 0 } }));
  const d = new Downloads({ tg: {}, drive: {}, dir, indexFile, send() {} });
  d.resume(() => false);
  assert.strictEqual(d.get('5', 1).st, 'paused');
  const never = { loggedIn: false, getThumbPath: () => new Promise(() => {}), getAvatarPath: () => new Promise(() => {}) };
  const m = createMediaServer(never, null, null, null); const base = await m.start();
  try { const t0 = Date.now(); const r = await fetch(`${base}/t/5/1`); assert.strictEqual(r.status, 404); assert.ok(Date.now() - t0 < 19000, 'esperou o prazo de quem está conectado'); } finally { m.stop(); }
});

ok('bibliotecas no computador: mesma sugestão de tipo do celular, filtros, contagens e "Montar sua biblioteca"', async () => {
  const K = require('../renderer/kind-logic');
  const m = await import('../mobile/src/ui/suggest-kind.js');
  const rules = (f) => { const x = fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); return x.slice(x.indexOf('const RULES'), x.indexOf('];', x.indexOf('const RULES'))).replace(/^\s+/gm, '').replace(/\r/g, ''); };
  assert.strictEqual(rules('renderer/kind-logic.js'), rules('mobile/src/ui/suggest-kind.js'), 'regras iguais nos dois apps');
  for (const c of [{ title: 'Séries HD' }, { title: 'Formação X', hasIndex: true }, { title: 'g1 Notícias' }, { title: 'Filmes', hidden: true }, { title: 'Qualquer' }]) for (const cur of ['none', 'movie']) assert.strictEqual(K.suggestKind(c, cur), m.suggestKind(c, cur));
  assert.deepStrictEqual(K.KIND_GROUP, m.KIND_GROUP);
  const c = (id, x = {}) => ({ id, title: 'Canal ' + id, kind: null, index: false, count: null, hasIndex: false, library: false, hidden: false, ...x });
  const list = [c('1', { kind: 'course', index: true, hasIndex: true, count: 9 }), c('2', { kind: 'movie', library: true, index: true, count: 0 }), c('3', { kind: 'comic', reading: 'book' }), c('4', { kind: 'news' }), c('5', { title: 'Fotos da Praia' }), c('6', { hidden: true, kind: 'comic' }), c('7', { index: null })];
  assert.deepStrictEqual(list.map(K.selKind), ['course', 'movie', 'book', 'news', 'none', 'comic', 'none']);
  assert.deepStrictEqual(list.map(K.statusOf), ['shown', 'noVideos', 'shown', 'shown', 'none', 'hidden', 'checking']);
  assert.deepStrictEqual(K.kindFilters(list), [['all', 7], ['course', 1], ['movie', 1], ['book', 1], ['news', 1], ['none', 2], ['hidden', 1]]);
  assert.ok(K.kindFilters(list, 'jobs').some(([k, n]) => k === 'jobs' && n === 0), 'o filtro em uso não some');
  const ids = (o) => K.filterChannels(list, o).map((x) => x.id);
  assert.deepStrictEqual(ids({ filter: 'hidden' }), ['6']);
  assert.deepStrictEqual(ids({ filter: 'none' }), ['5', '7']);
  assert.deepStrictEqual(ids({ query: ' PRAIA' }), ['5']);
  assert.deepStrictEqual(ids({ filter: 'news', keep: new Set(['1']) }), ['1', '4']);
  assert.ok(!K.kindOptions(list[1]).includes('course') && K.kindOptions(list[0]).includes('course'));
  // escolher um tipo e reler o canal dá sempre o mesmo tipo
  for (const x of [list[0], list[4]]) for (const k of K.kindOptions(x)) assert.strictEqual(K.selKind(K.applyKind(x, k)), k, k);
  const p = K.planSetup(list, { 4: 'none' });
  assert.deepStrictEqual(p.sum, { video: 2, reading: 1, explore: 1, none: 2 });
  assert.deepStrictEqual(p.changes, [['4', 'none'], ['5', 'photos']], 'só grava o que muda, e nunca mexe nos ocultos');
});

ok('explorar no computador: lista guardada aparece na hora, atualiza sem apagar, e funciona sem internet', async () => {
  const X = require('../renderer/explore-logic');
  const chs = [{ id: 'a', title: 'A', kind: 'news' }, { id: 'b', title: 'B', kind: 'news' }];
  const it = (cid, id, date, x = {}) => ({ courseId: cid, id, date, title: 'n' + id, ...x });
  let disk = null; const pages = { a: [it('a', 2, 20), it('a', 1, 10)], b: [it('b', 1, 15)] };
  const page = async (id, off) => { if (pages[id] instanceof Error) throw pages[id]; return off ? { items: [it(id, 0, 1)], nextOffset: 0, done: true } : { items: pages[id], nextOffset: 1, done: false }; };
  const o = { chs, page, load: async () => disk, save: async (d) => { disk = JSON.parse(JSON.stringify(d)); } };
  let L = X.newList();
  await X.loadPaged(L, o);
  assert.deepStrictEqual(X.mergeFeed(L.items, ['a', 'b']).map(X.keyOf), ['a:2', 'b:1', 'a:1']);
  // outra abertura: mostra o guardado antes de buscar; recente demais não busca de novo
  let calls = 0; const seen = []; L = X.newList();
  await X.loadPaged(L, { ...o, page: async (...z) => { calls++; return page(...z); }, onChange: () => seen.push(L.items.length) });
  assert.deepStrictEqual([calls, seen[0]], [0, 3]);
  // atualizar: canal que falhou mantém o que tinha; o outro troca
  pages.a = new Error('rede'); pages.b = [it('b', 5, 50)];
  await X.loadPaged(L, { ...o, force: true });
  assert.deepStrictEqual(X.mergeFeed(L.items, ['a', 'b']).map(X.keyOf), ['b:5', 'a:2', 'a:1']);
  assert.strictEqual(L.error, '');
  pages.b = new Error('rede');
  await X.loadPaged(L, { ...o, force: true });
  assert.deepStrictEqual([L.error, L.items.length], ['rede', 3]);
  // mais antigas
  pages.a = []; pages.b = [];
  await X.loadPaged(L, { ...o, more: true });
  assert.ok(L.done.a && L.done.b && L.items.length === 5);
  // sem internet nada é pedido, e a lista guardada continua
  L = X.newList();
  await X.loadPaged(L, { ...o, offline: true, page: async () => assert.fail('pediu à rede') });
  assert.strictEqual(L.items.length, 5);
  // canal tirado do Explorar some da lista
  L = X.newList(); pages.b = [it('b', 5, 50)];
  await X.loadPaged(L, { ...o, chs: [chs[1]] });
  assert.ok(L.items.every((n) => n.courseId === 'b'));
  // o que passa do limite volta a ter "Ver mais"
  const pk = X.packList({ key: 'a', at: 1, cur: { a: 0 }, done: { a: true }, items: [it('a', 1, 1), it('a', 3, 3), it('a', 2, 2)] }, [chs[0]], 2);
  assert.deepStrictEqual([pk.items.map((n) => n.id), pk.cur.a, pk.done.a], [[3, 2], 2, false]);
  // álbum: uma notícia só; nas fotos aparecem todas
  const alb = [it('a', 1, 9, { group: 'g', title: 'T' }), it('a', 2, 9, { group: 'g', title: '' })];
  assert.deepStrictEqual(X.mergeFeed(alb, ['a']).map((n) => n.title), ['T']);
  assert.strictEqual(X.mergeFeed(alb, ['a'], false).length, 2);
});

ok('explorar no computador: novas, lidas, zoom das fotos e nome da imagem salva', () => {
  const X = require('../renderer/explore-logic'), { photoFileName } = require('../src/feeds');
  const n = { courseId: 'a', id: 1, date: 100 };
  assert.ok(!X.isNew(n, 0, new Set()), 'primeira visita: nada marcado');
  assert.ok(X.isNew(n, 50, new Set()) && !X.isNew(n, 100, new Set()) && !X.isNew(n, 50, new Set(['a:1'])));
  assert.deepStrictEqual([...X.parseRead('{quebrado')], []);
  let r = new Set(); for (let i = 0; i < X.READ_MAX + 5; i++) r = X.addRead(r, 'k' + i);
  assert.ok(r.size === X.READ_MAX && !r.has('k0') && r.has('k' + (X.READ_MAX + 4)));
  const box = { w: 1000, h: 600 }, img = { w: 800, h: 600 };
  const z = X.zoomAt(X.FIT, 2, 200, 100, box, img);
  assert.deepStrictEqual(z, { s: 2, x: -200, y: -100 }, 'o ponto sob o mouse fica parado');
  assert.deepStrictEqual(X.clampPan({ s: 2, x: 9999, y: -9999 }, box, img), { s: 2, x: 300, y: -300 }, 'não arrasta para fora');
  assert.deepStrictEqual(X.zoomAt(z, 0.1, 0, 0, box, img), X.FIT);
  assert.strictEqual(X.zoomAt(X.FIT, 99, 0, 0, box, img).s, X.ZOOM_MAX);
  const jpg = Buffer.from([0xff, 0xd8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.strictEqual(photoFileName('', png, 12), 'lectern-12.png');
  const name = photoFileName('../../a<b>:|?*\nresto', jpg, 1);
  assert.ok(/\.jpg$/.test(name) && !/[\\/:*?"<>|\n]/.test(name) && !name.includes('resto'), name);
  assert.strictEqual(X.imageExt(Buffer.from('<svg xmlns="x">')), '');
});

ok('explorar no computador: listas e fotos em disco, limite de espaço, limpeza e canais sem internet', async () => {
  const { FeedStore } = require('../src/feeds');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lec-feed-')), thumbs = path.join(dir, 't'); fs.mkdirSync(thumbs);
  let limit = 100; const F = new FeedStore({ dir: path.join(dir, 'f'), thumbs, limitMb: () => limit });
  assert.strictEqual(F.load('feed'), null);
  assert.throws(() => F.load('../data'), /BAD_LIST/);
  await assert.rejects(F.save('../data', { items: [] }), /BAD_LIST/);
  assert.strictEqual(await F.save('feed', { nada: 1 }), false);
  const channels = [{ id: '1', title: 'Jornal', kind: 'news' }, { id: '2', title: 'Oculto', kind: 'news' }, { id: '3', title: 'Virou filme', kind: 'news' }];
  await Promise.all([F.save('feed', { items: [{ id: 1 }], channels }), F.save('feed', { items: [{ id: 1 }], channels })]);
  const off = F.offlineCourses({ data: { kinds: { 1: { kind: 'news' }, 2: { kind: 'news' }, 3: { kind: 'movie' } }, hidden: { 2: { on: true } } } });
  assert.deepStrictEqual(off.map((c) => [c.id, c.title, c.kind, c.offline]), [['1', 'Jornal', 'news', true]]);
  // fotos: conta e corta só as do Explorar, das mais antigas para as mais novas
  const file = (n, mb, t) => { const p = path.join(thumbs, n); fs.writeFileSync(p, ''); fs.truncateSync(p, mb * 1048576); fs.utimesSync(p, t, t); };
  file('phM_velha', 60, 1000); file('phL_nova', 60, 2000); file('capa_de_video', 60, 500);
  assert.deepStrictEqual([(await F.space()).photoCount, (await F.space()).items], [2, 1]);
  await F.trim();
  assert.deepStrictEqual(fs.readdirSync(thumbs).sort(), ['capa_de_video', 'phL_nova']);
  limit = 7; assert.strictEqual(F.limitMb(), 300, 'limite estranho volta ao padrão');
  const s = await F.clear();
  assert.deepStrictEqual([s.photos, s.lists, fs.readdirSync(thumbs)], [0, 0, ['capa_de_video']]);
});

ok('dias seguidos de uso: conta assistir e ler, e hoje ainda sem uso não zera', () => {
  const s = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'lec-days-')), null);
  const now = new Date(2026, 2, 10, 9), at = (d) => new Date(2026, 2, d, 23, 30).getTime();
  assert.strictEqual(s.getStreak(now).n, 0);
  s.data.progress = { c: { 1: { updated: at(9) }, 2: { updated: at(7) } } }; s.data.comics = { c: { 1: { at: at(8) } } };
  assert.strictEqual(s.getStreak(now).n, 3);
  s.data.days = ['2026-03-10'];
  assert.strictEqual(s.getStreak(now).n, 4);
  assert.strictEqual(s.getStreak(new Date(2026, 2, 12, 9)).n, 0, 'pulou um dia');
  const f = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'lec-days-')), null);
  f.touchDay(); f.touchDay();
  assert.deepStrictEqual([f.data.days.length, f.getStreak().n], [1, 1]);
});

ok('aparelhos do Telegram: encerra só outra sessão que exista, nunca a deste computador', async () => {
  const tg = Object.create(TelegramService.prototype), ended = [];
  tg.listSessions = async () => [{ hash: '0', current: true }, { hash: '55', current: true }, { hash: '-77', current: false }, { hash: '0', current: false }];
  tg.endSession = async (h) => { ended.push(h); return true; };
  await assert.rejects(tg.endOtherSession('55'), /SESSION_CURRENT/);
  await assert.rejects(tg.endOtherSession('0'), /SESSION_CURRENT/);
  await assert.rejects(tg.endOtherSession('9'), /SESSION_GONE/);
  await tg.endOtherSession('-77');
  assert.deepStrictEqual(ended, ['-77']);
});

ok('página do desktop: todo script e estilo do index.html existe, e a página não aceita conexão externa', () => {
  const dir = path.join(__dirname, '..', 'renderer'), html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  for (const m of html.matchAll(/(?:src|href)="([^"#:]+\.(?:js|css))"/g)) assert.ok(fs.existsSync(path.join(dir, m[1])), m[1]);
  assert.match(html, /connect-src 'none'/);
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.strictEqual(scripts[scripts.length - 1], 'start.js', 'o app só começa com todas as telas carregadas');
  // PDF lento: o redesenho não pode cancelar o primeiro desenho (a página ficava em "Abrindo…" para sempre)
  assert.match(fs.readFileSync(path.join(dir, 'comics.js'), 'utf8'), /if \(R\.first\) repaintSoon\(\); else paintPdf/);
  // chave citada no código precisa existir nas traduções
  for (const f of ['app', 'videos', 'reading', 'comics', 'offline', 'library', 'account', 'explore', 'photo-view', 'dialog', 'tv', 'login-qr', 'update']) for (const m of fs.readFileSync(path.join(dir, f + '.js'), 'utf8').matchAll(/\btk?\('([\w-]+\.[\w.-]*\w)'\s*[,)]/g)) assert.ok(m[1] in STRINGS.en, f + ': ' + m[1]);
});

ok('segurança: freio de tentativas, endereço de TV só da rede local e chaves perigosas da conta', () => {
  const { attemptGuard, sameSecret } = require('../src/guard');
  let now = 0;
  const g = attemptGuard({ max: 3, windowMs: 1000, blockMs: 5000, now: () => now });
  g.fail('a'); g.fail('a');
  assert.ok(!g.blocked('a'));
  g.fail('a');
  assert.ok(g.blocked('a') && !g.blocked('b'), 'só quem errou fica de fora');
  now = 6000;
  assert.ok(!g.blocked('a'), 'o bloqueio acaba');
  assert.ok(sameSecret('abc', 'abc') && !sameSecret('abc', 'abd') && !sameSecret('abc', 'abcd') && !sameSecret(undefined, 'x'));
  const { lanDevice } = require('../src/cast');
  assert.ok(lanDevice('http://192.168.0.20:8080/desc.xml', '192.168.0.5'));
  assert.ok(!lanDevice('http://example.com/desc.xml', '192.168.0.5'), 'site de fora');
  assert.ok(!lanDevice('http://127.0.0.1:9000/x', '192.168.0.5'), 'serviço deste computador');
  assert.ok(lanDevice('http://127.0.0.1:9000/x', '127.0.0.1'));
  const { mergeState } = require('../core/sync');
  const out = mergeState({}, JSON.parse('{"progress":{"__proto__":{"sujo":{"updated":9}},"c":{"1":{"updated":2}}},"notes":{"constructor":{"a":"b"}}}'), 5, 1);
  assert.strictEqual(({}).sujo, undefined);
  assert.deepStrictEqual(out.progress, { c: { 1: { updated: 2 } } });
  assert.deepStrictEqual(out.notes, {});
});

// ---- controle da TV com o Lectern, QR code, atalhos e atualização por dentro do app
const remoteDocs = () => {
  const docs = {}, log = [];
  const sync = {
    signedIn: true,
    remoteList: async () => { log.push('list'); return Object.keys(docs).filter((k) => k.startsWith('tv/')).map((k) => ({ ...docs[k], id: k.slice(3) })); },
    remoteGet: async (k, id) => { log.push('get'); return docs[k + '/' + id] || null; },
    remotePut: async (k, id, d) => { log.push('put ' + k); docs[k + '/' + id] = JSON.parse(JSON.stringify(d)); return true; },
  };
  return { docs, log, sync };
};
const TV_A = 'A'.repeat(22);

ok('controle da TV: lista só as TVs ligadas da conta, sem aceitar dado estranho, e manda os comandos do núcleo', async () => {
  const { TvClient } = require('../src/tv-client');
  const { docs, log, sync } = remoteDocs();
  let now = 1.8e12; const evs = [];
  const c = new TvClient({ sync, now: () => now, send: (e) => evs.push(e) });
  try {
    docs['tv/' + TV_A] = { name: '<img src=x onerror=1>', beat: 1, at: now, state: { st: 'playing', c: '1', l: '2', title: 'Aula', pos: 'texto', dur: 600, extra: { a: 1 } }, ack: 4 };
    docs['tv/' + 'B'.repeat(22)] = { name: 'Desligada', beat: 1, at: now, off: true, state: { st: 'idle' } };
    docs['tv/' + 'C'.repeat(22)] = { name: 'Atendida por um PC', beat: 1, at: now, via: 'x', state: { st: 'idle' } };
    docs['tv/../../outro'] = { name: 'id estranho', beat: 1, at: now, state: { st: 'idle' } };
    await c.open();
    const list = c.view().tvs;
    assert.deepStrictEqual(list.map((x) => x.id), [TV_A], 'nem desligada, nem a de um computador, nem id inválido');
    assert.strictEqual(typeof list[0].state.pos, 'number', 'posição inválida vira número');
    assert.ok(!('extra' in list[0].state));
    assert.ok(docs['wake/'], 'avisa a TV que há alguém olhando');
    await c.command(TV_A, 'seek', { by: 10 }); await c.command(TV_A, 'pause');
    const cmds = docs['cmd/' + TV_A].cmds;
    assert.deepStrictEqual(cmds.map((x) => x.t), ['seek', 'pause'], 'toques seguidos vão todos, na ordem');
    assert.ok(cmds[0].n > 4 && cmds[1].n > cmds[0].n);
    await assert.rejects(() => c.command(TV_A, 'apagar'), /BAD_COMMAND/);
    await assert.rejects(() => c.command('Z'.repeat(22), 'pause'), /TV_GONE/);
    // cota e rede viram aviso; a lista continua
    sync.remoteList = async () => { throw new Error('QUOTA'); };
    await c.open(); assert.deepStrictEqual([evs[evs.length - 1].err, evs[evs.length - 1].tvs.length], ['QUOTA', 1]);
    c.close();
    const n = log.length; await new Promise((r) => setTimeout(r, 60));
    assert.strictEqual(log.length, n, 'fechado: não lê mais nada');
    // sem conta: nenhuma leitura
    sync.signedIn = false; await c.open();
    assert.deepStrictEqual([c.view().signedIn, c.view().tvs.length, log.length], [false, 0, n]);
  } finally { c.reset(); }
});

ok('controle da TV: tocar é reenviado uma vez, avisa quando a TV não tem o canal ou não responde', async () => {
  const { TvClient } = require('../src/tv-client');
  const { docs, sync } = remoteDocs();
  let now = 1.8e12, beat = 1;
  const c = new TvClient({ sync, now: () => now });
  const pub = (state, ack) => { docs['tv/' + TV_A] = { name: 'TV', beat: ++beat, at: now, state, ack }; };
  const step = async (ms) => { now += ms; await c._look(); };
  const sent = () => docs['cmd/' + TV_A].cmds;
  try {
    pub({ st: 'idle' }, 0); await c.open();
    await c.command(TV_A, 'play', { c: '1', l: '2', pos: 30 }); await c.watch(TV_A);
    assert.strictEqual(c.view().pending, TV_A);
    pub({ st: 'idle' }, sent()[0].n); await step(1500); await step(4000);
    assert.strictEqual(sent().filter((x) => x.t === 'play').length, 2, 'a TV leu e não tocou: manda de novo');
    pub({ st: 'playing', c: '1', l: '2', title: 'T', pos: 30, dur: 100 }, sent()[1].n); await step(1500);
    assert.deepStrictEqual([c.view().pending, c.view().problem, c.view().tvs[0].state.st], ['', null, 'playing']);
    // outro canal, que a TV não tem: para depois da segunda vez
    pub({ st: 'idle' }, sent()[1].n); await step(1500);
    await c.command(TV_A, 'play', { c: '9', l: '9' });
    for (let i = 0; i < 6; i++) { pub({ st: 'idle' }, sent()[sent().length - 1].n); await step(4000); }
    assert.deepStrictEqual(c.view().problem, { id: TV_A, code: 'NO_CHANNEL' });
    // TV que parou de responder
    await c.command(TV_A, 'play', { c: '1', l: '3' });
    for (let i = 0; i < 12; i++) await step(5000);
    assert.strictEqual(c.view().problem.code, 'NO_ANSWER');
    for (let i = 0; i < 40; i++) await step(30000);
    assert.strictEqual(c.view().tvs[0].gone, true, 'continua na tela, como desligada');
  } finally { c.reset(); }
});

ok('controle da TV: posição na tela, toque na hora, vídeos que a TV não abre e vídeo anterior', () => {
  const L = require('../renderer/tv-logic'), core = require('../core/tv-remote');
  for (const s of [{ st: 'playing', pos: 10, dur: 60, rate: 2 }, { st: 'paused', pos: 10, dur: 60 }, { st: 'playing', pos: 55, dur: 60 }, { st: 'idle' }, { st: 'loading', pos: 3, dur: 60 }]) {
    const full = core.cleanState({ c: '1', l: '2', ...s });
    assert.strictEqual(L.estimatePos(full, 1000, 13000), core.estimatePos(full, 1000, 13000), 'igual ao núcleo: ' + s.st);
  }
  const tv = { beat: 5, seenAt: 0, state: { st: 'playing', pos: 10, dur: 100 } }, opt = { st: 'paused', pos: 12, beat: 5, until: 5000 };
  assert.deepStrictEqual(L.viewOf(tv, opt, false, 1000), { st: 'paused', live: true, keep: true, pos: 12, dur: 100, playing: false });
  assert.strictEqual(L.viewOf({ ...tv, beat: 6 }, opt, false, 1000).st, 'playing', 'a TV respondeu: vale o que ela diz');
  assert.strictEqual(L.viewOf(tv, opt, false, 6000).st, 'playing', 'sem resposta: volta ao último estado');
  assert.strictEqual(L.viewOf({ ...tv, gone: true }, null, false, 0).live, false);
  assert.deepStrictEqual([{ source: 'drive' }, { source: 'pc' }, { id: 1 }, null].map(L.whyNot), ['drive', 'pc', '', 'none']);
  const ls = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepStrictEqual([L.before(ls, '3').id, L.before(ls, 1), L.before(ls, 9), L.before([], 1)], [2, null, null, null]);
});

ok('entrar por QR: mesmo código do celular, renova sozinho, para ao sair e nunca guarda nem registra o token', async () => {
  const Qr = require('../renderer/qr');
  const phone = await import('../mobile/src/ui/qr.js');
  for (const x of ['tg://login?token=' + 'aZ09-_'.repeat(8), 'x', 'á'.repeat(40)]) assert.deepStrictEqual(Qr.qrEncode(x), phone.qrEncode(x));
  assert.match(Qr.loginQr('abc-_9'.repeat(8)), /^<svg /);
  for (const bad of ['', null, 'a<b', 'a"b', 'a&b']) assert.strictEqual(Qr.loginQr(bad), '');

  const kept = [], events = [], printed = [];
  const store = { data: { settings: {} }, getSecret: (k) => ({ apiId: '1', apiHash: 'h' })[k] || null, setSecret: (k, v) => kept.push([k, v]), delSecret() {}, save() {} };
  const s = new TelegramService({ store, dataDir: path.join(tmp, 'qr') });
  s.on('event', (e) => events.push(e));
  let n = 0, handler = null, state = 'wait'; const EXPIRES = () => Math.floor(Date.now() / 1000) + 30;
  const client = {
    connected: true, setLogLevel() {}, connect: async () => {}, addEventHandler: (f) => { handler = f; }, removeEventHandler: () => { handler = null; },
    session: { save: () => 'SESSAO' },
    invoke: async () => { if (state === 'ok') return { className: 'auth.LoginTokenSuccess' }; if (state === 'pw') throw Object.assign(new Error('x'), { errorMessage: 'SESSION_PASSWORD_NEEDED' }); if (state === 'net') throw new Error('Not connected'); n++; return { className: 'auth.LoginToken', token: Buffer.from('SEGREDO' + n), expires: EXPIRES() }; },
    signInWithPassword: async (_c, o) => { const p = await o.password('dica'); if (p !== 'certa') { await o.onError(Object.assign(new Error('x'), { errorMessage: 'PASSWORD_HASH_INVALID' })); await o.password('dica'); } },
  };
  s.client = client;
  const until = async (fn) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > 3000) throw new Error('tempo esgotado'); await new Promise((r) => setTimeout(r, 5)); } };
  const qrs = () => events.filter((e) => e.type === 'login-qr');
  const real = {}; for (const k of ['log', 'warn', 'error', 'info']) { real[k] = console[k]; console[k] = (...a) => { printed.push(a.join(' ')); real[k](...a); }; }
  try {
    // com a tela do telefone ainda ligando, o QR espera a vez; quem desiste antes não gera código
    let open; s._phoneReady = new Promise((r) => { open = r; });
    const early = s.qrLogin(); s.qrLoginStop(); open();
    assert.strictEqual(await early, false); assert.strictEqual(n, 0, 'desistiu antes: nenhum código');
    s._phoneReady = null;
    const run1 = s.qrLogin(); await until(() => qrs().length === 1);
    assert.ok(qrs()[0].ttl >= 5000 && qrs()[0].ttl <= 30000);
    handler({ className: 'UpdateLoginToken' }); await until(() => qrs().length === 2); // o Telegram avisa: pede outro código
    assert.notStrictEqual(qrs()[0].token, qrs()[1].token, 'código novo');
    s.qrLoginStop(); assert.strictEqual(await run1, false);
    const before = n; await new Promise((r) => setTimeout(r, 40));
    assert.deepStrictEqual([n, handler, kept.length], [before, null, 0], 'parou de verdade');
    // sem internet: erro para a tela
    state = 'net'; assert.strictEqual(await s.qrLogin(), false);
    assert.deepStrictEqual([events[events.length - 1].type, events[events.length - 1].message], ['login-qr-error', 'Not connected']);
    // conta com senha: pede, aceita corrigir e entra
    state = 'pw'; const run2 = s.qrLogin();
    const asks = () => events.filter((e) => e.type === 'login-ask' && e.kind === 'password').length, base = asks();
    await until(() => asks() > base); s._pendingAsk.get('password')('errada');
    await until(() => asks() > base + 1); assert.ok(events.some((e) => e.type === 'login-error' && /PASSWORD_HASH_INVALID/.test(e.message)));
    s._pendingAsk.get('password')('certa'); assert.strictEqual(await run2, true);
    assert.strictEqual(events[events.length - 1].type, 'login-done');
    assert.deepStrictEqual(kept, [['session', 'SESSAO']], 'só a sessão é guardada');
  } finally { for (const k of Object.keys(real)) console[k] = real[k]; }
  const secret = qrs().map((e) => e.token);
  assert.ok(!printed.some((l) => secret.some((x) => l.includes(x))), 'o código não vai para o registro');
  // a tela: nada de guardar, registrar ou mandar o código para fora
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'login-qr.js'), 'utf8');
  assert.doesNotMatch(src, /localStorage|sessionStorage|console\.|api\.(sync|setSettings|tvSend)/);
});

ok('atalhos: a lista do painel é a mesma que o código usa, sem tecla repetida nem ação sem dono', () => {
  const K = require('../renderer/keys-logic');
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'renderer', f), 'utf8');
  const press = (key, o = {}) => ({ key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...o });
  for (const [ctx, rows] of Object.entries(K.KEYS)) {
    const seen = new Set();
    for (const r of rows) {
      for (const lang of Object.keys(STRINGS)) { assert.ok(STRINGS[lang][r.label], lang + ' ' + r.label); if (r.mouse) assert.ok(STRINGS[lang][r.mouse]); assert.ok(STRINGS[lang]['k.in.' + ctx]); }
      for (const [k, act] of Object.entries({ ...r.keys, ...r.also })) {
        const id = (r.ctrl ? 'ctrl+' : '') + k; assert.ok(!seen.has(id), ctx + ': tecla repetida ' + id); seen.add(id);
        assert.strictEqual(K.actionOf(ctx, press(k, { ctrlKey: !!r.ctrl })), act);
        assert.strictEqual(K.actionOf(ctx, press(k.toUpperCase(), { ctrlKey: !!r.ctrl })), act, 'maiúscula também');
        assert.strictEqual(K.actionOf(ctx, press(k, { altKey: true })), '');
      }
    }
  }
  assert.strictEqual(K.actionOf('player', press('f', { ctrlKey: true })), '', 'Ctrl + F não é do player');
  assert.strictEqual(K.actionOf('pages', press('+', { ctrlKey: true })), 'in');
  assert.strictEqual(K.actionOf('pages', press(' ', { shiftKey: true })), 'back');
  // cada ação aparece no arquivo que trata a tela
  const owner = { player: 'app.js', cast: 'app.js', tv: 'tv.js', pages: 'comics.js', text: 'comics.js', photo: 'photo-view.js', app: 'dialog.js' };
  const skip = { app: ['open', 'close'] }; // Enter e Esc: botões e janelas do próprio navegador
  for (const [ctx, file] of Object.entries(owner)) {
    const src = read(file);
    assert.ok(src.includes('KeysLogic.actionOf('), file);
    for (const r of K.KEYS[ctx]) for (const act of Object.values(r.keys || {})) if (!(skip[ctx] || []).includes(act)) assert.ok(new RegExp("['\\s{,(]" + act + "\\b").test(src), `${ctx}: ${act} em ${file}`);
  }
  const rows = K.rowsOf('player', (k) => STRINGS['pt-BR'][k]);
  assert.deepStrictEqual(rows[0], { id: 'k.toggle', label: 'Tocar ou pausar', groups: [['Espaço']] });
  assert.ok(read('index.html').includes('data-keys'));
});

ok('atualização: baixa o arquivo certo, recusa adulterado, sem código, endereço estranho e versão antiga', async () => {
  const { Updater, allowedHop, installerUrl } = require('../src/updater');
  const REL = 'https://github.com/wanderalvess/Lectern-fork/releases/download/desktop-v9.1.0/', EXE = REL + 'Lectern-Setup-9.1.0.exe';
  for (const u of [EXE, 'https://release-assets.githubusercontent.com/a?x=1', 'https://objects.githubusercontent.com/a']) assert.ok(allowedHop(u), u);
  for (const u of ['http://github.com/wanderalvess/Lectern-fork/releases/download/x/a.exe', 'https://github.com/outro/Lectern-fork/releases/download/x/a.exe', 'https://github.com/wanderalvess/Lectern-fork/releases/download/../../../../outro/x.exe', 'https://github.com.evil.test/wanderalvess/Lectern-fork/releases/download/a.exe', 'https://a@release-assets.githubusercontent.com/x', 'https://release-assets.githubusercontent.com:8443/x', 'https://raw.githubusercontent.com/x', 'file:///C:/x.exe', '']) assert.ok(!allowedHop(u), u);
  assert.strictEqual(installerUrl({ version: '9.1.0' }), EXE);
  for (const exe of ['https://evil.test/Lectern-Setup-9.1.0.exe', REL + '../x.exe', REL + 'a.bat', REL.replace('9.1.0', '1.0.0') + 'Lectern-Setup-1.0.0.exe']) assert.strictEqual(installerUrl({ version: '9.1.0', exe }), '', exe);

  // servidor local no lugar do GitHub; o "instalador" é um arquivo de texto
  const body = Buffer.concat([Buffer.from('arquivo inofensivo de teste\n'), crypto.randomBytes(300 * 1024)]), sha = crypto.createHash('sha256').update(body).digest('hex');
  let mode = 'ok'; const asked = [];
  const srv = http.createServer((q, r) => {
    if (q.url === '/hop') { r.writeHead(302, { Location: mode === 'evil' ? 'https://evil.test/x.exe' : 'https://release-assets.githubusercontent.com/file' }); return r.end(); }
    if (mode === '404') { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Length': mode === 'huge' ? 9e9 : body.length });
    if (mode === 'slow') { r.write(body.subarray(0, 1000)); return; } // não termina: é a pessoa que cancela
    if (mode === 'cut') { r.write(body.subarray(0, 1000)); return setTimeout(() => r.destroy(), 20); }
    if (mode === 'huge') { r.write('x'); return; }
    r.end(mode === 'bad' ? Buffer.concat([body.subarray(0, body.length - 1), Buffer.from([body[body.length - 1] ^ 1])]) : body);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const dir = path.join(tmp, 'updates'), files = () => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
  const opened = [], evs = []; let quits = 0, busy = false;
  const mk = (o = {}) => new Updater({ dir, current: '1.7.0', enabled: true, spare: 0, stall: 2000, busy: () => busy, quit: () => { quits++; }, open: async (f) => { opened.push(f); return ''; }, send: (e) => evs.push(e), fetch: (u, x) => { asked.push(u); return REAL_FETCH(base + (u.startsWith('https://github.com/') ? '/hop' : '/file'), x); }, ...o });
  const info = { version: '9.1.0', sha256: sha.toUpperCase(), url: 'x' };
  const tryIt = async (m, d = info, o) => { mode = m; const u = mk(o); const c = await u.check(d); const s = await u.download(); return { c, s, u }; };
  try {
    // o que nem começa
    assert.strictEqual(await mk().check({ version: '1.7.0', sha256: sha }), null, 'mesma versão');
    assert.strictEqual(await mk().check({ version: '1.6.9', sha256: sha }), null, 'nunca volta para uma versão antiga');
    assert.strictEqual(await mk().check({ version: '9.1.0/../x', sha256: sha }), null);
    for (const x of [undefined, '', 'abc', sha + '0']) { const r = await tryIt('ok', { version: '9.1.0', sha256: x }); assert.deepStrictEqual([r.c.can, r.s.err], [false, 'UPD_HASH_MISSING']); }
    { const r = await tryIt('ok', { ...info, exe: 'https://evil.test/Lectern-Setup-9.1.0.exe' }); assert.deepStrictEqual([r.c.can, r.s.err], [false, 'UPD_ADDRESS']); }
    assert.strictEqual(asked.length, 0, 'nada disso chegou à rede');
    assert.strictEqual((await tryIt('ok', info, { enabled: false })).c.can, false);
    // o que falha no caminho apaga tudo e não abre nada
    for (const [m, code] of [['evil', 'UPD_ADDRESS'], ['bad', 'UPD_HASH_BAD'], ['404', 'UPD_NET'], ['cut', 'UPD_NET'], ['huge', 'UPD_SIZE']]) {
      const r = await tryIt(m); assert.deepStrictEqual([r.s.st, r.s.err, files()], ['err', code, []], m);
      await assert.rejects(() => r.u.install(true), /UPD_NONE/);
    }
    assert.ok(!asked.some((u) => u.includes('evil')), 'o endereço estranho nem é pedido');
    { const r = await tryIt('ok', info, { spare: 1e18 }); assert.deepStrictEqual([r.s.err, files()], ['UPD_SPACE', []]); }
    // cancelar no meio
    { mode = 'slow'; const u = mk(); await u.check(info); const p = u.download(); const t0 = Date.now(); while (!files().length && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 5)); assert.ok(u.running); u.cancel(); const s = await p; assert.deepStrictEqual([s.st, s.err, files(), u.running], ['idle', '', [], false]); }
    // certo: fica pronto, mas só abre com o clique
    const { c, s, u } = await tryIt('ok');
    assert.deepStrictEqual([c, s.st, s.got, files()], [{ name: '9.1.0', can: true }, 'ready', body.length, ['Lectern-Setup-9.1.0.exe']]);
    assert.ok(evs.some((e) => e.type === 'update' && e.st === 'run'));
    assert.deepStrictEqual([opened.length, quits], [0, 0], 'nada é executado sozinho');
    busy = true; await assert.rejects(() => u.install(false), /UPD_BUSY/); assert.strictEqual(opened.length, 0); // downloads de vídeo em andamento: avisa antes
    // o Windows não abriu: o app não fecha
    const no = mk({ open: async () => 'erro' }); await no.check(info); assert.strictEqual(no.state().st, 'ready', 'já baixado: não baixa de novo');
    await assert.rejects(() => no.install(true), /UPD_OPEN/); assert.strictEqual(quits, 0);
    await u.install(true);
    assert.deepStrictEqual([opened, quits], [[path.join(dir, 'Lectern-Setup-9.1.0.exe')], 1]);
    // trocado no disco depois de conferido
    fs.appendFileSync(path.join(dir, 'Lectern-Setup-9.1.0.exe'), 'x');
    await assert.rejects(() => u.install(true), /UPD_HASH_BAD/); assert.deepStrictEqual([files(), quits], [[], 1]);
    // ao abrir de novo já atualizado, o instalador usado e os restos somem
    fs.writeFileSync(path.join(dir, 'Lectern-Setup-9.1.0.exe'), 'x'); fs.writeFileSync(path.join(dir, 'Lectern-Setup-9.2.0.exe.part'), 'x');
    mk({ current: '9.1.0' }); assert.deepStrictEqual(files(), []);
  } finally { srv.closeAllConnections(); srv.close(); }
});

ok('celular: capas do TMDB chegam para filme e série, e só no formato esperado', async () => {
  const had = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  try {
    const M = await import('../mobile/src/ui/tmdb.js');
    const evil = '"><img src=x onerror=alert(1)>';
    const film = { id: 603, poster_path: '/abc123.jpg', overview: 'Sinopse', genre_ids: [1], vote_average: 8.21, release_date: '1999-03-31' };
    const api = { tmdb: async (p) => {
      if (p.startsWith('/genre/')) return { genres: [{ id: 1, name: 'Ação' }] };
      if (p.includes('/release_dates')) return { results: [{ iso_3166_1: 'BR', release_dates: [{ certification: '14' }] }] };
      if (p.startsWith('/search/tv')) return { results: [{ id: 9, name: 'Série', poster_path: evil, overview: '', genre_ids: [], vote_average: 7, first_air_date: evil }] };
      return { results: [film] };
    } };
    const l = { title: 'Matrix' };
    for (const year of ['1999', '']) { // com e sem ano no nome: o parâmetro não pode esconder a função que lê o ano
      await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('a capa não chegou')), 2000); M.enrich(api, [l], () => ({ year }), () => { clearTimeout(t); resolve(); }); });
      const v = M.tmdbInfo(l, year);
      assert.deepStrictEqual([v.id, v.p, v.y, v.c, v.r], [603, '/abc123.jpg', '1999', '14', 8.2]);
    }
    const tv = await M.loadTv(api, 'Série');
    assert.deepStrictEqual([tv.p, tv.y], ['', '']);
  } finally { if (had === undefined) delete globalThis.localStorage; else globalThis.localStorage = had; }
});

ok('celular: reassistir ou marcar à mão não perde o "Assistido"', async () => {
  const { progressPatch } = await import('../mobile/src/ui/progress.js');
  const keep = (cur, patch) => ({ ...cur, ...patch }); // como a gravação do app junta os campos
  assert.strictEqual(keep({ done: true }, progressPatch(26, 165)).done, true, 'reviu o começo');
  assert.ok(!keep({}, progressPatch(26, 165)).done);
  assert.strictEqual(keep({}, progressPatch(160, 165)).done, true, 'chegou ao fim');
  assert.strictEqual(keep({ done: false }, progressPatch(160, 165, false)).done, false, 'desmarcada à mão no fim');
  assert.ok(!progressPatch(0, 0).done);
});

ok('livros EPUB: <picture> e fórmulas são trocados antes da limpeza, nos dois apps', () => {
  for (const p of ['renderer/epub.js', 'mobile/src/ui/book.js']) {
    const s = fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
    const drop = s.search(/querySelectorAll\((EPUB_)?DROP\)/);
    for (const tag of ['picture', 'math', 'svg image']) { const at = s.indexOf("doc.querySelectorAll('" + tag + "')"); assert.ok(at > 0 && at < drop, p + ': ' + tag); }
    assert.ok(/svg: 'image\/svg\+xml'/.test(s), p);
  }
});
