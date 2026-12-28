import { SW_BASE } from '../adapters/swbase.js';
import { mt } from './i18n-mobile.js';
import { tmdbInfo, tmdbGenres, enrich, showName, loadTv, CERTS, cleanName } from './tmdb.js';
import { icons } from './icons.js';
import { coverArt, coverTint } from './covers.js';
import { welcomeArt, welcomeStart } from './welcome.js';
import { openComics } from './comics.js';
import { newsHtml, newsBind, newsLoad, newsClose, newsTop, newsState, ago } from './news.js';
import { photosHtml, photosBind, photosLoad, photosViewerClose, photosViewerOpen } from './photos.js';
import { audioHtml, audioBind, audioLoad, audioSetup, audioPause, audioOnChange } from './audio.js';
import { desktopInfo, DESKTOP_PAGE, checkUpdate, currentVersion, canUpdateInApp, installUpdate, continueInstall, openInstallSettings } from './update.js';
import { cacheSize, cacheClear, cacheByCourse, cacheClearCourse, fmtBytes } from './comic-cache.js';
import { mcSize, mcCount, mcClear, mcLimitMb, mcSetLimitMb, LIMITS } from './media-cache.js';
import { feedSavedSize, feedClearSaved } from './feed-store.js';
import { dlLocal, dlVerify, dlInit, dlUiSetup, dlButton, dlRequest, dlGet, dlSupported, dlUrl, dlAll, dlRemove, dlRetry, dlDoneSize, dlBusy, dlSpace, dlWifiOnly, dlSetWifiOnly, dlOnChange } from './downloads.js';
import { onWifi, getCoverMode, setCoverMode, coverCount, coverClear, peekCover } from './comic-cover.js';
import { ScreenOrientation } from '@capacitor/screen-orientation';
import { App as CapApp } from '@capacitor/app';
import { pipSupported, pipSetState, pipEnter } from '../adapters/pip.js';
import { suggestKind, summarize } from './suggest-kind.js';
import { TV, tvInit, tvSet, oskKeysHtml, oskPress } from './tv.js';
import { seekStep } from './tv-focus.js';
import { notesHtml, legalHtml, latestNotesVersion } from './about.js';
import { wifiGuardAvailable } from '../adapters/network.js';
import { attachMse, mseAvailable } from './tv-mse.js';
import { qrSvg } from './qr.js';
import { buildLoginUrl, bytesToB64url, newPairCode, readPairCode, readPairToken } from './tv-pair.js';
import { tvName, estimatePos } from './tv-remote.js';
import { progressPatch } from './progress.js';
import { bindLessonThumbs, lessonThumb } from './lesson-thumbs.js';
import { startTvHost, createRemoteClient, tvIdentity } from './remote.js';

// Imagem 1x1 transparente: sem ela o WebView desenha um "play" preto gigante e esticado antes do 1º quadro.
const BLANK_POSTER = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
let landscape = false;
const setOrientation = async (land) => {
  landscape = land;
  try {
    if (land) { await ScreenOrientation.lock({ orientation: 'landscape' }); return; }
    // Fora do player o app é vertical: trava em retrato e depois solta, para respeitar o girar automático do aparelho.
    await ScreenOrientation.lock({ orientation: 'portrait' });
    setTimeout(() => ScreenOrientation.unlock().catch(() => {}), 400);
  } catch { /* sem suporte: o sensor do aparelho decide */ }
};

const api = window.api;
const root = document.getElementById('app');

const state = {
  hasTmdb: false,
  lessonFilter: { sort: 'new', lang: '', q: '', year: '', genre: '', cert: '' },
  base: SW_BASE,
  lang: 'pt',
  settings: {},
  sync: {},
  library: {},
  courses: [],
  progress: {},
  last: null,
  tab: 'home',
  homeFilter: 'all',
  kindFilter: 'all',
  me: null,
  coursesFilter: 'all',
  favs: {},
  lessonFav: false,
  coursesQuery: '',
  libQuery: '',
  libKind: 'all',
  kindPick: null,
  seg: '',
  readingQuery: '',
  activeCourse: null,
  activeSection: null,
  lessons: [],
  materials: [],
  playerLesson: null,
  loginStep: 1,
  loginKind: 'phone',
  loginHint: '',
  loginErr: '',
  loginBusy: false,
};

const t = (key, vars) => mt(state.lang, key, vars);

// Tema do app: fica só neste aparelho (claro, escuro ou seguindo o sistema).
const themeMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
const getTheme = () => localStorage.getItem('lectern-theme') || 'dark';
function applyTheme() {
  const th = getTheme();
  document.documentElement.dataset.theme = th === 'system' ? (themeMq && themeMq.matches ? 'light' : 'dark') : th;
}
themeMq?.addEventListener?.('change', applyTheme);
applyTheme();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
};

// Progresso real do curso: aulas concluídas / total de aulas (não só das que foram abertas)
function courseCounts(courseId) {
  const p = state.progress[courseId] || {};
  const done = Object.values(p).filter((x) => x.done).length;
  const cl = state.cachedLessons?.[courseId]?.length || 0;
  const c = state.courses.find((x) => x.id === courseId);
  const total = Math.max(cl, Number(c && c.count) || 0, Object.keys(p).length);
  return { done, total };
}
function coursePct(courseId) {
  const { done, total } = courseCounts(courseId);
  return total ? Math.min(100, Math.round((done / total) * 100)) : 0;
}
// "Tirar de Continuar": o canal some da fila até assistir algo novo nele (igual ao desktop).
const lastTouched = (courseId) => Object.values(state.progress[courseId] || {}).reduce((m, p) => Math.max(m, (p && p.updated) || 0), 0);
const courseDismissed = (courseId) => ((state.dismissed || {})[courseId] || 0) >= lastTouched(courseId);
const courseStarted = (courseId) => Object.keys(state.progress[courseId] || {}).length > 0;
const fmtLong = (sec) => { const m = Math.round((sec || 0) / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`; };

const isPc = (courseId) => String(courseId).startsWith('pc:');
// O TMDB recebe o título: dos vídeos do computador, só o das pastas marcadas como filmes.
const tmdbFor = (c) => state.hasTmdb && !(isPc(c.id) && c.kind !== 'movie');
const lessonBy = (id) => state.lessons.find((x) => String(x.id) === String(id));
function avatarUrl(courseId, big = true) {
  if (isPc(courseId)) return BLANK_POSTER; // pasta do computador não tem foto: fica o degradê com as iniciais
  return `${state.base}/${big ? 'A' : 'a'}/${encodeURIComponent(courseId)}`;
}

async function loadData() {
  const [st, prog] = await Promise.all([api.state(), api.getProgress()]);
  state.dismissed = prog.dismissed || {};
  state.base = st.base || SW_BASE;
  state.hasTmdb = api.hasTmdb ? await api.hasTmdb() : false;
  state.favs = api.getFavorites ? await api.getFavorites() : {};
  state.favLessons = api.getFavoriteLessons ? await api.getFavoriteLessons() : [];
  state.favComics = api.getFavoriteComics ? await api.getFavoriteComics() : [];
  state.recentComics = api.getRecentComics ? await api.getRecentComics() : [];
  state.streak = api.getStreak ? await api.getStreak() : 0;
  state._visible = state._visible || [];
  state.settings = st.settings || {};
  state.lang = state.settings.lang || 'pt';
  state.sync = st.sync || {};
  if (state.sync.email) {
    api.syncSummary().then((s) => { state.accSummary = s; }).catch(() => {});
    api.syncRefreshVerified().then((v) => { if (v !== !!state.sync.verified) { state.sync.verified = v; if (state.tab === 'account') render(); } }).catch(() => {});
  }
  state.library = st.library || {};
  api.me().then((m) => { state.me = m; if (state.tab === 'account' || (state.tab === 'home' && !state.activeCourse && !state.playerLesson && !state.homeQuery && !document.body.classList.contains('cr-open'))) render(); }).catch(() => {});
  state.progress = prog.progress || {};
  state.last = prog.last || null;
  try {
    state.courses = await api.listCourses();
  } catch (err) {
    console.warn('listCourses failed:', err);
    state.courses = [];
  }
  dlInit(api); // retoma downloads pendentes (só na primeira vez)
  remoteStart(); // controle remoto: a TV passa a atender; o celular passa a procurar TVs
}

// Modo offline: abre sem o Telegram, com os vídeos e áudios já baixados. Volta ao normal sozinho quando a conexão chega.
async function offlineStart() {
  state.offline = true;
  const prog = await api.getProgress();
  state.progress = prog.progress || {};
  state.dismissed = prog.dismissed || {};
  state.courses = state.courses || [];
  state.lessons = state.lessons || [];
  await dlVerify(); // só lista o que ainda está no aparelho
  render();
  const back = () => { if (state.offline && !state.offlineTrying) offlineRecover(true); };
  window.addEventListener('online', back);
  // Também tenta sozinho, cada vez mais espaçado (a internet pode estar boa e só o Telegram fora do ar).
  let wait = 10000;
  const again = () => setTimeout(async () => {
    if (!state.offline) return;
    if (!state.playerLesson && !document.hidden && !state.offlineTrying) { await offlineRecover(true); wait = Math.min(wait * 1.5, 60000); }
    if (state.offline) again();
  }, wait);
  again();
}
// Falhou ao abrir: só pede o telefone se não há sessão ou se o Telegram disse que ela acabou.
const sessionLost = async () => { const st = await api.state(); return !st.hasSession || st.auth === 'ended'; };
function offlineToLogin() { state.offline = false; state.activeCourse = null; state.playerLesson = null; startTgLogin(); }

async function offlineRecover(manual) {
  if (!state.offline || state.offlineTrying) return;
  state.offlineTrying = true;
  if (!state.playerLesson) renderOffline();
  try {
    const ok = manual ? await Promise.race([api.init(), new Promise((r) => setTimeout(() => r(false), 12000))]) : true; // sem internet o init nunca responde: solta o botão
    if (!ok) { if (!state.playerLesson && await sessionLost()) offlineToLogin(); return; }
    if (state.playerLesson && !manual) { state.offlineTrying = false; return; } // assistindo: não interrompe; "Tentar de novo" na volta
    state.offline = false;
    state.activeCourse = null; state.playerLesson = null;
    await loadData();
    render();
  } catch {} finally { state.offlineTrying = false; if (state.offline && !state.playerLesson) renderOffline(); }
}

function renderOffline() {
  const items = dlAll().filter((e) => e.st === 'done' && e.file);
  const byCourse = new Map();
  for (const e of items) { if (!byCourse.has(e.cid)) byCourse.set(e.cid, { title: e.course || '', list: [] }); byCourse.get(e.cid).list.push(e); }
  const fmt = (n) => (!n ? '' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB');
  root.innerHTML = `
    <div class="m-page" style="padding-top:calc(env(safe-area-inset-top,0px) + 56px)">
      <h1 class="m-title">${t('m.off.title')}</h1>
      <p class="m-muted">${t('m.off.hint')}</p>
      <button class="m-btn" id="off-retry" ${state.offlineTrying ? 'disabled' : ''}>${state.offlineTrying ? t('m.off.connecting') : t('m.off.retry')}</button>
      <button class="m-link" id="off-login" style="display:block;margin-top:12px">${t('m.off.login')}</button>
      ${items.length ? '' : `<p class="m-muted" style="margin-top:20px">${t('m.off.empty')}</p>`}
      ${[...byCourse.entries()].map(([cid, g]) => `<div class="m-dl-head" style="margin-top:22px">${esc(g.title)}</div>` + g.list.map((e) => `
        <button class="m-card" data-off-play="${esc(cid)}:${e.id}" style="display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:14px 16px;margin-top:8px;border:1px solid var(--border,#2a2f3a);border-radius:14px;background:var(--surface,#14161c);color:inherit;font:inherit">
          <span style="flex:1;min-width:0"><b>${esc(e.title)}</b><br><small class="m-muted">${fmt(e.size)}</small></span>
          <span aria-hidden="true">▶</span>
        </button>`).join('')).join('')}
    </div>`;
  const rb = document.getElementById('off-retry');
  if (rb) rb.onclick = () => offlineRecover(true);
  document.getElementById('off-login').onclick = async () => { if (!confirm(t('m.off.loginQ'))) return; await api.forgetSession(); offlineToLogin(); };
  root.querySelectorAll('[data-off-play]').forEach((el) => {
    el.onclick = () => {
      const k = el.dataset.offPlay, cut = k.lastIndexOf(':'), cid = k.slice(0, cut), id = k.slice(cut + 1);
      const e = items.find((x) => String(x.cid) === cid && String(x.id) === id);
      if (!e) return;
      const same = items.filter((x) => String(x.cid) === cid);
      state.activeCourse = { id: e.cid, title: e.course || '', kind: 'video' };
      state.lessons = same.map((x) => ({ id: x.id, title: x.title, duration: 0 }));
      state.playerLesson = state.lessons.find((x) => String(x.id) === id);
      render();
    };
  });
}

async function boot() {
  const st = await api.state();
  audioSetup({ base: st.base || SW_BASE, lang: (st.settings && st.settings.lang) || 'pt', t });
  audioOnChange(() => { if (state.tab === 'news' && curSeg() === 'audio') exploreRefresh(); });
  dlUiSetup(t);
  let dlPaintT = null; // Armazenamento aberto: acompanha o progresso dos downloads
  dlOnChange(() => { if (dlPaintT) return; dlPaintT = setTimeout(() => { dlPaintT = null; if (document.getElementById('store-group')) storageClear(''); }, 1000); });
  state.base = st.base || SW_BASE;
  state.settings = st.settings || {};
  state.lang = state.settings.lang || 'pt';

  if (!st.hasCredentials) {
    state.loginStep = 0;
    if (!localStorage.getItem('lectern-onboarded')) { state.onboard = 'welcome'; renderOnboard(); return; }
    renderLogin();
    return;
  }

  // Sem internet o Telegram nunca responde e a tela ficava em branco: espera pouco e abre o modo offline (só o que foi baixado).
  const initP = api.init();
  const first = await Promise.race([initP, new Promise((r) => setTimeout(() => r('slow'), navigator.onLine === false ? 1200 : 12000))]);
  if (first === 'slow') {
    await offlineStart();
    initP.then(async (ok2) => { if (!state.offline) return; if (ok2) offlineRecover(); else if (!state.playerLesson && !state.offlineTrying && await sessionLost()) offlineToLogin(); }).catch(() => {});
    return;
  }
  const ok = first;
  if (ok) {
    await loadData();
    if (await needsSetup()) startSetup(false); // fechou o app no meio do primeiro acesso: retoma
    render();
    checkUpdate().then((u) => { if (u && !state.update) { state.update = u; if (state.tab === 'home' && !state.activeCourse && !state.playerLesson) render(); } });
  } else if (await sessionLost()) startTgLogin();
  else await offlineStart(); // a sessão continua salva: faltou só falar com o Telegram
}

// Depois das chaves vem o login do Telegram: na TV começa pelo QR (o celular aprova); no celular, pelo número.
function startTgLogin() {
  state.loginStep = 2;
  state.loginKind = 'phone';
  if (TV && api.qrLoginStart) {
    state.loginVia = 'qr'; state.tvQr = null; state.tvQrErr = ''; state.tvPairCode = '';
    renderLogin();
    // a conta Lectern pode ter acabado de entrar (tela anterior): é ela que libera o código de 4 números
    Promise.resolve(api.state()).then((st) => { state.sync = st.sync || state.sync; }).catch(() => {}).finally(() => api.qrLoginStart());
  } else {
    state.loginVia = 'phone';
    renderLogin();
    api.login();
  }
}
const onQrScreen = () => state.loginVia === 'qr' && state.loginStep === 2 && !state.onboard && !!document.querySelector('.tvq');

// Redesenho pedido por eventos de fundo (contagem dos canais, ao abrir o app): espera o dedo sair da tela, senão o botão tocado
// é trocado no meio do toque e o clique se perde.
let touchAt = 0, touching = false;
for (const k of ['pointerdown', 'pointerup', 'pointercancel']) document.addEventListener(k, () => { touching = k === 'pointerdown'; touchAt = Date.now(); }, { capture: true, passive: true });
function calmRender() {
  clearTimeout(state._evT);
  state._evT = setTimeout(() => {
    const since = Date.now() - touchAt;
    if ((touching && since < 3000) || since < 350) return calmRender();
    render();
  }, 400);
}

api.onEvent(async (ev) => {
  // computador da conta: as pastas dele chegaram, mudaram ou ele saiu do ar
  if (ev.type === 'pc-courses' || ev.type === 'pc-state') {
    if (!api.pcCourses || state.offline) return;
    const old = state.courses.filter((c) => isPc(c.id)), pcs = api.pcCourses();
    if (JSON.stringify(pcs) === JSON.stringify(old)) return;
    const keep = new Map(old.map((c) => [c.id, c])); // o canal aberto guarda a referência: atualiza no lugar
    state.courses = [...state.courses.filter((c) => !isPc(c.id)), ...pcs.map((c) => Object.assign(keep.get(c.id) || {}, c))];
    const typing = document.activeElement && document.activeElement.matches('input, textarea, select');
    if (!state.playerLesson && !state.setup && !state.onboard && !typing && !document.getElementById('m-sheet') && !document.body.classList.contains('cr-open') && document.querySelector('.m-tabs, #l-search')) { const y = window.scrollY; render(); window.scrollTo(0, y); }
    return;
  }
  if (ev.type === 'sync') {
    if (!ev.sync.signedIn) return;
    state.sync = { ...state.sync, ...ev.sync };
    const when = document.getElementById('sync-when'), msg = document.getElementById('sync-msg'); // só o texto: quem está digitando na Conta não perde nada
    if (when) when.textContent = syncWhen();
    if (msg) { msg.className = 'acc-msg'; msg.innerHTML = syncErrHtml(); }
    return;
  }
  if (ev.type === 'course-index' || ev.type === 'course-count') {
    const c = state.courses.find((x) => x.id === ev.id);
    if (c) {
      if (ev.type === 'course-index') c.index = ev.ok;
      else c.count = ev.count;
      if (state.tab === 'home' || state.tab === 'courses' || state.tab === 'libraries') { calmRender(); }
    }
    return;
  }
  if (ev.type === 'login-qr') { // token novo (a cada ~30 s): redesenha o QR; o código curto continua o mesmo
    const code = state.sync && state.sync.email && api.pairPublish ? (state.tvPairCode ||= newPairCode()) : '';
    state.tvQr = { token: ev.token, code };
    state.tvQrErr = '';
    if (code) Promise.resolve(api.pairPublish(ev.token, code)).catch(() => { if (state.tvQr) state.tvQr.code = ''; if (onQrScreen()) renderLogin(); });
    if (onQrScreen()) renderLogin();
    return;
  }
  if (ev.type === 'login-qr-error') { state.tvQr = null; state.tvQrErr = ev.message || 'Error'; if (onQrScreen()) renderLogin(); return; }
  if (ev.type === 'login-ask') {
    state.loginBusy = false;
    state.loginStep = ev.kind === 'phone' ? 2 : 3;
    state.loginKind = ev.kind;
    state.loginHint = ev.hint || '';
    renderLogin();
  } else if (ev.type === 'login-error') {
    state.loginBusy = false;
    state.loginErr = ev.message || 'Error';
    renderLogin();
  } else if (ev.type === 'login-failed') {
    state.loginBusy = false;
    state.loginErr = ev.message || 'Failed';
    startTgLogin();
  } else if (ev.type === 'login-done') {
    state.loginBusy = false;
    state.loginVia = null; state.tvQr = null;
    await loadData();
    if (await needsSetup()) startSetup(false);
    render();
  }
});

// ---- Primeiro acesso ----
// 'lectern-onboarded': já viu as boas-vindas. Quem já usava o app tem essa marca e nunca entra no fluxo novo sozinho.
// 'lectern-setup': 'pending' das boas-vindas até o fim de "Montar sua biblioteca" + preferências; depois 'done'.
// 'lectern-tips': dicas do Início que ainda faltam mostrar (só para quem passou pelo fluxo ou pediu para refazer).
const setupPending = () => !TV && localStorage.getItem('lectern-setup') === 'pending'; // na TV não há "Montar sua biblioteca": isso se faz no celular
// Casca das telas antes do login: marca no alto, texto ou formulário de um lado e a estante do outro.
// `cls`: 'm-login' nas telas de formulário; `top`: o que vai no canto (idioma ou Voltar).
const wlShell = ({ cls = '', top = '', play = false, body }) => `
    <div class="m-app no-tabs m-page wl ${cls}">
      <header class="wl-top"><div class="wl-brand"><span class="m-login-mark">${icons.mark(28)}</span>Lectern</div>${top}</header>
      <main class="wl-main">
        ${welcomeArt(state.lang, play)}
        <div class="wl-text">${body}</div>
      </main>
    </div>`;
const wlBack = (id) => `<button id="${id}" type="button" class="m-link wl-back">${t('m.ob.back')}</button>`;
const howBlock = () => `<ol class="m-ob-steps"><li>${t('m.ob.how.s1')}</li><li>${t('m.ob.how.s2')}</li><li>${t('m.ob.how.s3')}</li></ol>
  <ul class="m-checks"><li>${t('m.ob.2.p1')}</li><li>${t('m.ob.2.p2')}</li><li>${t('m.ob.2.p3')}</li></ul>`;
const langSeg = () => `<div class="m-seg m-seg-inline ob-lang" role="group" aria-label="${t('m.settings.lang')}">${[['pt', 'PT'], ['en', 'EN'], ['es', 'ES']].map(([k, l]) => `<button class="${state.lang === k ? 'active' : ''}" data-ob-lang="${k}">${l}</button>`).join('')}</div>`;
const bindLangSeg = (again) => root.querySelectorAll('[data-ob-lang]').forEach((el) => {
  el.onclick = async () => { state.lang = el.dataset.obLang; try { state.settings = await api.setSettings({ lang: state.lang }); } catch {} again(); };
});

function renderWelcome() {
  root.innerHTML = wlShell({ top: langSeg(), play: !state.wlPlayed, body: `
          <h1 class="wl-title">${t('m.wl.t')}</h1>
          <p class="wl-sub">${t('m.wl.d')}</p>
          <div class="wl-cta">
            <button id="ob-next" class="m-btn">${t('m.ob.enter')}</button>
            <button id="ob-how" class="m-link">${t('m.ob.how.t')}</button>
          </div>
          <p class="wl-note">${t('m.wl.p')}</p>` });
  state.wlPlayed = true;
  welcomeStart(root);
}
function renderObCard(v) {
  root.innerHTML = v === 'keys' ? wlShell({ cls: 'm-login', body: `
        <h1 class="wl-title">${t('m.ob.3.t')}</h1>
        <p class="wl-sub">${t('m.ob.3.d')}</p>
        <div class="m-stack">
          <ol class="m-ob-steps"><li>${t('m.ob.3.s1')}</li><li>${t('m.ob.3.s2')}</li><li>${t('m.ob.3.s3')}</li></ol>
          <button id="ob-back" class="m-btn">${t('m.ob.back')}</button>
          <a class="m-btn secondary" href="https://my.telegram.org" target="_blank" rel="noopener" style="text-decoration:none">${t('m.ob.3.open')}</a>
          <p class="wl-note">${t('m.ob.3.note')}</p>
        </div>` })
    : wlShell({ cls: 'm-login', top: wlBack('ob-back'), body: `
        <h1 class="wl-title">${t('m.ob.how.t')}</h1>
        <div class="m-stack">${howBlock()}
          <button id="ob-next" class="m-btn">${t('m.ob.enter')}</button>
        </div>` });
}
// Antes do login: 'welcome' (uma tela só), 'how' (como funciona) e 'keys' (guia das chaves, aberto pelo login).
function renderOnboard() {
  const v = state.onboard;
  if (v === 'welcome') renderWelcome(); else renderObCard(v);
  window.scrollTo(0, 0);
  const enter = () => {
    if (!TV && !localStorage.getItem('lectern-onboarded')) localStorage.setItem('lectern-setup', 'pending'); // conta nova neste aparelho: segue o fluxo depois do login
    localStorage.setItem('lectern-onboarded', '1');
    state.onboard = null; state.loginStep = 0; renderLogin();
  };
  document.getElementById('ob-next')?.addEventListener('click', enter);
  document.getElementById('ob-how')?.addEventListener('click', () => { state.onboard = 'how'; renderOnboard(); });
  document.getElementById('ob-back')?.addEventListener('click', () => {
    if (v === 'keys') { state.onboard = null; renderLogin(); } else { state.onboard = 'welcome'; renderOnboard(); }
  });
  bindLangSeg(renderOnboard);
}

// Depois do primeiro login: "Montar sua biblioteca" (pulável) e preferências. `redo`: aberto pela tela Conta.
// Só pergunta a quem ainda não organizou nada: em navegador ou aparelho novo, a organização vem da conta Lectern.
async function needsSetup() {
  if (!setupPending()) return false;
  if (!(await api.state()).organized) return true;
  localStorage.setItem('lectern-setup', 'done');
  return false;
}
// Confirmou ou deixou para depois: não pergunta de novo, mesmo que feche o app nas preferências (que também estão em Conta).
function setupAnswered() {
  if (!setupPending()) return;
  localStorage.setItem('lectern-setup', 'done');
  localStorage.setItem('lectern-tips', TIPS.join(','));
}
function startSetup(redo) {
  state.setup = { step: redo ? 'intro' : 'library', redo: !!redo, touched: {}, showNone: false, busy: false };
  state.kindPick = null; state.activeCourse = null; state.playerLesson = null;
}
function finishSetup() {
  localStorage.setItem('lectern-setup', 'done');
  localStorage.setItem('lectern-tips', TIPS.join(','));
  state.setup = null; state.kindPick = null; state.tab = 'home'; state._lastTab = null;
  render();
}
const SETUP_ORDER = ['course', 'movie', 'series', 'anime', 'video', 'sports', 'comic', 'book', 'news', 'deals', 'recipes', 'jobs', 'photos', 'audio', 'none'];
const setupList = () => state.courses.filter((c) => !c.hidden && !isPc(c.id));
// Tipo de cada canal nesta etapa: o que a pessoa ajustou aqui, senão a sugestão.
function setupPick(c) {
  return state.setup.touched[c.id] || suggestKind({ ...c, hasIndex: c.hasIndex || (c.index === true && !c.library) }, selKind(c));
}

function setupLibraryHtml() {
  const su = state.setup;
  const list = setupList();
  const picks = {}; list.forEach((c) => { picks[c.id] = setupPick(c); });
  const sum = summarize(picks);
  const shown = list.length - sum.none;
  const checking = list.filter((c) => c.index == null).length;
  const sumText = [['video', 'm.su.nVideo'], ['reading', 'm.su.nReading'], ['explore', 'm.su.nExplore'], ['none', 'm.su.nNone']].filter(([k]) => sum[k]).map(([k, key]) => t(key, { n: sum[k] })).join(' · ');
  const row = (c, k) => `
        <div class="su-row">
          <span class="su-av" style="background:${coverBg(c, k)}">${esc(initialsOf(c.title))}</span>
          <span class="su-name"><b>${esc(c.title)}</b>${c.count ? `<small>${t(countKey({ kind: k }), { n: c.count })}</small>` : ''}</span>
          <button class="m-kindbtn" data-su-kind="${esc(c.id)}" aria-haspopup="dialog" ${su.busy ? 'disabled' : ''}><span>${t(k === 'none' ? 'm.su.choose' : 'm.kind.' + k)}</span>${icons.chev()}</button>
          ${k === 'none' ? '' : `<button class="m-icon-btn lib-hide" data-su-hide="${esc(c.id)}" title="${t('m.lib.hide')}" aria-label="${t('m.lib.hide')}" ${su.busy ? 'disabled' : ''}>${icons.eyeoff()}</button>`}
        </div>`;
  const sections = SETUP_ORDER.map((k) => {
    const items = list.filter((c) => picks[c.id] === k).sort((x, y) => x.title.localeCompare(y.title));
    if (!items.length) return '';
    const open = k !== 'none' || su.showNone;
    return `
      <section class="su-sec${k === 'none' ? ' is-none' : ''}">
        <div class="su-sec-head">
          <i class="ks-ic" style="--h:${KIND_HUE[k]}">${icons[KIND_ICON[k]]()}</i>
          <span class="su-sec-tx"><b>${t(k === 'none' ? 'm.su.noneT' : 'm.kind.' + k)}</b><small>${t(k === 'none' ? 'm.su.noneD' : 'm.kd.' + k)}</small></span>
          <span class="lib-n">${items.length}</span>
        </div>
        ${k === 'none' ? `<button class="m-link" id="su-none-toggle">${t(su.showNone ? 'm.su.noneHide' : 'm.su.noneShow', { n: items.length })}</button>` : ''}
        ${open ? `<div class="su-list">${items.map((c) => row(c, k)).join('')}</div>` : ''}
      </section>`;
  }).join('');
  return `
      <h1 class="m-title">${t('m.su.libT')}</h1>
      <p class="su-sub">${t('m.su.libD')}</p>
      ${list.length ? `<div class="su-sum">${sumText}</div>` : `<div class="m-box"><p class="m-muted" style="margin:0">${t('m.su.empty')}</p></div>`}
      ${checking ? `<p class="su-check"><span class="m-spin"></span>${t('m.su.checking', { n: checking })}</p>` : ''}
      ${sections}
      <div class="su-bar">
        <button id="su-ok" class="m-btn" ${su.busy ? 'disabled' : ''}>${su.busy ? `<span class="m-spin"></span>${t('m.su.saving')}` : shown ? t(shown === 1 ? 'm.su.confirm1' : 'm.su.confirm', { n: shown }) : t('m.ob.next')}</button>
        ${list.length ? `<button id="su-later" class="m-link" ${su.busy ? 'disabled' : ''}>${t('m.su.later')}</button>` : ''}
      </div>`;
}

function setupPrefsHtml() {
  const sw = (id, on) => `<button class="m-switch ${on ? 'on' : ''}" id="${id}" role="switch" aria-checked="${on ? 'true' : 'false'}"></button>`;
  const seg = (attr, cur, opts) => `<div class="m-seg m-seg-inline" role="group">${opts.map(([k, l]) => `<button class="${cur === k ? 'active' : ''}" data-${attr}="${k}">${l}</button>`).join('')}</div>`;
  return `
      <h1 class="m-title">${t('m.su.prefT')}</h1>
      <p class="su-sub">${t('m.su.prefD')}</p>
      <div class="su-body">
        <div class="m-sec-label">${t('m.su.dataT')}</div>
        <div class="m-group">
          ${wifiGuardAvailable() ? settingRow(t('m.su.wifiPlay'), t('m.settings.wifiOnlyHint'), sw('su-wifi', !!state.settings.wifiOnly)) : ''}
          ${dlSupported() ? settingRow(t('m.dl.wifiOnly'), t('m.su.wifiDlHint'), sw('su-dlwifi', dlWifiOnly())) : ''}
          ${settingRow(t('m.su.covers'), t('m.su.coversHint'), seg('su-cover', getCoverMode(), [['wifi', t('m.covers.wifi')], ['off', t('m.covers.off')]]))}
        </div>
        <div class="m-sec-label">${t('m.settings.general')}</div>
        <div class="m-group">
          ${settingRow(t('m.settings.lang'), '', seg('su-lang', state.lang, [['pt', 'PT'], ['en', 'EN'], ['es', 'ES']]))}
          ${settingRow(t('m.settings.theme'), '', seg('su-theme', getTheme(), [['light', t('m.theme.light')], ['dark', t('m.theme.dark')], ['system', t('m.theme.system')]]))}
        </div>
      </div>
      <div class="su-bar">
        <button id="su-done" class="m-btn">${t('m.su.done')}</button>
        <button id="su-back" class="m-link">${t('m.ob.back')}</button>
      </div>`;
}

function renderSetup() {
  const su = state.setup;
  const y = su._drawn === su.step ? window.scrollY : 0;
  su._drawn = su.step;
  const n = su.step === 'intro' ? 1 : su.step === 'library' ? 2 : 3;
  const steps = `<div class="m-steps">${[1, 2, 3].map((i) => `<div class="m-step ${n >= i ? 'active' : ''}"></div>`).join('')}</div>`;
  if (su.step === 'intro') {
    root.innerHTML = wlShell({ cls: 'm-login', top: `<button id="su-cancel" class="m-link wl-back">${t('m.su.notNow')}</button>`, body: `
        <h1 class="wl-title">${t('m.ob.how.t')}</h1>
        <div class="m-stack">${howBlock()}
          <button id="su-next" class="m-btn">${t('m.ob.next')}</button>
        </div>` });
  } else {
    root.innerHTML = `
    <div class="m-app no-tabs m-page su">
      ${steps}
      ${su.step === 'library' ? setupLibraryHtml() : setupPrefsHtml()}
    </div>
    ${su.step === 'library' ? kindSheet(state.courses, setupPick) : ''}`;
  }
  window.scrollTo(0, y);
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  const each = (sel, fn) => root.querySelectorAll(sel).forEach((el) => { el.onclick = () => fn(el); });
  const again = () => { if (state.setup === su) renderSetup(); };

  on('su-next', () => { su.step = 'library'; renderSetup(); });
  on('su-cancel', () => { state.setup = null; state._lastTab = null; render(); });

  // Montar sua biblioteca
  on('su-none-toggle', () => { su.showNone = !su.showNone; again(); });
  each('[data-su-kind]', (el) => { state.kindPick = el.dataset.suKind; again(); });
  each('[data-su-hide]', (el) => { su.touched[el.dataset.suHide] = 'none'; again(); });
  each('[data-ks-close]', () => { state.kindPick = null; again(); });
  each('[data-ks-pick]', (el) => { if (state.kindPick) su.touched[state.kindPick] = el.dataset.ksPick; state.kindPick = null; again(); });
  on('su-later', () => { setupAnswered(); su.step = 'prefs'; renderSetup(); });
  on('su-ok', async () => {
    const todo = setupList().map((c) => [c, setupPick(c)]).filter(([c, k]) => k !== selKind(c));
    su.busy = true; renderSetup();
    for (const [c, k] of todo) { try { await api.setKind(c.id, k); } catch (err) { console.warn('setKind failed:', c.id, err); } }
    if (todo.length) { try { state.courses = await api.listCourses(); } catch {} state._newsHome = false; }
    su.busy = false; su.touched = {};
    setupAnswered();
    if (state.setup === su) { su.step = 'prefs'; renderSetup(); }
  });

  // Preferências (as mesmas configurações da tela Conta)
  on('su-wifi', async () => { state.settings = await api.setSettings({ wifiOnly: !state.settings.wifiOnly }); again(); });
  on('su-dlwifi', () => { dlSetWifiOnly(!dlWifiOnly()); again(); });
  each('[data-su-cover]', (el) => { setCoverMode(el.dataset.suCover); again(); });
  each('[data-su-lang]', async (el) => { state.lang = el.dataset.suLang; try { state.settings = await api.setSettings({ lang: state.lang }); } catch {} again(); });
  each('[data-su-theme]', (el) => { localStorage.setItem('lectern-theme', el.dataset.suTheme); applyTheme(); again(); });
  on('su-back', () => { su.step = 'library'; renderSetup(); });
  on('su-done', finishSetup);
}

// Dicas do Início: uma por vez, cada uma some para sempre no "Entendi". Só aparece a que faz sentido agora
// (sem vídeo não há "continuar"; sem canal de notícias/fotos/áudio não há Explorar).
const TIPS = ['continue', 'explore', 'libraries'];
const TIP_TARGET = { continue: '.hh-play', explore: '.m-tab[data-tab="news"]', libraries: '.m-tab[data-tab="libraries"]' };
const TIP_ICON = { continue: 'play', explore: 'news', libraries: 'libraries' };
const pendingTips = () => (localStorage.getItem('lectern-tips') || '').split(',').filter((x) => TIPS.includes(x));
function curTip() {
  if (state.tab !== 'home' || state.homeQuery || state.homeSearchOpen) return null;
  const fits = { continue: () => shownVideos().length > 0, explore: () => exploreSegs().length > 0, libraries: () => true };
  return pendingTips().find((id) => fits[id]()) || null;
}
function tipHtml() {
  const id = curTip();
  if (!id) return '';
  return `<aside class="tip" data-tip="${id}" role="status"><i class="tip-ic">${icons[TIP_ICON[id]](20)}</i><div class="tip-tx"><b>${t('m.tip.' + id + '.t')}</b><span>${t('m.tip.' + id + '.d')}</span></div><button id="tip-ok" class="m-btn sm">${t('m.tip.ok')}</button></aside>`;
}
function bindTip() {
  const el = root.querySelector('.tip');
  if (!el) return;
  const id = el.dataset.tip;
  root.querySelector(TIP_TARGET[id])?.classList.add('tip-target');
  document.getElementById('tip-ok').onclick = () => {
    localStorage.setItem('lectern-tips', pendingTips().filter((x) => x !== id).join(','));
    const y = window.scrollY; render(); window.scrollTo(0, y);
  };
}

const tmdbLink = (path, label) => `<a href="https://www.themoviedb.org/${path}" target="_blank" rel="noopener">${label}</a>`;
const EMAIL_RE = /^\S+@\S+\.\S+$/;

// telefone vindo da conta Lectern (outro aparelho): preenche o campo se este aparelho ainda não tem
async function hydratePhone() {
  if (localStorage.getItem('lectern-phone')) return;
  let p = '';
  try { p = await api.getPhone(); } catch {}
  const el = document.getElementById('l-val');
  if (!p || !el || el.value || state.loginKind !== 'phone') return;
  const cc = document.getElementById('l-cc');
  const own = (cc && cc.value) || '+55';
  if (p.startsWith(own)) { el.value = p.slice(own.length); } else { el.value = p; } // número com outro código fica inteiro (+...)
}

function accSummaryText() {
  const s = state.accSummary || {};
  return [t('m.account.sumProgress'), s.tmdb && 'TMDB', s.telegramKeys && 'API ID/Hash', s.phone && t('m.account.sumPhone')].filter(Boolean).join(', ');
}

// Login da TV: um QR só. O celular lê (Conta > Conectar uma TV, ou o próprio Telegram) e a TV entra sozinha.
function renderTvQr() {
  const q = state.tvQr;
  const err = state.tvQrErr ? t('m.tv.qrErr', { msg: state.tvQrErr }) : state.loginErr;
  state._lfKey = null;
  root.innerHTML = `
    <div class="m-app no-tabs tvq">
      <div class="tvq-left">
        <div class="tvq-brand"><div class="m-login-mark">${icons.mark(42)}</div>Lectern</div>
        <h1>${t('m.tv.qrT')}</h1>
        <ol class="tvq-steps"><li>${t('m.tv.qr1')}</li><li>${t('m.tv.qr2')}</li><li>${t('m.tv.qr3')}</li></ol>
        <p class="tvq-alt">${t('m.tv.qrTg')}</p>
        ${err ? `<div class="m-err" role="alert">${esc(err)}</div>` : ''}
        <div class="tvq-actions">
          ${state.tvQrErr ? `<button id="tvq-retry" class="m-btn">${t('m.tv.qrRetry')}</button>` : ''}
          <button id="tvq-phone" class="m-btn secondary">${t('m.tv.qrPhone')}</button>
        </div>
      </div>
      <div class="tvq-right">
        <div class="tvq-qr">${q ? qrSvg(buildLoginUrl(q.token)) : state.tvQrErr ? '' : '<div class="m-spinner"></div>'}</div>
        ${q && q.code ? `<div class="tvq-code"><small>${t('m.tv.qrCode')}</small><b>${q.code}</b></div>` : `<p class="tvq-note">${t(state.sync && state.sync.email ? 'm.tv.qrWait' : 'm.tv.qrNoAcc')}</p>`}
      </div>
    </div>`;
  window.scrollTo(0, 0);
  document.getElementById('tvq-retry')?.addEventListener('click', () => { state.loginErr = ''; startTgLogin(); });
  document.getElementById('tvq-phone').onclick = async () => {
    await api.qrLoginStop();
    state.loginVia = 'phone'; state.loginErr = ''; state.loginKind = 'phone';
    renderLogin();
    api.login();
  };
}

function renderLogin() {
  const step = state.loginStep;
  if (TV && step === 2 && state.loginVia === 'qr') return renderTvQr();
  const up = step === 0 && state.loginMode === 'up';
  // redesenhar a tela (erro, "conectando") não pode apagar o que a pessoa já digitou
  const formKey = step === 0 ? '0' : step + ':' + state.loginKind;
  const keep = {};
  if (state._lfKey === formKey) root.querySelectorAll('.m-login input[id]').forEach((i) => { keep[i.id] = i.value; });
  state._lfKey = formKey;
  const eye = (id) => `<button type="button" class="m-pw-eye" data-eye="${id}" aria-label="${t('m.login.showPw')}">${icons.eye()}</button>`;
  const title = up ? t('m.login.upTitle') : step === 0 ? t('m.login.accTitle') : step === 1 ? t('m.login.apiTitle') : state.loginKind === 'phone' ? t('m.login.phoneTitle') : state.loginKind === 'code' ? t('m.login.codeTitle') : t('m.login.pwTitle');
  const sub = up ? t('m.login.upSub') : step === 0 ? t('m.login.accSub') : step === 1 ? t('m.login.apiSub') : state.loginKind === 'phone' ? t('m.login.phoneSub') : state.loginKind === 'code' ? t('m.login.codeSub') : (state.loginHint || t('m.login.pwSub'));
  const dis = state.loginBusy ? 'disabled' : '';
  const field = (id, label, attrs, pw) => {
    const input = `<input id="${id}" class="m-input" aria-label="${label}" ${attrs}>`; // o teclado da TV lê o aria-label
    return `<div class="wl-field"><label for="${id}">${label}</label>${pw ? `<div class="m-pw">${input}${eye(id)}</div>` : input}</div>`;
  };
  const form = step === 0 ? `
            ${field('l-email', t('m.account.email'), 'type="email" autocomplete="email"')}
            ${field('l-pass', t('m.account.password'), `type="password" autocomplete="${up ? 'new-password' : 'current-password'}"`, true)}
            ${up ? field('l-pass2', t('m.login.pass2'), 'type="password" autocomplete="new-password"', true) : `<button id="l-forgot" type="button" class="m-link wl-forgot" ${dis}>${t('m.login.forgot')}</button>`}`
    : step === 1 ? `
            ${field('l-api-id', 'API ID', 'inputmode="numeric" placeholder="12345678"')}
            ${field('l-api-hash', 'API Hash', 'autocomplete="off"')}
            <button id="l-guide" type="button" class="m-link wl-forgot">${t('m.ob.guide')}</button>`
    : state.loginKind === 'phone' ? `
            <div class="m-phone">
              ${field('l-cc', t('m.login.cc'), `type="tel" inputmode="tel" value="${esc(localStorage.getItem('lectern-cc') || '+55')}"`)}
              ${field('l-val', t('m.login.phone'), `type="tel" inputmode="tel" autocomplete="tel-national" placeholder="${t('m.login.phonePh')}" value="${esc(localStorage.getItem('lectern-phone') || '')}"`)}
            </div>`
    : state.loginKind === 'code' ? field('l-val', t('m.login.codePh'), 'inputmode="numeric" autocomplete="one-time-code"')
    : field('l-val', t('m.login.pwPh'), 'type="password" autocomplete="current-password"', true);
  const phone = step >= 2 && state.loginKind === 'phone';
  root.innerHTML = wlShell({ cls: 'm-login', top: step < 2 && !TV ? wlBack('l-back') : '', body: `
        ${step >= 1 ? `<div class="m-steps">${[1, 2, 3].map((n) => `<div class="m-step ${step >= n ? 'active' : ''}"></div>`).join('')}</div>` : ''}
        <h1 class="wl-title">${title}</h1>
        <p class="wl-sub">${esc(sub)}</p>
        <div class="m-stack">${form}
          <div class="m-err" role="alert">${esc(state.loginErr)}</div>
          ${state.loginMsg ? `<div class="m-ok" role="status">${esc(state.loginMsg)}</div>` : ''}
          <button id="l-btn" class="m-btn" ${dis}>
            ${state.loginBusy ? `<span class="m-spin"></span>${t('m.login.connecting')}` : up ? t('m.account.create') : step === 0 ? t('m.account.signIn') : t('m.login.next')}
          </button>
          ${TV && phone && api.qrLoginStart ? `<button id="l-qr" class="m-btn secondary" ${dis}>${t('m.tv.qrBack')}</button>` : ''}
          ${step === 0 ? `
            <button id="l-mode" class="m-btn secondary" ${dis}>${up ? t('m.login.haveAccount') : t('m.account.create')}</button>
            <button id="l-skip" class="m-link">${t('m.login.skip')}</button>
          ` : ''}
          ${phone ? `<div class="m-why">
              <b>${t('m.login.whyT')}</b>
              <p>${t('m.login.why1')}</p>
              <ul class="m-checks"><li>${t('m.login.whyYes')}</li><li class="no">${t('m.login.whyNo1')}</li><li class="no">${t('m.login.whyNo2')}</li></ul>
            </div>` : `<p class="wl-note">${step === 0 ? t('m.login.accNote') : step === 1 ? t('m.login.apiHelp') : t('m.login.privacy')}</p>`}
        </div>` });
  for (const [id, v] of Object.entries(keep)) { const el = document.getElementById(id); if (el) el.value = v; }
  root.querySelectorAll('[data-eye]').forEach((b) => { b.onclick = () => { const i = document.getElementById(b.dataset.eye); i.type = i.type === 'password' ? 'text' : 'password'; i.focus(); }; });
  root.querySelectorAll('.m-login input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); document.getElementById('l-btn').click(); } }));

  const goTelegram = async () => {
    // com a conta, o API ID/Hash vêm da nuvem: só falta o telefone
    const st = await api.state();
    if (st.hasCredentials) {
      await api.init();
      startTgLogin();
    } else {
      state.loginStep = 1;
      renderLogin();
    }
  };
  const accountAuth = async (create) => {
    const email = document.getElementById('l-email').value.trim();
    const pass = document.getElementById('l-pass').value;
    state.loginMsg = '';
    if (!email || !pass) { state.loginErr = t('m.login.accMissing'); return renderLogin(); }
    if (!EMAIL_RE.test(email)) { state.loginErr = t('m.login.accEmailBad'); return renderLogin(); }
    if (create && pass.length < 6) { state.loginErr = t('m.login.accWeak'); return renderLogin(); }
    if (create && pass !== document.getElementById('l-pass2').value) { state.loginErr = t('m.login.accMismatch'); return renderLogin(); }
    state.loginBusy = true; state.loginErr = ''; renderLogin();
    try {
      await api.syncSignIn(email, pass, create);
      state.loginBusy = false;
      await goTelegram();
    } catch (err) {
      state.loginBusy = false;
      state.loginErr = /INVALID_LOGIN|INVALID_PASSWORD|EMAIL_NOT_FOUND/.test(err.message) ? t('m.login.accBad') : /EMAIL_EXISTS/.test(err.message) ? t('m.login.accExists') : /WEAK_PASSWORD/.test(err.message) ? t('m.login.accWeak') : err.message;
      renderLogin();
    }
  };

  if (step >= 2 && !TV) document.getElementById('l-val')?.focus();
  document.getElementById('l-qr')?.addEventListener('click', () => { state.loginErr = ''; startTgLogin(); });
  if (step >= 2 && state.loginKind === 'phone') hydratePhone();
  document.getElementById('l-back')?.addEventListener('click', () => {
    if (state.loginBusy) return;
    state.loginErr = ''; state.loginMsg = '';
    if (step === 1) { state.loginStep = 0; renderLogin(); } else { state.onboard = 'welcome'; renderOnboard(); }
  });
  document.getElementById('l-guide')?.addEventListener('click', () => { state.onboard = 'keys'; renderOnboard(); });
  document.getElementById('l-skip')?.addEventListener('click', () => { state.loginStep = 1; state.loginErr = ''; renderLogin(); });
  document.getElementById('l-mode')?.addEventListener('click', () => { state.loginMode = up ? 'in' : 'up'; state.loginErr = ''; state.loginMsg = ''; renderLogin(); });
  document.getElementById('l-forgot')?.addEventListener('click', async () => {
    const email = document.getElementById('l-email').value.trim();
    state.loginMsg = '';
    if (!EMAIL_RE.test(email)) { state.loginErr = t('m.login.forgotNeedEmail'); return renderLogin(); }
    state.loginBusy = true; state.loginErr = ''; renderLogin();
    try { await api.syncResetPassword(email); state.loginMsg = t('m.login.forgotSent', { email }); }
    catch (err) { if (/EMAIL_NOT_FOUND/.test(err.message)) state.loginMsg = t('m.login.forgotSent', { email }); else state.loginErr = err.message; } // não conta se o e-mail tem conta
    state.loginBusy = false;
    renderLogin();
  });
  document.getElementById('l-btn').onclick = async () => {
    state.loginErr = '';
    if (step === 0) return accountAuth(up);
    if (step === 1) {
      const id = document.getElementById('l-api-id').value.trim();
      const hash = document.getElementById('l-api-hash').value.trim();
      if (!id || !hash) { state.loginErr = 'API ID / Hash'; return renderLogin(); }
      await api.saveCredentials(id, hash);
      await api.init();
      startTgLogin();
      return;
    }
    let val = document.getElementById('l-val').value.trim();
    if (!val) return;
    if (state.loginKind === 'phone') {
      // o código do país já vem preenchido (+55): a pessoa digita só DDD + número
      const cc = (document.getElementById('l-cc')?.value || '').replace(/\D/g, '') || '55';
      if (val.startsWith('+')) val = '+' + val.replace(/\D/g, '');
      else {
        let d = val.replace(/\D/g, '').replace(/^0+/, '');
        if (d.startsWith(cc) && d.length > 11) d = d.slice(cc.length); // já digitou o código junto
        val = '+' + cc + d;
      }
      localStorage.setItem('lectern-cc', '+' + cc);
      localStorage.setItem('lectern-phone', val.replace(/^\+/, '').slice(cc.length)); // lembra neste aparelho
      api.setPhone(val).catch(() => {}); // e na conta Lectern, se estiver logada
    }
    state.loginBusy = true;
    renderLogin();
    await api.submit(state.loginKind, val);
  };
}

function renderTabs() {
  // Na TV, o primeiro corte tem só Início, Vídeos, Buscar e Conta.
  const items = TV ? [['home', icons.home(), t('m.nav.home')], ['courses', icons.video(), t('m.nav.courses')], ['search', icons.search(), t('m.tv.search')], ['account', icons.account(), t('m.nav.account')]] : [
    ['home', icons.home(), t('m.nav.home')],
    ['courses', icons.video(), t('m.nav.courses')],
    ['reading', icons.reading(), t('m.nav.reading')],
    ...(exploreSegs().length ? [['news', icons.news(), exploreSegs().length > 1 ? t('m.nav.explore') : t('m.nav.' + exploreSegs()[0])]] : []),
    ['libraries', icons.libraries(), t('m.nav.libraries')],
    ['account', icons.account(), t('m.nav.account')],
  ];
  return `
    <nav class="m-tabs">
      <span class="m-rail-mark" aria-hidden="true">${icons.mark(40)}</span>
      ${items.map(([id, icon, label]) => `
        <button class="m-tab ${state.tab === id ? 'active' : ''}" data-tab="${id}">
          <i class="m-tab-ic">${icon}</i><span>${label}</span>
        </button>
      `).join('')}
    </nav>
  `;
}

// O que conta como curso: canal com índice de curso OU marcado como biblioteca, que tenha vídeos
// (count !== 0) e que a pessoa não tenha escondido. Todo o resto só aparece em Bibliotecas.
const isFeed = (c) => ['news', 'deals', 'recipes', 'jobs'].includes(c.kind); // canais de texto
function isShown(c) { return c.kind === 'comic' || isFeed(c) || c.kind === 'photos' || c.kind === 'audio' ? !c.hidden : (c.index === true && c.count !== 0 && !c.hidden); }
function shownCourses() { return state.courses.filter((c) => isShown(c) && !isFeed(c) && c.kind !== 'photos' && c.kind !== 'audio'); }
function shownPhotos() { return state.courses.filter((c) => c.kind === 'photos' && !c.hidden); }
function shownAudio() { return state.courses.filter((c) => c.kind === 'audio' && !c.hidden); }
// Seções da aba Explorar que têm canal: Notícias (e promoções), Fotos e Áudio.
function exploreSegs() { return [...(shownNews().length ? ['news'] : []), ...(shownPhotos().length ? ['photos'] : []), ...(shownAudio().length ? ['audio'] : [])]; }
function shownNews() { return state.courses.filter((c) => isFeed(c) && !c.hidden); }
function shownVideos() { return shownCourses().filter((c) => c.kind !== 'comic'); }
function shownComics() { return shownCourses().filter((c) => c.kind === 'comic'); }
// Capas chegam pelo Service Worker. Logo após instalar/atualizar o app ele ainda não controla a página e
// o 1º pedido falha: tenta de novo algumas vezes antes de desistir (aí fica o degradê com as iniciais).
document.addEventListener('load', (e) => { const im = e.target; if (im instanceof HTMLImageElement && im.hasAttribute('data-cover')) im.classList.add('ok'); }, true);
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.hasAttribute('data-cover')) return;
  const tries = Number(img.dataset.tries || 0);
  if (tries >= 3) { img.style.display = 'none'; return; }
  img.dataset.tries = String(tries + 1);
  const base = img.getAttribute('src').split('?')[0];
  setTimeout(() => { img.src = base + '?r=' + Date.now(); }, 900 * (tries + 1));
}, true);

const KINDS = ['course', 'movie', 'series', 'anime', 'video', 'sports', 'comic'];

// Capa sem imagem: um desenho pelo tipo e pelo título (covers.js). Na TV fica o degradê com as iniciais, mais leve para ela.
function hueOf(s) { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; }
function coverBg(c, as) { // `as`: tipo ainda não confirmado (Montar sua biblioteca)
  if (!TV) { const k = as || selKind(c); return coverArt(c.title || c.id, k === 'none' ? c.kind || 'course' : k); }
  const h = hueOf(c.title || c.id); return `linear-gradient(155deg, hsl(${h} 52% 36%), hsl(${(h + 42) % 360} 58% 14%))`;
}
const heroBg = (c) => TV ? coverBg(c) : coverTint(c.title || c.id);
function initialsOf(title) {
  if (!TV) return ''; // o desenho da capa dispensa as iniciais
  const w = String(title || '?').replace(/^[#\d.\s\-_|]+/, '').split(/\s+/).filter(Boolean);
  return (((w[0] || '?')[0] || '?') + ((w[1] || '')[0] || '')).toUpperCase();
}
// Na TV (1 GB de memória) as capas dos cartões usam a foto pequena do canal e só carregam quando aparecem.
const TV_IMG = TV ? ' loading="lazy" decoding="async"' : '';
function coverInner(c, big = true, bg = coverBg(c)) {
  return `<div class="m-cover-fallback" style="background:${bg}"><span>${esc(initialsOf(c.title))}</span></div><img src="${avatarUrl(c.id, big)}" alt="" data-cover="1"${TV_IMG}>`;
}

// ---- Prateleiras ----
// Celular e tablet: todos os cartões e rolagem nativa, como sempre. TV: só os primeiros cartões entram no DOM, num
// trilho que desliza por `transform` (tv.js); os outros entram quando o foco chega perto, e as prateleiras de
// baixo só são montadas quando o foco se aproxima. `grid`: a grade de Vídeos filtrada, que cresce do mesmo jeito.
const TV_FIRST = 8, TV_STEP = 8, TV_GRID_FIRST = 36, TV_GRID_STEP = 24, TV_SHELVES_FIRST = 3;
let tvShelves = [];
const tvShelfCount = {}; // aba#índice → cartões já montados (um redesenho não encolhe a prateleira nem perde o foco)
function shelf(items, fn, grid) {
  if (!TV) return `<div class="${grid ? 'sv-grid' : 'm-carousel'}">${items.map(fn).join('')}</div>`;
  const i = tvShelves.push({ items, fn }) - 1;
  const had = tvShelfCount[state.tab + '#' + i];
  const n = Math.min(items.length, had || (grid ? TV_GRID_FIRST : i < TV_SHELVES_FIRST ? TV_FIRST : 0));
  const cards = items.slice(0, n).map(fn).join('');
  return grid ? `<div class="sv-grid" data-tv-shelf="${i}">${cards}</div>` : `<div class="m-carousel" data-tv-shelf="${i}"><div class="tv-track">${cards}</div></div>`;
}
const tvShelfBox = (sh) => sh.querySelector('.tv-track') || sh;
function tvShelfGrow(sh, upTo) {
  const sdef = tvShelves[Number(sh.dataset.tvShelf)];
  if (!sdef) return;
  const box = tvShelfBox(sh), have = box.children.length, n = Math.min(sdef.items.length, upTo);
  if (n <= have) return;
  box.insertAdjacentHTML('beforeend', sdef.items.slice(have, n).map(sdef.fn).join(''));
  for (let i = have; i < n; i++) bindOpenCourse(box.children[i]);
  tvShelfCount[state.tab + '#' + sh.dataset.tvShelf] = n;
}
// Chamado pelo tv.js a cada mudança de foco (sem redesenhar a tela).
function tvOnFocus(el) {
  const tg = el.closest('[data-tvf-grid]');
  if (tg) { tvfGrow(tg, el); return; }
  if (el.closest('.tvf-row')) { tvfInfo(el); return; }
  const sh = el.closest('[data-tv-shelf]');
  if (!sh) return;
  const box = tvShelfBox(sh), grid = box === sh, cards = box.children;
  const pos = Array.prototype.indexOf.call(cards, el.closest('[data-tv-shelf] > *, .tv-track > *'));
  if (pos >= cards.length - (grid ? 12 : 3)) tvShelfGrow(sh, cards.length + (grid ? TV_GRID_STEP : TV_STEP));
  const idx = Number(sh.dataset.tvShelf);
  for (const k of [idx + 1, idx + 2]) { const nx = root.querySelector(`[data-tv-shelf="${k}"]`); if (nx && !tvShelfBox(nx).children.length) tvShelfGrow(nx, TV_FIRST); }
  // capas longe do foco soltam a imagem (memória); perto dele, voltam
  const far = grid ? 60 : 12;
  for (let i = 0; i < cards.length; i++) {
    const img = cards[i].querySelector('img[data-cover]');
    if (!img) continue;
    const src = img.getAttribute('src');
    if (Math.abs(i - pos) > far) { if (src) { img.dataset.src = src; img.removeAttribute('src'); } }
    else if (!src && img.dataset.src) img.setAttribute('src', img.dataset.src);
  }
}
let bindOpenCourse = () => {};
// Palavra certa por tipo de canal: série/anime = episódio, vídeo = vídeo, o resto = aula.
const unitSuffix = (c) => (c && (c.kind === 'series' || c.kind === 'anime') ? '.ep' : c && c.kind === 'video' ? '.vid' : '');
const tk = (c, key, vars) => { const k = key + unitSuffix(c); const r = t(k, vars); return r === k ? t(key, vars) : r; };
function countKey(c) { return c.kind === 'movie' ? 'm.card.movies' : (c.kind === 'series' || c.kind === 'anime') ? 'm.card.episodes' : (c.kind === 'video' || c.kind === 'sports') ? 'm.card.videos' : 'm.card.lessons'; }
// Texto do destaque da Início conforme o tipo do canal (filmes, episódios, vídeos ou aulas).
function heroSubKey(c) { return c.kind === 'movie' ? 'm.home.heroSub.movies' : (c.kind === 'series' || c.kind === 'anime') ? 'm.home.heroSub.episodes' : (c.kind === 'video' || c.kind === 'sports') ? 'm.home.heroSub.videos' : 'm.home.heroSub'; }
function metaOf(c, pct) { return pct > 0 ? `${pct}%` : (c.count ? t(countKey(c), { n: c.count }) : ''); }
function agoText(ts) {
  if (!ts) return '';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  const rtf = new Intl.RelativeTimeFormat(state.lang === 'pt' ? 'pt-BR' : state.lang, { numeric: 'auto' });
  if (s < 60) return rtf.format(0, 'second');
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  return rtf.format(-Math.round(s / 86400), 'day');
}
function settingRow(title, hint, control) {
  return `<div class="m-setting"><div class="m-setting-text"><div class="m-setting-title">${title}</div>${hint ? `<div class="m-setting-hint">${hint}</div>` : ''}</div>${control}</div>`;
}
function kindOf(c) { return KINDS.includes(c.kind) ? c.kind : 'course'; }
function kindsPresent() { const have = new Set(shownCourses().map(kindOf)); return KINDS.filter((k) => have.has(k)); }
function videoKindsPresent() { return kindsPresent().filter((k) => k !== 'comic'); }
// ---- Favoritos: um coração em tudo (canais, aulas/filmes, quadrinhos); sincroniza com a conta ----
const isFav = (key) => !!state.favs[key];
const favBtn = (key) => `<span class="m-fav${isFav(key) ? ' on' : ''}" role="button" tabindex="0" data-fav="${esc(key)}" aria-label="${esc(t('m.fav.toggle'))}" aria-pressed="${isFav(key)}">${FAV_ICON}</span>`;
const FAV_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 5 6.3 5c2 0 3.4 1 4.2 2.3h3C14.3 6 15.7 5 17.7 5 21 5 23.1 8.3 21.6 11.7 19.5 16.4 12 21 12 21z"/></svg>';
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-fav]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const key = b.dataset.fav;
  const on = !state.favs[key];
  if (on) state.favs[key] = 1; else delete state.favs[key];
  Promise.resolve(api.setFavorite(key, on, b.dataset.title)).then(async () => {
    if (api.getFavoriteLessons) state.favLessons = await api.getFavoriteLessons();
    if (api.getFavoriteComics) state.favComics = await api.getFavoriteComics();
    // na tela Início, a linha de favoritos acompanha na hora (mantendo a rolagem)
    if (state.tab === 'home' && !state.activeCourse && !state.playerLesson && !document.body.classList.contains('cr-open')) { const y = window.scrollY; render(); window.scrollTo(0, y); }
  });
  document.querySelectorAll(`[data-fav="${CSS.escape(key)}"]`).forEach((x) => { x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); });
  window.dispatchEvent(new CustomEvent('lectern:fav', { detail: { key, on } }));
  // se a tela está filtrada por favoritos, o item que perdeu o coração sai da lista
  if (!on && ((state.activeCourse && state.lessonFav) || (!state.activeCourse && state.coursesFilter === 'favs' && state.tab === 'courses'))) render();
}, true);

document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-dismiss]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  state.dismissed = state.dismissed || {};
  state.dismissed[b.dataset.dismiss] = Date.now() + 1;
  Promise.resolve(api.dismissCourse(b.dataset.dismiss)).catch(() => {});
  const y = window.scrollY; render(); window.scrollTo(0, y);
}, true);

// Miniatura do canal para as linhas do Início (continuar lendo, favoritos, busca).
function rowThumb(courseId) {
  const c = state.courses.find((x) => x.id === courseId) || { id: courseId, title: '' };
  return `<span class="m-fr-thumb" style="background:${coverBg(c)}">${esc(initialsOf(c.title))}<img src="${avatarUrl(c.id, false)}" alt="" data-cover="1"></span>`;
}
const courseTitle = (courseId) => { const c = state.courses.find((x) => x.id === courseId); return c ? c.title : ''; };

function cardHtml(c, cls) {
  const pct = coursePct(c.id);
  const started = pct > 0 || courseStarted(c.id);
  return `
    <div class="m-car-item" data-open-course="${esc(c.id)}">
      <div class="m-car-cover">
        ${coverInner(c, !TV)}
        ${favBtn('c:' + c.id)}
        ${cls === 'dis' && !TV ? `<span class="m-dismiss" role="button" tabindex="0" data-dismiss="${esc(c.id)}" aria-label="${esc(t('m.home.dismiss'))}" title="${esc(t('m.home.dismiss'))}">✕</span>` : ''}
        <div class="m-car-cap"><div class="m-car-name">${esc(c.title)}</div><div class="m-car-meta">${metaOf(c, pct)}</div></div>
        ${started ? `<div class="m-prog-bar"><div class="m-prog-fill" style="width:${Math.max(pct, 4)}%"></div></div>` : ''}
      </div>
    </div>`;
}
function channelStatus(c) {
  if (c.hidden) return 'hidden';
  if (c.kind === 'comic' || isFeed(c) || c.kind === 'photos' || c.kind === 'audio') return 'shown'; // aparece em Leitura ou Explorar
  if (c.index == null) return 'checking';
  if (c.index !== true) return 'other';
  if (c.count === 0) return 'noVideos';
  return state.library[c.id] ? 'library' : 'course';
}

// Progresso do destaque em tracinhos: um por aula (ou por grupo de aulas, quando são muitas).
// Os já vistos ficam claros e o próximo sai um pouco da fila. Com um item só (um filme) continua a barra.
function heroProgress(done, total, pct) {
  if (!(total > 1)) return `<div class="hh-prog"><i style="width:${Math.max(pct, 2)}%"></i></div>`;
  const n = Math.min(total, 48), cur = done >= total ? n : Math.min(n - 1, Math.floor(done / (total / n)));
  let h = '';
  for (let i = 0; i < n; i++) h += `<i${i < cur ? ' class="d"' : i === cur ? ' class="n"' : ''} style="--k:${i}"></i>`;
  return `<div class="hh-spines" style="--w:${Math.max(5, Math.min(14, Math.floor(340 / n) - 2))}px" aria-hidden="true">${h}</div>`;
}

function renderHome() {
  const courses = TV ? shownVideos() : shownCourses(); // na TV a leitura fica de fora
  const videos = shownVideos();
  const lastCourse = state.last ? videos.find((c) => c.id === state.last.courseId) || videos[0] : videos[0];
  const lastPct = lastCourse ? coursePct(lastCourse.id) : 0;
  const lc = lastCourse ? courseCounts(lastCourse.id) : { done: 0, total: 0 };
  const lcl = lastCourse ? (state.cachedLessons?.[lastCourse.id] || []) : [];
  const lpm = lastCourse ? (state.progress[lastCourse.id] || {}) : {};
  const lastNext = lcl.find((l) => lpm[l.id] && !lpm[l.id].done) || lcl.find((l) => !(lpm[l.id] && lpm[l.id].done));
  const more = videos.filter((c) => courseStarted(c.id) && !courseDismissed(c.id) && coursePct(c.id) < 100 && (!lastCourse || c.id !== lastCourse.id)).slice(0, 12);
  const onTop = new Set(more.map((c) => c.id).concat(lastCourse ? [lastCourse.id] : []));
  const hour = new Date().getHours();
  const greet = t(hour < 12 ? 'm.home.morning' : hour < 18 ? 'm.home.afternoon' : 'm.home.evening');
  const firstName = String((state.me && state.me.name) || '').trim().split(/\s+/)[0];
  const streakText = state.streak === 1 ? t('m.home.streakOne') : t('m.home.streak', { n: state.streak });
  const q = (state.homeQuery || '').trim().toLowerCase();
  const kinds = TV ? videoKindsPresent() : kindsPresent();
  const onShelf = (items, fn) => (TV ? shelf(items, fn) : `<div class="hm-shelf">${shelf(items, fn)}</div>`); // as capas ficam em pé numa prateleira
  const top = `
      <div class="m-topbar">
        <span class="m-mark${state._markShown ? '' : ' draw'}" aria-hidden="true">${icons.mark(34)}</span>
        <div class="m-greet"><small>${firstName ? greet + ',' : 'Lectern'}</small><b>${esc(firstName || greet)}</b></div>
        ${state.streak >= 1 ? `<div class="m-streak" title="${esc(streakText)}" aria-label="${esc(streakText)}">🔥 ${state.streak}</div>` : ''}
        ${courses.length ? `<button class="m-avatar-btn m-ghost" id="btn-h-search" aria-label="${t('m.home.search')}">${icons.search()}</button>` : ''}
        <button class="m-avatar-btn" id="btn-go-account" aria-label="${t('m.nav.account')}">${icons.account()}</button>
      </div>
      ${courses.length && (state.homeSearchOpen || state.homeQuery) ? `<div class="m-home-search">${icons.search()}<input id="h-search" class="m-input" type="search" enterkeyhint="search" placeholder="${t('m.home.search')}" value="${esc(state.homeQuery || '')}"></div>` : ''}`;

  if (q) {
    const found = courses.filter((c) => String(c.title || '').toLowerCase().includes(q)).slice(0, 40);
    return `
    <div class="m-page">${top}
      <div class="m-fav-list" style="margin-top:12px">${found.map((c) => `<div class="m-fav-row" data-open-course="${esc(c.id)}">${rowThumb(c.id)}<span class="m-fr-text"><b>${esc(c.title)}</b><small>${t('m.kind.' + kindOf(c))}${c.count ? ' · ' + t(countKey(c), { n: c.count }) : ''}</small></span></div>`).join('') || `<p class="m-muted">${t('m.home.noResults')}</p>`}</div>
    </div>`;
  }

  const heroHtml = lastCourse ? `
    <section class="hh">
      <div class="hh-bg" style="background:${heroBg(lastCourse)}"><img src="${avatarUrl(lastCourse.id, true)}" alt="" data-cover="1"></div>
      <div class="hh-shade"></div>
      <div class="hh-inner">${top}
        <div class="hh-main">
          <div class="hh-text">
            <div class="hh-eyebrow"><b>${t('m.home.continue')}</b><span>${t('m.kind.' + kindOf(lastCourse))}</span></div>
            <h2 class="hh-title" data-open-course="${esc(lastCourse.id)}">${esc(lastCourse.title)}</h2>
            <p class="hh-sub">${t(heroSubKey(lastCourse), { done: lc.done, total: lc.total, pct: lastPct })}</p>
            ${lastNext ? `<p class="hh-next">${t('m.home.heroNext', { title: esc(lastNext.title) })}</p>` : ''}
            ${heroProgress(lc.done, lc.total, lastPct)}
            <div class="hh-actions">
              <button class="hh-play" data-open-course="${esc(lastCourse.id)}">${icons.play(20)}<span>${t('m.course.continue')}</span></button>
              ${favBtn('c:' + lastCourse.id)}
            </div>
          </div>
          <div class="hh-stand"><div class="hh-poster" data-open-course="${esc(lastCourse.id)}" style="background:${coverBg(lastCourse)}"><span>${esc(initialsOf(lastCourse.title))}</span><img src="${avatarUrl(lastCourse.id, true)}" alt="" data-cover="1"><i class="hh-ribbon"></i></div></div>
        </div>
      </div>
    </section>` : '';

  return `
    ${heroHtml}
    <div class="m-page${lastCourse ? ' after-hh' : ''}">${lastCourse ? '' : top}
      ${TV ? '' : updateCardHtml()}

      ${(() => {
        if (!more.length) return '';
        return `<div class="m-sec-head"><h3 class="m-sec-title">${t('m.home.inProgress')}</h3></div>${onShelf(more, (c) => cardHtml(c, 'dis'))}`;
      })()}

      ${(() => {
        const rc = (state.recentComics || []).filter((l) => courses.some((c) => c.id === l.courseId));
        if (!rc.length) return '';
        return `<div class="m-sec-head"><h3 class="m-sec-title">${t('m.home.continueReading')}</h3></div>
          <div class="m-fav-list">${rc.slice(0, 3).map((l) => `<div class="m-fav-row" data-resume-comic="${esc(l.courseId)}|${esc(l.id)}" data-rtitle="${esc(l.title)}">${rowThumb(l.courseId)}<span class="m-fr-text"><b>${esc(l.title)}</b><small>${esc(t('m.comics.stoppedAt', { n: l.page + 1 }))}</small></span></div>`).join('')}</div>`;
      })()}

      ${(() => {
        const favs = courses.filter((c) => isFav('c:' + c.id));
        if (!favs.length) return '';
        return `
          <div class="m-sec-head"><h3 class="m-sec-title">${t('m.courses.favs')}</h3></div>
          ${onShelf(TV ? favs : favs.slice(0, 10), (c) => cardHtml(c))}`;
      })()}

      ${(() => {
        const top = TV ? [] : newsTop(state.courses, 3);
        if (!top.length) return '';
        const nm = new Map(shownNews().map((c) => [c.id, c.title]));
        return `<div class="m-sec-head"><h3 class="m-sec-title">${t('m.news.home')}</h3><button class="m-link" id="btn-home-news">${t('m.news.seeAll')}</button></div>
          <div class="m-fav-list nw-home">${top.map((n) => `<div class="m-fav-row nw-home-row" data-home-news="${esc(n.courseId)}:${n.id}"><span class="m-fr-text"><b>${esc(n.title || n.summary)}</b><small>${esc(nm.get(n.courseId) || '')} · ${esc(ago(n.date, state.lang))}</small></span></div>`).join('')}</div>`;
      })()}

      ${(() => {
        if (!kinds.length) return `<div class="m-empty-guide"><h3>${t('m.home.emptyTitle')}</h3><ol><li>${t('m.home.empty1')}</li><li>${t('m.home.empty2')}</li><li>${t('m.home.empty3')}</li></ol></div>`;
        const rows = kinds.map((k) => {
          // o que já está em "Continuar" / "Em andamento" não se repete aqui (a não ser que a seção ficasse vazia)
          const all = courses.filter((c) => kindOf(c) === k);
          const rest = all.filter((c) => !onTop.has(c.id));
          const items = rest.length ? rest : all;
          return `${TV ? '' : `<section class="home-kind" style="--n:${Math.min(items.length, 8)}">`}
            <div class="m-sec-head">
              <h3 class="m-sec-title">${t('m.kind.' + k)}</h3>
              <button class="m-link" data-see-kind="${k}">${t('m.home.seeAll')}</button>
            </div>
            ${onShelf(TV ? items : items.slice(0, 8), (c) => cardHtml(c))}${TV ? '' : '</section>'}`;
        }).join('');
        return TV ? rows : `<div class="home-kinds">${rows}</div>`;
      })()}
    </div>
  `;
}

// ---- Vídeos em estilo streaming: destaque grande + fileiras que deslizam. Com busca ou filtro, volta à grade. ----
function posterHtml(c) {
  const pct = coursePct(c.id);
  return `
    <div class="sv-poster" data-open-course="${esc(c.id)}">
      <div class="sv-poster-cover">${coverInner(c, !TV)}${favBtn('c:' + c.id)}
        ${pct > 0 && pct < 100 ? `<div class="m-prog-bar"><div class="m-prog-fill" style="width:${Math.max(pct, 4)}%"></div></div>` : ''}
      </div>
      <div class="sv-name">${esc(c.title)}</div>
      <div class="sv-meta">${metaOf(c, pct)}</div>
    </div>`;
}
function wideHtml(c) {
  const pct = coursePct(c.id);
  const lc = courseCounts(c.id);
  return `
    <div class="sv-wide" data-open-course="${esc(c.id)}">
      <div class="sv-wide-cover" style="background:${coverBg(c)}">
        <img src="${avatarUrl(c.id, !TV)}" alt="" data-cover="1"${TV_IMG}>
        <span class="sv-wide-play">${icons.play(16)}</span>
        <div class="m-prog-bar"><div class="m-prog-fill" style="width:${Math.max(pct, 4)}%"></div></div>
      </div>
      <div class="sv-name">${esc(c.title)}</div>
      <div class="sv-meta">${lc.total ? `${lc.done}/${lc.total} · ` : ''}${pct}%</div>
    </div>`;
}
function svRow(title, items, fn, kind) {
  if (!items.length) return '';
  return `<section class="sv-row${fn === wideHtml ? ' wide' : ''}"${TV ? '' : ` style="--n:${items.length}"`}><div class="m-sec-head"><h2 class="m-sec-title">${title}</h2>${kind ? `<button class="m-link" data-kind-filter="${kind}">${t('m.home.seeAll')}</button>` : ''}</div>
    ${shelf(items, fn)}</section>`;
}
function renderCourses() {
  const q = state.coursesQuery.toLowerCase();
  const filtering = !!q || state.kindFilter !== 'all' || state.coursesFilter !== 'all' || state.cSearchOpen;
  const vids = shownVideos();
  const chips = `<div class="m-chips sv-chips">
        ${['all', ...videoKindsPresent()].map((k) => `<button class="m-chip ${state.kindFilter === k ? 'active' : ''}" data-kind-filter="${k}">${t(k === 'all' ? 'm.home.all' : 'm.kind.' + k)}</button>`).join('')}
      </div>`;

  if (!filtering && vids.length) {
    const hero = (state.last && vids.find((c) => c.id === state.last.courseId)) || vids.find((c) => courseStarted(c.id) && coursePct(c.id) < 100) || vids[0];
    const hp = coursePct(hero.id);
    const hc = courseCounts(hero.id);
    const started = vids.filter((c) => courseStarted(c.id) && coursePct(c.id) < 100);
    const done = vids.filter((c) => coursePct(c.id) >= 100);
    const favs = vids.filter((c) => isFav('c:' + c.id));
    const tvHero = () => `
      <section class="sv-hero" style="background:${coverBg(hero)}">
        <img class="sv-hero-bg" src="${avatarUrl(hero.id, true)}" alt="" data-cover="1">
        <div class="sv-hero-shade"></div>
        <div class="sv-hero-art" aria-hidden="true">${coverInner(hero)}</div>
        <div class="sv-hero-top">${chips}<button class="sv-round" id="sv-search" aria-label="${t('m.courses.search')}">${icons.search()}</button></div>
        <div class="sv-hero-body">
          <div class="sv-eyebrow">${t('m.kind.' + kindOf(hero))}${hc.total ? ' · ' + t(countKey(hero), { n: hc.total }) : ''}</div>
          <h1 class="sv-hero-title">${esc(hero.title)}</h1>
          <div class="sv-hero-meta"><span>${hp > 0 ? t(heroSubKey(hero), { done: hc.done, total: hc.total, pct: hp }) : t('m.sv.notStarted')}</span></div>
          <div class="sv-hero-btns">
            <button class="sv-btn primary" data-open-course="${esc(hero.id)}">${icons.play(18)} ${hp > 0 ? t('m.course.continue') : t('m.sv.play')}</button>
            ${favBtn('c:' + hero.id)}
          </div>
        </div>
        <div class="m-prog-bar"><div class="m-prog-fill" style="width:${hp}%"></div></div>
      </section>`;
    return `
    <div class="sv-page">
      ${TV ? tvHero() : `<section class="hh">
        <div class="hh-bg" style="background:${heroBg(hero)}"><img src="${avatarUrl(hero.id, true)}" alt="" data-cover="1"></div>
        <div class="hh-shade"></div>
        <div class="hh-inner">
          <div class="sv-hero-top">${chips}<button class="sv-round" id="sv-search" aria-label="${t('m.courses.search')}">${icons.search()}</button></div>
          <div class="hh-main">
            <div class="hh-text">
              <div class="hh-eyebrow"><b>${t('m.kind.' + kindOf(hero))}</b>${hc.total ? `<span>${t(countKey(hero), { n: hc.total })}</span>` : ''}</div>
              <h1 class="hh-title" data-open-course="${esc(hero.id)}">${esc(hero.title)}</h1>
              <p class="hh-sub">${hp > 0 ? t(heroSubKey(hero), { done: hc.done, total: hc.total, pct: hp }) : t('m.sv.notStarted')}</p>
              ${heroProgress(hc.done, hc.total, hp)}
              <div class="hh-actions">
                <button class="hh-play" data-open-course="${esc(hero.id)}">${icons.play(20)}<span>${hp > 0 ? t('m.course.continue') : t('m.sv.play')}</span></button>
                ${favBtn('c:' + hero.id)}
              </div>
            </div>
            <div class="hh-stand" aria-hidden="true"><div class="hh-poster" data-open-course="${esc(hero.id)}" style="background:${coverBg(hero)}"><img src="${avatarUrl(hero.id, true)}" alt="" data-cover="1">${hp > 0 ? '<i class="hh-ribbon"></i>' : ''}</div></div>
          </div>
        </div>
      </section>`}
      <div class="sv-rows">
        ${svRow(t('m.sv.continue'), TV ? started : started.filter((c) => c.id !== hero.id), wideHtml)}
        ${videoKindsPresent().map((k) => svRow(t('m.kind.' + k), TV ? vids.filter((c) => kindOf(c) === k) : vids.filter((c) => kindOf(c) === k).slice(0, 20), posterHtml, k)).join('')}
        ${svRow(t('m.courses.favs'), favs, posterHtml)}
        ${svRow(t('m.sv.done'), done, posterHtml)}
      </div>
    </div>`;
  }

  const list = vids.filter((c) => {
    if (state.kindFilter !== 'all' && kindOf(c) !== state.kindFilter) return false;
    if (q && !c.title.toLowerCase().includes(q)) return false;
    const pct = coursePct(c.id);
    if (state.coursesFilter === 'inProgress') return courseStarted(c.id) && pct < 100;
    if (state.coursesFilter === 'done') return pct >= 100;
    if (state.coursesFilter === 'favs') return isFav('c:' + c.id);
    return true;
  });
  return `
    <div class="m-page">
      <h1 class="m-title">${t('m.nav.courses')}</h1>
      <input id="c-search" class="m-input" placeholder="${t('m.courses.search')}" value="${esc(state.coursesQuery)}">
      ${chips}
      <div class="m-seg" role="group">
        ${['all', 'inProgress', 'done', 'favs'].map((f) => `<button class="${state.coursesFilter === f ? 'active' : ''}" data-c-filter="${f}">${t('m.courses.' + f)}</button>`).join('')}
      </div>
      ${shelf(list, posterHtml, true)}
      ${list.length ? '' : `<p class="m-muted" style="margin-top:20px">${t('m.courses.empty')}</p>`}
    </div>`;
}

// ---- Busca do modo TV: teclado sempre na tela (o do webOS cobre a página) e os resultados ao lado ----
const plain = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const tvKb = () => (state.tvKb ||= { value: '', layout: 'grid' });
function tvSearchKey(key) { oskPress(tvKb(), key); render(); }
function renderTvSearch() {
  const raw = tvKb().value;
  const q = plain(raw).trim();
  const vids = shownVideos();
  const found = q ? vids.filter((c) => plain(c.title).includes(q)).slice(0, 40) : vids.filter((c) => courseStarted(c.id)).concat(vids.filter((c) => !courseStarted(c.id))).slice(0, 12);
  return `
    <div class="m-page tvs">
      <div class="tvs-left">
        <h1 class="m-title">${t('m.tv.search')}</h1>
        <div class="tvk-field">${raw ? `<span>${esc(raw)}</span>` : `<span class="tvk-ph">${t('m.tv.searchPh')}</span>`}<i class="tvk-caret"></i></div>
        ${oskKeysHtml(tvKb(), t)}
      </div>
      <div class="tvs-right">
        <h2>${q ? t(found.length === 1 ? 'm.tv.result1' : 'm.tv.results', { n: found.length }) : t('m.tv.suggest')}</h2>
        ${found.length ? `<div class="sv-grid">${found.map(posterHtml).join('')}</div>` : `<p class="m-muted">${t('m.home.noResults')}</p>`}
      </div>
    </div>`;
}

// Valor do seletor de tipo: o tipo atual do canal, ou "none" se não for nada disso.
function selKind(c) {
  if (c.kind === 'comic') return c.reading === 'book' ? 'book' : 'comic';
  if (isFeed(c) || c.kind === 'photos' || c.kind === 'audio') return c.kind;
  if ((c.library || isPc(c.id)) && KINDS.includes(c.kind)) return c.kind;
  if (c.hasIndex && c.kind === 'course') return 'course';
  return 'none';
}

// ---- Leitura como biblioteca: "Lendo agora" no topo e uma prateleira por canal com o que você leu/favoritou ----
const readKind = (c) => (c && c.reading === 'book' ? 'book' : 'comic');
function lbBook(l, cls) {
  const c = state.courses.find((x) => x.id === l.courseId) || { id: l.courseId, title: l.title };
  return `<button class="lb-book ${cls || ''}" data-resume-comic="${esc(l.courseId)}|${esc(l.id)}" data-rtitle="${esc(l.title)}" aria-label="${esc(l.title)}">
      <span class="lb-cover" data-rcover="${esc(l.courseId + ':' + l.id)}" style="background:${coverArt(l.title, readKind(c))}">
        ${l.page != null ? `<i class="cr-tag">${esc(t('m.comics.pageTag', { n: (l.page || 0) + 1 }))}</i>` : ''}
      </span>
      <span class="lb-board" aria-hidden="true"></span>
      <span class="lb-label">${esc(l.title)}</span>
      <span class="lb-sub">${esc(c.title || '')}</span>
    </button>`;
}
function renderReading() {
  const q = state.readingQuery.toLowerCase();
  const all = shownComics();
  const list = all.filter((c) => !q || c.title.toLowerCase().includes(q));
  const has = (cid) => all.some((c) => c.id === cid);
  const rc = (state.recentComics || []).filter((l) => has(l.courseId));
  const fc = (state.favComics || []).filter((l) => has(l.courseId) && isFav('m:' + l.courseId + ':' + l.id));
  const now = !q && rc[0];
  const nowC = now && all.find((c) => c.id === now.courseId);
  const shelf = (c) => {
    const seen = new Set();
    const books = [...rc, ...fc].filter((l) => l.courseId === c.id && !seen.has(String(l.id)) && seen.add(String(l.id))).slice(0, 12);
    return `
      <section class="lb-shelf">
        <div class="m-sec-head"><h2 class="lb-shelf-title">${esc(c.title)}</h2><button class="m-link lb-open" data-open-course="${esc(c.id)}">${t('m.lb.open')}</button></div>
        <div class="lb-row">
          ${books.map((l) => lbBook(l)).join('')}
          <button class="lb-book lb-channel" data-open-course="${esc(c.id)}" aria-label="${esc(c.title)}">
            <span class="lb-cover" style="background:${coverBg(c)}">${coverInner(c)}</span>
            <span class="lb-board" aria-hidden="true"></span>
            <span class="lb-label">${books.length ? t('m.lb.more') : t('m.lb.open')}</span>
            <span class="lb-sub">${t('m.kind.comic')}</span>
          </button>
          <span class="lb-fill" aria-hidden="true"><span class="lb-board"></span></span>
        </div>
      </section>`;
  };
  return `
    <div class="m-page lb-page">
      <h1 class="lb-title">${t('m.lb.title')}</h1>
      ${all.length ? `<input id="r-search" class="m-input" placeholder="${t('m.reading.search')}" value="${esc(state.readingQuery)}">` : ''}
      ${now ? `
        <section class="lb-now" data-resume-comic="${esc(now.courseId)}|${esc(now.id)}" data-rtitle="${esc(now.title)}">
          <span class="lb-cover lb-now-cover" data-rcover="${esc(now.courseId + ':' + now.id)}" style="background:${coverArt(now.title, readKind(nowC))}"></span>
          <div class="lb-now-body">
            <div class="lb-eyebrow">${t('m.lb.now')}${nowC ? ' · ' + esc(nowC.title) : ''}</div>
            <h2 class="lb-now-title">${esc(now.title)}</h2>
            <div class="lb-now-meta">${esc(t('m.comics.stoppedAt', { n: (now.page || 0) + 1 }))}</div>
            <button class="sv-btn primary lb-now-btn">${t('m.lb.continue')}</button>
          </div>
        </section>` : ''}
      ${list.map(shelf).join('')}
      ${all.length ? '' : `<div class="m-box" style="margin-top:16px"><p class="m-muted" style="margin:0 0 12px">${t('m.reading.empty')}</p><button class="m-btn secondary" id="btn-go-libs">${t('m.nav.libraries')}</button></div>`}
    </div>
  `;
}
// Capas já guardadas dos quadrinhos (sem baixar nada) para a biblioteca.
function hydrateReadingCovers() {
  document.querySelectorAll('[data-rcover]').forEach((el) => {
    peekCover(el.dataset.rcover).then((u) => { if (u && el.isConnected) { el.style.backgroundImage = `url("${u}")`; el.classList.add('has'); } });
  });
}

// Painel para escolher o tipo do canal (no lugar do seletor do sistema).
const KIND_ICON = { course: 'courses', movie: 'film', series: 'tv', anime: 'spark', video: 'video', sports: 'trophy', comic: 'reading', book: 'book', news: 'news', deals: 'tag', recipes: 'chef', jobs: 'briefcase', photos: 'image', audio: 'headphones', none: 'eyeoff' };
const KIND_HUE = { course: 214, movie: 340, series: 262, anime: 300, video: 200, sports: 140, comic: 32, book: 24, news: 188, deals: 48, recipes: 18, jobs: 230, photos: 168, audio: 280, none: 220 };
function kindSheet(all, curOf = selKind) {
  const c = state.kindPick && all.find((x) => x.id === state.kindPick);
  if (!c) return '';
  const cur = curOf(c);
  const opts = [...(c.hasIndex ? ['course'] : []), 'movie', 'series', 'anime', 'video', 'sports', 'comic', 'book', 'news', 'deals', 'recipes', 'jobs', 'photos', 'audio', 'none'];
  return `<div class="ks" role="presentation"><div class="ks-back" data-ks-close></div>
    <div class="ks-panel" role="dialog" aria-modal="true" aria-label="${esc(t('m.kind.pick'))}">
      <div class="ks-grab"></div>
      <h3 class="ks-title">${esc(c.title)}</h3><p class="ks-sub">${t('m.kind.pick')}</p>
      <div class="ks-list">${opts.map((kk) => `
        <button class="ks-opt${cur === kk ? ' on' : ''}" data-ks-pick="${kk}">
          <i class="ks-ic" style="--h:${KIND_HUE[kk]}">${icons[KIND_ICON[kk]]()}</i>
          <span class="ks-tx"><b>${t('m.kind.' + kk)}</b><small>${t('m.kd.' + kk)}</small></span>
          <i class="ks-ck">${cur === kk ? icons.check() : ''}</i>
        </button>`).join('')}</div>
    </div></div>`;
}

function renderLibraries() {
  const q = state.libQuery.toLowerCase();
  const all = state.courses.slice();
  const f = state.libKind || 'all';
  const matchKind = (c) => f === 'all' ? true : f === 'hidden' ? !!c.hidden : (!c.hidden && selKind(c) === f);
  const list = all
    .filter((c) => (!q || c.title.toLowerCase().includes(q)) && matchKind(c))
    .sort((x, y) => (isShown(y) - isShown(x)) || x.title.localeCompare(y.title));
  const hiddenN = all.filter((c) => c.hidden).length;
  const noKindN = all.filter((c) => !c.hidden && selKind(c) === 'none').length; // "Não mostrar": também não aparecem no app
  const chipDefs = [['all', t('m.lib.all'), all.length], ...[...(all.some((c) => c.hasIndex) ? ['course'] : []), 'movie', 'series', 'anime', 'video', 'sports', 'comic', 'book', 'news', 'deals', 'recipes', 'jobs', 'photos', 'audio'].map((k) => [k, t('m.kind.' + k), all.filter((c) => !c.hidden && selKind(c) === k).length]), ['hidden', t('m.lib.hiddenF'), hiddenN]].filter(([k, , n]) => k === 'all' || n > 0);
  return `
    <div class="m-page">
      <h1 class="m-title">${t('m.nav.libraries')}</h1>
      <p class="m-muted">${t('m.lib.help')}</p>
      <div class="lib-sum">${t('m.lib.summary', { n: all.length, v: all.length - hiddenN - noKindN, h: hiddenN })}${noKindN ? ' · ' + t('m.lib.noKind', { n: noKindN }) : ''}</div>
      <input id="lib-search" class="m-input" placeholder="${t('m.lib.search')}" value="${esc(state.libQuery)}">
      <div class="m-chips lib-chips">${chipDefs.map(([k, label, n]) => `<button class="m-chip ${f === k ? 'active' : ''}" data-lib-kind="${k}">${esc(label)}<span class="lib-n">${n}</span></button>`).join('')}</div>
      <div class="m-chan-list lib-grid">
        ${list.map((c) => {
          const status = channelStatus(c);
          const k = selKind(c);
          const meta = [isPc(c.id) ? c.pcName : k !== 'none' ? t('m.kind.' + k) : '', c.count && k !== 'comic' && k !== 'book' ? t(countKey(c), { n: c.count }) : ''].filter(Boolean).join(' · ');
          return `
            <div class="m-chan ${c.hidden ? 'is-hidden' : ''}">
              <div class="m-chan-top">
                <span class="lib-av" style="background:${coverBg(c)}">${esc(initialsOf(c.title))}<img src="${avatarUrl(c.id, false)}" alt="" data-cover="1"></span>
                <div class="m-chan-info">
                  <div class="m-chan-title">${esc(c.title)}</div>
                  ${meta ? `<div class="m-chan-meta">${esc(meta)}</div>` : ''}
                  <div class="m-chan-status s-${isPc(c.id) && !c.hidden && !c.pcOn ? 'other' : status}">${isPc(c.id) && !c.hidden ? t(c.pcOn ? 'm.pc.on' : 'm.pc.off') : t(status === 'course' && k !== 'course' ? 'm.lib.status.indexed' : 'm.lib.status.' + status)}</div>
                </div>
              </div>
              <div class="m-chan-actions">
                ${isPc(c.id) ? `<small class="lib-pckind">${t('m.pc.kind', { kind: t('m.kind.' + k) })}</small>` : `<button class="m-kindbtn" data-kind-open="${esc(c.id)}" aria-haspopup="dialog"><span>${t('m.kind.' + k)}</span>${icons.chev()}</button>`}
                <button class="m-icon-btn lib-hide${c.hidden ? ' on' : ''}" data-hide-id="${esc(c.id)}" data-hide-to="${c.hidden ? 'show' : 'hide'}" title="${t(c.hidden ? 'm.lib.show' : 'm.lib.hide')}" aria-label="${t(c.hidden ? 'm.lib.show' : 'm.lib.hide')}">${icons.eye()}</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
      ${list.length ? '' : `<p class="m-muted" style="margin-top:20px">${t('m.lib.none')}</p>`}
    </div>
    ${kindSheet(all)}
  `;
}

function cacheListHtml() {
  const by = cacheByCourse();
  return Object.entries(by).sort((x, y) => y[1] - x[1]).map(([cid, size]) => {
    const c = (state.courses || []).find((x) => String(x.id) === cid);
    return `<div class="m-cache-row"><span>${esc(c ? c.title : cid)}</span><small>${fmtBytes(size)}</small><button class="m-link" data-cache-course="${esc(cid)}">${t('m.cache.clearOne')}</button></div>`;
  }).join('');
}

// Armazenamento: quanto o Lectern guarda no aparelho, por tipo, com limpar e o limite do cache automático.
function storageHtml() {
  const dls = dlAll();
  const dlDone = dls.filter((e) => e.st === 'done').length;
  const rows = [
    ...(dlSupported() ? [['downloads', t('m.store.downloads'), dlDoneSize(), t('m.store.downloadsHint', { n: dlDone })]] : []),
    ['comics', t('m.store.comics'), cacheSize(), t('m.store.comicsHint')],
    ['news', t('m.store.news'), mcSize('news'), t('m.store.newsHint', { n: mcCount('news') })],
    ['photos', t('m.store.photos'), mcSize('photos'), t('m.store.photosHint', { n: mcCount('photos') })],
    ['lists', t('m.store.lists'), feedSavedSize(), t('m.store.listsHint')],
  ];
  const total = rows.reduce((s, r) => s + r[2], 0);
  const lim = mcLimitMb();
  const autoUsed = mcSize('news') + mcSize('photos');
  const pct = Math.min(100, Math.round(autoUsed / (lim * 1024 * 1024) * 100));
  const COLORS = { downloads: 'var(--accent)', comics: '#e8a33d', news: '#3fb6c9', photos: '#5bbf7a', lists: '#9a7be0' };
  const sw = (on) => `<button class="m-switch ${on ? 'on' : ''}" id="dl-wifi" role="switch" aria-checked="${on ? 'true' : 'false'}"></button>`;
  return `
    ${settingRow(t('m.store.total', { size: fmtBytes(total) }), `${t('m.store.totalHint')}${dlSupported() ? ` <span id="store-free"></span>` : ''}`, `<button id="btn-store-all" class="m-btn secondary sm" ${total ? '' : 'disabled'}>${t('m.store.clearAll')}</button>`)}
    ${total ? `<div class="acc-pad"><div class="m-store-bar">${rows.filter((r) => r[2]).map(([k, , size]) => `<i style="width:${Math.max(1, size / total * 100).toFixed(1)}%;background:${COLORS[k]}"></i>`).join('')}</div></div>` : ''}
    ${rows.filter((r) => r[2]).map(([k, label, size, hint]) => settingRow(`<span class="store-t"><span style="color:${COLORS[k]}">●</span> ${esc(label)} · <b>${fmtBytes(size).replace(' ', '&nbsp;')}</b></span>`, esc(hint), `<button class="m-link" data-store-clear="${k}" ${size ? '' : 'disabled'}>${t('m.cache.clearOne')}</button>`)).join('')}
    ${dlSupported() ? settingRow(t('m.dl.wifiOnly'), t('m.dl.wifiOnlyHint'), sw(dlWifiOnly())) : ''}
    ${dls.length ? `<div class="acc-pad" id="dl-list">${downloadsListHtml(dls)}</div>` : ''}
    ${cacheSize() ? `<div class="acc-pad"><div class="m-dl-head">${t('m.store.comics')}</div></div><div id="cache-list" class="acc-list">${cacheListHtml()}</div>` : ''}
    ${settingRow(t('m.store.limit'), t('m.store.limitHint', { used: fmtBytes(autoUsed), pct }), `<div class="m-seg m-seg-inline" role="group">${LIMITS.map((mb) => `<button class="${lim === mb ? 'active' : ''}" data-store-limit="${mb}">${mb >= 1024 ? mb / 1024 + ' GB' : mb + ' MB'}</button>`).join('')}</div>`)}`;
}

// Baixados: em andamento primeiro, depois agrupados por canal, com apagar um a um e "apagar já assistidos".
function downloadsListHtml(dls) {
  const busy = dls.filter((e) => e.st !== 'done').sort((a, b) => a.at - b.at);
  const done = dls.filter((e) => e.st === 'done');
  const watched = done.filter((e) => e.kind === 'video' && state.progress[e.cid] && state.progress[e.cid][e.id] && state.progress[e.cid][e.id].done);
  const stTxt = (e) => {
    const pct = e.size ? Math.floor((e.got || 0) / e.size * 100) : 0;
    if (e.st === 'run') return t('m.dl.running', { pct }) + (e.size ? ` · ${fmtBytes(e.got || 0)} / ${fmtBytes(e.size)}` : '');
    if (e.st === 'wait') return t('m.dl.waitWifi');
    if (e.st === 'err') return t('m.dl.error') + (e.err === 'space' ? ' · ' + t('m.dl.noSpace') : e.err ? ' · ' + e.err : '');
    return t('m.dl.queued');
  };
  const row = (e, sub, bar) => `<div class="m-dl-row"><div><b>${esc(e.title || '#' + e.id)}</b><small>${sub}</small>${bar ? `<div class="m-dl-bar"><i style="width:${e.size ? Math.floor((e.got || 0) / e.size * 100) : 0}%"></i></div>` : ''}</div>${e.st === 'err' ? `<button class="m-link" data-dl-retry="${esc(e.cid + ':' + e.id)}">${t('m.player.retry')}</button>` : ''}<button class="m-link" data-dl-del="${esc(e.cid + ':' + e.id)}">${e.st === 'done' ? t('m.dl.delete') : t('m.dl.cancel')}</button></div>`;
  const groups = new Map();
  done.sort((a, b) => b.at - a.at).forEach((e) => { const g = e.course || '—'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(e); });
  return `
    ${busy.length ? `<div class="m-dl-head">${t('m.dl.inProgress', { n: busy.length })}</div>${busy.map((e) => row(e, esc(stTxt(e)), e.st === 'run' || e.got)).join('')}` : ''}
    ${[...groups].map(([g, list]) => `<div class="m-dl-head">${esc(g)} · ${fmtBytes(list.reduce((s, e) => s + (e.size || 0), 0))}</div>${list.map((e) => row(e, `${fmtBytes(e.size || 0)}${e.kind === 'audio' ? ' · ' + t('m.dl.audio') : ''}`, false)).join('')}`).join('')}
    ${watched.length ? `<button class="m-btn secondary sm" id="dl-del-watched" style="margin-top:10px">${t('m.dl.delWatched', { n: watched.length, size: fmtBytes(watched.reduce((s, e) => s + (e.size || 0), 0)) })}</button>` : ''}`;
}

async function storageClear(kind) {
  if (kind === 'downloads' || kind === 'all') await dlRemove(dlAll().map((e) => e.cid + ':' + e.id));
  if (kind === 'comics' || kind === 'all') await cacheClear();
  if (kind === 'news' || kind === 'all') await mcClear('news');
  if (kind === 'photos' || kind === 'all') await mcClear('photos');
  if (kind === 'lists' || kind === 'all') await feedClearSaved();
  const g = document.getElementById('store-group');
  if (g) { g.innerHTML = storageHtml(); bindStorage(); }
}

function bindStorage() {
  document.querySelectorAll('[data-cache-course]').forEach((b) => b.addEventListener('click', async () => {
    await cacheClearCourse(b.dataset.cacheCourse);
    storageClear('');
  }));
  document.querySelectorAll('[data-store-clear]').forEach((b) => { b.onclick = () => { if (b.dataset.storeClear === 'downloads' && !confirm(t('m.dl.confirmAll'))) return; storageClear(b.dataset.storeClear); }; });
  document.querySelectorAll('[data-dl-del]').forEach((b) => { b.onclick = async () => { await dlRemove(b.dataset.dlDel); storageClear(''); }; });
  document.querySelectorAll('[data-dl-retry]').forEach((b) => { b.onclick = () => dlRetry(b.dataset.dlRetry); });
  document.getElementById('dl-del-watched')?.addEventListener('click', async () => {
    const keys = dlAll().filter((e) => e.st === 'done' && e.kind === 'video' && state.progress[e.cid] && state.progress[e.cid][e.id] && state.progress[e.cid][e.id].done).map((e) => e.cid + ':' + e.id);
    if (keys.length && confirm(t('m.dl.confirmWatched', { n: keys.length }))) { await dlRemove(keys); storageClear(''); }
  });
  const wifi = document.getElementById('dl-wifi');
  if (wifi) wifi.onclick = () => { dlSetWifiOnly(!dlWifiOnly()); storageClear(''); };
  const free = document.getElementById('store-free');
  if (free) dlSpace().then((s) => { if (s && s.free != null) free.textContent = t('m.store.free', { size: fmtBytes(s.free) }); });
  document.getElementById('btn-store-all')?.addEventListener('click', () => { if (confirm(t('m.store.confirmAll'))) storageClear('all'); });
  document.querySelectorAll('[data-store-limit]').forEach((b) => { b.onclick = async () => { await mcSetLimitMb(Number(b.dataset.storeLimit)); storageClear(''); }; });
}

// Conta em categorias. Uma por vez: menu ao lado na tela larga, botões no topo no celular. Na TV, a lista corrida.
function accPane(id, icon, html) {
  if (TV) return { html };
  return { id, icon, html: `<section class="acc-pane${accSec() === id ? ' on' : ''}" data-acc-pane="${id}" aria-labelledby="acc-h-${id}">
    <header class="acc-h"><h2 id="acc-h-${id}">${t('m.acc.' + id)}</h2><p>${t('m.acc.' + id + 'D')}</p></header>
    ${html}</section>` };
}
// Lectern para computador: no Windows baixa direto; em outro aparelho o instalador não serve, então copia o link.
const onWindows = () => /Windows/.test(navigator.userAgent);
const pcUrl = () => (state.pcApp ? state.pcApp.url : DESKTOP_PAGE);
function pcAppHtml() {
  const ver = state.pcApp ? ' · ' + t('m.update.ver', { v: esc(state.pcApp.version) }) : '';
  return settingRow(t('m.pcapp.row') + ver, t(onWindows() ? 'm.pcapp.hintWin' : 'm.pcapp.hint'), onWindows()
    ? `<a class="m-btn sm pcapp-btn" id="pcapp-get" href="${esc(pcUrl())}" target="_blank" rel="noopener">${t('m.pcapp.get')}</a>`
    : `<button class="m-btn secondary sm" id="pcapp-copy">${t('m.pcapp.copy')}</button>`)
    + (onWindows() ? '' : `<p class="pcapp-link"><a href="${esc(pcUrl())}" target="_blank" rel="noopener">${esc(pcUrl().replace('https://', ''))}</a></p>`);
}
function bindPcApp() {
  document.getElementById('pcapp-copy')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    let ok = false;
    try { await navigator.clipboard.writeText(pcUrl()); ok = true; } catch { // sem permissão: copia pela seleção; se nem assim, o endereço fica selecionado
      const a = document.querySelector('.pcapp-link a'); if (a) { getSelection().selectAllChildren(a); ok = document.execCommand('copy'); }
    }
    b.textContent = t(ok ? 'm.pcapp.copied' : 'm.pcapp.select');
  });
}
async function pcAppLoad() {
  if (state.pcApp || state._pcAppBusy) return;
  state._pcAppBusy = true;
  state.pcApp = await desktopInfo();
  state._pcAppBusy = false;
  const box = document.getElementById('pcapp');
  if (state.pcApp && box) { box.innerHTML = pcAppHtml(); bindPcApp(); }
}
const accSec = () => state.accSec || 'main';
const accMore = (title, hint, body) => `<details class="acc-more"><summary><span class="m-setting-text"><span class="m-setting-title">${title}</span>${hint ? `<span class="m-setting-hint">${hint}</span>` : ''}</span>${icons.chev()}</summary>${body}</details>`;
const syncWhen = () => (state.sync.lastSync ? t('m.account.lastSync', { time: agoText(state.sync.lastSync) }) : '');
// Rede fora do ar ou limite do servidor: o app tenta de novo sozinho, então não mostra o erro cru.
const SYNC_RETRY = /failed to fetch|network|QUOTA|HTTP (429|5\d\d)/i;
const syncErrHtml = () => (!state.sync.error ? '' : `<span class="m-err">${esc(SYNC_RETRY.test(state.sync.error) ? t('m.account.syncRetry') : t('m.account.syncErr', { msg: state.sync.error }))}</span>`);
function renderAccount() {
  const loggedSync = !!(state.sync && state.sync.email);
  const name = (state.me && state.me.name) || 'Telegram';
  const user = state.me && state.me.username ? '@' + state.me.username : '';
  const sw = (key, on) => `<button class="m-switch ${on ? 'on' : ''}" data-setting="${key}" role="switch" aria-checked="${on ? 'true' : 'false'}"></button>`;
  const panes = [accPane('main', 'account', `
      <div class="m-sec-label">Telegram</div>
      <div class="m-box">
        <div class="m-profile">
          <div class="m-avatar-lg">${esc((name[0] || '?').toUpperCase())}</div>
          <div class="m-profile-info">
            <div class="m-profile-name">${esc(name)}</div>
            ${user ? `<div class="m-muted">${esc(user)}</div>` : ''}
          </div>
          <span class="m-badge ok">${t('m.account.telegramOk')}</span>
        </div>
        <div class="acc-foot"><button id="btn-logout-tg" class="m-btn danger sm">${t('m.settings.logoutTg')}</button></div>
      </div>

      <div class="m-sec-label">${t('m.account.syncTitle')}</div>
      <div class="${loggedSync ? 'm-group acc-group' : 'm-box'}">
        ${loggedSync ? `
          ${settingRow(`<span class="m-dot ok"></span> <span class="acc-mail">${esc(state.sync.email)}</span>`, `<span id="sync-when">${esc(syncWhen())}</span>`, `<button id="btn-sync-now" class="m-btn sm">${t('m.account.syncNow')}</button>`)}
          <div id="sync-msg" class="acc-msg">${syncErrHtml()}</div>
          ${settingRow(t('m.account.summary').replace(/:\s*$/, ''), esc(accSummaryText()), '')}
          ${state.sync.verified ? settingRow(t('m.account.verified'), '', '') : settingRow(t('m.account.unverified'), '', `<button id="btn-verify" class="m-btn secondary sm">${t('m.account.verifySend')}</button>`)}
          ${TV ? '' : `${accMore(t('m.account.phoneLabel'), t('m.account.phoneHelp'), `<div class="acc-inline"><input id="acc-phone" class="m-input" type="tel" inputmode="tel" autocomplete="tel" placeholder="+5511999999999"><button id="btn-save-phone" class="m-btn secondary sm">${t('m.account.phoneSave')}</button><button id="btn-forget-phone" class="m-link">${t('m.account.forgetPhone')}</button></div>`)}
          ${accMore(t('m.account.changePass'), '', `<div class="acc-inline"><input id="acc-newpass" class="m-input" type="password" autocomplete="new-password" placeholder="${t('m.account.newPass')}"><button id="btn-change-pass" class="m-btn secondary sm">${t('m.account.changePassBtn')}</button></div>`)}`}
          <div class="acc-foot"><button id="btn-sync-out" class="m-btn danger sm">${t('m.account.signOut')}</button>${TV ? '' : `<button id="btn-delete-account" class="m-link danger">${t('m.account.deleteAccount')}</button>`}</div>
        ` : `
          ${state.syncExpired ? `<p class="m-err" style="margin:0 0 12px">${t('m.account.expired')}</p>` : ''}
          <p class="m-muted" style="margin:0 0 12px">${t('m.account.syncOff')}</p>
          <div class="m-stack">
            <input id="s-email" class="m-input" type="email" autocomplete="username" placeholder="${t('m.account.email')}">
            <input id="s-pass" class="m-input" type="password" autocomplete="current-password" placeholder="${t('m.account.password')}">
            ${state.accUp ? `<input id="s-pass2" class="m-input" type="password" autocomplete="new-password" placeholder="${t('m.account.password2')}">` : ''}
          </div>
          <div class="m-err" id="s-err"></div>
          <div class="m-btn-row">
            <button id="btn-sync-in" class="m-btn">${t('m.account.signIn')}</button>
            <button id="btn-sync-create" class="m-btn secondary">${t('m.account.create')}</button>
          </div>
          <button id="btn-sync-forgot" class="m-btn secondary" style="margin-top:10px">${t('m.account.forgot')}</button>
          <p class="m-muted" style="margin:12px 0 0;font-size:12px">${t('m.account.syncNote')}</p>
        `}
      </div>
      `),
    ...(TV ? [] : [accPane('tv', 'tv', `
      ${!TV && api.acceptLoginToken ? `
      <div class="m-sec-label">${t('m.tv.pairT')}</div>
      <div class="m-group">
        ${settingRow(t('m.tv.pairRow'), t('m.tv.pairHint'), `<button id="btn-tv-pair" class="m-btn secondary sm">${t('m.tv.connect')}</button>`)}
        <div id="tv-list">${tvListHtml()}</div>
      </div>` : ''}

      ${!TV && api.remoteTvList ? `
      <div class="m-sec-label">${t('m.rc.title')}</div>
      <div class="m-group">
        ${settingRow(t('m.rc.row'), t(loggedSync ? 'm.rc.rowHint' : 'm.rc.needAcc'), '')}
        ${loggedSync ? `<div id="rc-list">${remoteListHtml()}</div>` : ''}
      </div>` : ''}

`)]),
    accPane('app', 'settings', `
      <div class="m-sec-label">${t('m.settings.playback')}</div>
      <div class="m-group">
        ${wifiGuardAvailable() ? settingRow(t('m.settings.wifiOnly'), t('m.settings.wifiOnlyHint'), sw('wifiOnly', state.settings.wifiOnly)) : ''}
        ${settingRow(t('m.settings.autoNext'), t('m.settings.autoNextHint'), sw('autoNext', state.settings.autoNext !== false))}
      </div>

      <div class="m-sec-label">${t('m.settings.general')}</div>
      <div class="m-group">
        ${settingRow(t('m.settings.lang'), '', `
          <div class="m-seg m-seg-inline" role="group">
            ${[['pt', 'PT'], ['en', 'EN'], ['es', 'ES']].map(([k, l]) => `<button class="${state.lang === k ? 'active' : ''}" data-lang="${k}">${l}</button>`).join('')}
          </div>`)}
        ${settingRow(t('m.settings.theme'), '', `
          <div class="m-seg m-seg-inline" role="group">
            ${[['light', 'm.theme.light'], ['dark', 'm.theme.dark'], ['system', 'm.theme.system']].map(([k, l]) => `<button class="${getTheme() === k ? 'active' : ''}" data-theme-opt="${k}">${t(l)}</button>`).join('')}
          </div>`)}
        ${TV && api.remoteTvPut ? settingRow(t('m.rc.tvRow'), t(loggedSync ? 'm.rc.tvHintAcc' : 'm.rc.needAcc'), '') : ''}
        ${TV ? settingRow(t('m.tv.exit'), t('m.tv.exitHint'), `<button id="btn-tv-exit" class="m-btn secondary sm">${t('m.tv.exitBtn')}</button>`) : `
        ${window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? '' : settingRow(t('m.tv.exit'), t('m.tv.enterHint'), `<button id="btn-tv-enter" class="m-btn secondary sm">${t('m.tv.enterBtn')}</button>`)}
        ${settingRow(t('m.settings.includeGroups'), t('m.settings.includeGroupsHint'), sw('includeGroups', state.settings.includeGroups))}
        ${settingRow(t('m.su.redo'), t('m.su.redoHint'), `<button id="btn-redo-intro" class="m-btn secondary sm">${t('m.su.redoBtn')}</button>`)}`}
      </div>

`),
    ...(TV ? [] : [accPane('films', 'film', `
      <div class="m-group">
        ${settingRow('', `${t('m.tmdb.hint')} ${state.hasTmdb ? `<b class="tmdb-on">${t('m.tmdb.on')}</b>` : ''}`, '')}
        <details class="tmdb-how" ${state.hasTmdb ? '' : 'open'}><summary>${t('m.tmdb.how')}</summary>
          <ol class="m-ob-steps"><li>${t('m.tmdb.s1', { link: tmdbLink('signup', 'themoviedb.org/signup') })}</li><li>${t('m.tmdb.s2', { link: tmdbLink('settings/api', 'themoviedb.org/settings/api') })}</li><li>${t('m.tmdb.s3')}</li><li>${t('m.tmdb.s4')}</li></ol>
          <p class="m-muted">${t('m.tmdb.note')}</p>
        </details>
        <div class="acc-inline"><input id="tmdb-key" class="m-input" type="password" autocomplete="off" placeholder="${t('m.tmdb.placeholder')}"><button id="btn-tmdb-save" class="m-btn secondary sm">${t('m.tmdb.save')}</button></div>
        <div class="m-err tmdb-err" id="tmdb-err" role="alert"></div>
      </div>
`),
    accPane('store', 'libraries', `
      <div class="m-group" id="store-group">${storageHtml()}</div>

      <div class="m-sec-label">${t('m.covers.title')}</div>
      <div class="m-group">
        ${settingRow('', t('m.covers.hint'), `<div class="m-seg m-seg-inline" role="group">${[['wifi', 'm.covers.wifi'], ['off', 'm.covers.off']].map(([k, l]) => `<button class="${getCoverMode() === k ? 'active' : ''}" data-cover-mode="${k}">${t(l)}</button>`).join('')}</div>`)}
        ${settingRow(`<span id="covers-info">${t('m.covers.count', { n: coverCount() })}</span>`, '', `<button id="btn-covers-clear" class="m-btn secondary sm">${t('m.covers.clear')}</button>`)}
      </div>
`)]),
    accPane('about', 'info', `${TV ? '' : `
      <div class="m-sec-label">${t('m.update.btn')}</div>
      <div class="m-group">
        ${state.update ? `<div class="acc-pad">${updateCardHtml()}</div>` : settingRow(`Lectern Mobile · ${t('m.update.ver', { v: esc(currentVersion().name) })}`, `<span id="upd-msg">${esc(state.updMsg || '')}</span>`, window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform() ? `<button id="btn-upd-check" class="m-btn secondary sm">${t('m.update.check')}</button>` : '')}
      </div>

      <div class="m-sec-label">${t('m.pcapp.title')}</div>
      <div class="m-group" id="pcapp">${pcAppHtml()}</div>`}

      <div class="m-sec-label">${t('m.about.title')}</div>
      <div class="m-group">
        ${settingRow(t('m.about.news'), t('m.about.newsHint'), `<button id="btn-about-news" class="m-btn secondary sm">${t('m.about.open')}</button>`)}
        ${settingRow(t('m.about.legal'), t('m.about.legalHint'), `<button id="btn-about-legal" class="m-btn secondary sm">${t('m.about.open')}</button>`)}
      </div>`)];
  if (TV) return `<div class="m-page"><h1 class="m-title">${t('m.nav.account')}</h1>${panes.map((p) => p.html).join('')}</div>`;
  return `
    <div class="m-page acc-page">
      <h1 class="m-title">${t('m.nav.account')}</h1>
      <div class="acc-layout">
        <nav class="acc-nav" aria-label="${t('m.nav.account')}">${panes.map((p) => `<button data-acc="${p.id}" class="${accSec() === p.id ? 'on' : ''}" ${accSec() === p.id ? 'aria-current="true"' : ''}><i>${icons[p.icon]()}</i><span>${t('m.acc.' + p.id)}</span>${p.id === 'about' && state.update ? '<em class="acc-dot"></em>' : ''}</button>`).join('')}</nav>
        <div class="acc-panes">${panes.map((p) => p.html).join('')}</div>
      </div>
    </div>`;
}

// ---- Conectar uma TV (celular): lê o QR que a TV mostra, ou recebe o código de 4 números, e aprova o login nela ----
const tvSaved = () => { try { return JSON.parse(localStorage.getItem('lectern-tvs') || '[]'); } catch { return []; } };
function tvListHtml() {
  return (state.tvSessions || []).map((s) => `<div class="tv-dev"><i class="ks-ic" style="--h:262">${icons.tv()}</i><span><b>${esc(s.device || 'TV')}</b><small>${esc([s.app, s.where].filter(Boolean).join(' · '))}</small></span><button class="m-link danger" data-tv-end="${esc(s.hash)}">${t('m.tv.disconnect')}</button></div>`).join('');
}
async function tvListLoad() {
  if (!api.listSessions) return;
  try {
    const saved = tvSaved();
    state.tvSessions = (await api.listSessions()).filter((s) => !s.current && (saved.includes(s.hash) || /Lectern TV/i.test(s.device)));
  } catch { return; }
  const el = document.getElementById('tv-list');
  if (el) { el.innerHTML = tvListHtml(); bindTvList(); }
}
function bindTvList() {
  document.querySelectorAll('[data-tv-end]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm(t('m.tv.disconnectAsk'))) return;
      try { await api.endSession(b.dataset.tvEnd); } catch (e) { alert((e && (e.errorMessage || e.message)) || e); }
      tvListLoad();
    };
  });
}
function openTvPair() {
  const canScan = 'BarcodeDetector' in window && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  let stream = null, timer = null, busy = false;
  const stopCam = () => { clearInterval(timer); timer = null; if (stream) stream.getTracks().forEach((tr) => tr.stop()); stream = null; };
  const sheet = openSheet('<div id="tvp" class="m-stack"></div>', (el) => { el._onClose = stopCam; });
  const box = sheet.querySelector('#tvp');
  const head = `<div class="m-sheet-head"><div><h3>${t('m.tv.pairT')}</h3><small>${t('m.tv.pairSub')}</small></div><button class="m-icon-btn" data-sheet-close aria-label="${t('m.back')}">${icons.close()}</button></div>`;
  const paint = (html) => { box.innerHTML = head + html; box.querySelector('[data-sheet-close]').onclick = closeSheet; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const errText = (e) => { const m = (e && (e.errorMessage || e.message)) || String(e); return /EXPIRED/.test(m) ? t('m.tv.errExpired') : /INVALID|ALREADY/.test(m) ? t('m.tv.errInvalid') : m; };
  const working = () => paint(`<div class="tvp-ok"><div class="m-spinner"></div><p class="m-muted">${t('m.tv.connecting')}</p></div>`);
  const done = (s) => {
    localStorage.setItem('lectern-tvs', JSON.stringify([...new Set([...tvSaved(), s.hash])].slice(-20)));
    paint(`<div class="tvp-ok"><div class="m-p-end-ck">${icons.check()}</div><h3 style="margin:0">${t('m.tv.done')}</h3><p class="m-muted" style="margin:0">${esc(s.device || '')}${s.device ? ' · ' : ''}${t('m.tv.doneSub')}</p></div><button class="m-btn" id="tvp-close">OK</button>`);
    box.querySelector('#tvp-close').onclick = closeSheet;
    state._tvListAt = Date.now();
    tvListLoad();
  };
  // Aprova o token (base64url) que veio do QR.
  const accept = async (token) => {
    stopCam(); working();
    try { done(await api.acceptLoginToken(token)); } catch (e) { form(errText(e)); }
  };
  // Código de 4 números: a TV publicou o token na conta Lectern; se ele vencer no caminho, espera o próximo.
  const byCode = async (code) => {
    if (!(state.sync && state.sync.email && api.pairFetch)) return form(t('m.tv.errNeedAcc'));
    stopCam(); working();
    for (let i = 0; i < 4; i++) {
      let token = null;
      try { token = await api.pairFetch(code); } catch (e) { return form(errText(e)); }
      if (!token) return form(t('m.tv.errCode'));
      try { return done(await api.acceptLoginToken(token)); } catch (e) { if (i === 3 || !/EXPIRED/.test((e && (e.errorMessage || e.message)) || '')) return form(errText(e)); }
      await sleep(3000);
    }
  };
  const scan = async () => {
    const err = box.querySelector('#tvp-err');
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); }
    catch { err.textContent = t('m.tv.errCam'); return; }
    const cam = box.querySelector('.tvp-cam');
    if (!cam) { stopCam(); return; }
    cam.style.display = ''; box.querySelector('#tvp-scan').style.display = 'none';
    const v = cam.querySelector('video');
    v.srcObject = stream;
    await v.play().catch(() => {});
    const det = new window.BarcodeDetector({ formats: ['qr_code'] });
    timer = setInterval(async () => {
      if (busy || !stream) return;
      busy = true;
      try {
        for (const c of await det.detect(v)) { const tok = readPairToken(c.rawValue); if (tok) { accept(bytesToB64url(tok)); return; } }
      } catch { /* quadro sem imagem ainda */ } finally { busy = false; }
    }, 300);
  };
  function form(err) {
    paint(`
      <p class="m-muted" style="margin:0">${t('m.tv.pairWarn')}</p>
      ${canScan ? `<button class="m-btn" id="tvp-scan">${t('m.tv.scan')}</button><div class="tvp-cam" style="display:none"><video playsinline muted></video></div>` : `<p class="m-muted" style="margin:0">${t('m.tv.noCam')}</p>`}
      <div class="tvp-or">${t('m.tv.or')}</div>
      <input id="tvp-code" class="m-input tvp-code" inputmode="numeric" autocomplete="off" maxlength="64" placeholder="0000">
      <div class="m-err" id="tvp-err" role="alert">${esc(err || '')}</div>
      <button class="m-btn secondary" id="tvp-go">${t('m.tv.connect')}</button>`);
    const scanBtn = box.querySelector('#tvp-scan');
    if (scanBtn) scanBtn.onclick = scan;
    const input = box.querySelector('#tvp-code');
    const go = () => {
      const code = readPairCode(input.value), tok = code ? null : readPairToken(input.value); // colar o link do QR também vale
      if (code) byCode(code); else if (tok) accept(bytesToB64url(tok)); else box.querySelector('#tvp-err').textContent = t('m.tv.errBad');
    };
    box.querySelector('#tvp-go').onclick = go;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  }
  form('');
}

// Informações tiradas do próprio Telegram (título, legenda, nome do arquivo, vídeo): ano, idioma e qualidade.
function lessonInfo(l) {
  if (l._i) return l._i;
  const txt = `${l.title} ${l.caption || ''} ${l.fileName || ''}`;
  const y = /(?:^|[^0-9])((?:19[3-9]|20[0-3])[0-9])(?![0-9])/.exec(txt);
  const lang = /dublad|dual|pt-?br|portugu[eê]s/i.test(txt) ? 'dub' : /legendad|leg|subbed|sub/i.test(txt) ? 'leg' : '';
  const hh = l.h || 0;
  const q = /2160|4k|uhd/i.test(txt) || hh >= 1900 ? '4k' : /1080|fhd|full ?hd/i.test(txt) || hh >= 1000 ? '1080' : /720|hd/i.test(txt) || hh >= 700 ? '720' : (hh || /480|360|sd/i.test(txt)) ? 'sd' : '';
  l._i = { year: y ? Number(y[1]) : 0, lang, q };
  return l._i;
}
// ---------- Folha (bottom sheet) reutilizável: anotações e detalhes ----------
function openSheet(html, onMount) {
  closeSheet();
  const back = document.createElement('div');
  back.id = 'm-sheet'; back.className = 'm-sheet-back';
  back.innerHTML = `<div class="m-sheet" role="dialog" aria-modal="true"><div class="m-sheet-grip"></div>${html}</div>`;
  document.body.appendChild(back);
  back.addEventListener('click', (e) => { if (e.target === back) closeSheet(); });
  back.querySelector('[data-sheet-close]')?.addEventListener('click', closeSheet);
  requestAnimationFrame(() => back.classList.add('open'));
  onMount && onMount(back);
  return back;
}
// Sobre: novidades de cada versão e o aviso de privacidade e termos.
function openAbout(which) {
  const news = which === 'news';
  openSheet(`<div class="m-sheet-head"><div><h3>${t(news ? 'm.about.news' : 'm.about.legal')}</h3><small>Lectern</small></div><button class="m-icon-btn" data-sheet-close aria-label="${t('m.back')}">${icons.close()}</button></div><div class="ab-body">${news ? notesHtml(state.lang) : legalHtml(state.lang)}</div>`);
  if (news) { try { localStorage.setItem('lectern-notes-seen', latestNotesVersion()); } catch {} }
}
function closeSheet() { const el = document.getElementById('m-sheet'); if (el) { el._onClose && el._onClose(); el.remove(); return true; } return false; }

const fmtSize = (b) => { b = Number(b) || 0; return b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? Math.round(b / 1e6) + ' MB' : b ? Math.round(b / 1e3) + ' KB' : ''; };
const MOMENT_RE = /\[(\d{1,3}):([0-5]\d)\]/g;

// Anotações da aula: salva sozinho; "Marcar momento" insere [mm:ss] e os momentos viram atalhos para o vídeo.
async function openNotes(c, l, video) {
  const cur = (await api.getNote(c.id, l.id)) || '';
  openSheet(`
    <div class="m-sheet-head"><div><h3>${t('m.notes.title')}</h3><small>${esc(l.title)}</small></div>
      <span class="m-notes-state" id="nt-state">${t('m.notes.saved')}</span>
      <button class="m-icon-btn" data-sheet-close aria-label="${t('m.back')}">${icons.close()}</button></div>
    <div class="m-notes-tools"><button class="m-chip" id="nt-mark">${icons.note(16)} ${t('m.notes.mark')}${video ? ' · ' + fmtTime(video.currentTime) : ''}</button></div>
    <div class="m-moments" id="nt-moments"></div>
    <textarea id="nt-text" class="m-notes-text" placeholder="${esc(t('m.notes.hint'))}">${esc(cur)}</textarea>
  `, (el) => {
    const ta = el.querySelector('#nt-text'), st = el.querySelector('#nt-state'), mo = el.querySelector('#nt-moments');
    let tm = null;
    const paintMoments = () => {
      const seen = [...ta.value.matchAll(MOMENT_RE)].map((m) => Number(m[1]) * 60 + Number(m[2]));
      const uniq = [...new Set(seen)].sort((a, b) => a - b);
      mo.innerHTML = uniq.length ? uniq.map((x) => `<button class="m-moment" data-t="${x}">▶ ${fmtTime(x)}</button>`).join('') : '';
      mo.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { if (video) { video.currentTime = Number(b.dataset.t); video.play().catch(() => {}); closeSheet(); } }; });
    };
    const save = async () => { await api.setNote(c.id, l.id, ta.value); st.textContent = t('m.notes.saved'); };
    ta.oninput = () => { st.textContent = t('m.notes.saving'); clearTimeout(tm); tm = setTimeout(save, 600); paintMoments(); };
    el.querySelector('#nt-mark').onclick = () => {
      const stamp = `[${fmtTime(video ? video.currentTime : 0)}] `;
      const pos = ta.selectionStart ?? ta.value.length;
      const pre = ta.value.slice(0, pos), post = ta.value.slice(pos);
      ta.value = pre + (pre && !pre.endsWith('\n') ? '\n' : '') + stamp + post;
      ta.focus(); ta.oninput();
    };
    el._onClose = () => { clearTimeout(tm); save(); };
    paintMoments();
  });
}

// Detalhes do título (sinopse, nota, gêneros, tamanho...): usa o TMDB quando disponível.
async function openInfo(c, l) {
  const isFilm = c.kind === 'movie' || c.kind === 'video';
  let ti = null;
  if (tmdbFor(c)) {
    if (isFilm) ti = tmdbInfo(l, lessonInfo(l).year);
    else ti = await Promise.race([loadTv(api, showName(c.title)).catch(() => 0), new Promise((r) => setTimeout(() => r(0), 4000))]) || null; // série: dados da série inteira
  }
  const inf = lessonInfo(l);
  const p = (state.progress[c.id] || {})[l.id] || {};
  const pct = p.dur ? Math.min(100, Math.round((p.pos / p.dur) * 100)) : 0;
  const note = (await api.getNote(c.id, l.id).catch(() => '')) || '';
  const rows = [
    [t('m.info.year'), ti && ti.y ? ti.y : (inf.year || '')],
    [t('m.info.rating'), ti && ti.r ? '★ ' + ti.r : ''],
    [t('m.info.genres'), ti && ti.g && ti.g.length ? ti.g.join(', ') : ''],
    [t('m.info.duration'), l.duration ? fmtLong ? fmtLong(l.duration) : fmtTime(l.duration) : ''],
    [t('m.info.quality'), inf.q ? (inf.q === '4k' ? '4K' : inf.q === 'sd' ? 'SD' : inf.q + 'p') : ''],
    [t('m.info.audio'), inf.lang ? t('m.info.' + inf.lang) : ''],
    [t('m.info.size'), fmtSize(l.size)],
    [t('m.info.section'), l.section || ''],
    [t('m.info.progress'), p.done ? t('m.info.watched') : pct ? pct + '%' : ''],
  ].filter(([, v]) => v);
  const cta = p.done ? t('m.info.replay') : p.pos > 5 ? t('m.info.resume', { time: fmtTime(p.pos) }) : t('m.info.watch');
  openSheet(`
    <div class="m-info-top">
      <div class="m-info-poster">${ti && ti.p ? `<img src="https://image.tmdb.org/t/p/w342${ti.p}" alt="">` : icons.play(34)}</div>
      <div class="m-info-main"><h3>${esc(l.title)}</h3>${!isFilm && ti ? `<div class="m-muted">${esc(ti.n || c.title)}</div>` : ''}
        <div class="m-info-chips">${ti && ti.r ? `<span class="m-chip-s star">★ ${ti.r}</span>` : ''}${(ti && ti.y) || inf.year ? `<span class="m-chip-s">${ti && ti.y ? ti.y : inf.year}</span>` : ''}${inf.q ? `<span class="m-chip-s">${inf.q === '4k' ? '4K' : inf.q === 'sd' ? 'SD' : inf.q + 'p'}</span>` : ''}${l.duration ? `<span class="m-chip-s">${fmtTime(l.duration)}</span>` : ''}</div>
      </div>
      <button class="m-icon-btn" data-sheet-close aria-label="${t('m.back')}">${icons.close()}</button>
    </div>
    <button class="m-btn" id="inf-play">${icons.play(18)} ${cta}</button>
    ${remoteOn() ? `<button class="m-btn secondary" id="inf-tv">${icons.tv()} ${t('m.rc.play')}</button>` : ''}
    <div class="m-info-sec"><h4>${t('m.info.synopsis')}</h4><p>${ti && ti.o ? esc(ti.o) : `<span class="m-muted">${t('m.info.noSyn')}</span>`}</p></div>
    ${rows.length ? `<dl class="m-info-grid">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
    ${note ? `<div class="m-info-sec"><h4>${t('m.info.notes')}</h4><p class="m-info-note">${esc(note)}</p></div>` : ''}
  `, (el) => {
    el.querySelector('#inf-play').onclick = () => { closeSheet(); state.playerLesson = l; render(); };
    const tvBtn = el.querySelector('#inf-tv');
    if (tvBtn) tvBtn.onclick = () => { closeSheet(); remotePlayOn(c, l); };
  });
}

// ---- TV: canal de filmes/vídeos como catálogo ----
// Em vez da lista corrida: uma grade de cartazes, com as versões do mesmo título (dublado, legendado, qualidades)
// juntas num cartão só, e categorias no topo (continuar, idioma, gêneros do TMDB, seções do canal).
const TVF_FIRST = 36, TVF_STEP = 24, TVF_ROW = 14;
let tvfItems = [];
const tvfNorm = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function tvfPick(e, lang) { return (lang && e.vs.find((l) => lessonInfo(l).lang === lang)) || e.vs.find((l) => lessonInfo(l).lang === 'dub') || e.vs[0]; }
function tvfGroup(lessons) {
  const map = new Map();
  for (const l of lessons) {
    const name = cleanName(l.title) || l.title;
    const year = lessonInfo(l).year;
    const k = tvfNorm(name) + '|' + (year || '');
    let e = map.get(k);
    if (!e) { e = { name, year, vs: [], id: l.id }; map.set(k, e); }
    e.vs.push(l);
    if (l.id > e.id) e.id = l.id;
  }
  return [...map.values()];
}
function tvfCard(e, i) {
  const st = state.tvf || {};
  const c = state.activeCourse;
  const l = tvfPick(e, st.cat === 'dub' || st.cat === 'leg' ? st.cat : '');
  const ti = state.hasTmdb ? tmdbInfo(l, e.year) : null;
  const pm = state.progress[c.id] || {};
  const pv = e.vs.map((v) => pm[v.id]).find((p) => p && (p.done || p.pos > 0));
  const pct = pv ? (pv.done ? 100 : pv.dur ? Math.min(100, Math.round((pv.pos / pv.dur) * 100)) : 0) : 0;
  const langs = [...new Set(e.vs.map((v) => lessonInfo(v).lang).filter(Boolean))].map((x) => (x === 'dub' ? 'DUB' : 'LEG'));
  const meta = [ti && ti.r ? '★ ' + ti.r : '', e.year || (ti && ti.y) || '', langs.join(' · '), !langs.length && l.duration ? fmtTime(l.duration) : ''].filter(Boolean).join(' · ');
  return `<div class="sv-poster tvf-card" data-play-lesson="${l.id}" data-tvf="${i}">
    <div class="sv-poster-cover"><div class="m-cover-fallback tvf-fb" style="background:${coverBg({ title: e.name })}"><span>${esc(e.name)}</span></div>${ti && ti.p ? `<img src="https://image.tmdb.org/t/p/w342${ti.p}" alt="" loading="lazy" decoding="async">` : ''}${pct ? `<div class="m-prog-bar"><div class="m-prog-fill" style="width:${pct}%"></div></div>` : ''}</div>
    <div class="sv-name">${esc(e.name)}</div><div class="sv-meta">${esc(meta)}</div></div>`;
}
function renderTvFilms(c, lessons, sections) {
  const st = state.tvf && state.tvf.course === c.id ? state.tvf : (state.tvf = { course: c.id, cat: '', sort: 'new', shown: TVF_FIRST });
  const pm = state.progress[c.id] || {};
  const all = tvfGroup(lessons);
  const info = (e) => (state.hasTmdb ? tmdbInfo(e.vs[0], e.year) : null) || null;
  // gêneros que o TMDB já devolveu para este canal (os mais comuns primeiro)
  const gCount = {};
  if (state.hasTmdb) for (const e of all) { const ti = info(e); if (ti && ti.g) for (const g of ti.g) gCount[g] = (gCount[g] || 0) + 1; }
  const genres = Object.keys(gCount).filter((g) => gCount[g] >= 3).sort((a, b) => gCount[b] - gCount[a]).slice(0, 8);
  const started = (e) => e.vs.some((v) => pm[v.id] && !pm[v.id].done && pm[v.id].pos > 0);
  const hasLang = (x) => all.some((e) => e.vs.some((v) => lessonInfo(v).lang === x));
  const cats = [['', t('m.tvf.home')], ['all', t('m.tvf.all')], ...(all.some(started) ? [['cont', t('m.tvf.cont')]] : []), ...(hasLang('dub') ? [['dub', t('m.filter.dub')]] : []), ...(hasLang('leg') ? [['leg', t('m.filter.leg')]] : [])];
  const gKey = (x) => tvfNorm(x).replace(/[^a-z0-9]/g, '');
  const secKeys = new Set(sections.map(gKey));
  const genreChips = genres.filter((g) => !secKeys.has(gKey(g)));
  if (!cats.some(([v]) => v === st.cat) && !st.cat.startsWith('y:') && !st.cat.startsWith('g:')) st.cat = '';
  const home = !st.cat && !state.lessonsQuery && !state.activeSection; // vitrine: prateleiras por tema
  let list = all;
  if (st.cat.startsWith('y:')) list = all.filter((e) => String(e.year) === st.cat.slice(2));
  if (st.cat === 'cont') list = all.filter(started);
  else if (st.cat === 'dub' || st.cat === 'leg') list = all.filter((e) => e.vs.some((v) => lessonInfo(v).lang === st.cat));
  else if (st.cat.startsWith('g:')) { const g = st.cat.slice(2); list = all.filter((e) => { const ti = info(e); return ti && ti.g && ti.g.includes(g); }); }
  const by = { new: (a, b) => b.id - a.id, az: (a, b) => a.name.localeCompare(b.name, 'pt'), year: (a, b) => (b.year || 0) - (a.year || 0) || b.id - a.id, rate: (a, b) => ((info(b) || {}).r || 0) - ((info(a) || {}).r || 0) };
  list = list.slice().sort(by[st.sort] || by.new);
  tvfItems = list;
  state._visible = [];
  let shelvesHtml = '';
  if (home) {
    const newest = all.slice().sort(by.new);
    const rows = [];
    const cont = newest.filter(started);
    if (cont.length) rows.push([t('m.tvf.cont'), 'cont', cont]);
    rows.push([t('m.tvf.recent'), 'all', newest]);
    for (const g of genres.slice(0, 6)) rows.push([g, 'g:' + g, newest.filter((e) => { const ti = info(e); return ti && ti.g && ti.g.includes(g); })]);
    if (!genres.length) { // sem TMDB: prateleiras por ano
      const yc = {};
      for (const e of all) if (e.year) yc[e.year] = (yc[e.year] || 0) + 1;
      for (const y of Object.keys(yc).filter((k) => yc[k] >= 4).sort((a, b) => b - a).slice(0, 5)) rows.push([y, 'y:' + y, newest.filter((e) => String(e.year) === y)]);
    }
    if (hasLang('dub') && hasLang('leg')) for (const x of ['dub', 'leg']) rows.push([t('m.filter.' + x), x, newest.filter((e) => e.vs.some((v) => lessonInfo(v).lang === x))]);
    tvfItems = [];
    shelvesHtml = rows.filter((r) => r[2].length).map(([title, cat, items]) => {
      const cards = items.slice(0, TVF_ROW).map((e) => tvfCard(e, tvfItems.push(e) - 1)).join('');
      const more = items.length > TVF_ROW ? `<button class="tvf-more" data-tvf-cat="${esc(cat)}"><b>${t('m.tvf.seeAll')}</b><small>${items.length}</small></button>` : '';
      return `<section class="tvf-row"><h2 class="m-sec-title">${esc(title)}</h2><div class="m-carousel"><div class="tv-track">${cards}${more}</div></div></section>`;
    }).join('');
  }
  const sorts = [['new', 'm.filter.new'], ['az', 'm.filter.az'], ['year', 'm.filter.year'], ...(state.hasTmdb ? [['rate', 'm.filter.rate']] : [])];
  const n = Math.min(list.length, st.shown || TVF_FIRST);
  return `
    <div class="m-app no-tabs">
      <div class="m-page tvf">
        <div class="tvf-head">
          <button class="m-back-btn" id="btn-back-course" aria-label="${t('m.back')}">${icons.back()}</button>
          <div class="tvf-title"><div class="sv-eyebrow">${t('m.kind.' + kindOf(c))}</div><h1>${esc(c.title)}</h1></div>
          <div class="tvf-count">${t('m.tvf.count', { n: home ? all.length : list.length })}${state.loadingLessons ? ' · ' + t('m.course.syncing') : ''}</div>
          <input id="l-search" class="m-input" placeholder="${t('m.course.search')}" value="${esc(state.lessonsQuery || '')}">
        </div>
        <div class="tvf-bar">${cats.map(([v, n2]) => `<button class="m-chip ${st.cat === v && !state.activeSection ? 'active' : ''}" data-tvf-cat="${esc(v)}">${esc(n2)}</button>`).join('')}${home ? '' : `<span class="tvf-gap"></span><button class="m-chip tvf-sortbtn" id="tvf-sort">${t('m.filter.sort')}: <b>${t((sorts.find(([v]) => v === st.sort) || sorts[0])[1])}</b></button>`}</div>
        ${sections.length || genreChips.length ? `<div class="m-carousel tvf-genres"><div class="tv-track">${sections.map((s) => `<button class="m-chip ${state.activeSection === s ? 'active' : ''}" data-section="${esc(s)}">${esc(s)}</button>`).join('')}${genreChips.map((g) => `<button class="m-chip ${st.cat === 'g:' + g && !state.activeSection ? 'active' : ''}" data-tvf-cat="${esc('g:' + g)}">${esc(g)}</button>`).join('')}</div></div>` : ''}
        ${home ? `<div class="tvf-info" id="tvf-info"></div>${shelvesHtml}` : ''}
        ${home ? '' : list.length ? `<div class="sv-grid tvf-grid" data-tvf-grid="1">${list.slice(0, n).map(tvfCard).join('')}</div>` : `<p class="m-muted" style="margin-top:28px">${t('m.home.noResults')}</p>`}
      </div>
    </div>`;
}
const tvfPlay = (el) => { el.onclick = () => { const l = state.lessons.find((x) => x.id === Number(el.dataset.playLesson)); if (l) { state.playerLesson = l; render(); } }; };
// Cartazes do TMDB chegam aos poucos: entram nos cartões já montados, sem redesenhar a tela (o foco não se perde).
function tvfPaint() {
  for (const card of root.querySelectorAll('.tvf-card')) {
    if (card.querySelector('img')) continue;
    const e = tvfItems[Number(card.dataset.tvf)];
    const ti = e && tmdbInfo(e.vs[0], e.year);
    if (!ti || !ti.p) continue;
    card.querySelector('.sv-poster-cover .m-cover-fallback').insertAdjacentHTML('afterend', `<img src="https://image.tmdb.org/t/p/w342${ti.p}" alt="" loading="lazy" decoding="async">`);
  }
}
function tvfEnrich() {
  if (!state.hasTmdb) return;
  const n = root.querySelectorAll('.tvf-card').length;
  if (!n) return;
  let tm = null;
  enrich(api, tvfItems.slice(0, Math.max(n, 1)).map((e) => e.vs[0]), lessonInfo, () => { if (!tm) tm = setTimeout(() => { tm = null; tvfPaint(); }, 400); });
}
// Vitrine: o painel no topo mostra os detalhes do cartão em foco (sinopse, nota, ano, versões).
function tvfInfo(el) {
  const box = document.getElementById('tvf-info');
  const card = el.closest('.tvf-card');
  if (!box || !card) return;
  const e = tvfItems[Number(card.dataset.tvf)];
  if (!e) return;
  const ti = state.hasTmdb ? tmdbInfo(e.vs[0], e.year) : null;
  const langs = [...new Set(e.vs.map((v) => lessonInfo(v).lang).filter(Boolean))].map((x) => t('m.filter.' + x));
  const qs = [...new Set(e.vs.map((v) => lessonInfo(v).q).filter(Boolean))].map((q) => ({ '4k': '4K', 1080: '1080p', 720: '720p', sd: 'SD' }[q] || q));
  const dur = e.vs[0].duration ? fmtTime(e.vs[0].duration) : '';
  const meta = [ti && ti.r ? '★ ' + ti.r : '', e.year || (ti && ti.y) || '', ti && ti.g ? ti.g.slice(0, 3).join(', ') : '', dur, langs.join(' / '), qs.join(' / ')].filter(Boolean).join('  ·  ');
  box.innerHTML = `<h2>${esc(e.name)}</h2><div class="tvf-info-meta">${esc(meta)}</div>${ti && ti.o ? `<p>${esc(ti.o)}</p>` : ''}`;
}
function tvfGrow(grid, el) {
  const pos = Array.prototype.indexOf.call(grid.children, el.closest('.tvf-card'));
  const have = grid.children.length;
  if (pos < have - 12 || have >= tvfItems.length) return;
  const n = Math.min(tvfItems.length, have + TVF_STEP);
  grid.insertAdjacentHTML('beforeend', tvfItems.slice(have, n).map((e, i) => tvfCard(e, have + i)).join(''));
  for (let i = have; i < n; i++) tvfPlay(grid.children[i]);
  if (state.tvf) state.tvf.shown = n;
  tvfEnrich();
}

// Miniaturas do Telegram: fora da TV (pouca memória) e só em canal do Telegram. No celular espera o Wi-Fi, como as fotos;
// na web o navegador quase nunca diz o tipo da rede, então só não baixa com economia de dados ou rede móvel declarada.
const lessonThumbsOn = (c) => !TV && !isPc(c.id);
const thumbNet = async () => {
  if (window.Capacitor?.isNativePlatform?.()) return onWifi();
  const n = navigator.connection;
  return !(n && (n.saveData || n.type === 'cellular'));
};

function renderCourseDetail() {
  const c = state.activeCourse;
  const lt = lessonThumbsOn(c);
  const sections = [...new Set(state.lessons.map((l) => l.section).filter(Boolean))];
  const isFilm = c.kind === 'movie' || c.kind === 'video';
  const norm = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const q = norm(state.lessonsQuery).trim();
  let visible = state.activeSection ? state.lessons.filter((l) => l.section === state.activeSection) : state.lessons;
  if (q) visible = visible.filter((l) => norm(l.title).includes(q));
  if (state.lessonFav) visible = visible.filter((l) => isFav('l:' + c.id + ':' + l.id));
  const pmap = state.progress[c.id] || {};
  const lst = state.lessonStatus || '';
  if (lst === 'dl') visible = visible.filter((l) => dlGet(c.id, l.id));
  else if (lst) visible = visible.filter((l) => { const p = pmap[l.id]; return lst === 'done' ? !!(p && p.done) : lst === 'inprog' ? !!(p && !p.done && p.pos > 0) : !(p && (p.done || p.pos > 0)); });
  const f = state.lessonFilter;
  // gêneros do TMDB, sem repetir os que já aparecem como seções (abas) do canal
  const secNorm = new Set(sections.map(norm));
  const hasTmdb = tmdbFor(c);
  const genreOpts = hasTmdb ? tmdbGenres().filter((g) => !secNorm.has(norm(g))) : [];
  const years = isFilm ? [...new Set(state.lessons.map((l) => lessonInfo(l).year).filter(Boolean))].sort((a, b) => b - a) : [];
  if (isFilm) {
    if (f.lang) visible = visible.filter((l) => lessonInfo(l).lang === f.lang);
    if (f.q) visible = visible.filter((l) => lessonInfo(l).q === f.q);
    if (f.year) visible = visible.filter((l) => String(lessonInfo(l).year) === f.year);
    if (f.cert) visible = visible.filter((l) => { const ti = tmdbInfo(l, lessonInfo(l).year); return ti && ti.c === f.cert; });
    if (f.genre) visible = visible.filter((l) => { const ti = tmdbInfo(l, lessonInfo(l).year); return ti && ti.g.includes(f.genre); });
  }
  if (isFilm) {
    visible = visible.slice();
    const age = isPc(c.id) ? (l) => l.date || 0 : (l) => l.id; // no Telegram o número da mensagem já é a ordem de chegada
    const by = { folder: () => 0, new: (a, b) => age(b) - age(a), old: (a, b) => age(a) - age(b), az: (a, b) => a.title.localeCompare(b.title, 'pt', { numeric: isPc(c.id) }), year: (a, b) => lessonInfo(b).year - lessonInfo(a).year || age(b) - age(a), rate: (a, b) => ((tmdbInfo(b, lessonInfo(b).year) || {}).r || 0) - ((tmdbInfo(a, lessonInfo(a).year) || {}).r || 0), dur: (a, b) => (b.duration || 0) - (a.duration || 0), size: (a, b) => (b.size || 0) - (a.size || 0) };
    visible.sort(by[f.sort] || by.new);
  }
  if (TV && isFilm) return renderTvFilms(c, visible, sections);
  const total = visible.length;
  state.dlAllList = visible; // "Baixar todos" vale para a lista filtrada inteira, não só a página mostrada
  visible = visible.slice(0, state.lessonsShown || 200);
  state._visible = isFilm && hasTmdb ? visible : [];
  const pct = coursePct(c.id);
  const progMap = state.progress[c.id] || {};
  const doneN = state.lessons.filter((l) => progMap[l.id] && progMap[l.id].done).length;
  const startedAny = Object.keys(progMap).length > 0;
  const allDone = state.lessons.length > 0 && doneN >= state.lessons.length;
  const lastP = state.last && String(state.last.courseId) === String(c.id) ? state.lessons.find((l) => String(l.id) === String(state.last.lessonId) && !(progMap[l.id] && progMap[l.id].done)) : null;
  const resumeLesson = lastP || state.lessons.find((l) => progMap[l.id] && !progMap[l.id].done && progMap[l.id].pos > 0) || state.lessons.find((l) => !(progMap[l.id] && progMap[l.id].done)) || state.lessons[0];
  const resumeIdx = resumeLesson ? state.lessons.indexOf(resumeLesson) + 1 : 0;
  const ctaLabel = allDone ? tk(c, 'm.course.review') : !startedAny ? tk(c, 'm.course.start') : `${tk(c, 'm.course.continueN', { n: resumeIdx })} · ${esc(resumeLesson ? resumeLesson.title : '')}`;
  const totalSec = state.lessons.reduce((s, l) => s + (l.duration || 0), 0);
  const secStat = (s) => { const ls = state.lessons.filter((l) => l.section === s); return `${ls.filter((l) => progMap[l.id] && progMap[l.id].done).length}/${ls.length}`; };

  return `
    <div class="m-app no-tabs">
      <div class="m-detail-hero" data-course="${esc(String(c.id))}">
        <button class="m-back-btn" id="btn-back-course" aria-label="${t('m.back')}">${icons.back()}</button>
        ${coverInner(c, true, heroBg(c))}
        ${favBtn('c:' + c.id)}
      </div>
      <div class="m-page">
        <div class="sd-head">
          <div class="sd-poster">${coverInner(c)}</div>
          <div class="sd-info">
            <div class="sv-eyebrow">${t('m.kind.' + kindOf(c))}</div>
            <h1 class="m-detail-title">${esc(c.title)}</h1>
            <p class="m-detail-meta">${`${t(countKey(c), { n: state.lessons.length })}${state.loadingLessons ? ' · ' + t('m.course.syncing') : ''}${isFilm ? '' : ' · ' + t('m.course.watched', { pct }) + (totalSec ? ' · ' + fmtLong(totalSec) : '')}`}</p>
          </div>
        </div>
        ${resumeLesson && !isFilm ? `
          <button class="m-btn" id="btn-resume-course" data-play-lesson="${resumeLesson.id}">
            ${icons.play(18)} ${ctaLabel}
          </button>
        ` : ''}
        ${remoteOn() && resumeLesson ? `<button class="m-btn secondary rc-cta" id="btn-tv-play" data-tv-lesson="${resumeLesson.id}">${icons.tv()} ${t('m.rc.play')}</button>` : ''}

        ${isPc(c.id) && !state.loadingLessons && !c.pcOn ? `<p class="m-note" role="status">${t(state.lessons.length ? 'm.pc.offNote' : 'm.pc.offEmpty', { pc: esc(c.pcName || 'PC') })}</p>` : ''}
        <div class="m-searchrow">
          <input id="l-search" class="m-input" placeholder="${t('m.course.search')}" value="${esc(state.lessonsQuery || '')}">
          <button class="m-sq-btn ${state.lessonFav ? 'active' : ''}" id="l-favs" aria-label="${esc(t('m.fav.only'))}" aria-pressed="${!!state.lessonFav}">${FAV_ICON}</button>
        </div>
        <div class="m-chips m-lstat">${[['', 'm.lf.all'], ['inprog', 'm.lf.inprog'], ['done', 'm.lf.done'], ['unseen', 'm.lf.unseen'], ...(dlSupported() && (lst === 'dl' || state.lessons.some((l) => dlGet(c.id, l.id))) ? [['dl', 'm.lf.dl']] : [])].map(([v, k]) => `<button class="m-chip ${lst === v ? 'active' : ''}" data-lstatus="${v}">${tk(c, k)}</button>`).join('')}${dlSupported() && visible.length > 1 ? `<button class="m-chip m-dl-all" id="btn-dl-all">${icons.download()} ${t('m.dl.all')}</button>` : ''}</div>
        ${isFilm ? `<div class="m-filters">
          <select class="m-input" data-lf="sort" aria-label="${t('m.filter.sort')}">${[...(isPc(c.id) ? [['folder', 'm.filter.folder']] : []), ['new', 'm.filter.new'], ['old', 'm.filter.old'], ['az', 'm.filter.az'], ['year', 'm.filter.year'], ...(hasTmdb ? [['rate', 'm.filter.rate']] : []), ['dur', 'm.filter.dur'], ['size', 'm.filter.size']].map(([v, k]) => `<option value="${v}" ${f.sort === v ? 'selected' : ''}>${t(k)}</option>`).join('')}</select>
          <select class="m-input" data-lf="lang"><option value="">${t('m.filter.lang')}</option><option value="dub" ${f.lang === 'dub' ? 'selected' : ''}>${t('m.filter.dub')}</option><option value="leg" ${f.lang === 'leg' ? 'selected' : ''}>${t('m.filter.leg')}</option></select>
          <select class="m-input" data-lf="q"><option value="">${t('m.filter.quality')}</option>${[['4k', '4K'], ['1080', '1080p'], ['720', '720p'], ['sd', 'SD']].map(([v, n]) => `<option value="${v}" ${f.q === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
          ${genreOpts.length ? `<select class="m-input" data-lf="genre"><option value="">${t('m.filter.genre')}</option>${genreOpts.map((g) => `<option ${f.genre === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>` : ''}
          ${hasTmdb ? `<select class="m-input" data-lf="cert"><option value="">${t('m.filter.cert')}</option>${CERTS.map((v) => `<option value="${v}" ${f.cert === v ? 'selected' : ''}>${v === 'L' ? t('m.filter.certL') : v + '+'}</option>`).join('')}</select>` : ''}
          <select class="m-input" data-lf="year"><option value="">${t('m.filter.anyYear')}</option>${years.map((y) => `<option ${f.year === String(y) ? 'selected' : ''}>${y}</option>`).join('')}</select>
        </div>` : ''}
        ${sections.length ? `
          <div class="m-chips sd-tabs${isFilm && genreOpts.length ? ' sd-tabs-dup' : ''}">
            ${sections.map((s) => `
              <button class="m-chip ${state.activeSection === s ? 'active' : ''}" data-section="${esc(s)}">${esc(s)}${isFilm ? '' : ' · ' + secStat(s)}</button>
            `).join('')}
          </div>
        ` : ''}

        <div class="les-list">
          ${visible.map((l) => {
            const p = progMap[l.id];
            const epN = state.lessons.indexOf(l) + 1;
            const cur = !isFilm && resumeLesson && l === resumeLesson && startedAny && !(p && p.done);
            const ti = isFilm && hasTmdb ? tmdbInfo(l, lessonInfo(l).year) : null;
            const lp = p && p.dur ? Math.min(100, Math.round((p.pos / p.dur) * 100)) : 0;
            return `
              <div class="m-lesson${cur ? ' current' : ''}${p?.done ? ' seen' : ''}" data-play-lesson="${l.id}">
                <div class="m-lesson-thumb${lessonThumb(c.id, l.id) ? ' has' : ''}"${lt && !(ti && ti.p) ? ` data-ltc="${esc(c.id)}" data-lti="${esc(l.id)}"` : ''}${ti && ti.p || TV ? '' : ` style="background:${coverTint(c.title || c.id)}"`}>
                  ${lessonThumb(c.id, l.id) && !(ti && ti.p) ? `<img class="m-lt" src="${lessonThumb(c.id, l.id)}" alt="">` : ''}
                  ${isFilm ? '' : `<span class="sd-n">${epN}</span>`}
                  ${ti && ti.p ? `<img class="m-poster" loading="lazy" src="https://image.tmdb.org/t/p/w154${ti.p}" alt="">` : icons.play(22)}
                  ${p?.done || lp ? `<div class="m-prog-bar"><div class="m-prog-fill" style="width:${p?.done ? 100 : lp}%"></div></div>` : ''}
                </div>
                <div class="m-lesson-info">
                  <div class="m-lesson-title">${esc(l.title)}</div>
                  ${ti ? `<div class="m-lesson-sub">${ti.r ? '★ ' + ti.r : ''}${ti.y ? ' · ' + ti.y : ''}${ti.c ? ' · ' + (ti.c === 'L' ? t('m.filter.certL') : ti.c + '+') : ''}${ti.g.length ? ' · ' + esc(ti.g.slice(0, 2).join(', ')) : ''}</div>${ti.o ? `<div class="m-lesson-syn">${esc(ti.o)}</div>` : ''}` : ''}
                  <div class="m-lesson-sub">
                    ${l.duration ? fmtTime(l.duration) : ''}
                    ${p?.done ? `<span class="m-done-badge">${icons.check()} ${t('m.course.done')}</span>` : p?.pos ? `<span>${t('m.course.stoppedAt', { time: fmtTime(p.pos) })}</span>` : ''}
                  </div>
                </div>
                ${dlButton({ cid: c.id, id: l.id, kind: 'video', title: l.title, course: c.title, size: l.size })}
                <button class="m-icon-btn m-info-btn" data-info-lesson="${l.id}" aria-label="${t('m.info.open')}">${icons.info()}</button>
                ${favBtn('l:' + c.id + ':' + l.id)}
              </div>
            `;
          }).join('')}
          ${total > visible.length ? `<button class="m-btn secondary" id="l-more" style="margin-top:12px">${t('m.course.more', { n: total - visible.length })}</button>` : ''}
        </div>

        ${state.materials.length ? `
          <div class="m-sec-label">${t('m.course.materials')}</div>
          ${state.materials.map((m) => `
            <div class="m-row">
              <span>${esc(m.name || m.title)}</span>
              <button class="m-icon-btn" data-dl-id="${m.id}" data-dl-name="${esc(m.name || 'material')}">${icons.download()}</button>
            </div>
          `).join('')}
        ` : ''}
      </div>
    </div>
  `;
}

// ---------------- Celular como controle remoto da TV ----------------
// Regras puras em tv-remote.js, laços em remote.js. Na TV: `remoteHost` atende comandos e publica o que está tocando.
// No celular: `remoteClient` descobre as TVs ligadas; "Tocar na TV" manda o vídeo e abre a folha de controle.
let remoteHost = null, remoteClient = null, remoteBlocked = false, remoteSheetPaint = null;
// TVs que conseguem tocar este canal: vídeo do computador só pelas TVs que aquele computador atende (`via`).
const remoteTvs = (c) => (TV || !remoteClient ? [] : remoteClient.tvs().filter((tv) => !c || !isPc(c.id) || tv.via === c.pcId));
const remoteOn = () => remoteTvs(state.activeCourse).length > 0;
function remoteStart() {
  if (!api.remoteTvPut) return;
  if (TV) {
    if (remoteHost) return;
    remoteHost = startTvHost({
      api, tvId: tvIdentity(), name: tvName(navigator.userAgent),
      enabled: () => !!(state.sync && state.sync.email),
      getState: remoteTvState, onCommand: remoteTvCommand,
    });
  } else if (!remoteClient) {
    remoteClient = createRemoteClient({ api, onChange: remoteChanged });
    remoteClient.start();
  }
}

// ---- TV ----
function remoteTvState() {
  const l = state.playerLesson, c = state.activeCourse, v = document.getElementById('m-video');
  if (!l || !c || !v) return { st: 'idle' };
  const retry = document.getElementById('p-retry'), load = document.getElementById('p-loading');
  const failed = !!(retry && load && !retry.classList.contains('hidden') && !load.classList.contains('hidden'));
  const st = failed ? 'error' : remoteBlocked ? 'blocked' : v.ended ? 'ended' : v.seeking || v.readyState < 3 ? 'loading' : v.paused ? 'paused' : 'playing';
  const i = state.lessons.findIndex((x) => x.id === l.id);
  const next = i >= 0 && i + 1 < state.lessons.length ? state.lessons[i + 1] : null;
  return { st, c: c.id, l: l.id, title: l.title, sub: c.title, pos: v.currentTime || 0, dur: (isFinite(v.duration) && v.duration) || l.duration || 0, rate: v.playbackRate || 1, next: next ? next.title : '' };
}
// Sem um toque no controle desde que a página abriu, o navegador da TV pode recusar o play com som: avisa o celular.
function remoteTryPlay(v) {
  remoteBlocked = false;
  let p = null;
  try { p = v.play(); } catch {}
  if (p && p.catch) p.catch((e) => { if (e && e.name === 'NotAllowedError' && v.isConnected) { remoteBlocked = true; if (remoteHost) remoteHost.changed(); } });
}
async function remoteTvPlay(a) {
  const c = state.courses.find((x) => String(x.id) === a.c);
  if (!c || state.setup || document.querySelector('.m-login, .wl, .tvq')) return; // canal que esta TV não tem, ou TV ainda no login
  closeSheet();
  let lessons = (state.cachedLessons || {})[c.id] || (state.activeCourse === c ? state.lessons : null);
  if (!lessons || !lessons.some((x) => String(x.id) === a.l)) {
    lessons = await api.getLessons(c.id, false);
    (state.cachedLessons ||= {})[c.id] = lessons;
  }
  const l = lessons.find((x) => String(x.id) === a.l);
  if (!l) return;
  // o celular manda de onde continuar (o progresso dele pode ser mais novo que o desta TV)
  if (a.pos > 0) (state.progress[c.id] ||= {})[l.id] = { ...(state.progress[c.id][l.id] || {}), pos: a.pos, done: false };
  if (state.activeCourse !== c) { state.activeSection = null; state.lessonsQuery = ''; state.lessonFav = false; state.lessonStatus = ''; state.lessonsShown = 200; state.materials = []; }
  state._lessonTok = {}; state.loadingLessons = false; state.kindPick = null;
  state.activeCourse = c; state.lessons = lessons; state.playerLesson = l;
  render();
  const v = document.getElementById('m-video');
  if (v) remoteTryPlay(v);
}
async function remoteTvCommand(cmd) {
  const a = cmd.a || {};
  if (cmd.t === 'play') return remoteTvPlay(a);
  const v = document.getElementById('m-video');
  if (!state.playerLesson || !v) return;
  document.getElementById('m-p-ui')?.dispatchEvent(new Event('input')); // mostra os controles na TV por uns segundos
  const end = document.getElementById('p-end');
  if (cmd.t === 'pause') v.pause();
  else if (cmd.t === 'resume' || cmd.t === 'toggle') {
    if (cmd.t === 'toggle' && !v.paused) v.pause();
    else if (end) end.querySelector('#pe-replay').click();
    else remoteTryPlay(v);
  } else if (cmd.t === 'seek') {
    const d = v.duration;
    if (!d || !isFinite(d)) return;
    if (end) end.remove();
    v.currentTime = Math.max(0, Math.min(d - 2, a.to != null ? a.to : v.currentTime + a.by));
  } else if (cmd.t === 'next') (document.getElementById('pe-next') || document.getElementById('p-next'))?.click();
  else if (cmd.t === 'stop') document.getElementById('p-back')?.click();
}
// ---- celular ----
const remoteStatus = (tv) => (tv.state.st === 'idle' ? t('m.rc.st.idle') : `${t('m.rc.st.' + tv.state.st)} · ${tv.state.title}`);
function remoteListHtml() {
  const tvs = remoteClient ? remoteClient.tvs() : [];
  if (!tvs.length) return `<div class="tv-dev"><span><small>${t('m.rc.none')}</small></span></div>`;
  return tvs.map((tv) => `<div class="tv-dev"><i class="ks-ic" style="--h:150">${icons.tv()}</i><span><b>${esc(tv.name)}</b><small>${esc(remoteStatus(tv))}</small></span><button class="m-btn secondary sm" data-rc-open="${esc(tv.id)}">${t('m.rc.open')}</button></div>`).join('');
}
function bindRemoteList() {
  document.querySelectorAll('[data-rc-open]').forEach((b) => { b.onclick = () => openRemote(b.dataset.rcOpen); });
}
function remoteChanged(kind) {
  remoteBarSync();
  if (remoteSheetPaint) remoteSheetPaint();
  const list = document.getElementById('rc-list');
  if (list) { const html = remoteListHtml(); if (list._h !== html) { list._h = html; list.innerHTML = html; bindRemoteList(); } }
  if (kind !== 'list') return;
  document.getElementById('p-tv')?.classList.toggle('rc-off', !remoteOn());
  // detalhe do canal aberto: o botão "Tocar na TV" aparece ou some
  if (state.activeCourse && !state.playerLesson && !state.setup && !document.getElementById('m-sheet') && document.getElementById('l-search') && !(document.activeElement && document.activeElement.matches('[data-lf]'))) {
    const y = window.scrollY; render(); window.scrollTo(0, y);
  }
}
// Faixa "Na TV": aparece em qualquer tela enquanto alguma TV toca; abre o controle.
function remoteBarSync() {
  if (TV || !remoteClient) return;
  const tv = remoteClient.tvs().find((x) => x.state.st !== 'idle');
  const show = !!tv && !state.playerLesson && !state.setup && !document.body.classList.contains('cr-open') && !document.querySelector('.m-login, .wl');
  let el = document.getElementById('m-tvbar');
  document.body.classList.toggle('has-tvbar', show);
  if (!show) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('button'); el.id = 'm-tvbar'; el.className = 'm-tvbar'; document.body.appendChild(el); }
  el.onclick = () => openRemote(tv.id);
  const html = `<i>${icons.tv()}</i><span><small>${esc(t('m.rc.bar', { tv: tv.name }))} · ${t('m.rc.st.' + tv.state.st)}</small><b>${esc(tv.state.title)}</b></span>`;
  if (el._h !== html) { el._h = html; el.innerHTML = html; }
}
// Botão de TV sem nenhuma TV ligada: explica o que falta, em vez de sumir.
// Uma TV dormindo leva até meio minuto para responder: procura e, se ela aparecer com a folha aberta, segue com `then`.
function remoteNoneSheet(then) {
  const acc = !!(state.sync && state.sync.email);
  openSheet(`<div class="m-sheet-head"><div><h3>${t('m.rc.play')}</h3></div><button class="m-icon-btn" data-sheet-close aria-label="${t('m.back')}">${icons.close()}</button></div>
    <p class="m-muted" style="margin:6px 0 4px" role="status"><b id="rc-none">${t(acc ? 'm.rc.looking' : 'm.rc.none')}</b></p>
    <p class="m-muted" style="margin:4px 0">${t(state.activeCourse && isPc(state.activeCourse.id) ? 'm.pc.tvHint' : 'm.rc.rowHint')}</p>
    ${acc ? '' : `<p class="m-muted" style="margin:4px 0">${t('m.rc.needAcc')}</p>`}`, (el) => {
    if (!acc || !remoteClient) return;
    const check = () => { if (remoteOn()) { closeSheet(); if (then) then(); } };
    const giveUp = setTimeout(() => { const b = el.querySelector('#rc-none'); if (b) b.textContent = t('m.rc.none'); }, 45000);
    remoteSheetPaint = check;
    el._onClose = () => { clearTimeout(giveUp); if (remoteSheetPaint === check) remoteSheetPaint = null; };
    remoteClient.search();
  });
}
function remotePickTv(c, then) {
  const tvs = remoteTvs(c);
  if (!tvs.length) return;
  if (tvs.length === 1) { then(tvs[0]); return; }
  openSheet(`<div class="m-sheet-head"><div><h3>${t('m.rc.pick')}</h3></div><button class="m-icon-btn" data-sheet-close aria-label="${t('m.back')}">${icons.close()}</button></div>
    <div class="rc-tvs">${tvs.map((tv) => `<button class="rc-tv" data-rc-tv="${esc(tv.id)}"><i class="ks-ic" style="--h:150">${icons.tv()}</i><span><b>${esc(tv.name)}</b><small>${esc(remoteStatus(tv))}</small></span></button>`).join('')}</div>`,
  (el) => el.querySelectorAll('[data-rc-tv]').forEach((b) => { b.onclick = () => { const tv = remoteClient.get(b.dataset.rcTv); closeSheet(); if (tv) then(tv); }; }));
}
// Manda o vídeo para a TV e abre o controle. `pos`: de onde continuar (padrão: o progresso guardado aqui).
function remotePlayOn(c, l, pos, before) {
  remotePickTv(c, (tv) => {
    const p = (state.progress[c.id] || {})[l.id];
    const at = pos != null ? pos : p && !p.done && p.pos > 5 ? p.pos : 0;
    if (before) before();
    const ui = openRemote(tv.id, { l: String(l.id), title: l.title, sub: c.title });
    remoteClient.send(tv.id, 'play', { c: c.id, l: l.id, pos: at }).catch((e) => ui.fail(e));
  });
}
// Folha de controle. `pending`: vídeo que acabou de ser enviado e a TV ainda não confirmou.
function openRemote(tvId, pending) {
  let hold = pending ? { ...pending, until: Date.now() + 20000 } : null;
  let opt = null;   // o que o último toque deve causar, mostrado até a TV confirmar: { st, pos, beat, until }
  let drag = false, err = '';
  const stopWatch = remoteClient.watch(tvId);
  const sheet = openSheet(`<div class="rc" id="rc">
    <div class="m-sheet-head"><i class="ks-ic" style="--h:150">${icons.tv()}</i><div><h3 id="rc-tv"></h3><small id="rc-st"></small></div><button class="m-icon-btn" data-sheet-close aria-label="${t('m.back')}">${icons.close()}</button></div>
    <div class="rc-now"><b id="rc-title"></b><span id="rc-sub"></span></div>
    <div class="rc-seek"><input id="rc-seek" class="m-seek" type="range" min="0" max="1000" step="1" value="0" aria-label="${t('m.rc.seek')}" style="--played:0%;--buf:0%"><div class="rc-times"><span id="rc-pos">0:00</span><span id="rc-dur">0:00</span></div></div>
    <div class="rc-main">
      <button class="rc-btn" id="rc-rew" aria-label="${t('m.rc.rew')}">${icons.rew10()}</button>
      <button class="rc-play" id="rc-toggle" aria-label="${t('m.rc.playPause')}"></button>
      <button class="rc-btn" id="rc-fwd" aria-label="${t('m.rc.fwd')}">${icons.fwd10()}</button>
    </div>
    <div class="rc-row"><button class="m-btn secondary" id="rc-next">${t('m.rc.next')}</button><button class="m-btn secondary" id="rc-stop">${t('m.rc.stop')}</button></div>
    <p class="rc-msg" id="rc-msg" role="status"></p>
  </div>`);
  const $ = (id) => sheet.querySelector('#' + id);
  const box = $('rc'), seek = $('rc-seek');
  const view = () => { // estado para mostrar: o da TV, com o efeito do último toque por cima enquanto ela não confirma
    const tv = remoteClient.get(tvId);
    if (!tv) return null;
    if (opt && (tv.beat !== opt.beat || Date.now() > opt.until)) opt = null;
    const s = tv.state;
    const pos = opt && opt.pos != null ? opt.pos : estimatePos(s, tv.seenAt, Date.now());
    return { tv, s, st: (opt && opt.st) || s.st, pos };
  };
  let icon = '';
  const paint = () => {
    if (!sheet.isConnected) return;
    const v = view();
    box.classList.toggle('off', !v);
    if (!v) { $('rc-st').textContent = t('m.rc.gone'); return; }
    const { tv, s } = v;
    if (hold && ((s.st !== 'idle' && s.l === hold.l) || Date.now() > hold.until)) { if (s.st === 'idle') err = t('m.rc.noAnswer'); hold = null; }
    const idle = s.st === 'idle';
    $('rc-tv').textContent = tv.name;
    $('rc-st').textContent = hold ? t('m.rc.sending') : t('m.rc.st.' + v.st);
    $('rc-title').textContent = hold ? hold.title : idle ? t('m.rc.idleT') : s.title;
    $('rc-sub').textContent = hold ? hold.sub : idle ? t('m.rc.idleD') : s.sub;
    box.classList.toggle('idle', idle || !!hold);
    const live = !idle && !hold;
    const dur = live ? s.dur : 0, pos = live ? v.pos : 0;
    if (!drag) { seek.value = dur ? (pos / dur) * 1000 : 0; $('rc-pos').textContent = fmtTime(pos); }
    seek.style.setProperty('--played', (dur ? (Number(seek.value) / 10) : 0) + '%');
    $('rc-dur').textContent = fmtTime(dur);
    const want = v.st === 'playing' || v.st === 'loading' ? 'pause' : 'play';
    if (icon !== want) { icon = want; $('rc-toggle').innerHTML = want === 'pause' ? icons.pause(30) : icons.play(30); }
    $('rc-next').disabled = !live || !s.next;
    $('rc-next').title = s.next || '';
    for (const id of ['rc-rew', 'rc-fwd', 'rc-toggle', 'rc-stop', 'rc-seek']) $(id).disabled = !live;
    $('rc-msg').textContent = err || (live && (s.st === 'blocked' || s.st === 'error') ? t('m.rc.hint.' + s.st) : '');
  };
  const fail = (e) => { hold = null; opt = null; err = t('m.rc.err', { msg: (e && e.message) || String(e) }); paint(); };
  const send = (type, args, expect) => {
    const v = view();
    if (!v) return;
    err = '';
    opt = { st: v.st, pos: null, ...expect, beat: v.tv.beat, until: Date.now() + 5000 };
    paint();
    remoteClient.send(tvId, type, args).catch(fail);
  };
  $('rc-toggle').onclick = () => { const v = view(); if (!v) return; const playing = v.st === 'playing' || v.st === 'loading'; send(playing ? 'pause' : 'resume', null, { st: playing ? 'paused' : 'playing', pos: playing ? v.pos : null }); };
  const jump = (by) => { const v = view(); if (!v || !v.s.dur) return; send('seek', { by }, { pos: Math.max(0, Math.min(v.s.dur, v.pos + by)) }); };
  $('rc-rew').onclick = () => jump(-10);
  $('rc-fwd').onclick = () => jump(10);
  seek.addEventListener('pointerdown', () => { drag = true; });
  seek.oninput = () => { const v = view(); drag = true; if (v) $('rc-pos').textContent = fmtTime((seek.value / 1000) * v.s.dur); seek.style.setProperty('--played', seek.value / 10 + '%'); };
  seek.onchange = () => { const v = view(); drag = false; if (v && v.s.dur) { const to = (seek.value / 1000) * v.s.dur; send('seek', { to }, { pos: to }); } };
  $('rc-next').onclick = () => send('next', null, { st: 'loading' });
  $('rc-stop').onclick = () => { remoteClient.send(tvId, 'stop').catch(() => {}); closeSheet(); };
  const tick = setInterval(paint, 500);
  remoteSheetPaint = paint;
  sheet._onClose = () => { stopWatch(); clearInterval(tick); if (remoteSheetPaint === paint) remoteSheetPaint = null; };
  paint();
  return { fail };
}

// Fonte do vídeo do player. Hoje é sempre uma URL: o arquivo baixado ('file') ou o streaming do Telegram servido
// pelo service worker ('sw'). O player só conhece `attach(video)`, que liga a fonte e devolve como desligá-la; uma
// fonte por Media Source (para TV cujo player nativo busca a URL por fora do service worker) entra aqui depois,
// como mais um `kind`, sem mexer no resto do player.
// No modo TV o streaming vai por Media Source ('mse', em tv-mse.js): na LG webOS o <video src> não toca o que vem
// do service worker, mas fetch() pelo service worker + MSE toca. Celular e tablet continuam no <video src>.
function playerSource(c, l) {
  const local = dlUrl(c.id, l.id);
  const url = local || `${state.base}/v/${encodeURIComponent(c.id)}/${encodeURIComponent(l.id)}`;
  const direct = (video) => { video.src = url; return () => {}; };
  if (TV && !local && mseAvailable()) return { kind: 'mse', url, direct, attach: (video, opts) => attachMse(video, url, opts) };
  return { kind: local ? 'file' : 'sw', url, direct, attach: direct };
}
let playerDetach = null;
let playerTimer = null; // gravação periódica do progresso do player aberto
const MEDIA_ERR = { 1: 'ABORTED', 2: 'NETWORK', 3: 'DECODE', 4: 'SRC_NOT_SUPPORTED' };

const UP_NEXT_S = 15; // segundos antes do fim em que o aviso "A seguir" aparece
let playerKeys = null; // atalhos de teclado do player aberto (computador)

function renderPlayer() {
  if (playerDetach) { try { playerDetach(); } catch {} playerDetach = null; }
  clearInterval(playerTimer); // trocar de vídeo por fora dos botões do player (comando do celular) não deixa o anterior gravando
  const l = state.playerLesson;
  const c = state.activeCourse;
  const idx = state.lessons.findIndex((x) => x.id === l.id);
  const next = idx >= 0 && idx + 1 < state.lessons.length ? state.lessons[idx + 1] : null;
  // Baixado: toca o arquivo do aparelho (abre na hora, sem internet); senão, o streaming do Telegram.
  const source = playerSource(c, l);
  const lab = (k) => (TV ? '' : `<span>${t(k)}</span>`); // nome da ação: aparece no menu ⋯ do celular
  const listName = c.kind === 'movie' ? t('m.kind.movie') : tk(c, 'm.player.list');
  const canFs = !TV && !window.Capacitor?.isNativePlatform?.() && !!document.fullscreenEnabled;

  root.innerHTML = `
    <div class="m-player">
      <video id="m-video" poster="${BLANK_POSTER}" playsinline autoplay ${dlLocal(c.id, l.id) ? 'data-cellular-ack="1"' : ''}></video>
      <div class="m-player-loading first" id="p-loading"${TV ? '' : ` style="--art:${heroBg(c)}"`} role="status" aria-live="polite">
        <div class="m-spinner" aria-hidden="true"></div>
        <div id="p-loading-text">${t('m.player.loading')}</div>
        <button class="m-chip hidden" id="p-retry">${t('m.player.retry')}</button>
        <small class="p-diag" id="p-diag"></small>
      </div>
      <div class="m-player-ui" id="m-p-ui">
        <div class="m-player-top">
          <button class="m-icon-btn" id="p-back">${icons.back()}</button>
          <div class="p-titlebox" style="flex:1;min-width:0">
            <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(l.title)}</div>
            <div class="m-muted p-sub">${esc(c.title)}</div>
          </div>
          ${!TV ? `<button class="m-icon-btn${remoteOn() ? '' : ' rc-off'}" id="p-tv" aria-label="${t('m.rc.play')}">${icons.tv()}</button>` : ''}
          ${TV ? '' : `<button class="m-icon-btn p-morebtn" id="p-morebtn" aria-label="${t('m.player.more')}" aria-expanded="false"><svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>`}
          <div class="${TV ? 'p-more-tv' : 'p-more'}" id="p-more">
            ${pipSupported() ? `<button class="m-icon-btn" id="p-pip" aria-label="${t('m.player.pip')}">${icons.pip()}${lab('m.player.pip')}</button>` : ''}
            <button class="m-icon-btn" id="p-rotate" aria-label="${t('m.player.rotate')}">${icons.rotate()}${lab('m.player.rotate')}</button>
            <button class="m-icon-btn" id="p-fit" aria-label="${t('m.player.fill')}">${icons.fill()}${lab('m.player.fill')}</button>
            ${TV ? `<button class="m-icon-btn" id="p-fav" aria-label="${t('m.fav.toggle')}">${FAV_ICON}</button>` : ''}
            <button class="m-icon-btn" id="p-done" aria-label="${t('m.player.markDone')}">${icons.check()}${lab('m.player.markDone')}</button>
            <button class="m-icon-btn" id="p-notes" aria-label="${t('m.notes.title') || ''}">${icons.note()}${lab('m.notes.title')}</button>
          </div>
          ${TV ? '<button class="m-chip" id="p-rate">1x</button>' : ''}
        </div>
        <div class="m-player-center">
          <button class="m-icon-btn" id="p-rew" aria-label="${t('m.player.rew')}">${icons.rew10()}</button>
          <button class="m-player-play" id="p-play" aria-label="${t('m.player.play')}">${icons.pause(28)}</button>
          <button class="m-icon-btn" id="p-fwd" aria-label="${t('m.player.fwd')}">${icons.fwd10()}</button>
        </div>
        ${TV ? '' : `<div class="p-bottom">
          <div class="p-seekrow">
            <span id="p-time">0:00</span>
            <div class="p-track"><output id="p-tip"></output><input id="p-seek" class="m-seek" type="range" min="0" max="100" step="0.01" value="0" aria-label="${t('m.player.seek')}" style="--played:0%;--buf:0%"></div>
            <span id="p-left"></span>
          </div>
          <div class="p-bar">
            <div class="p-vol"><button class="p-act" id="p-mute" aria-label="${t('m.player.mute')}">${icons.vol()}</button><input id="p-volume" type="range" min="0" max="1" step="0.05" aria-label="${t('m.player.mute')}"></div>
            <button class="p-act" id="p-rate" aria-haspopup="true" aria-label="${t('m.player.speed')}">${icons.speed()}<span id="p-rate-l"></span></button>
            ${state.lessons.length > 1 ? `<button class="p-act" id="p-list">${icons.list()}<span>${listName}</span></button>` : ''}
            ${next ? `<button class="p-act" id="p-next" title="${esc(next.title)}">${icons.next()}<span>${c.kind === 'movie' ? t('m.player.nextOne') : tk(c, 'm.player.nextUp')}</span></button>` : ''}
            ${canFs ? `<button class="p-act" id="p-fs">${icons.full()}<span>${t('m.player.full')}</span></button>` : ''}
          </div>
        </div>`}
        ${TV ? `<div>
          <input id="p-seek" class="m-seek" type="range" min="0" max="100" step="0.01" value="0" style="--played:0%;--buf:0%">
          <div class="p-foot">
            <span id="p-time">0:00 / 0:00</span>
            <span id="p-buf-info"></span>
            <span class="p-foot-r">${state.lessons.length > 1 ? `<button class="m-link" id="p-list">${listName}</button>` : ''}${next ? `<button class="m-link" id="p-next">${t('m.player.next', { title: esc(next.title) })}</button>` : ''}</span>
          </div>
        </div>` : ''}
      </div>
    </div>
  `;

  const video = document.getElementById('m-video');
  const ui = document.getElementById('m-p-ui');
  const seek = document.getElementById('p-seek');
  const timeEl = document.getElementById('p-time');
  const leftEl = document.getElementById('p-left');
  const playBtn = document.getElementById('p-play');
  const saved = state.progress[c.id]?.[l.id];
  const startAt = saved?.pos && !saved.done ? saved.pos : 0;
  // `srcFail`: a fonte por MSE desistiu. Formato que o MSE não lê (MKV, áudio AC3...): tenta o <video src> comum,
  // que em alguns aparelhos toca; se também falhar, a mensagem diz que é o formato. Rede/MSE: mostra o erro.
  let srcFail = null;
  const connect = (at) => {
    srcFail = null;
    playerDetach = source.attach(video, {
      startAt: at,
      onFail: (e) => {
        srcFail = e;
        if (e.kind === 'container' || e.kind === 'codec') { playerDetach = source.direct(video); if (at) video.currentTime = at; video.play().catch(() => {}); }
        else showError();
      },
    });
  };
  connect(startAt);
  if (startAt && source.kind !== 'mse') video.currentTime = startAt;

  // Indicador de carregamento: aparece ao abrir, ao buscar (seek) e quando o buffer esvazia.
  const playerEl = document.querySelector('.m-player');
  playerEl.classList.add('loading');
  const loading = document.getElementById('p-loading');
  const loadingText = document.getElementById('p-loading-text');
  const retryBtn = document.getElementById('p-retry');
  const diag = document.getElementById('p-diag');
  const showLoading = () => { diag.textContent = ''; if (video.readyState < 3 || !maxPos) loadingText.textContent = t('m.player.loading'); retryBtn.classList.add('hidden'); loading.classList.remove('hidden'); playerEl.classList.add('loading'); };
  const hideLoading = () => { loading.classList.add('hidden'); playerEl.classList.remove('loading'); };
  // Mostra o quanto o player já percorreu do arquivo enquanto prepara o vídeo.
  let maxPos = 0;
  const onProgress = (e) => {
    const d = e.detail || {};
    if (String(d.lessonId) !== String(l.id) || String(d.courseId) !== String(c.id) || !d.total) return;
    maxPos = Math.max(maxPos, d.pos);
    if (loading.classList.contains('hidden') || !retryBtn.classList.contains('hidden')) return;
    loadingText.textContent = `${t('m.player.loading')} ${Math.min(99, Math.round((maxPos / d.total) * 100))}%`;
  };
  window.addEventListener('lectern:media-progress', onProgress);
  video.addEventListener('loadstart', showLoading);
  video.addEventListener('waiting', showLoading);
  video.addEventListener('seeking', showLoading);
  video.addEventListener('loadeddata', () => loading.classList.remove('first'));
  video.addEventListener('canplay', hideLoading);
  video.addEventListener('playing', hideLoading);
  video.addEventListener('seeked', hideLoading);
  function showError() {
    // Linha de diagnóstico: o código do erro, se o service worker controla a página (é ele que serve o vídeo)
    // e o tipo do arquivo. O tipo vem do Telegram e chega um instante depois.
    const er = video.error || {};
    const ext = (/\.([a-z0-9]{2,5})$/i.exec(l.fileName || '') || [])[1] || '';
    const sw = 'serviceWorker' in navigator ? (navigator.serviceWorker.controller ? 'sim' : 'não') : 'sem suporte';
    const line = (mime) => [`erro ${er.code || '?'}${MEDIA_ERR[er.code] ? ' ' + MEDIA_ERR[er.code] : ''}`, er.message, srcFail && `mse: ${srcFail.kind} ${srcFail.detail}`, `SW: ${sw}`, `fonte: ${source.kind}`, [ext && '.' + ext.toLowerCase(), mime].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
    diag.textContent = line('');
    if (api.mediaInfo) Promise.resolve(api.mediaInfo(c.id, l.id)).then((mi) => { if (mi && mi.mime && diag.isConnected && diag.textContent) diag.textContent = line(mi.mime); }).catch(() => {});
    loadingText.textContent = t(srcFail && (srcFail.kind === 'container' || srcFail.kind === 'codec') ? 'm.tv.format' : 'm.player.error');
    if (isPc(c.id) && !dlLocal(c.id, l.id)) api.getLessons(c.id).catch(() => {}).then(() => { // computador fora do ar, ou formato que o celular não toca?
      const on = (state.courses.find((x) => x.id === c.id) || c).pcOn;
      if (loadingText.isConnected && !retryBtn.classList.contains('hidden')) loadingText.textContent = t(on ? 'm.pc.format' : 'm.pc.playErr');
    });
    retryBtn.classList.remove('hidden');
    loading.classList.remove('hidden');
  }
  video.addEventListener('error', showError);
  retryBtn.onclick = (e) => {
    e.stopPropagation(); showLoading();
    if (source.kind === 'mse') { const at = video.currentTime || startAt; if (playerDetach) playerDetach(); connect(at); } // MSE: refaz a fonte de onde estava
    else video.load();
    video.play().catch(() => {});
  };

  let autoDone = true; // desmarcou à mão: chegar ao fim não marca de novo
  const saveProg = () => {
    if (!video.duration) return;
    api.setProgress(c.id, l.id, progressPatch(video.currentTime, video.duration, autoDone));
  };
  const timer = setInterval(saveProg, 5000);
  playerTimer = timer;
  if (remoteHost) { // TV: o celular acompanha o que acontece aqui
    ['playing', 'pause', 'ended', 'loadedmetadata', 'waiting', 'canplay', 'error', 'ratechange'].forEach((ev) => video.addEventListener(ev, () => remoteHost.changed()));
    video.addEventListener('seeked', () => remoteHost.changed(true));
    video.addEventListener('playing', () => { remoteBlocked = false; });
    remoteHost.changed();
  }

  // Barra com 3 faixas: já assistido, já carregado (buffer) e o resto.
  const bufInfo = document.getElementById('p-buf-info');
  const paintSeek = () => {
    const d = video.duration;
    if (!d || !isFinite(d)) return;
    const cur = video.currentTime;
    let end = cur;
    for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= cur + 0.5 && video.buffered.end(i) >= end) end = video.buffered.end(i);
    if (TV || !seeking) seek.style.setProperty('--played', (cur / d) * 100 + '%');
    seek.style.setProperty('--buf', (end / d) * 100 + '%');
    if (bufInfo) bufInfo.textContent = end - cur > 1 ? `${t('m.player.buffered')} ${fmtTime(end)}` : '';
  };
  video.addEventListener('progress', paintSeek);
  video.ontimeupdate = () => {
    if (!video.duration) return;
    if (!seeking) seek.value = (video.currentTime / video.duration) * 100;
    if (TV) timeEl.textContent = `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}`;
    else if (!seeking) paintTime(video.currentTime);
    paintSeek();
    upNext();
    // perto do fim, já aquece o começo do próximo episódio para a troca ser quase instantânea
    if (next && !warmedNext && video.duration - video.currentTime < Math.min(120, video.duration * 0.15)) {
      warmedNext = true;
      Promise.resolve(api.prefetch(state.activeCourse.id, next.id)).catch(() => {});
    }
  };
  let warmedNext = false;
  let seeking = false;
  seek.addEventListener('pointerdown', () => { seeking = true; });
  if (TV) seek.addEventListener('pointerup', () => { seeking = false; });
  const paintTime = (at) => { timeEl.textContent = fmtTime(at); leftEl.textContent = '-' + fmtTime(Math.max(0, video.duration - at)); };
  // Controles somem sozinhos 3 s depois de começar (e ao tocar fora dos botões); tocar no vídeo os traz de volta.
  let hideT = null;
  // Com o menu ⋯ aberto os controles ficam na tela; esconder (toque no vídeo) fecha o menu.
  const moreOpen = () => !!document.getElementById('p-more')?.classList.contains('open') || !!document.querySelector('.p-pop, .p-panel') || (!TV && seeking);
  const closeMore = () => { document.getElementById('p-more')?.classList.remove('open'); document.getElementById('p-morebtn')?.setAttribute('aria-expanded', 'false'); };
  const autoHide = () => { if (!moreOpen()) ui.classList.add('hidden'); };
  const showUi = () => { ui.classList.remove('hidden'); clearTimeout(hideT); if (!video.paused) hideT = setTimeout(autoHide, 3000); };
  video.addEventListener('playing', () => { clearTimeout(hideT); hideT = setTimeout(autoHide, 3000); });
  video.addEventListener('pause', () => { clearTimeout(hideT); ui.classList.remove('hidden'); });
  const syncIcon = () => { playBtn.innerHTML = video.paused ? icons.play(28) : icons.pause(28); };
  ['play', 'pause', 'loadeddata'].forEach((ev) => video.addEventListener(ev, syncIcon));
  // TV: depois de pausar, o navegador da LG (com Media Source) às vezes retoma sozinho ao reencher o buffer.
  // Pausa vale até alguém chamar play() de propósito; um "play" que não veio de nós é desfeito.
  if (TV) {
    // Descanso automático da TV: pede à tela para não apagar enquanto o vídeo toca (Wake Lock; solta ao pausar/fechar).
    let wl = null;
    const lockOn = async () => { try { if (!wl && navigator.wakeLock) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); } } catch {} };
    const lockOff = () => { try { if (wl) wl.release(); } catch {} wl = null; };
    video.addEventListener('playing', lockOn);
    video.addEventListener('pause', lockOff);
    video.addEventListener('ended', lockOff);
    const vis = () => { if (document.visibilityState === 'visible' && !video.paused) lockOn(); };
    document.addEventListener('visibilitychange', vis);
    new MutationObserver(() => { if (!video.isConnected) { lockOff(); document.removeEventListener('visibilitychange', vis); } }).observe(document.body, { childList: true, subtree: true });
    let wantPaused = false;
    const realPlay = video.play.bind(video);
    video.play = (...a) => { wantPaused = false; return realPlay(...a); };
    // só conta o pause pedido pelo app (botão, tecla, celular): um 'pause' que o navegador dispara sozinho ao
    // trocar a fonte ou esperar buffer não pode travar o início automático do vídeo
    const realPause = video.pause.bind(video);
    video.pause = () => { wantPaused = true; return realPause(); };
    video.addEventListener('ended', () => { wantPaused = false; });
    video.addEventListener('emptied', () => { wantPaused = false; });
    video.addEventListener('play', () => { if (wantPaused) video.pause(); });
    // início: se o navegador não der o play automático quando o vídeo fica pronto, o app dá
    video.addEventListener('canplay', () => { if (video.paused && !wantPaused && video.currentTime < 1 && !video.ended) realPlay().catch(() => {}); });
  }
  ui.addEventListener('click', (e) => { if (e.target === ui || e.target.classList.contains('m-player-center')) tapVideo(e); else showUi(); });
  ui.addEventListener('input', showUi);
  const toast = (text) => { const h = document.createElement('div'); h.className = 'p-toast'; h.textContent = text; document.querySelector('.m-player').appendChild(h); setTimeout(() => h.remove(), 1800); };
  const favKey = 'l:' + c.id + ':' + l.id;
  const favB = document.getElementById('p-fav');
  if (favB) {
    favB.classList.toggle('active', isFav(favKey));
    favB.onclick = (e) => {
      e.stopPropagation();
      const on = !isFav(favKey);
      if (on) state.favs[favKey] = 1; else delete state.favs[favKey];
      Promise.resolve(api.setFavorite(favKey, on, l.title)).catch(() => {});
      favB.classList.toggle('active', on);
      toast(t(on ? 'm.fav.added' : 'm.fav.removed'));
    };
  }
  const markBtn = document.getElementById('p-done');
  markBtn.classList.toggle('active', !!(state.progress[c.id]?.[l.id]?.done));
  markBtn.onclick = (e) => {
    e.stopPropagation();
    const was = !!(state.progress[c.id]?.[l.id]?.done);
    const patch = { pos: video.currentTime || 0, dur: video.duration || l.duration || 0, done: !was };
    autoDone = !was;
    Promise.resolve(api.setProgress(c.id, l.id, patch)).catch(() => {});
    ((state.progress[c.id] ||= {})[l.id] = { ...(state.progress[c.id][l.id] || {}), ...patch });
    markBtn.classList.toggle('active', !was);
    toast(was ? t('m.player.unmarked') : t('m.player.marked'));
  };
  const showEnd = () => {
    if (document.getElementById('p-end')) return;
    const box = document.createElement('div');
    box.id = 'p-end'; box.className = 'm-p-end';
    box.innerHTML = `<div class="m-p-end-ck">${icons.check()}</div><h3>${tk(c, next ? 'm.player.chapterDone' : 'm.player.lastLesson')}</h3>
      ${next ? `<button class="m-btn" id="pe-next">${icons.play(18)} ${t('m.player.next', { title: esc(next.title) })}</button>` : ''}
      <button class="m-btn secondary" id="pe-replay">${t('m.player.replay')}</button>
      <button class="m-btn secondary" id="pe-back">${tk(c, 'm.player.backCourse')}</button>`;
    document.querySelector('.m-player').appendChild(box);
    box.querySelector('#pe-next')?.addEventListener('click', () => { clearInterval(timer); state.playerLesson = next; renderPlayer(); });
    box.querySelector('#pe-replay').onclick = () => { box.remove(); video.currentTime = 0; video.play().catch(() => {}); };
    box.querySelector('#pe-back').onclick = () => document.getElementById('p-back').click();
  };
  // "A seguir": nos últimos segundos mostra o que vem e deixa cancelar (como nos streamings).
  let upOff = false;
  const goTo = (x) => { saveProg(); clearInterval(timer); state.playerLesson = x; renderPlayer(); };
  const upNext = () => {
    if (!video.isConnected) return; // aviso de tempo atrasado, depois de sair
    const left = Math.ceil((video.duration - video.currentTime) / (video.playbackRate || 1));
    let box = document.getElementById('p-up');
    if (!next || upOff || state.settings.autoNext === false || video.duration < 60 || left > UP_NEXT_S || left < 1) { if (box) box.remove(); return; }
    if (!box) {
      box = document.createElement('div');
      box.id = 'p-up'; box.className = 'p-up';
      box.innerHTML = `<small></small><b>${esc(next.title)}</b><div><button class="p-up-go">${icons.play(16)} ${t('m.player.upNow')}</button><button class="p-up-no">${t('m.player.upCancel')}</button></div>`;
      if (TV) box.querySelector('.p-up-go').classList.add('tv-focus'); // vale com os controles escondidos (ver playerKey)
      playerEl.appendChild(box);
      box.querySelector('.p-up-go').onclick = () => goTo(next);
      box.querySelector('.p-up-no').onclick = () => { upOff = true; box.remove(); };
    }
    box.firstChild.textContent = t('m.player.upIn', { n: left });
  };
  video.onended = () => {
    document.getElementById('p-up')?.remove();
    saveProg();
    if (next && state.settings.autoNext !== false && !upOff) {
      clearInterval(timer);
      state.playerLesson = next;
      renderPlayer();
    } else showEnd();
  };
  // toque duplo nas laterais: volta/avança 10 s (com aviso na tela); no centro mostra/esconde os controles
  let lastTap = 0, lastSide = 0;
  const hint = (side, secs = 10) => {
    let h = document.getElementById('p-hint');
    if (!h) { h = document.createElement('div'); h.id = 'p-hint'; document.querySelector('.m-player').appendChild(h); }
    h.className = 'p-hint ' + (side < 0 ? 'left' : 'right');
    h.textContent = (side < 0 ? `« ${secs} s` : `${secs} s »`);
    h.classList.remove('go'); void h.offsetWidth; h.classList.add('go');
  };
  // Pulos seguidos somam (10, 20, 30 s) e viram uma busca só: cada busca é um pedido novo ao Telegram.
  let jump = 0, jumpT = null;
  const skip = (dir) => {
    if (!video.duration) return;
    if (jump && Math.sign(jump) !== dir) jump = 0;
    jump += dir * 10;
    hint(dir, Math.abs(jump));
    clearTimeout(jumpT);
    jumpT = setTimeout(() => { const j = jump; jump = 0; if (video.isConnected) video.currentTime = Math.max(0, Math.min(video.duration - 1, video.currentTime + j)); }, 350);
  };
  const toggle = () => { if (video.paused) video.play().catch(() => {}); else video.pause(); };
  const tapVideo = (e) => {
    if (closeLayer()) return;
    if (!TV && (e.pointerType ? e.pointerType === 'mouse' : matchMedia('(hover: hover) and (pointer: fine)').matches)) { toggle(); showUi(); return; } // mouse: clique pausa
    const w = video.clientWidth, x = e.clientX - video.getBoundingClientRect().left;
    const side = x < w * 0.33 ? -1 : x > w * 0.67 ? 1 : 0;
    const now = Date.now();
    if (side && now - lastTap < 320 && side === lastSide) {
      lastTap = now; // o próximo toque do mesmo lado soma mais 10 s
      skip(side);
      return;
    }
    lastTap = now; lastSide = side;
    if (ui.classList.contains('hidden')) showUi(); else { closeMore(); ui.classList.add('hidden'); }
  };
  video.onclick = tapVideo;

  playBtn.onclick = (e) => {
    e.stopPropagation();
    toggle();
  };
  document.getElementById('p-rew').onclick = (e) => { e.stopPropagation(); if (TV) video.currentTime = Math.max(0, video.currentTime - 10); else { skip(-1); showUi(); } };
  document.getElementById('p-fwd').onclick = (e) => { e.stopPropagation(); if (TV) video.currentTime = Math.min(video.duration || 0, video.currentTime + 10); else { skip(1); showUi(); } };
  const tip = document.getElementById('p-tip');
  const showTip = (pct) => { tip.textContent = fmtTime((pct / 100) * video.duration); tip.style.left = pct + '%'; tip.classList.add('on'); };
  if (TV) seek.oninput = () => { if (video.duration) video.currentTime = (seek.value / 100) * video.duration; };
  else { // arrastar só mostra o tempo; o vídeo pula quando solta
    seek.oninput = () => {
      if (!video.duration) return;
      seeking = true;
      seek.style.setProperty('--played', seek.value + '%');
      showTip(Number(seek.value));
      paintTime((seek.value / 100) * video.duration);
    };
    const drop = () => { seeking = false; tip.classList.remove('on'); showUi(); };
    seek.onchange = () => { if (video.duration) video.currentTime = (seek.value / 100) * video.duration; drop(); };
    seek.addEventListener('pointerup', () => setTimeout(drop, 0));
    seek.addEventListener('pointercancel', drop);
    seek.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || seeking || !video.duration) return;
      const b = seek.getBoundingClientRect();
      showTip(Math.max(0, Math.min(100, ((e.clientX - b.left) / b.width) * 100)));
    });
    seek.addEventListener('pointerleave', () => { if (!seeking) tip.classList.remove('on'); });
  }

  // Camadas do player: menu de velocidade e lista. Voltar, Esc ou toque no vídeo fecham antes de sair.
  const closeLayer = () => {
    const el = document.querySelector('.m-player .p-pop, .m-player .p-panel');
    if (el) el.remove(); else if (document.getElementById('p-more')?.classList.contains('open')) closeMore(); else return false;
    showUi();
    return true;
  };
  state._playerLayer = closeLayer;

  // velocidade: lembrada entre aulas
  const rates = [0.75, 1, 1.25, 1.5, 2];
  let rIdx = Math.max(0, rates.indexOf(Number(localStorage.getItem('lectern-rate')) || 1));
  const rateBtn = document.getElementById('p-rate');
  const rateText = (v) => `${String(v).replace('.', state.lang === 'en' ? '.' : ',')}x`;
  const applyRate = () => { video.playbackRate = rates[rIdx]; (document.getElementById('p-rate-l') || rateBtn).textContent = TV ? `${rates[rIdx]}x` : rates[rIdx] === 1 ? t('m.player.speed') : rateText(rates[rIdx]); rateBtn.classList.toggle('active', rates[rIdx] !== 1); };
  video.addEventListener('loadedmetadata', applyRate);
  video.addEventListener('playing', applyRate);
  applyRate();
  rateBtn.onclick = (e) => {
    e.stopPropagation();
    if (!TV) {
      if (closeLayer()) return;
      const pop = document.createElement('div');
      pop.className = 'p-pop';
      pop.innerHTML = `<h4>${t('m.player.speed')}</h4><div>${rates.map((v, i) => `<button class="${i === rIdx ? 'on' : ''}" aria-pressed="${i === rIdx}">${rateText(v)}</button>`).join('')}</div>`;
      playerEl.appendChild(pop);
      pop.querySelectorAll('button').forEach((b, i) => { b.onclick = () => { rIdx = i; localStorage.setItem('lectern-rate', String(rates[i])); applyRate(); closeLayer(); }; });
      showUi();
      return;
    }
    rIdx = (rIdx + 1) % rates.length;
    localStorage.setItem('lectern-rate', String(rates[rIdx]));
    applyRate();
  };
  // ajustar à tela / preencher a tela (corta as bordas)
  document.getElementById('p-fit').onclick = (e) => {
    e.stopPropagation();
    const fill = video.style.objectFit !== 'cover';
    video.style.objectFit = fill ? 'cover' : 'contain';
    e.currentTarget.classList.toggle('active', fill);
  };

  document.getElementById('p-notes').onclick = (e) => { e.stopPropagation(); openNotes(c, l, video); };
  { // continuar na TV de onde está: pausa aqui, fecha o player e abre o controle
    const b = document.getElementById('p-tv');
    if (b) b.onclick = (e) => {
      e.stopPropagation();
      if (!remoteOn()) { remoteNoneSheet(() => { if (b.isConnected) b.click(); }); return; }
      remotePlayOn(c, l, video.currentTime || 0, () => { video.pause(); document.getElementById('p-back')?.click(); });
    };
    const mb = document.getElementById('p-morebtn'), mp = document.getElementById('p-more');
    if (mb && mp) mb.onclick = (e) => { e.stopPropagation(); const on = mp.classList.toggle('open'); mb.setAttribute('aria-expanded', on ? 'true' : 'false'); };
  }

  document.getElementById('p-list')?.addEventListener('click', (e) => { e.stopPropagation(); if (!closeLayer()) openPlayerList({ c, l, name: listName, playerEl, goTo, close: closeLayer }); showUi(); });
  if (!TV) {
    bindDesktopPlayer({ video, playerEl, ui, showUi, autoHide, toggle, skip, closeLayer, next: next && (() => goTo(next)) });
  }
  if (next) {
    document.getElementById('p-next').onclick = (e) => {
      e.stopPropagation();
      saveProg();
      clearInterval(timer);
      state.playerLesson = next;
      renderPlayer();
    };
  }

  document.getElementById('p-rotate').onclick = (e) => { e.stopPropagation(); setOrientation(!landscape); };
  // Miniatura: pelo botão, ou saindo do app (Home) com o vídeo tocando.
  const pipSync = () => pipSetState(!video.paused && !video.ended, video);
  ['playing', 'pause', 'ended', 'loadedmetadata'].forEach((ev) => video.addEventListener(ev, pipSync));
  video.addEventListener('pause', saveProg); // fechar a miniatura pausa o vídeo: guarda onde parou
  pipSync();
  const pipBtn = document.getElementById('p-pip');
  if (pipBtn) pipBtn.onclick = async (e) => {
    e.stopPropagation();
    if (!(await pipEnter(video))) toast(t('m.player.pipErr'));
  };
  document.getElementById('p-back').onclick = async () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setOrientation(false); // volta ao normal (e ao sensor) ao sair do player
    if (playerDetach) { try { playerDetach(); } catch {} playerDetach = null; }
    pipSetState(false);
    saveProg();
    clearInterval(timer);
    if (playerKeys) playerKeys();
    state._playerLayer = null;
    state.playerLesson = null;
    const prog = await api.getProgress();
    state.progress = prog.progress || {};
    state.dismissed = prog.dismissed || {};
    render();
  };

  // ---- Controle remoto (modo TV): OK pausa, ◀ ▶ pulam 10 s (segurar acelera), ▼ leva ao próximo, Voltar sai ----
  if (TV) {
    const help = document.createElement('div');
    help.className = 'tvp-help';
    help.textContent = t(next ? 'm.tv.playerHelpNext' : 'm.tv.playerHelp');
    ui.appendChild(help);
    const nextBtn = document.getElementById('p-next');
    // Foco nos controles, como nos apps de streaming: ▲▼ trocam de linha (voltar · play · barra · próximo), ◀▶ andam
    // entre os botões da linha e só avançam/retrocedem o vídeo quando o foco está na barra de progresso.
    const pRows = () => [['p-back', 'p-fav', 'p-done', 'p-rate'], ['p-rew', 'p-play', 'p-fwd'], ['p-seek'], ['p-list', 'p-next']]
      .map((r) => r.map((id) => document.getElementById(id)).filter((el) => el && el.offsetParent !== null)).filter((r) => r.length);
    let pFocus = playBtn;
    const pSet = (el) => { pFocus = el || playBtn; ui.querySelectorAll('.tv-focus').forEach((x) => x.classList.remove('tv-focus')); pFocus.classList.add('tv-focus'); };
    const pMove = (a) => {
      const rows = pRows();
      let r = rows.findIndex((row) => row.includes(pFocus)), c = r < 0 ? 0 : rows[r].indexOf(pFocus);
      if (r < 0) { pSet(playBtn); return; }
      if (a === 'up' || a === 'down') {
        const nr = Math.max(0, Math.min(rows.length - 1, r + (a === 'up' ? -1 : 1)));
        if (nr === r) return;
        const row = rows[nr];
        pSet([playBtn, nextBtn].find((b) => row.includes(b)) || row[0]); // linha de cima: cai no Voltar; a do meio: no play; a de baixo: no Próximo
      } else {
        const nc = Math.max(0, Math.min(rows[r].length - 1, c + (a === 'left' ? -1 : 1)));
        pSet(rows[r][nc]);
      }
    };
    pSet(playBtn);
    // Segurar ◀ ▶: o destino vai sendo somado na tela e o vídeo só pula quando a tecla solta (um pedido só ao Telegram).
    let target = null, reps = 0, lastPress = 0, commitT = null;
    const commit = () => {
      clearTimeout(commitT); commitT = null;
      if (target == null) return;
      video.currentTime = target;
      target = null; reps = 0; seeking = false;
      document.getElementById('p-hint')?.remove();
    };
    const nudge = (dir, held, fixed) => {
      const d = video.duration;
      if (!d || !isFinite(d)) return;
      const now = Date.now();
      reps = held || now - lastPress < 260 ? reps + 1 : 0; // alguns controles repetem a tecla sem avisar que é repetição
      lastPress = now;
      target = Math.max(0, Math.min(d - 5, (target == null ? video.currentTime : target) + dir * (fixed || seekStep(reps))));
      seeking = true;
      seek.value = (target / d) * 100;
      seek.style.setProperty('--played', (target / d) * 100 + '%');
      let h = document.getElementById('p-hint');
      if (!h) { h = document.createElement('div'); h.id = 'p-hint'; playerEl.appendChild(h); }
      h.className = 'p-hint seek';
      h.textContent = `${dir < 0 ? '« ' : ''}${fmtTime(target)}${dir > 0 ? ' »' : ''}`;
      clearTimeout(commitT);
      commitT = setTimeout(commit, 900); // controle que não manda "soltou a tecla": aplica depois de uma pausa
    };
    tvSet({
      playerKey: (a, e) => {
        if (state.playerLesson !== l) return false;
        const hidden = ui.classList.contains('hidden');
        const isBack = a === 'back' || a === 'backspace';
        const list = document.querySelector('.p-panel-list');
        if (list && (isBack || ['up', 'down', 'left', 'right', 'ok'].includes(a))) { // lista aberta: ▲▼ andam, OK toca, Voltar (ou ◀) fecha
          const eps = [...list.querySelectorAll('.p-ep')];
          const at = eps.findIndex((x) => x.classList.contains('tv-focus'));
          if (isBack || a === 'left') closeLayer();
          else if (a === 'ok') eps[at]?.click();
          else if (a !== 'right') {
            const to = eps[Math.max(0, Math.min(eps.length - 1, at + (a === 'up' ? -1 : 1)))];
            eps[at]?.classList.remove('tv-focus');
            to.classList.add('tv-focus');
            list.scrollTop = to.offsetTop - list.clientHeight / 3;
          }
          return true;
        }
        const up = document.getElementById('p-up');
        if (up && hidden && (isBack || ['left', 'right', 'ok'].includes(a))) { // "A seguir" com os controles escondidos: o foco é dele
          const bs = [up.querySelector('.p-up-go'), up.querySelector('.p-up-no')];
          if (isBack) bs[1].click();
          else if (a === 'ok') bs.find((b) => b.classList.contains('tv-focus')).click();
          else bs.forEach((b, i) => b.classList.toggle('tv-focus', i === (a === 'left' ? 0 : 1)));
          return true;
        }
        if (isBack || a === 'stop') { commit(); document.getElementById('p-back').click(); return true; }
        showUi();
        if (a === 'playpause') { playBtn.click(); return true; }
        if (a === 'play') { video.play().catch(() => {}); return true; }
        if (a === 'pause') { video.pause(); return true; }
        if (a === 'rw' || a === 'ff') { nudge(a === 'rw' ? -1 : 1, e.repeat, 30); return true; }
        if (a === 'next' && nextBtn) { nextBtn.click(); return true; }
        if (a === 'ok') {
          if (!retryBtn.classList.contains('hidden') && !loading.classList.contains('hidden')) retryBtn.click();
          else if (hidden || pFocus === seek) playBtn.click(); // controles escondidos, ou na barra: OK pausa/toca
          else pFocus.click();
          if (pFocus.isConnected) pSet(pFocus);
          return true;
        }
        if (['left', 'right', 'up', 'down'].includes(a)) {
          if (hidden) return true; // a primeira tecla só mostra os controles
          if ((a === 'left' || a === 'right') && pFocus === seek) nudge(a === 'left' ? -1 : 1, e.repeat);
          else pMove(a);
          return true;
        }
        return false;
      },
      playerKeyUp: (a) => { if (target != null && ['left', 'right', 'rw', 'ff'].includes(a)) commit(); },
    });
  }
}

// Lista de aulas/episódios por cima do vídeo: troca sem sair do player. Canal enorme: só a vizinhança do atual.
function openPlayerList({ c, l, name, playerEl, goTo, close }) {
  const at = Math.max(0, state.lessons.findIndex((x) => x.id === l.id));
  const from = Math.max(0, at - 60);
  const prog = state.progress[c.id] || {};
  let sec = null;
  const el = document.createElement('div');
  el.className = 'p-panel';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', name);
  el.innerHTML = `<header><h3>${name}</h3><button class="m-icon-btn" aria-label="${t('m.back')}">${icons.close()}</button></header><div class="p-panel-list">${state.lessons.slice(from, at + 140).map((x, i) => {
    const p = prog[x.id], cur = x.id === l.id;
    const pct = p && p.done ? 100 : p && p.dur ? Math.min(100, Math.round((p.pos / p.dur) * 100)) : 0;
    const head = x.section && x.section !== sec ? `<h4>${esc(x.section)}</h4>` : '';
    sec = x.section;
    return `${head}<button class="p-ep${cur ? ' on' : ''}" data-i="${from + i}"${cur ? ' aria-current="true"' : ''}><i>${cur ? icons.play(14) : from + i + 1}</i><span><b>${esc(x.title)}</b>${x.duration ? `<small>${fmtTime(x.duration)}</small>` : ''}${pct && !(p && p.done) ? `<em style="--v:${pct}%"></em>` : ''}</span>${p && p.done ? icons.check() : ''}</button>`;
  }).join('')}</div>`;
  playerEl.appendChild(el);
  el.querySelector('header button').onclick = close;
  el.querySelectorAll('.p-ep').forEach((b) => { b.onclick = () => { const x = state.lessons[Number(b.dataset.i)]; if (x.id === l.id) close(); else goTo(x); }; });
  const box = el.querySelector('.p-panel-list'), on = el.querySelector('.p-ep.on');
  if (on) { box.scrollTop = on.offsetTop - box.clientHeight / 3; if (TV) on.classList.add('tv-focus'); }
}

// Mouse e teclado: volume, tela cheia, controles que aparecem ao mover o mouse e atalhos.
function bindDesktopPlayer({ video, playerEl, ui, showUi, autoHide, toggle, skip, closeLayer, next }) {
  const vol = document.getElementById('p-volume'), mute = document.getElementById('p-mute'), fs = document.getElementById('p-fs');
  ui.querySelectorAll('button[aria-label]').forEach((b) => { b.title = b.getAttribute('aria-label'); });
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches; // no toque, o volume é o do aparelho
  const paintVol = () => { const v = video.muted ? 0 : video.volume; vol.value = v; vol.style.setProperty('--v', v * 100 + '%'); mute.innerHTML = v ? icons.vol() : icons.mute(); };
  const setVol = (v) => { video.muted = false; video.volume = Math.max(0, Math.min(1, v)); localStorage.setItem('lectern-vol', String(video.volume)); };
  if (fine) { const sv = Number(localStorage.getItem('lectern-vol') ?? 1); video.volume = sv >= 0 && sv <= 1 ? sv : 1; }
  video.addEventListener('volumechange', paintVol);
  paintVol();
  vol.oninput = () => setVol(Number(vol.value));
  mute.onclick = () => { if (!video.muted && video.volume === 0) setVol(0.5); else video.muted = !video.muted; };
  const full = async () => {
    if (!fs) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else { await document.documentElement.requestFullscreen(); if (!fine) setOrientation(true); }
    } catch {}
  };
  const paintFs = () => { if (fs) fs.firstElementChild.outerHTML = document.fullscreenElement ? icons.unfull() : icons.full(); };
  if (fs) fs.onclick = full;
  paintFs();
  playerEl.addEventListener('dblclick', (e) => { if (fine && (e.target === video || e.target === ui)) full(); });
  playerEl.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showUi(); });
  playerEl.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !video.paused) autoHide(); });
  // depois do clique o botão solta o foco: Espaço volta a pausar em vez de repetir o botão
  playerEl.addEventListener('click', (e) => { if (e.detail && document.activeElement && playerEl.contains(document.activeElement)) document.activeElement.blur(); });

  if (playerKeys) playerKeys();
  const onKey = (e) => {
    if (!playerEl.isConnected) { off(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || document.getElementById('m-sheet') || /^(TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const btn = e.target.closest && e.target.closest('button');
    if (k === 'Escape') { e.preventDefault(); if (!closeLayer()) document.getElementById('p-back').click(); return; }
    if (document.getElementById('p-end') || ((k === ' ' || k === 'Enter') && btn)) return; // o botão em foco cuida disso
    const run = { ' ': toggle, k: toggle, ArrowLeft: () => skip(-1), ArrowRight: () => skip(1), j: () => skip(-1), l: () => skip(1), ArrowUp: () => setVol(video.volume + 0.1), ArrowDown: () => setVol(video.volume - 0.1), m: () => mute.click(), f: full, n: next }[k];
    if (!run || ((k.startsWith('Arrow')) && document.querySelector('.p-panel, .p-pop') && k !== 'ArrowLeft' && k !== 'ArrowRight')) { if (k === 'Tab') showUi(); return; }
    e.preventDefault();
    run(); if (playerEl.isConnected) showUi();
  };
  const off = () => { window.removeEventListener('keydown', onKey); document.removeEventListener('fullscreenchange', paintFs); playerKeys = null; };
  window.addEventListener('keydown', onKey);
  document.addEventListener('fullscreenchange', paintFs);
  playerKeys = off;
}

// Troca o conteúdo de `container` sem destruir o campo de texto que está em foco: no Android, focar de novo um
// <input> recriado não reabre o teclado, e ele fechava a cada letra digitada nas buscas. Os irmãos do campo
// (resultados, filtros, abas) são trocados; a cadeia de elementos que leva ao campo é mantida viva.
function swapKeepingFocus(container, html) {
  const act = document.activeElement;
  if (!(act && act.tagName === 'INPUT' && act.id && container.contains(act))) { container.innerHTML = html; return; }
  const tmp = container.cloneNode(false);
  tmp.innerHTML = html;
  const path = [];
  for (let n = act; n !== container; n = n.parentNode) path.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n));
  let probe = tmp;
  for (const i of path) probe = probe && probe.childNodes[i];
  if (!probe || probe.id !== act.id) { container.innerHTML = html; return; }
  let live = container, fresh = tmp;
  for (let d = 0; d < path.length; d++) {
    const i = path[d];
    const keep = live.childNodes[i];
    const freshKeep = fresh.childNodes[i];
    // troca só os irmãos: remover e reinserir a cadeia que leva ao campo tiraria o foco (e fecharia o teclado)
    const freshKids = Array.from(fresh.childNodes);
    Array.from(live.childNodes).forEach((n) => { if (n !== keep) n.remove(); });
    freshKids.forEach((c, k) => { if (k < i) live.insertBefore(c, keep); else if (k > i) live.appendChild(c); });
    if (d < path.length - 1) { // atributos do elemento mantido (classe, estilo) acompanham o novo
      for (const a of [...keep.attributes]) if (!freshKeep.hasAttribute(a.name)) keep.removeAttribute(a.name);
      for (const a of [...freshKeep.attributes]) keep.setAttribute(a.name, a.value);
    }
    live = keep; fresh = freshKeep;
  }
}

// ---- Atualização dentro do app: aviso, download com progresso e abertura do instalador ----
function updateCardHtml() {
  const u = state.update;
  if (!u) return '';
  const ui = state.updUi || { phase: 'idle' };
  let body = '';
  if (ui.phase === 'downloading') body = `<div class="m-upd-bar" role="progressbar" aria-valuenow="${ui.pct || 0}" aria-valuemin="0" aria-valuemax="100"><i style="width:${ui.pct || 0}%"></i></div><small>${t('m.update.downloading', { pct: ui.pct || 0 })}</small>`;
  else if (ui.phase === 'need-permission') body = `<small>${t('m.update.permHint')}</small><div class="m-upd-actions"><button class="m-btn" data-upd="allow">${t('m.update.allow')}</button><button class="m-btn secondary" data-upd="install">${t('m.update.install')}</button></div>`;
  else if (ui.phase === 'installing') body = `<small>${t('m.update.installing')}</small>`;
  else if (ui.phase === 'error') body = `<small>${esc(t('m.update.err', { msg: ui.message || '' }))}</small><div class="m-upd-actions"><button class="m-btn" data-upd="start">${t('m.update.retry')}</button><button class="m-btn secondary" data-upd="web">${t('m.update.web')}</button></div>`;
  else body = `${u.notes ? `<small>${esc(u.notes)}</small>` : ''}<div class="m-upd-actions"><button class="m-btn" data-upd="start">${t('m.update.btn')}</button></div>`;
  return `<div class="m-update" data-upd-card><div class="m-upd-main"><b>${t('m.update.title', { v: esc(u.name) })}</b>${body}</div></div>`;
}
function refreshUpdateCards() {
  document.querySelectorAll('[data-upd-card]').forEach((el) => { const tmp = document.createElement('div'); tmp.innerHTML = updateCardHtml(); const n = tmp.firstElementChild; if (n) el.replaceWith(n); });
  bindUpdateButtons();
}
function startUpdate() {
  if (!state.update) return;
  if (!canUpdateInApp()) { window.open(state.update.url, '_blank', 'noopener'); return; }
  installUpdate(state.update, (st) => { state.updUi = st; refreshUpdateCards(); });
}
function bindUpdateButtons() {
  document.querySelectorAll('[data-upd]').forEach((b) => {
    b.onclick = () => {
      const a = b.dataset.upd;
      if (a === 'start') startUpdate();
      else if (a === 'allow') openInstallSettings();
      else if (a === 'web' && state.update) window.open(state.update.url, '_blank', 'noopener');
      else if (a === 'install') continueInstall((st) => { state.updUi = st; refreshUpdateCards(); });
    };
  });
}
async function checkUpdateNow() {
  state.updMsg = t('m.update.checking'); refreshUpdateMsg();
  try {
    const u = await checkUpdate(true);
    if (u) { state.update = u; state.updUi = { phase: 'idle' }; state.updMsg = ''; if (state.tab === 'account') render(); else refreshUpdateMsg(); }
    else { state.update = null; state.updMsg = t('m.update.upToDate', { v: currentVersion().name }); refreshUpdateMsg(); }
  } catch { state.updMsg = t('m.update.checkErr'); refreshUpdateMsg(); }
}
function refreshUpdateMsg() { const el = document.getElementById('upd-msg'); if (el) el.textContent = state.updMsg || ''; }

// Rolagem por tela: abrir um canal começa pelo topo; voltar dele (ou do player) devolve a lista onde estava.
// Na TV quem rola é o foco (tv.js).
const scrollOf = {};
function render() {
  const from = state._screen, y = window.scrollY;
  const to = state.playerLesson ? 'player' : state.activeCourse ? 'canal:' + state.activeCourse.id : 'aba:' + state.tab;
  state._screen = to;
  renderScreen();
  if (TV || !from || from === to) return;
  scrollOf[from] = y;
  const back = !to.startsWith('player') && (from === 'player' || (from.startsWith('canal:') && to.startsWith('aba:')));
  window.scrollTo(0, back ? scrollOf[to] || 0 : 0);
}
function renderScreen() {
  if (remoteHost) remoteHost.changed(); // TV: fechou ou abriu o player
  else if (remoteClient) Promise.resolve().then(remoteBarSync);
  if (state.offline && !state.playerLesson) return renderOffline(); // sem internet: só os baixados
  if (state.setup) return renderSetup(); // primeiro acesso (ou "Refazer a apresentação") por cima do app
  if (state.playerLesson) { audioPause(); return renderPlayer(); }
  if (state.activeCourse) {
    const html = renderCourseDetail();
    const hero = root.querySelector('.m-detail-hero');
    const pg = hero && hero.parentElement.querySelector(':scope > .m-page');
    if (hero && pg && hero.dataset.course === String(state.activeCourse.id)) {
      // mesma tela: troca só o conteúdo, sem recriar a capa (evita piscar)
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      swapKeepingFocus(pg, tmp.querySelector('.m-page').innerHTML);
    } else root.innerHTML = html;
    bindCourseDetail();
    return;
  }

  let body = '';
  tvShelves = [];
  if (state.tab === 'home') body = renderHome();
  else if (state.tab === 'courses') body = renderCourses();
  else if (state.tab === 'reading') body = renderReading();
  else if (state.tab === 'news') body = renderExplore();
  else if (state.tab === 'libraries') body = renderLibraries();
  else if (state.tab === 'search') body = renderTvSearch();
  else body = renderAccount();

  const entering = state._lastTab !== state.tab; // só ao trocar de aba (não a cada letra digitada)
  state._lastTab = state.tab;
  const shell = `<div class="m-app${entering ? ' enter' : ''}">${body}${renderTabs()}${TV ? '' : tipHtml()}</div>`;
  if (entering) root.innerHTML = shell; else swapKeepingFocus(root, shell);
  if (entering) window.scrollTo(0, 0); // trocar de aba começa pelo topo
  bindMainEvents();
  bindTip();
  if (state.tab === 'home') state._markShown = true;
  if (state.tab === 'reading') hydrateReadingCovers();
  if (state.tab === 'news') {
    const seg = curSeg();
    document.querySelectorAll('[data-seg]').forEach((el) => { el.onclick = () => { state.seg = el.dataset.seg; render(); loadSeg({}); }; });
    if (seg === 'news') newsBind(root, { api, onChange: render, onOpen: (k) => { if (k === 'more') loadNews({ more: true }); else if (k === 'refresh') loadNews({ force: true }); else render(); } });
    else if (seg === 'photos') photosBind(root, { api, courses: state.courses, onChange: render, onAction: (k) => { if (String(k).startsWith('toast:')) { const m = k.slice(6); if (m) { const h = document.createElement('div'); h.className = 'ph-toast'; h.textContent = m[0] === '!' ? t('m.ph.fail') : t(m); document.body.appendChild(h); setTimeout(() => h.remove(), 2200); } } else loadSeg({ more: k === 'more', force: k === 'refresh' }); } });
    else if (seg === 'audio') audioBind(root, { courses: state.courses, t, lang: state.lang, onChange: render, onAction: (k) => loadSeg({ more: k === 'more', force: k === 'refresh' }) });
    if (entering) loadSeg({});
  } else if (!TV && state.tab === 'home' && shownNews().length && !state._newsHome) { state._newsHome = true; loadNews({}); }
}

// Seção atual da aba Explorar (a primeira que tiver canal, se a escolhida sumiu).
function curSeg() { const segs = exploreSegs(); return segs.includes(state.seg) ? state.seg : segs[0] || 'news'; }
function segBar() {
  const segs = exploreSegs();
  if (segs.length < 2) return '';
  const cur = curSeg();
  return `<div class="ex-seg" role="tablist">${segs.map((x) => `<button role="tab" aria-selected="${cur === x}" class="${cur === x ? 'on' : ''}" data-seg="${x}">${t(x === 'news' ? 'm.seg.news' : 'm.nav.' + x)}</button>`).join('')}</div>`;
}
function renderExplore() {
  const seg = curSeg(), topbar = segBar();
  if (seg === 'photos') return photosHtml({ courses: state.courses, t, topbar });
  if (seg === 'audio') return audioHtml({ courses: state.courses, t, topbar });
  return newsHtml({ courses: state.courses, lang: state.lang, t, topbar });
}
function exploreRefresh() { if (state.tab === 'news' && !state.activeCourse && !state.playerLesson) { const y = window.scrollY; render(); window.scrollTo(0, y); } }
function loadSeg(o) {
  const seg = curSeg(), onChange = exploreRefresh;
  if (seg === 'photos') return photosLoad({ api, courses: state.courses, ...o, onChange });
  if (seg === 'audio') return audioLoad({ api, courses: state.courses, ...o, onChange });
  return loadNews(o);
}

function loadNews(o) {
  return newsLoad({ api, courses: state.courses, ...o, onChange: () => { if ((state.tab === 'news' || state.tab === 'home') && !state.activeCourse && !state.playerLesson) { const y = window.scrollY; render(); window.scrollTo(0, y); } } });
}

function bindMainEvents() {
  document.querySelectorAll('[data-tab]').forEach((el) => {
    el.onclick = async () => { state.tab = el.dataset.tab; if (state.tab === 'home') { if (api.getRecentComics) state.recentComics = await api.getRecentComics(); if (api.getStreak) state.streak = await api.getStreak(); } render(); };
  });
  document.querySelectorAll('[data-acc]').forEach((el) => { el.onclick = () => {
    state.accSec = el.dataset.acc;
    document.querySelectorAll('[data-acc]').forEach((b) => { const on = b === el; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    document.querySelectorAll('[data-acc-pane]').forEach((p) => p.classList.toggle('on', p.dataset.accPane === state.accSec));
    window.scrollTo(0, 0);
  }; });
  document.getElementById('btn-go-account')?.addEventListener('click', () => { state.tab = 'account'; render(); });
  root.querySelectorAll('.tvs [data-osk]').forEach((el) => { el.onclick = () => tvSearchKey(el.dataset.osk); });
  document.getElementById('btn-tv-enter')?.addEventListener('click', () => { localStorage.setItem('lectern-tv', '1'); location.replace(location.pathname + '?tv=1'); });
  document.getElementById('btn-tv-exit')?.addEventListener('click', () => { localStorage.setItem('lectern-tv', '0'); location.replace(location.pathname); });
  document.getElementById('btn-tv-pair')?.addEventListener('click', openTvPair);
  if (document.getElementById('rc-list')) { bindRemoteList(); if (remoteClient) remoteClient.refresh(); }
  if (document.getElementById('tv-list')) {
    bindTvList();
    if (!state._tvListAt || Date.now() - state._tvListAt > 30000) { state._tvListAt = Date.now(); tvListLoad(); }
  }
  document.getElementById('btn-h-search')?.addEventListener('click', () => {
    state.homeSearchOpen = !state.homeSearchOpen; if (!state.homeSearchOpen) state.homeQuery = '';
    render(); if (state.homeSearchOpen) setTimeout(() => document.getElementById('h-search')?.focus(), 60);
  });
  document.getElementById('btn-see-all')?.addEventListener('click', () => { state.tab = 'courses'; render(); });

  document.querySelectorAll('[data-home-filter]').forEach((el) => {
    el.onclick = () => {
      const f = el.dataset.homeFilter;
      if (f === 'movies' || f === 'series') { state.tab = 'libraries'; render(); return; }
      state.homeFilter = f;
      render();
    };
  });

  document.querySelectorAll('[data-resume-comic]').forEach((el) => {
    el.onclick = () => {
      const [cid, id] = el.dataset.resumeComic.split('|');
      const c = state.courses.find((x) => x.id === cid);
      if (c) openComics({ api, course: c, t, resume: { id, title: el.dataset.rtitle }, onClose: async () => { state.recentComics = api.getRecentComics ? await api.getRecentComics() : []; render(); } });
    };
  });

  bindOpenCourse = (el) => {
    el.onclick = async () => {
      const c = state.courses.find((x) => x.id === el.dataset.openCourse);
      if (!c) return;
      if (c.kind === 'comic') { openComics({ api, course: c, t, onClose: render }); return; }
      state.activeCourse = c;
      state.activeSection = null;
      state.lessonsQuery = ''; state.lessonFav = false; state.lessonStatus = ''; state.lessonsShown = 200; state._lsFocus = false; state.lessonFilter = { sort: isPc(c.id) ? 'folder' : 'new', lang: '', q: '', year: '', genre: '', cert: '' };
      state.lessons = state.cachedLessons?.[c.id] || [];
      state.materials = [];
      state.loadingLessons = true;
      render(); // mostra a tela já, com "carregando" (a 1ª leitura de um canal grande demora)
      const keep = state.lessons;
      const partial = (items) => {
        if (state.activeCourse !== c || !state.loadingLessons) return;
        state.lessons = items;
        const y = window.scrollY;
        render();
        window.scrollTo(0, y);
      };
      const tok = (state._lessonTok = {});
      const stop = () => state.activeCourse !== c || state._lessonTok !== tok; // saiu do canal (ou abriu outro): para a leitura
      try { state.lessons = await api.getLessons(c.id, false, partial, stop); } catch (e) { if (stop()) return; state.lessons = keep; }
      if (stop()) return;
      (state.cachedLessons ||= {})[c.id] = state.lessons;
      state.loadingLessons = false;
      if (state.activeCourse === c) render();
      api.getMaterials(c.id).then((m) => { if (state.activeCourse === c) { state.materials = m; render(); } }).catch(() => {});
    };
  };
  document.querySelectorAll('[data-open-course]').forEach(bindOpenCourse);

  { const el = document.getElementById('c-search'); if (el) el.oninput = (e) => { state.coursesQuery = e.target.value; render(); }; }
  document.getElementById('sv-search')?.addEventListener('click', () => { state.cSearchOpen = true; render(); document.getElementById('c-search')?.focus(); });
  document.querySelectorAll('[data-c-filter]').forEach((el) => {
    el.onclick = () => { state.coursesFilter = el.dataset.cFilter; render(); };
  });

  document.querySelectorAll('[data-hide-id]').forEach((el) => {
    el.onclick = async (e) => {
      e.stopPropagation();
      const id = el.dataset.hideId;
      const c = state.courses.find((x) => x.id === id);
      if (!c) return;
      const hide = el.dataset.hideTo ? el.dataset.hideTo === 'hide' : true;
      if (hide && el.classList.contains('m-card-hide') && !confirm(t('m.courses.hideConfirm', { title: c.title }))) return;
      await api.setHidden(id, hide);
      c.hidden = hide;
      render();
    };
  });

  { const el = document.getElementById('r-search'); if (el) el.oninput = (e) => { state.readingQuery = e.target.value; render(); }; }
  document.getElementById('btn-home-news')?.addEventListener('click', () => { state.tab = 'news'; render(); });
  document.querySelectorAll('[data-home-news]').forEach((el) => { el.onclick = () => { newsState.open = el.dataset.homeNews; state.tab = 'news'; render(); }; });
  document.getElementById('btn-go-libs')?.addEventListener('click', () => { state.tab = 'libraries'; render(); });
  { const el = document.getElementById('lib-search'); if (el) el.oninput = (e) => { state.libQuery = e.target.value; render(); }; }
  document.querySelectorAll('[data-see-kind]').forEach((el) => {
    el.onclick = () => { if (el.dataset.seeKind === 'comic') { state.tab = 'reading'; } else { state.kindFilter = el.dataset.seeKind; state.tab = 'courses'; } render(); };
  });
  document.querySelectorAll('[data-lib-kind]').forEach((el) => { el.onclick = () => { state.libKind = el.dataset.libKind; render(); }; });
  document.querySelectorAll('[data-kind-filter]').forEach((el) => {
    el.onclick = () => {
      state.kindFilter = el.dataset.kindFilter;
      // "Tudo" sem busca nem filtro volta ao modo streaming
      if (state.kindFilter === 'all' && !state.coursesQuery && state.coursesFilter === 'all') state.cSearchOpen = false;
      window.scrollTo(0, 0);
      render();
    };
  });
  document.querySelectorAll('[data-kind-open]').forEach((el) => { el.onclick = () => { state.kindPick = el.dataset.kindOpen; render(); }; });
  document.querySelectorAll('[data-ks-close]').forEach((el) => { el.onclick = () => { state.kindPick = null; render(); }; });
  document.querySelectorAll('[data-ks-pick]').forEach((el) => {
    el.onclick = async () => {
      const id = state.kindPick;
      state.kindPick = null;
      if (id && el.dataset.ksPick !== selKind(state.courses.find((x) => x.id === id) || {})) {
        await api.setKind(id, el.dataset.ksPick);
        state.courses = await api.listCourses();
        state._newsHome = false; // o feed do Início recarrega com a nova lista de canais
        if (state.kindFilter !== 'all' && !videoKindsPresent().includes(state.kindFilter)) state.kindFilter = 'all';
      }
      render();
    };
  });
  document.querySelectorAll('[data-lib-id]').forEach((el) => {
    el.onclick = async () => {
      const id = el.dataset.libId;
      const on = !state.library[id];
      await api.setLibrary(id, on);
      if (on) state.library[id] = true; else delete state.library[id];
      render();
    };
  });

  document.querySelectorAll('[data-setting]').forEach((el) => {
    el.onclick = async () => {
      const k = el.dataset.setting;
      const val = !(k === 'autoNext' ? state.settings[k] !== false : !!state.settings[k]);
      state.settings = await api.setSettings({ [k]: val });
      render();
    };
  });

  document.querySelectorAll('[data-theme-opt]').forEach((el) => {
    el.onclick = () => { localStorage.setItem('lectern-theme', el.dataset.themeOpt); applyTheme(); render(); };
  });
  { const el = document.getElementById('h-search'); if (el) el.oninput = (e) => { state.homeQuery = e.target.value; render(); }; }

  document.querySelectorAll('[data-lang]').forEach((el) => {
    el.onclick = async () => {
      state.settings = await api.setSettings({ lang: el.dataset.lang });
      state.lang = el.dataset.lang;
      render();
    };
  });
  document.getElementById('sel-lang')?.addEventListener('change', async (e) => {
    state.settings = await api.setSettings({ lang: e.target.value });
    state.lang = e.target.value;
    render();
  });

  document.getElementById('btn-sync-now')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget, msg = document.getElementById('sync-msg');
    btn.disabled = true; btn.textContent = t('m.account.syncing');
    if (msg) { msg.textContent = ''; msg.className = 'm-muted'; }
    try {
      await api.syncNow();
    } catch (e) {
      const m = e.message || '';
      if (/INVALID_REFRESH_TOKEN|TOKEN_EXPIRED|USER_NOT_FOUND|USER_DISABLED|NOT_SIGNED_IN|CREDENTIAL_TOO_OLD/.test(m)) { // sessão da conta venceu: volta para o login
        await api.syncSignOut(); state.sync = {}; state.syncExpired = true; render(); return;
      }
      btn.disabled = false; btn.textContent = t('m.account.syncNow');
      if (msg) { msg.className = 'm-err'; msg.textContent = SYNC_RETRY.test(m) ? t('m.account.syncRetry') : t('m.account.syncFail', { err: m }); }
      return;
    }
    await loadData();
    render();
  });
  const accPhone = document.getElementById('acc-phone');
  if (accPhone) api.getPhone().then((p) => { if (p && !accPhone.value) accPhone.value = p; }).catch(() => {});
  document.getElementById('btn-save-phone')?.addEventListener('click', async () => {
    const v = accPhone.value.trim().replace(/[\s()-]/g, '');
    if (v && !/^\+\d{8,15}$/.test(v)) { document.getElementById('sync-msg').textContent = t('m.account.phoneBad'); return; }
    await api.setPhone(v).catch(() => {});
    if (v) localStorage.removeItem('lectern-phone'); // o login relê da conta
    document.getElementById('sync-msg').textContent = t('m.account.phoneSaved');
  });
  document.getElementById('btn-forget-phone')?.addEventListener('click', async () => {
    if (!confirm(t('m.confirm.forgetPhone'))) return;
    await api.forgetPhone().catch(() => {});
    localStorage.removeItem('lectern-phone');
    if (accPhone) accPhone.value = '';
  });
  document.getElementById('btn-sync-out')?.addEventListener('click', async () => {
    if (!confirm(t('m.confirm.logoutSync'))) return;
    await api.syncSignOut();
    localStorage.removeItem('lectern-phone');
    state.sync = {};
    render();
  });
  const accountAuthHere = async (create) => {
    const err = document.getElementById('s-err');
    if (create && !state.accUp) { state.accUp = true; render(); return; } // 1º toque mostra "repetir senha"
    if (create && document.getElementById('s-pass2').value !== document.getElementById('s-pass').value) { err.textContent = t('m.account.mismatch'); return; }
    const btns = ['btn-sync-in', 'btn-sync-create'].map((id) => document.getElementById(id));
    const email = document.getElementById('s-email').value.trim();
    const pass = document.getElementById('s-pass').value;
    if (!email || !pass) { err.textContent = t('m.login.accMissing'); return; }
    err.textContent = ''; btns.forEach((b) => { b.disabled = true; });
    (create ? btns[1] : btns[0]).textContent = t('m.login.connecting');
    try {
      await api.syncSignIn(email, pass, create);
    } catch (e) {
      const m = e.message || '';
      const st = await api.state();
      if (!(st.sync && st.sync.email)) { // não chegou a entrar: mostra o motivo
        err.textContent = /INVALID_LOGIN|INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_EMAIL/.test(m) ? t('m.login.accBad') : /EMAIL_EXISTS/.test(m) ? t('m.login.accExists') : /WEAK_PASSWORD/.test(m) ? t('m.login.accWeak') : /OPERATION_NOT_ALLOWED/.test(m) ? 'Cadastro por e-mail desativado no Firebase.' : m;
        btns.forEach((b) => { b.disabled = false; });
        btns[0].textContent = t('m.account.signIn'); btns[1].textContent = t('m.account.create');
        return;
      }
    }
    state.syncExpired = false; await loadData(); render();
  };
  document.getElementById('btn-sync-forgot')?.addEventListener('click', async () => {
    const err = document.getElementById('s-err');
    const email = document.getElementById('s-email').value.trim();
    if (!EMAIL_RE.test(email)) { err.textContent = t('m.login.accEmailBad'); return; }
    try { await api.syncResetPassword(email); err.textContent = t('m.account.forgotSent', { email }); } catch (e) { err.textContent = e.message; }
  });
  document.getElementById('btn-verify')?.addEventListener('click', async () => {
    const msg = document.getElementById('sync-msg');
    try { await api.syncSendVerification(); msg.textContent = t('m.account.verifySent'); } catch (e) { msg.textContent = e.message; }
  });
  document.getElementById('btn-change-pass')?.addEventListener('click', async () => {
    const msg = document.getElementById('sync-msg'), v = document.getElementById('acc-newpass').value;
    if (v.length < 6) { msg.textContent = t('m.login.accWeak'); return; }
    try { await api.syncChangePassword(v); document.getElementById('acc-newpass').value = ''; msg.textContent = t('m.account.passChanged'); }
    catch (e) { msg.textContent = /CREDENTIAL_TOO_OLD|TOKEN_EXPIRED/.test(e.message) ? t('m.account.reloginNeeded') : e.message; }
  });
  document.getElementById('btn-delete-account')?.addEventListener('click', async () => {
    if (!confirm(t('m.confirm.deleteAccount'))) return;
    const msg = document.getElementById('sync-msg');
    try { await api.syncDeleteAccount(); localStorage.removeItem('lectern-phone'); state.sync = {}; render(); }
    catch (e) { msg.textContent = /CREDENTIAL_TOO_OLD|TOKEN_EXPIRED/.test(e.message) ? t('m.account.reloginNeeded') : e.message; }
  });
  document.getElementById('btn-sync-in')?.addEventListener('click', () => accountAuthHere(false));
  document.getElementById('btn-sync-create')?.addEventListener('click', () => accountAuthHere(true));
  document.getElementById('btn-tmdb-save')?.addEventListener('click', async () => {
    const v = document.getElementById('tmdb-key').value;
    state.hasTmdb = await api.setTmdbKey(v);
    let bad = false;
    if (state.hasTmdb && api.tmdb) { // o TMDB recusa chave errada com 401; sem internet não dá para saber, então fica salva
      try { await api.tmdb('/configuration'); } catch (e) { bad = e.message === '401'; }
      if (bad) state.hasTmdb = await api.setTmdbKey('');
    }
    const y = window.scrollY; render(); window.scrollTo(0, y);
    const er = document.getElementById('tmdb-err');
    if (bad && er) er.textContent = t('m.tmdb.bad');
  });
  bindStorage();
  document.querySelectorAll('[data-cover-mode]').forEach((el) => { el.onclick = () => { setCoverMode(el.dataset.coverMode); render(); }; });
  document.getElementById('btn-covers-clear')?.addEventListener('click', async () => {
    await coverClear();
    const info = document.getElementById('covers-info'); if (info) info.textContent = t('m.covers.count', { n: 0 });
  });
  document.getElementById('btn-upd-check')?.addEventListener('click', checkUpdateNow);
  if (document.getElementById('pcapp')) { bindPcApp(); pcAppLoad(); }
  document.getElementById('btn-about-news')?.addEventListener('click', () => openAbout('news'));
  document.getElementById('btn-about-legal')?.addEventListener('click', () => openAbout('legal'));
  document.getElementById('btn-redo-intro')?.addEventListener('click', () => { startSetup(true); render(); window.scrollTo(0, 0); });
  bindUpdateButtons();
  document.getElementById('btn-logout-tg')?.addEventListener('click', async () => {
    if (!confirm(t('m.confirm.logoutTg'))) return;
    await api.logout();
    state.courses = [];
    startTgLogin();
  });
}

function bindCourseDetail() {
  if (lessonThumbsOn(state.activeCourse)) bindLessonThumbs(root, { api, net: thumbNet, paused: () => !!state.playerLesson || state.offline });
  document.getElementById('btn-back-course').onclick = () => { state.activeCourse = null; state.lessonsQuery = ''; state.lessonsShown = 200; render(); };
  document.querySelectorAll('[data-tvf-cat]').forEach((el) => { el.onclick = () => { state.tvf.cat = el.dataset.tvfCat; state.activeSection = null; state.tvf.shown = TVF_FIRST; render(); window.scrollTo(0, 0); }; });
  { const sb = document.getElementById('tvf-sort'); if (sb) sb.onclick = () => { const order = ['new', 'az', 'year', ...(state.hasTmdb ? ['rate'] : [])]; state.tvf.sort = order[(order.indexOf(state.tvf.sort) + 1) % order.length]; state.tvf.shown = TVF_FIRST; render(); window.scrollTo(0, 0); }; }
  document.querySelectorAll('[data-tvf-sort]').forEach((el) => { el.onclick = () => { state.tvf.sort = el.dataset.tvfSort; state.tvf.shown = TVF_FIRST; render(); window.scrollTo(0, 0); }; });
  if (document.querySelector('.tvf-card')) tvfEnrich();
  { const first = document.querySelector('.tvf-row .tvf-card'); if (first) tvfInfo(document.querySelector('.tvf-row .tvf-card.tv-focus') || first); }
  document.querySelectorAll('[data-lf]').forEach((el) => { el.onchange = () => { state.lessonFilter[el.dataset.lf] = el.value; state.lessonsShown = 200; render(); }; });
  if (state._visible && state._visible.length) {
    const flush = () => {
        state._tmT = null;
        if (!(state.activeCourse && document.getElementById('l-search'))) return;
        // com um filtro aberto, não redesenha (fecharia a lista de opções): tenta de novo depois
        if (document.activeElement && document.activeElement.matches && document.activeElement.matches('[data-lf]')) { state._tmT = setTimeout(flush, 1500); return; }
        const y = window.scrollY; render(); window.scrollTo(0, y);
      };
    enrich(api, state._visible, lessonInfo, () => {
      if (state._tmT) return;
      state._tmT = setTimeout(flush, 1200);
    });
  }
  document.getElementById('l-favs')?.addEventListener('click', () => { state.lessonFav = !state.lessonFav; state.lessonsShown = 200; render(); });
  const ls = document.getElementById('l-search');
  if (ls) {
    ls.oninput = () => { state.lessonsQuery = ls.value; state.lessonsShown = 200; render(); };
  }
  document.getElementById('l-more')?.addEventListener('click', () => { state.lessonsShown = (state.lessonsShown || 200) + 300; const y = window.scrollY; render(); window.scrollTo(0, y); });
  document.querySelectorAll('[data-lstatus]').forEach((el) => {
    el.onclick = () => { state.lessonStatus = el.dataset.lstatus; render(); };
  });
  document.querySelectorAll('[data-section]').forEach((el) => {
    el.onclick = () => {
      state.activeSection = state.activeSection === el.dataset.section ? null : el.dataset.section;
      render();
    };
  });
  document.getElementById('btn-dl-all')?.addEventListener('click', () => {
    const c = state.activeCourse;
    const items = (state.dlAllList || []).filter((l) => { const e = dlGet(c.id, l.id); return !e || e.st === 'err'; })
      .map((l) => ({ cid: c.id, id: l.id, kind: 'video', title: l.title, course: c.title, size: l.size }));
    if (!items.length) { alert(t('m.dl.allHave')); return; }
    const size = items.reduce((s, it) => s + (Number(it.size) || 0), 0);
    if (confirm(t('m.dl.allAsk', { n: items.length, size: fmtBytes(size) }))) dlRequest(items);
  });
  document.querySelectorAll('[data-info-lesson]').forEach((el) => {
    el.onclick = (e) => { e.stopPropagation(); const l = lessonBy(el.dataset.infoLesson); if (l) openInfo(state.activeCourse, l); };
  });
  { const b = document.getElementById('btn-tv-play'); if (b) b.onclick = () => { const l = lessonBy(b.dataset.tvLesson); if (l) remotePlayOn(state.activeCourse, l); }; }
  document.querySelectorAll('[data-play-lesson]').forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest('[data-info-lesson]')) return;
      const l = lessonBy(el.dataset.playLesson);
      if (l) { state.playerLesson = l; render(); }
    };
  });
  document.querySelectorAll('[data-dl-id]').forEach((el) => {
    el.onclick = () => api.download(state.activeCourse.id, Number(el.dataset.dlId), el.dataset.dlName);
  });
}

// Botão voltar do Android: fecha a camada de cima (player, leitor, curso) e só sai do app na tela inicial.
function goBack() {
  const q = (s) => document.querySelector(s);
  if (closeSheet()) return true;
  const press = (s) => { const el = q(s); if (el) { el.click(); return true; } return false; };
  if (!TV && state.playerLesson && state._playerLayer && state._playerLayer()) return true; // menu ou lista do player
  if (press('#p-back') || press('#cr-close') || press('#cr-series-back') || press('#cr-back')) return true;
  if (state.kindPick) { state.kindPick = null; render(); return true; }
  if (state.tab === 'news' && photosViewerOpen()) { photosViewerClose(); render(); return true; }
  if (state.tab === 'news' && newsClose()) { render(); return true; }
  if (state.setup) {
    const su = state.setup;
    if (su.busy) return true;
    if (su.step === 'prefs') { su.step = 'library'; render(); return true; }
    if (su.step === 'library' && su.redo) { su.step = 'intro'; render(); return true; }
    if (su.step === 'intro') { state.setup = null; state._lastTab = null; render(); return true; } // desistiu de refazer: volta para Conta
    return false; // 1ª etapa do primeiro acesso: sai do app e retoma daqui na próxima abertura
  }
  if (state.onboard && press('#ob-back')) return true;
  if (TV && (press('#l-qr') || q('.tvq'))) return true; // TV: do número volta ao QR; no QR não sai por engano
  if (q('#l-btn') && state.loginStep === 0 && setupPending() && !state.loginBusy) { state.loginErr = ''; state.onboard = 'welcome'; renderOnboard(); return true; } // primeiro acesso: login → boas-vindas
  if (state.tab === 'home' && !state.activeCourse && press('#tip-ok')) return true;
  if (q('#l-btn') && state.loginStep === 1) { state.loginStep = 0; state.loginErr = ''; renderLogin(); return true; } // login: chaves → conta
  if (q('#l-btn') && state.loginStep >= 2 && !state.loginBusy) return true; // já pedindo telefone/código: não sai do app por engano
  if (state.activeCourse && press('#btn-back-course')) return true;
  if (state.tab && state.tab !== 'home' && press('[data-tab="home"]')) return true;
  return false;
}
try { CapApp.addListener('backButton', () => { if (!goBack()) CapApp.exitApp(); }); } catch {}

// Modo TV: qual tela está aberta (para lembrar o foco de cada uma) e onde o foco começa.
function tvScreen() {
  if (document.querySelector('.m-login, .wl, .tvq')) return 'login:' + (state.onboard || [state.loginStep, state.loginVia, state.loginKind].join('.'));
  if (state.setup) return 'setup';
  if (state.playerLesson) return 'player';
  if (state.activeCourse) return 'course:' + state.activeCourse.id;
  return 'tab:' + state.tab;
}
tvInit({
  t,
  screen: tvScreen,
  back: goBack,
  onFocus: tvOnFocus,
  defaults: () => ['.hh-play', '.sv-btn.primary', '#btn-resume-course', '[data-play-lesson]', '.tvs .tvk-key', '#tvq-retry', '#tvq-phone', '#ob-next', '#su-next', '#l-email', '#l-api-id', '#l-val', '#l-btn'],
  // na tela de busca, um teclado físico escreve direto
  type: (ch, del) => {
    if (tvScreen() !== 'tab:search') return false;
    if (del && !tvKb().value) return false;
    tvSearchKey(del ? 'back' : ch);
    return true;
  },
});

boot().finally(() => window.dispatchEvent(new Event('lectern:ready')));

// ---- TV: botão Voltar do controle ----
// O navegador da LG trata o Voltar como "página anterior" e sairia do app. Fica sempre uma entrada extra no
// histórico: ao voltar nela, o app faz o seu próprio "voltar" (fecha o player, sai do canal) e repõe a entrada.
// Na tela inicial, um segundo Voltar em 2 s sai de verdade.
if (TV && typeof history !== 'undefined' && history.pushState) {
  let lastKeyBack = 0, lastRootBack = 0;
  window.addEventListener('keydown', (e) => { if (e.isTrusted && (e.keyCode === 461 || e.keyCode === 10009 || e.key === 'GoBack' || e.key === 'BrowserBack')) lastKeyBack = Date.now(); }, true);
  try { history.pushState({ lecternTv: 1 }, ''); } catch {}
  window.addEventListener('popstate', () => {
    const now = Date.now();
    if (now - lastKeyBack < 600) { try { history.pushState({ lecternTv: 1 }, ''); } catch {} return; } // a tecla já chegou à página e foi tratada
    const ev = new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'keyCode', { get: () => 27 });
    const handled = !window.dispatchEvent(ev);
    if (handled || now - lastRootBack > 2000) { if (!handled) lastRootBack = now; try { history.pushState({ lecternTv: 1 }, ''); } catch {} return; }
    history.back(); // segundo Voltar na tela inicial: sai do app
  });
}
