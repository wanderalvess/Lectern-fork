// Dados de exemplo para ver e ajustar a interface no navegador (sem celular, sem Telegram).
// Armazenamento de downloads em memória (no celular é o plugin nativo `Downloads`).
if (typeof window !== 'undefined') {
  const files = new Map();
  window.__lecternDlBackend = {
    dir: async () => ({ path: '/mock' }),
    write: async ({ name, offset, data }) => { const b = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)); const cur = (files.get(name) || new Uint8Array(0)).slice(0, offset); const out = new Uint8Array(offset + b.length); out.set(cur); out.set(b, offset); files.set(name, out); return { size: out.length }; },
    read: async ({ name, offset, length }) => { const b = (files.get(name) || new Uint8Array(0)).subarray(offset, offset + length); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return { data: btoa(s), size: (files.get(name) || []).length }; },
    stat: async ({ name }) => ({ exists: files.has(name), size: files.has(name) ? files.get(name).length : 0 }),
    remove: async ({ name }) => { files.delete(name); },
    list: async () => ({ files: [...files].map(([name, b]) => ({ name, size: b.length })) }),
    space: async () => ({ free: 18.4 * 1024 ** 3, total: 64 * 1024 ** 3 }),
    keep: async () => {},
    url: (name) => URL.createObjectURL(new Blob([files.get(name) || new Uint8Array(0)], { type: 'video/mp4' })),
  };
}
// Uso: `npm run dev:ui` e abrir http://localhost:5173/dev/
const base = { index: true, hidden: false, library: false, hasIndex: false, isGroup: false };
const courses = [
  { ...base, id: '1', title: '#10 Formação Engenheiro de Agentes de IA - Asimov', count: 112, kind: 'course', hasIndex: true },
  { ...base, id: '2', title: '#10 MBA em Engenharia de Software com IA - Full Cycle', count: 321, kind: 'course', hasIndex: true },
  { ...base, id: '3', title: 'Chaotic Dublado Brasil', count: 67, kind: 'series', library: true },
  { ...base, id: '4', title: 'Animes AniCat', count: 240, kind: 'anime', library: true },
  { ...base, id: '5', title: 'MM HD', count: 10932, kind: 'movie', library: true },
  { ...base, id: '6', title: 'TrailersBR | Filmes e Séries', count: 54, kind: 'video', library: true },
  { ...base, id: '9', title: 'Quadrinhos Marvel PT', count: 0, kind: 'comic', index: false },
  { ...base, id: '20', title: 'g1 Notícias', count: 0, kind: 'news', index: false },
  { ...base, id: '21', title: 'Tecnoblog', count: 0, kind: 'news', index: false },
  { ...base, id: '7', title: 'Promos Tech - Cupons e ofertas', index: false, kind: null, count: 0 },
  { ...base, id: '8', title: 'Telegram Brasil', index: false, kind: null, count: 0 },
];
// `?login`: conta nova. O login de exemplo termina de verdade (qualquer número e código) e os canais
// chegam sem tipo, para ver o primeiro acesso inteiro; `setKind` passa a valer.
const FRESH = typeof location !== 'undefined' && location.search.includes('login');
const MEDIA = ['movie', 'series', 'anime', 'video', 'sports'];
if (FRESH) {
  for (const c of courses) { c.kind = c.hasIndex ? 'course' : null; c.library = false; if (!c.hasIndex) c.index = false; }
  courses.push(
    { ...base, id: '30', title: 'Receitas da Vó', index: false, kind: null, count: 0 },
    { ...base, id: '31', title: 'Vagas de TI Remoto', index: false, kind: null, count: 0 },
    { ...base, id: '32', title: 'Séries HD Dubladas', index: null, kind: null, count: 0 },
    { ...base, id: '33', title: 'Grupo da Família', index: false, kind: null, count: 0 },
    { ...base, id: '34', title: 'Avisos do Condomínio', index: false, kind: null, count: 0 },
  );
}
// `?explore`: um canal de fotos e um de áudios, para ver essas partes da aba Explorar.
if (typeof location !== 'undefined' && location.search.includes('explore')) {
  courses.push({ ...base, id: '40', title: 'Fotos de Viagem', index: false, kind: 'photos', count: 0 }, { ...base, id: '41', title: 'Podcast do Café', index: false, kind: 'audio', count: 0 });
}
// `?many`: biblioteca grande (300 canais de vídeo) para medir o desempenho das prateleiras, sobretudo no modo TV.
if (typeof location !== 'undefined' && location.search.includes('many')) {
  const kinds = ['series', 'movie', 'anime', 'video', 'course'];
  const names = ['Crônicas', 'Império', 'Galáxia', 'Detetives', 'Reino', 'Oceano', 'Aurora', 'Vento Norte', 'Cidade Baixa', 'Últimos Dias'];
  for (let i = 0; i < 300; i++) {
    const kind = kinds[i % kinds.length];
    courses.push({ ...base, id: String(1000 + i), title: `${names[i % names.length]} ${Math.floor(i / names.length) + 1} — ${kind}`, count: 12 + (i % 40), kind, library: kind !== 'course', hasIndex: kind === 'course' });
  }
}
function applyKind(id, kind) {
  const c = courses.find((x) => x.id === id);
  if (!c) return kind;
  delete c.reading;
  if (MEDIA.includes(kind)) Object.assign(c, { kind, library: true, index: true, count: c.count || 24 });
  else if (kind === 'course') Object.assign(c, { kind: 'course', library: false, index: true });
  else if (kind === 'book') Object.assign(c, { kind: 'comic', reading: 'book', library: false, index: false });
  else if (kind === 'none') Object.assign(c, { kind: null, library: false, index: false });
  else Object.assign(c, { kind, library: false, index: false });
  return kind;
}
let TMDB_KEY = '';
let emit = () => {};
// `?notg=2`: as 2 primeiras tentativas de falar com o Telegram falham (sessão salva). `?notg=ended`: sessão encerrada.
let NOTG = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('notg') : null;
if (NOTG && NOTG !== 'ended') NOTG = Number(NOTG);
let qrT = null, pair = null, tvs = [];
let logged = !FRESH;
const lessons = Array.from({ length: 12 }, (_, i) => ({
  id: 10 + i, courseId: '1', title: `${Math.floor(i / 4) + 1}.${(i % 4) + 1} - Aula de exemplo ${i + 1}`,
  duration: 600 + i * 70, size: 1e8, section: `Módulo ${Math.floor(i / 4) + 1}`, caption: '',
}));
// Controle remoto de exemplo: os "documentos" ficam no localStorage, que duas abas desta página dividem. Abra uma aba
// com `?tv=1` (a TV) e outra com `?tv=0` (o celular). `?noacc`: sem conta Lectern (o controle remoto fica desligado).
const NOACC = typeof location !== 'undefined' && location.search.includes('noacc');
const rKey = (kind, id) => `mock-remote/${kind}/${id}`;
const rGet = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const rSet = (k, v) => { localStorage.setItem(k, JSON.stringify(v)); return true; };
const sync = NOACC ? {} : { email: 'wanderson@exemplo.com', lastSync: Date.now() - 2 * 60 * 1000 };
const settings = { lang: 'pt', autoNext: true, wifiOnly: true, includeGroups: false, rate: 1 };
const noop = async () => true;

// Quadrinhos de exemplo gerados no navegador: um CBZ (imagens num ZIP) e um PDF mínimo.
async function fakeCbz(pages) {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  for (let i = 1; i <= pages; i++) {
    const c = document.createElement('canvas'); c.width = 800; c.height = 1200;
    const g = c.getContext('2d');
    const h = (i * 47) % 360;
    g.fillStyle = `hsl(${h} 55% 30%)`; g.fillRect(0, 0, 800, 1200);
    g.fillStyle = '#fff'; g.font = 'bold 220px sans-serif'; g.textAlign = 'center'; g.fillText(String(i), 400, 640);
    g.font = '40px sans-serif'; g.fillText('Página de exemplo', 400, 740);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    zip.file(`pagina-${String(i).padStart(3, '0')}.png`, await blob.arrayBuffer());
  }
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
}
// EPUB de exemplo: 3 capítulos com título, texto longo, imagem, link interno e sumário (nav).
async function fakeEpub() {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file('OEBPS/content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Livro de Exemplo</dc:title></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/c2.xhtml" media-type="application/xhtml+xml"/><item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/><item id="img" href="img/capa.png" media-type="image/png"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>');
  zip.file('OEBPS/nav.xhtml', '<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="c1.xhtml">Prólogo</a></li><li><a href="text/c2.xhtml">A Viagem</a></li><li><a href="c3.xhtml">Epílogo</a></li></ol></nav></body></html>');
  const para = (n) => Array.from({ length: n }, (_, i) => '<p>Este é o parágrafo ' + (i + 1) + ' do capítulo, escrito só para testar a rolagem e o tamanho da fonte do leitor de livros. Ele repete frases longas para ocupar várias linhas e mostrar como o texto quebra em telas largas e estreitas, em retrato e em paisagem.</p>').join('');
  zip.file('OEBPS/c1.xhtml', '<html><head><style>p{color:red}</style></head><body><h1>Prólogo</h1><img src="img/capa.png" alt=""/>' + para(14) + '<p><a href="text/c2.xhtml">Ir para o capítulo 2</a></p></body></html>');
  zip.file('OEBPS/text/c2.xhtml', '<html><body><h1>A Viagem</h1>' + para(30) + '</body></html>');
  zip.file('OEBPS/c3.xhtml', '<html><body><h1>Epílogo</h1>' + para(8) + '</body></html>');
  const c = document.createElement('canvas'); c.width = 600; c.height = 300;
  const g = c.getContext('2d'); g.fillStyle = '#2b6cb0'; g.fillRect(0, 0, 600, 300); g.fillStyle = '#fff'; g.font = 'bold 60px sans-serif'; g.fillText('Capa', 40, 170);
  zip.file('OEBPS/img/capa.png', await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer());
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
}
function fakePdf(pages) {
  const NL = String.fromCharCode(10);
  const objs = []; const kids = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  for (let i = 0; i < pages; i++) {
    const pg = 4 + i * 2, ct = 5 + i * 2; kids.push(`${pg} 0 R`);
    objs[pg] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600] /Contents ${ct} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
    const txt = `0.${(i * 2) % 10} 0.3 0.8 rg 50 150 300 300 re f BT /F1 90 Tf 140 300 Td (${i + 1}) Tj ET`;
    objs[ct] = ['<< /Length ' + txt.length + ' >>', 'stream', txt, 'endstream'].join(NL);
  }
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  let out = '%PDF-1.4' + NL; const off = [];
  for (let i = 1; i < objs.length; i++) { off[i] = out.length; out += [i + ' 0 obj', objs[i], 'endobj', ''].join(NL); }
  const x = out.length; out += ['xref', '0 ' + objs.length, '0000000000 65535 f ', ''].join(NL);
  for (let i = 1; i < objs.length; i++) out += String(off[i]).padStart(10, '0') + ' 00000 n ' + NL;
  out += ['trailer', '<< /Size ' + objs.length + ' /Root 1 0 R >>', 'startxref', String(x), '%%EOF'].join(NL);
  return new TextEncoder().encode(out);
}
// `?pc=<JSON em base64 do registro que o computador publica>`: fala com um PcShare de verdade (src/pc-share.js), pelo mesmo
// caminho do app: fonte da rede local + Service Worker. O navegador precisa aceitar pedidos a outra origem (janela de teste).
// `?pc` sozinho: uma pasta de exemplo com o computador desligado.
let pcSource = null;
const PC = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('pc') : null;
if (PC != null) {
  const [{ createPcSource }, { attachMediaBridge }] = await Promise.all([import('../src/adapters/pc.js'), import('../src/adapters/media.js')]);
  const pcs = PC ? {} : { x: { ips: ['127.0.0.1'], port: 9, key: 'a'.repeat(64), name: 'PC-DA-SALA', courses: [{ id: 'pc:ex', title: 'Vídeos antigos da família e viagens', kind: 'video', count: 3 }] } };
  const cached = PC ? {} : { 'pc:ex': { items: ['1 Praia', '2 Serra', '3 Aniversário'].map((title, i) => ({ id: 'ab' + i, courseId: 'pc:ex', title, section: i ? 'Viagens' : '', size: 2e8, date: 1.3e9 + i, order: i, duration: 0, mime: 'video/mp4' })) } };
  pcSource = createPcSource({
    store: { data: { pcs, lessons: cached, hidden: {} }, save() {} }, emit: (ev) => emit(ev),
    transport: async ({ host, port, path }) => { const r = await fetch(`http://${host}:${port}${path}`); return { status: r.status, body: new Uint8Array(await r.arrayBuffer()) }; },
  });
  if (PC) {
    await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
    attachMediaBridge(null, pcSource);
    setTimeout(() => pcSource.see([{ id: 'x', share: true, pc: JSON.parse(atob(PC)) }]), 1500);
  }
}
const ofPc = (cid) => pcSource && String(cid).startsWith('pc:');
const comicProg = {};
const favs = {};
const comics = [
  { id: 101, courseId: '9', title: 'Homem-Aranha #1', fileName: 'Homem-Aranha 001.cbz', format: 'cbz', size: 48e6 },
  { id: 102, courseId: '9', title: 'Homem-Aranha #2', fileName: 'Homem-Aranha 002.cbr', format: 'cbr', size: 52e6 },
  { id: 103, courseId: '9', title: 'Manual (PDF)', fileName: 'manual.pdf', format: 'pdf', size: 3e6 },
  { id: 104, courseId: '9', title: 'Livro de Exemplo', fileName: 'livro.epub', format: 'epub', size: 2e6 },
];

window.api = {
  getComics: async () => comics,
  getComicsPage: async (cid, o = {}) => { const q = (o.search || '').toLowerCase(); const all = comics.filter((c) => !q || c.title.toLowerCase().includes(q)).slice().reverse(); const start = o.offsetId ? all.findIndex((c) => c.id === o.offsetId) + 1 : 0; const items = all.slice(start, start + 2); return { items, nextOffset: items.length ? items[items.length - 1].id : 0, done: start + 2 >= all.length }; },
  getComicFile: async (cid, id) => (id === 104 ? await fakeEpub() : id === 103 ? fakePdf(5) : id === 102 ? await fetch('/dev/real.cbr').then((r) => (r.ok ? r.arrayBuffer().then((b) => new Uint8Array(b)) : fakeCbz(8))) : fakeCbz(8)),
  getFavorites: async () => ({ ...favs }),
  setFavorite: async (k, on) => { if (on) favs[k] = 1; else delete favs[k]; return true; },
  getComicProgress: async () => comicProg,
  setComicPage: async (cid, id, page) => { comicProg[String(id)] = { page, at: Date.now() }; return true; },
  state: async () => ({ base: '/sw-video', hasCredentials: logged, organized: location.search.includes('org'), hasSession: true, auth: NOTG === 'ended' ? 'ended' : NOTG ? 'unreachable' : 'ok', settings, sync, library: {} }),
  init: async () => { if (NOTG === 'ended') return false; if (!NOTG) return true; NOTG = NOTG > 1 ? NOTG - 1 : 0; return false; },
  setTmdbKey: async (k) => { TMDB_KEY = k; return !!k; }, // chave de exemplo: qualquer uma vale, menos "errada"
  tmdb: async () => { if (TMDB_KEY === 'errada') throw new Error('401'); return { results: [] }; },
  forgetSession: async () => { NOTG = 'ended'; return true; },
  syncSummary: async () => ({ courses: 0, comics: 0 }),
  syncRefreshVerified: async () => false,
  me: async () => ({ name: 'Wanderson Alves', username: 'wander_alvess' }),
  getPhone: async () => '',
  // Downloads de exemplo: 3 MB em pedaços de 512 KB, ~1 s por pedaço.
  mediaInfo: async (cid, id) => (ofPc(cid) ? pcSource.mediaInfo(cid, id) : { size: 3 * 1024 * 1024, mime: 'video/mp4' }),
  downloadChunks: async function* (cid, id, from = 0) {
    if (ofPc(cid)) { yield* pcSource.downloadChunks(cid, id, from); return; }
    const size = 3 * 1024 * 1024, CH = 512 * 1024;
    for (let i = from; i * CH < size; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      yield { i, buf: new Uint8Array(Math.min(CH, size - i * CH)), size, chunk: CH };
    }
  },
  getFeedPage: async (cid, o = {}) => {
    const now = Math.floor(Date.now() / 1000), off = Number(o.offsetId) || 0;
    const mk = (i) => ({ id: 1000 - i, courseId: cid, date: now - i * 2400 - (cid === '21' ? 900 : 0), title: (cid === '20' ? 'Governo anuncia novo pacote de medidas para o setor ' : 'Novo celular dobrável chega ao Brasil com preço inicial ') + (i + 1), body: 'Texto completo da notícia número ' + (i + 1) + '.\nMais detalhes em https://exemplo.com/materia/' + i, summary: 'Resumo curto da notícia número ' + (i + 1) + ', com duas linhas de texto para mostrar o corte.', links: ['https://exemplo.com/materia/' + i], host: 'exemplo.com', hasPhoto: i % 2 === 0, hasVideo: false, views: 100, group: '' });
    const start = off ? 1000 - off + 1 : 0, items = Array.from({ length: 6 }, (_, k) => mk(start + k));
    return { items, nextOffset: items[items.length - 1].id, done: start >= 12 };
  },
  // Miniaturas e fotos: um quadro desenhado por id. A 7ª aula não tem miniatura (acontece no Telegram).
  getPhotoBytes: async (cid, id) => {
    (window.__thumbCalls ||= []).push(`${cid}:${id}`);
    await new Promise((r) => setTimeout(r, 120));
    if (id === 16) throw new Error('sem miniatura');
    const c = document.createElement('canvas'); c.width = 320; c.height = 180;
    const g = c.getContext('2d'), h = (id * 67) % 360;
    const gr = g.createLinearGradient(0, 0, 320, 180); gr.addColorStop(0, `hsl(${h} 45% 62%)`); gr.addColorStop(1, `hsl(${(h + 50) % 360} 50% 22%)`);
    g.fillStyle = gr; g.fillRect(0, 0, 320, 180); g.fillStyle = 'rgba(255,255,255,.75)'; g.beginPath(); g.arc(60 + (id * 37) % 200, 70, 26, 0, 7); g.fill();
    g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.moveTo(0, 180); g.lineTo(110, 80); g.lineTo(190, 150); g.lineTo(250, 100); g.lineTo(320, 180); g.fill();
    return new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', .8))).arrayBuffer());
  },
  getPhotosPage: async (cid) => ({ items: Array.from({ length: 30 }, (_, i) => ({ id: 500 - i, courseId: cid, date: 1.7e9 - i * 9000, caption: i % 4 ? '' : 'Fim de tarde na serra' })), nextOffset: 470, done: true }),
  getAudioPage: async (cid) => ({ items: Array.from({ length: 9 }, (_, i) => ({ id: 900 - i, courseId: cid, date: 1.7e9 - i * 9e4, title: `Episódio ${9 - i}: ${['Conversa sobre café', 'Histórias da estrada', 'O som das cidades'][i % 3]}`, artist: 'Podcast do Café', duration: 1500 + i * 210, size: 2e7 })), nextOffset: 891, done: true }),
  getFeedPhoto: async () => { const c = document.createElement('canvas'); c.width = 640; c.height = 360; const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 640, 360); gr.addColorStop(0, '#4251DD'); gr.addColorStop(1, '#0B0C10'); g.fillStyle = gr; g.fillRect(0, 0, 640, 360); const b = await new Promise((r) => c.toBlob(r, 'image/jpeg')); return new Uint8Array(await b.arrayBuffer()); },
  listCourses: async () => [...courses, ...(pcSource ? pcSource.listCourses() : [])],
  pcCourses: () => (pcSource ? pcSource.listCourses() : []),
  getProgress: async () => ({
    progress: { 1: { 10: { pos: 300, dur: 600 }, 11: { pos: 600, dur: 600, done: true } }, 3: { 1: { pos: 100, dur: 1300 } } },
    last: { courseId: '1', lessonId: '12', updated: Date.now() }, dismissed: {},
  }),
  getLessons: async (cid) => (ofPc(cid) ? pcSource.getLessons(cid) : lessons),
  getMaterials: async () => [],
  setSettings: async (p) => Object.assign(settings, p),
  syncStatus: async () => sync, syncNow: noop, syncSignOut: noop, syncResetPassword: noop,
  setHidden: noop, setKind: async (id, kind) => (FRESH ? applyKind(id, kind) : true), setLibrary: noop, setProgress: noop, getNote: async () => '', setNote: noop,
  prefetch: noop, saveCredentials: async () => { logged = true; return true; }, logout: noop, download: noop,
  syncSignIn: async () => { logged = true; return true; }, setPhone: noop, forgetPhone: noop,
  login: async () => { if (FRESH) setTimeout(() => emit({ type: 'login-ask', kind: 'phone' }), 50); return true; },
  submit: async (kind) => { if (FRESH) setTimeout(() => emit(kind === 'phone' ? { type: 'login-ask', kind: 'code' } : { type: 'login-done' }), 400); return true; },
  // Modo TV: login por QR de exemplo. O token muda a cada 30 s; `window.__mockQrApprove()` faz o papel do celular
  // (com `?qrauto` na URL, aprova sozinho depois de 8 s).
  qrLoginStart: () => {
    clearInterval(qrT);
    let n = 0;
    const tick = () => emit({ type: 'login-qr', token: btoa(String.fromCharCode(...Array.from({ length: 33 }, (_, i) => (i * 7 + n * 13) % 256))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), ttl: 30000 }, n++);
    setTimeout(tick, 600);
    qrT = setInterval(tick, 30000);
    window.__mockQrApprove = () => { clearInterval(qrT); logged = true; emit({ type: 'login-done' }); };
    if (location.search.includes('qrauto')) setTimeout(() => window.__mockQrApprove(), 8000);
    return true;
  },
  qrLoginStop: async () => { clearInterval(qrT); },
  pairPublish: async (token, code) => { pair = { token, code }; return true; },
  pairFetch: async (code) => (pair && pair.code === code ? pair.token : code === '1234' ? 'AAcOFRwjKjE4P0ZNVFtiaXB3foWMk5qhqK-2vcTL0tng' : null),
  remoteTvPut: async (id, data) => (NOACC ? false : rSet(rKey('tv', id), data)),
  remoteTvGet: async (id) => (NOACC ? null : rGet(rKey('tv', id))),
  remoteTvList: async () => (NOACC ? [] : Object.keys(localStorage).filter((k) => k.startsWith('mock-remote/tv/')).map((k) => ({ ...rGet(k), id: k.split('/').pop() }))),
  remoteCmdPut: async (id, data) => (NOACC ? false : rSet(rKey('cmd', id), data)),
  remoteCmdGet: async (id) => (NOACC ? null : rGet(rKey('cmd', id))),
  remoteWakePut: async (data) => (NOACC ? false : rSet(rKey('wake', 'conta'), data)),
  remoteWakeGet: async () => (NOACC ? null : rGet(rKey('wake', 'conta'))),
  acceptLoginToken: async () => { await new Promise((r) => setTimeout(r, 700)); const s = { hash: String(100 + tvs.length), device: 'Lectern TV', platform: 'Web', app: 'Lectern', where: 'Brasil', current: false }; tvs.push(s); return s; },
  listSessions: async () => [{ hash: '1', device: 'Este celular', current: true }, ...tvs],
  endSession: async (hash) => { tvs = tvs.filter((x) => x.hash !== hash); return true; },
  onEvent: (fn) => { emit = fn; if (FRESH) setTimeout(() => emit({ type: 'course-index', id: '32', ok: false }), 6000); },
};
