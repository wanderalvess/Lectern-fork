'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FAV_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 5 6.3 5c2 0 3.4 1 4.2 2.3h3C14.3 6 15.7 5 17.7 5 21 5 23.1 8.3 21.6 11.7 19.5 16.4 12 21 12 21z"/></svg>';
const favBtn = (key, title) => `<span class="fav${state.favs[key] ? ' on' : ''}" role="button" title="${esc(t('v.fav'))}" data-fav="${esc(key)}"${title ? ` data-fav-t="${esc(title)}"` : ''}>${FAV_SVG}</span>`;
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-fav]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const key = b.dataset.fav, on = !state.favs[key];
  if (on) state.favs[key] = 1; else delete state.favs[key];
  api.setFavorite(key, on, b.dataset.favT);
  document.querySelectorAll(`[data-fav="${CSS.escape(key)}"]`).forEach((x) => x.classList.toggle('on', on));
}, true);
const enc = encodeURIComponent;
// Images that fail to load (no avatar/thumbnail) are removed; inline handlers are blocked by the CSP.
document.addEventListener('error', (e) => { if (e.target && e.target.tagName === 'IMG') e.target.remove(); }, true);

const state = {
  base: '', settings: {}, courses: [], progress: {}, dismissed: {}, last: null, me: null, drive: null,
  query: '', tab: 'all', favs: {}, dl: {},
  cont: [], reads: [], offline: false, // "Continuar assistindo", "Continuar lendo" e se está sem conexão
  view: null, // {type:'home'|'courses'|'progress'} | {type:'course', ...} | {type:'drive', ...}
};

const { unitOf, windowOf } = window.VideoLogic;
const { MEDIA_KINDS, isFilmKind, lessonInfo, filterFilms, sortFilms, yearsOf, genresOf, allGenres, groupFavs } = window.MediaLogic;
const isMedia = (c) => MEDIA_KINDS.includes(c.kind);
const isTg = (c) => c.source !== 'drive' && c.source !== 'pc';
// Página com capa e filtros de filme. O TMDB recebe os títulos: em pasta do computador, só quando a pessoa disse que são filmes.
const isFilmCourse = (c) => (c.source === 'pc' ? c.kind === 'movie' : isFilmKind(c.kind) && c.source !== 'drive');

// ---------- i18n (strings live in i18n.js)
let LANG = 'en';
const t = (key, vars) => translate(LANG, key, vars);
// Texto com a palavra certa para o tipo do canal: "aula" em curso, "episódio", "filme" ou "vídeo" nos outros.
const tk = (key, c, vars) => { const k = key + '.' + unitOf(c && c.kind); return t(k in STRINGS.en ? k : key, vars); };

// App theme: kept on this computer only (light, dark or following the system).
const themeMq = window.matchMedia('(prefers-color-scheme: light)');
const getTheme = () => localStorage.getItem('lectern-theme') || 'dark';
function applyTheme() {
  const th = getTheme();
  document.documentElement.dataset.theme = th === 'system' ? (themeMq.matches ? 'light' : 'dark') : th;
}
themeMq.addEventListener('change', applyTheme);
applyTheme();
const EMAIL_RE = /^\S+@\S+\.\S+$/;
const EYE_SVG = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const eyeBtn = (id) => `<button type="button" class="eye" data-eye="${id}" title="${esc(t('acc.showPw'))}">${EYE_SVG}</button>`;
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-eye]');
  if (!b) return;
  e.preventDefault();
  const i = document.getElementById(b.dataset.eye);
  i.type = i.type === 'password' ? 'text' : 'password';
  i.focus();
});

// Fills every element marked with data-i18n* in the static HTML.
function applyStatic() {
  document.documentElement.lang = LANG;
  $$('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $$('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  $$('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); if (el.tagName === 'BUTTON' && !el.textContent.trim()) el.setAttribute('aria-label', el.title); });
  $$('[data-i18n-html]').forEach((el) => {
    el.innerHTML = t(el.dataset.i18nHtml, { link: '<a href="#" data-ext="https://my.telegram.org/apps">my.telegram.org/apps</a>' });
  });
  bindExternalLinks(document);
  $$('.lang-select').forEach((s) => {
    s.innerHTML = Object.entries(LANGS).map(([k, name]) => `<option value="${k}">${name}</option>`).join('');
    s.value = LANG;
  });
  for (const ts of $$('.theme-sel')) { ts.innerHTML = ['light', 'dark', 'system'].map((k) => `<option value="${k}">${esc(t('theme.' + k))}</option>`).join(''); ts.value = getTheme(); }
  if (state.me) $('#meName').textContent = (state.me.name || '').split(' ')[0] || t('menu.account');
}

async function setLang(lang) {
  LANG = lang;
  state.settings = await api.setSettings({ lang });
  applyStatic();
  // Redraw whatever is on screen in the new language.
  const v = state.view;
  if (!v) return;
  renderOffBar(); paintUpd();
  if (v.type === 'course') {
    renderChrome();
    // The page is rebuilt; the lesson resumes from the saved position.
    const cur = v.current; const wasPlaying = !!(video && !video.paused);
    saveNow();
    v.modules = modulesOf(v.lessons);
    renderCourse(); if (cur != null) playLesson(cur, wasPlaying);
  } else if (v.type === 'local') { renderChrome(); renderLocal(); } else if (v.type === 'drive') { renderChrome(); renderDrive(); renderDriveList(); }
  else renderPage();
  renderPromo();
}
document.addEventListener('change', (e) => {
  if (e.target.classList.contains('lang-select')) setLang(e.target.value);
  if (e.target.classList.contains('theme-sel')) { localStorage.setItem('lectern-theme', e.target.value); applyTheme(); $$('.theme-sel').forEach((s) => { s.value = e.target.value; }); }
});

function bindExternalLinks(root) {
  $$('[data-ext]', root).forEach((a) => a.onclick = (e) => { e.preventDefault(); api.openExternal(a.dataset.ext); });
}

// ---------- icons
const I = {
  back: '<svg viewBox="0 0 24 24"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
  cloudOff: '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M8.5 8.6A5 5 0 0 0 6.5 18H17M20.6 16.7A4 4 0 0 0 18 10a6 6 0 0 0-7.3-3.8"/></svg>',
  book: '<svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 0 6.5 21H20"/></svg>',
  chevR: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  chevD: '<svg class="chev" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  arrow: '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path class="play" d="M8 5.5v13l11-6.5z"/></svg>',
  check: '<svg viewBox="0 0 24 24" style="stroke-width:3"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  dot: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" style="fill:currentColor;stroke:none"/></svg>',
  lock: '<svg viewBox="0 0 24 24" style="stroke-width:2.4"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  prev: '<svg viewBox="0 0 24 24"><path d="M18 6 9 12l9 6zM6 6v12"/></svg>',
  pip: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1"/></svg>',
  cast: '<svg viewBox="0 0 24 24"><path d="M3 8V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M3 12a8 8 0 0 1 8 8M3 16a4 4 0 0 1 4 4"/><path d="M3 20h.01"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="m6 6 9 6-9 6zM18 6v12"/></svg>',
  close: '<svg viewBox="0 0 24 24" style="stroke-width:2.2"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  folder: '<svg viewBox="0 0 24 24" style="width:44px;height:44px;stroke-width:1.4"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
};
const BAR_COLORS = ['var(--ok)', 'var(--purple)', 'var(--accent)', 'var(--orange)'];

// ---------- helpers
function toast(msg, ms = 3500) {
  const el = $('#toast'); el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}
function fmtDur(s) {
  s = Math.round(s || 0); if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}
function fmtTotal(s) {
  if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h}h${m ? ' ' + m + 'min' : ''}` : `${m}min`;
}
function fmtSize(b) {
  if (!b) return '';
  if (b >= 1073741824) return (b / 1073741824).toFixed(1) + ' GB';
  if (b >= 1048576) return (b / 1048576).toFixed(b >= 104857600 ? 0 : 1) + ' MB';
  return Math.max(1, Math.round(b / 1024)) + ' KB';
}
function fmtDay(ts) { return ts ? new Date(ts).toLocaleDateString(LANG, { day: '2-digit', month: 'short' }).replace('.', '') : ''; }
function colorFor(str) {
  let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `linear-gradient(135deg, hsl(${h} 60% 34%), hsl(${(h + 40) % 360} 65% 22%))`;
}
function initials(s) { return (String(s).trim()[0] || '?').toUpperCase(); }
function show(id) {
  $$('#screen-setup,#screen-acct,#screen-login,#screen-main').forEach((e) => e.classList.toggle('hidden', e.id !== id));
  $('#authLang').classList.toggle('hidden', id === 'screen-main');
}

// Cleaner titles: no "By @channel", mentions or trailing emojis; course names without tags like "#A001".
function nice(s0) {
  const s = String(s0 || '')
    .replace(/\s+[-–—|]\s+[^-–—|]*@[\w.]+[^-–—|]*$/, '') // "… - Catalog on Telegram @channel"
    .replace(/\s*[-–—|·:]*\s*\bby\s+@\S+.*$/i, '')
    .replace(/(^|\s)@[\w.]+/g, ' ')
    .replace(/[\s\p{Extended_Pictographic}️‍]+$/u, '')
    .replace(/\s{2,}/g, ' ').trim();
  return s || String(s0 || '');
}
function courseTitle(c) { return nice(String(c.title || '').replace(/^(?:#+\s*[\p{L}\p{N}]{0,5}\s+)+/u, '')) || c.title; }
function coverImg(c, size = 'A') { return !isTg(c) ? '' : `<img alt="" loading="lazy" src="${state.base}/${size}/${enc(c.id)}">`; }

// progress of a course
function courseProgress(c) {
  const p = state.progress[c.id] || {};
  const vals = Object.values(p);
  const done = vals.filter((x) => x.done).length;
  const total = c.count || 0;
  const lastAt = vals.reduce((m, x) => Math.max(m, x.updated || 0), 0);
  const hidden = (state.dismissed[c.id] || 0) >= lastAt; // removed from "In progress" and not watched since
  return { done, total, pct: total ? Math.min(100, Math.round((done / total) * 100)) : 0, started: vals.length > 0 && !hidden, lastAt };
}

// Groups lessons into modules (index sections / Drive subfolders), in order of appearance.
function modulesOf(lessons) {
  const map = new Map();
  for (const l of lessons) {
    // Drive course packs have a category (e.g. "Courses") above the module.
    const key = (l.cat ? l.cat + ' › ' : '') + (l.section || '');
    if (!map.has(key)) map.set(key, { key, section: l.section || '', cat: l.cat || '', lessons: [] });
    map.get(key).lessons.push(l);
  }
  const mods = [...map.values()];
  const named = mods.filter((m) => m.section).length;
  mods.forEach((m, i) => {
    const mm = /^\s*(?:m[óo]dul[eo]\s*)?(\d{1,3})(?!\d)(?![.,]\d)\s*[-–—.|｜:)]*\s*(.*)$/i.exec(m.section);
    m.num = mm ? String(Number(mm[1])) : String(i + 1);
    const c = state.view && state.view.course;
    m.title = m.section ? nice(mm && mm[2] ? mm[2] : m.section) : tk(named ? 'mod.other' : 'mod.lessons', c);
    m.duration = m.lessons.reduce((s, l) => s + (l.duration || 0), 0);
  });
  return mods;
}

// ---------- Telegram sign-in flow
async function boot() {
  const st = await api.state();
  state.base = st.base; state.settings = st.settings;
  try { state.favs = (await api.getFavorites()) || {}; } catch {}
  LANG = st.settings.lang || 'en';
  applyStatic();
  $('#optGroups').checked = !!st.settings.includeGroups;
  if (!st.hasCredentials) return show('screen-setup');
  if (!st.hasSession) return openTelegram();
  show('screen-main'); $('#content').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>'; // já tem conta: nada de tela vazia enquanto conecta
  return openTelegram();
}

function startLogin() {
  qrLeave(); qrIn.relogin = false;
  show('screen-login');
  if (!$('#phone').value) $('#phone').value = localStorage.getItem('lectern-phone') || ''; // remembered on this computer only
  paneLogin('loginPhone');
  if (!$('#phone').value) api.getPhone().then((p) => { if (p && !$('#phone').value) $('#phone').value = p; }).catch(() => {}); // vindo da conta Lectern
  api.login();
}
function paneLogin(id) {
  ['loginPhone', 'loginQr', 'loginCode', 'loginPassword', 'loginWait'].forEach((p) => $('#' + p).classList.toggle('hidden', p !== id));
  const start = id === 'loginPhone' || id === 'loginQr'; // telefone ou QR: só dá para trocar antes de começar
  $('#loginTabs').classList.toggle('hidden', !start);
  $$('#loginTabs [data-via]').forEach((b) => { const on = (b.dataset.via === 'qr') === (id === 'loginQr'); b.classList.toggle('on', on); b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
  $('#btnViaPhone').classList.toggle('hidden', start || !qrIn.on);
  const inp = $('#' + id + ' input'); if (inp) setTimeout(() => inp.focus(), 50);
}

api.onEvent((ev) => {
  if (ev.type === 'login-ask') {
    if (ev.kind === 'phone' && !qrIn.on) paneLogin('loginPhone');
    if (ev.kind === 'code') paneLogin('loginCode');
    if (ev.kind === 'password') { qrClear(); $('#pwHint').textContent = ev.hint ? t('login.hint', { hint: ev.hint }) : ''; paneLogin('loginPassword'); }
  } else if (ev.type === 'login-error') {
    $('#loginErr').textContent = loginError(ev.message);
  } else if (ev.type === 'login-qr') {
    qrShow(ev);
  } else if (ev.type === 'login-qr-error') {
    qrFail(ev.message);
  } else if (ev.type === 'login-failed') {
    if (qrIn.on) { qrIn.relogin = true; return; }
    $('#loginErr').textContent = loginError(ev.message); paneLogin('loginPhone'); api.login();
  } else if (ev.type === 'login-done') {
    qrClear(); qrIn.on = false;
    state.offline = false; renderOffBar(); enterApp();
  } else if (ev.type === 'sync') {
    if ($('#accLast') && ev.sync.lastSync) $('#accLast').textContent = t('acc.last', { when: new Date(ev.sync.lastSync).toLocaleString(LANG) });
    if ($('#accSyncErr')) $('#accSyncErr').textContent = syncErrText(ev.sync.error);
  } else if (ev.type === 'course-index') {
    const c = state.courses.find((x) => x.id === ev.id);
    if (c && ev.ok != null) { c.hasIndex = !!ev.ok; if (!c.library && (!c.picked || c.picked === 'course')) { c.index = ev.ok; c.kind = ev.ok ? 'course' : null; } } // o tipo que a pessoa escolheu vale mais
    state.scan = ev.pending > 0 ? { done: ev.done, total: ev.total } : null;
    renderSoon();
  } else if (ev.type === 'drive-disconnected') {
    toast(t('drive.expired'), 8000);
  } else if (ev.type === 'course-count') {
    const c = state.courses.find((x) => x.id === ev.id);
    if (c) { c.count = ev.count; renderSoon(); }
  } else if (ev.type === 'drive-progress') {
    // Reading Drive folders: show how many folders/videos were found so far.
    const el = $('#loadNote');
    if (el && state.view && state.view.type === 'course' && state.view.course.id === ev.courseId) {
      el.innerHTML = '<span class="spinner"></span>' + esc(t('drive.readingN', { folders: ev.folders, videos: ev.videos }));
    }
  } else if (ev.type === 'lessons-partial') {
    onMediaLessons(ev.courseId, ev.lessons, true);
  } else if (ev.type === 'comic-progress') {
    onReaderProgress(ev);
  } else if (ev.type === 'course-updated') {
    const c = state.courses.find((x) => x.id === ev.courseId); if (c) c.count = ev.count;
    if (state.view && state.view.type === 'media' && state.view.course.id === ev.courseId) loadLessons(state.view.course).then((l) => onMediaLessons(ev.courseId, l), () => {});
    if (state.view && state.view.type === 'course' && state.view.course.id === ev.courseId) refreshLessonsQuiet();
  } else if (ev.type === 'bridge-play') {
    dropCast(); // o celular assumiu a TV
    toast(t('bridge.playing', { name: ev.name, title: nice(ev.title) }), 6000);
  } else if (ev.type === 'bridge-progress') {
    if (['__proto__', 'constructor', 'prototype'].includes(String(ev.courseId)) || ['__proto__', 'constructor', 'prototype'].includes(String(ev.lessonId))) return;
    const c = (state.progress[ev.courseId] ||= {});
    c[ev.lessonId] = { ...(c[ev.lessonId] || {}), ...ev.patch, updated: Date.now() };
    state.last = { courseId: ev.courseId, lessonId: ev.lessonId };
    if (ev.patch.done) renderSoon();
  } else if (ev.type === 'dl-update') {
    onDlUpdate(ev);
  } else if (ev.type === 'download-progress') {
    toast(t('toast.downloading', { p: Math.round(ev.pct * 100) }), 1500);
  }
});

// Batches many events in a row into a single redraw of the lists.
function renderSoon() {
  clearTimeout(renderSoon._t);
  renderSoon._t = setTimeout(() => {
    if (state.view && ['home', 'courses', 'videos', 'progress', 'local', 'library', 'setup'].includes(state.view.type)) { const top = $('#content').scrollTop; renderPage(); $('#content').scrollTop = top; }
    else renderRail();
  }, 150);
}

function loginError(m) {
  m = String(m || '');
  if (/PHONE_NUMBER_INVALID/.test(m)) return t('err.phoneInvalid');
  if (/PHONE_CODE_INVALID/.test(m)) return t('err.codeInvalid');
  if (/PHONE_CODE_EXPIRED/.test(m)) return t('err.codeExpired');
  if (/PASSWORD_HASH_INVALID/.test(m)) return t('err.password');
  if (/API_ID_INVALID/.test(m)) return t('err.apiId');
  if (/FLOOD/.test(m)) return t('err.flood');
  return m;
}

$('#btnSaveCreds').onclick = async () => {
  $('#setupErr').textContent = '';
  try {
    await api.saveCredentials($('#apiId').value, $('#apiHash').value);
    api.syncStatus().then((st) => { if (st.signedIn) api.syncNow().catch(() => {}); }).catch(() => {}); // com conta Lectern, as chaves vão para a nuvem
    await api.init();
    startLogin();
  } catch (e) { $('#setupErr').textContent = e.message; }
};

// Primeira vez com conta Lectern: entra na conta, traz API ID/Hash e telefone da nuvem e segue para o código do Telegram.
$('#btnHaveAcct').onclick = () => { $('#aErr').textContent = ''; $('#aOk').textContent = ''; show('screen-acct'); setTimeout(() => $('#aEmail').focus(), 50); };
$('#btnAcctBack').onclick = () => show('screen-setup');
$('#btnAcctForgot').onclick = async () => {
  const email = $('#aEmail').value.trim();
  $('#aOk').textContent = '';
  if (!EMAIL_RE.test(email)) { $('#aErr').textContent = t('acc.forgotNeedEmail'); return; }
  $('#aErr').textContent = '';
  try { await api.syncResetPassword(email); $('#aOk').textContent = t('acc.forgotSent', { email }); }
  catch (e) { $('#aErr').textContent = t('acc.err', { msg: e.message }); }
};
async function acctSignIn() {
  const email = $('#aEmail').value.trim(), pass = $('#aPass').value;
  $('#aOk').textContent = '';
  if (!email || !pass) { $('#aErr').textContent = t('acc.missing'); return; }
  if (!EMAIL_RE.test(email)) { $('#aErr').textContent = t('acc.emailBad'); return; }
  $('#aErr').textContent = '';
  const btn = $('#btnAcctGo'); btn.disabled = true;
  try {
    try { await api.syncSignIn(email, pass, false); }
    catch (e) {
      // o login pode ter dado certo e só a sincronização falhou (rede): segue se a conta ficou ativa
      const st = await api.syncStatus().catch(() => ({}));
      if (!st.signedIn) throw e;
    }
    $('#aPass').value = '';
    try { state.favs = (await api.getFavorites()) || {}; } catch {}
    const s = await api.state();
    state.settings = s.settings;
    if (!s.hasCredentials) { $('#setupErr').textContent = ''; $('#setupAccNote').textContent = t('setup.accNoKeys'); show('screen-setup'); return; }
    await openTelegram(); // no login, o telefone salvo na conta já vem preenchido
  } catch (e) {
    $('#aErr').textContent = /INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_EMAIL/.test(e.message) ? t('setup.accBad') : t('acc.err', { msg: e.message });
  } finally { btn.disabled = false; }
}
$('#btnAcctGo').onclick = acctSignIn;
$$('#screen-acct input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') acctSignIn(); }));
$('#btnResetCreds').onclick = () => { stopRetry(); qrLeave(); show('screen-setup'); };
$$('[data-submit]').forEach((b) => b.onclick = () => {
  const kind = b.dataset.submit;
  const el = $(kind === 'phone' ? '#phone' : kind === 'code' ? '#code' : '#password');
  $('#loginErr').textContent = '';
  api.submit(kind, el.value.trim());
  if (kind === 'phone') { localStorage.setItem('lectern-phone', el.value.trim()); api.setPhone(el.value.trim()).catch(() => {}); } // a wrong code or password must not erase the phone
  else el.value = '';
  paneLogin('loginWait');
});
$$('#screen-login input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') i.closest('.pane').querySelector('[data-submit]').click(); }));

// ---------- main app
async function enterApp() {
  show('screen-main');
  state.entered = true;
  lookForUpdate().catch(() => {});
  loadMe();
  refreshDriveStatus();
  loadDownloads();
  if (window.TMDB) window.TMDB.init();
  await loadCourses();
  maybeSetup();
}
function loadMe() {
  api.me().then((m) => {
    state.me = m;
    $('#meName').textContent = (m.name || '').split(' ')[0] || t('menu.account');
    $('#meAv').textContent = initials(m.name || '?');
    $('#meFull').textContent = m.name + (m.username ? ` (@${m.username})` : '');
    if (state.view && (state.view.type === 'home' || (state.view.type === 'account' && !$('#accBody input:focus')))) renderPage();
  }).catch(() => {});
}

async function refreshDriveStatus() {
  try { state.drive = await api.driveStatus(); } catch { state.drive = null; }
  renderPromo();
}

async function loadCourses() {
  go(state.view && ['courses', 'progress', 'videos', 'reading'].includes(state.view.type) ? state.view.type : 'home');
  $('#content').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
  try {
    const [courses, prog] = await Promise.all([api.listCourses(), api.getProgress()]);
    await Promise.all([loadContinue(), loadReads(), loadStreak()]);
    state.courses = courses; state.progress = prog.progress; state.last = prog.last; state.dismissed = prog.dismissed || {};
    const pending = courses.filter((c) => c.index == null).length;
    state.scan = pending ? { done: 0, total: pending } : null;
  } catch (e) { toast(t('err.loadChannels', { msg: e.message }), 6000); }
  renderPage();
}

function visibleCourses() {
  // Only channels with a course index message (plus Drive folders).
  // Canais com índice de aulas, mais os de quadrinhos/livros (que não têm índice mas abrem no leitor).
  return state.courses.filter((c) => (c.index === true || c.kind === 'comic') && c.count !== 0 && !c.hidden);
}
function matchesQuery(c) { const q = state.query.trim().toLowerCase(); return !q || courseTitle(c).toLowerCase().includes(q) || c.title.toLowerCase().includes(q); }

// Cursos de verdade (e pastas do Drive): filmes, séries e leitura têm as próprias abas.
const onlyCourses = () => visibleCourses().filter((c) => !isMedia(c) && c.kind !== 'comic');
// Lista de vídeos do canal; sem conexão vêm só os que estão neste computador.
const loadLessons = (c, refresh) => api.getLessons(c.id, !!refresh, !!state.offline && c.source !== 'pc');

// ---------- navigation
const TITLE_KEYS = { home: 'nav.home', videos: 'nav.videos', reading: 'nav.reading', courses: 'nav.courses', progress: 'nav.progress', drive: 'nav.drive', local: 'nav.local', library: 'nav.library', setup: 'su.title', account: 'nav.account', explore: 'nav.explore', about: 'menu.aboutT', favorites: 'nav.favs', downloads: 'nav.downloads' };
// Leaving the course page turns the player off (otherwise it keeps playing hidden).
function stopPlayer() {
  if (cast) stopCast(); // sem a página do curso não há como controlar a TV
  saveNow();
  if (!video) return;
  try { video.pause(); video.removeAttribute('src'); video.load(); } catch {}
  video = null;
}

function go(page, opts = {}) {
  stopPlayer(); closeTitle();
  $('#userMenu').classList.add('hidden');
  if (page === 'drive') return openDrive();
  state.view = { type: page };
  if (!opts.keepQuery) { state.query = ''; $('#search').value = ''; }
  const app = $('#screen-main'); app.classList.remove('enter'); void app.offsetWidth; app.classList.add('enter');
  clearTimeout(go._enter); go._enter = setTimeout(() => app.classList.remove('enter'), 750); // só na troca de tela: redesenhar (busca, filtro, dados novos) não anima de novo
  renderPage();
  $('#content').scrollTop = 0;
  if (page === 'home' || page === 'videos' || page === 'reading') refreshResume(page);
}
// "Continuar" muda enquanto a pessoa assiste e lê: confere ao abrir a tela e só redesenha se mudou.
async function refreshResume(page) {
  const sig = () => JSON.stringify([state.cont, state.reads, state.streak]);
  const before = sig(), v = state.view;
  await Promise.all([loadContinue(), loadReads(), loadStreak()]);
  if (state.view === v && v.type === page && sig() !== before) renderPage();
}

// Página dentro de um canal: qual aba do menu fica acesa.
const INSIDE = ['course', 'media', 'comics'];
const NO_RAIL = ['account', 'library', 'setup', 'explore'], NO_SEARCH = ['account', 'setup', 'explore', 'about', 'downloads'];
const tabOf = (c) => (c.kind === 'comic' ? 'reading' : isMedia(c) ? 'videos' : 'courses');
function renderChrome() {
  const v = state.view ? state.view.type : 'home', inside = INSIDE.includes(v), c = inside ? state.view.course : null;
  $$('.nav-item[data-go]').forEach((a) => { const on = a.dataset.go === (inside ? tabOf(c) : v); a.classList.toggle('active', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('#pageTitle').textContent = inside ? courseTitle(c) : (TITLE_KEYS[v] ? t(TITLE_KEYS[v]) : 'Lectern');
  $('#search').placeholder = v === 'comics' ? t('comics.search') : inside ? tk('top.searchLesson', c) : t(v === 'reading' ? 'comics.search' : v === 'videos' ? 'v.search' : v === 'home' ? 'top.searchAll' : v === 'library' ? 'lib.search' : 'top.searchCourse');
  $('.search').classList.toggle('hidden', NO_SEARCH.includes(v)); // telas sem busca, ou com a própria
  $('.body').classList.toggle('no-rail', inside || NO_RAIL.includes(v));
  renderRail();
}

function renderPage() {
  const v = state.view && state.view.type;
  renderChrome();
  if (v === 'home') renderHome();
  else if (v === 'courses') renderCourses();
  else if (v === 'videos') renderVideos();
  else if (v === 'reading') renderReading();
  else if (v === 'media') renderMedia();
  else if (v === 'comics') renderShelf();
  else if (v === 'progress') renderProgress();
  else if (v === 'library') renderLibrary();
  else if (v === 'setup') renderSetup();
  else if (v === 'account') renderAccount();
  else if (v === 'explore') renderExplore();
  else if (v === 'about') renderAbout();
  else if (v === 'favorites') renderFavorites();
  else if (v === 'downloads') renderDownloads();
  else if (v === 'local') renderLocal();
}

$$('[data-go]').forEach((a) => a.onclick = (e) => { e.preventDefault(); go(a.dataset.go); });
$('#search').oninput = (e) => {
  state.query = e.target.value;
  const v = state.view && state.view.type;
  if (v === 'course') { state.view.win = null; renderOutline(); }
  else if (v === 'media') searchMedia(state.query);
  else if (v === 'reading' || v === 'comics') searchReading(state.query);
  else if (v === 'courses' || v === 'home' || v === 'favorites' || v === 'videos' || v === 'library') renderPage();
};
$('#btnUser').onclick = (e) => { e.stopPropagation(); $('#userMenu').classList.toggle('hidden'); };
document.addEventListener('click', (e) => { if (!e.target.closest('.menuwrap')) $('#userMenu').classList.add('hidden'); });
$('#optGroups').onchange = async (e) => { state.settings = await api.setSettings({ includeGroups: e.target.checked }); loadCourses(); };
$('#btnReload').onclick = () => (state.offline ? retryOnline() : loadCourses());
const logout = async (e) => { e.preventDefault(); if (confirm(t('confirm.logout'))) { await api.logout(); location.reload(); } };
$('#btnLogout').onclick = logout; $('#btnLogout2').onclick = logout;

function renderPromo() {
  const el = $('#navPromo'); if (!el) return;
  const d = state.drive;
  if (d && d.connected) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="promo"><b>${t('promo.title')}</b><p>${esc(t('promo.text'))}</p><button class="btn primary small" data-go="drive">${esc(t('promo.btn'))}</button></div>`;
  $('[data-go]', el).onclick = () => go('drive');
}

// ---------- right panel: week, numbers and courses in progress
function activity() {
  const days = new Set(); let lessonsDone = 0; let secs = 0;
  for (const c of Object.values(state.progress)) {
    for (const p of Object.values(c)) {
      if (p.updated) days.add(new Date(p.updated).toDateString());
      if (p.done) lessonsDone++;
      secs += p.done ? (p.dur || 0) : (p.pos || 0);
    }
  }
  for (const k of (state.streak && state.streak.days) || []) days.add(new Date(k + 'T12:00').toDateString()); // também conta a leitura
  return { days, lessonsDone, secs };
}

// Canal de filmes não tem "x% do canal": o que está pela metade aparece em "Continuar assistindo".
function inProgress() {
  return visibleCourses().filter((c) => !['movie', 'video', 'sports', 'comic'].includes(c.kind)).map((c) => ({ c, p: courseProgress(c) }))
    .filter((x) => x.p.started && x.p.pct < 100)
    .sort((a, b) => b.p.lastAt - a.p.lastAt);
}

function renderRail() {
  const rail = $('#rail'); if (!rail) return;
  if (state.view && INSIDE.includes(state.view.type)) { rail.innerHTML = ''; return; }
  const act = activity();
  const now = new Date(); const start = new Date(now); start.setDate(now.getDate() - now.getDay());
  const dayName = new Intl.DateTimeFormat(LANG, { weekday: 'short' });
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const today = d.toDateString() === now.toDateString();
    const n = dayName.format(d).replace('.', '').slice(0, 3).toUpperCase();
    return `<div class="d ${today ? 'today' : ''} ${act.days.has(d.toDateString()) ? 'on' : ''}">${esc(n)}<b>${d.getDate()}</b><span class="dot"></span></div>`;
  }).join('');
  const m0 = now.toLocaleDateString(LANG, { month: 'long', year: 'numeric' }); const month = m0[0].toUpperCase() + m0.slice(1);
  const prog = inProgress();
  rail.innerHTML = `
    <div class="rail-sec"><div class="head"><h3>${esc(month)}</h3></div><div class="rbox week">${week}</div></div>
    <div class="rail-sec"><div class="head"><h3>${esc(t('rail.numbers'))}</h3></div>
      <div class="stats"><div class="stat"><b>${act.lessonsDone}</b><span>${esc(t('rail.lessonsWatched'))}</span></div><div class="stat"><b>${Math.round(act.secs / 3600)}h</b><span>${esc(t('rail.studyHours'))}</span></div><div class="stat"><b>${prog.length}</b><span>${esc(t('rail.inProgressN'))}</span></div></div></div>
    <div class="rail-sec"><div class="head"><h3>${esc(t('rail.inProgress'))}</h3><a data-go="progress">${esc(t('rail.seeAll'))} ${I.chevR}</a></div>
      <div class="rbox lp">${prog.slice(0, 5).map(({ c, p }, i) => `<div class="lp-item" data-id="${esc(c.id)}"><div class="t"><span>${esc(courseTitle(c))}</span><span class="r">${p.pct}%${dismissBtn(c)}</span></div><div class="lp-bar"><i style="width:${Math.max(p.pct, 3)}%;background:${BAR_COLORS[i % 4]}"></i></div></div>`).join('') || `<p class="muted tiny" style="margin:0">${esc(t('rail.empty'))}</p>`}</div></div>`;
  $$('#rail [data-id]').forEach((el) => el.onclick = () => openCourse(el.dataset.id));
  bindDismiss($('#rail'));
  $$('#rail [data-go]').forEach((el) => el.onclick = () => go(el.dataset.go));
}

// ---------- cards
function courseCard(c) {
  const p = courseProgress(c);
  const m = c.meta || {};
  const desc = [
    c.source === 'drive' ? 'Google Drive' : c.source === 'pc' ? t('nav.local') : '',
    m.modules ? t('card.modules', { n: m.modules }) : '',
    c.kind === 'comic' ? t(c.reading === 'book' ? 'kind.book' : 'comics.label') : c.count != null ? tk('card.lessons', c, { n: c.count }) : tk('card.counting', c),
    fmtTotal(m.duration),
  ].filter(Boolean).join(' · ');
  const status = p.pct === 100 ? t('status.done') : p.started ? t('status.doing') : t('status.new');
  return `<div class="ccard" data-id="${esc(c.id)}" tabindex="0" role="button" aria-label="${esc(courseTitle(c))}">
    <div class="cover" style="background:${colorFor(c.title)}">${!isTg(c) ? I.folder : esc(initials(courseTitle(c)))}${coverImg(c)}
      ${c.count != null ? `<span class="pill ${p.pct === 100 ? '' : 'accent'}">${p.pct}%</span>` : ''}${favBtn('c:' + c.id)}
      <div class="when">${p.lastAt ? `${esc(t('card.lastAccess'))}<b>${fmtDay(p.lastAt)}</b>` : esc(t('card.notStarted'))}</div></div>
    <div class="info">
      <div class="row1"><h3>${esc(courseTitle(c))}</h3></div>
      <p>${esc(desc)}</p>
      <div class="foot"><span class="tag ${p.pct === 100 ? 'ok' : p.started ? 'doing' : ''}">${esc(status)}</span><span class="arrow-btn">${I.arrow}</span></div>
    </div></div>`;
}

function resumeCard(c, p) {
  return `<div class="rcard" data-id="${esc(c.id)}" tabindex="0" role="button" aria-label="${esc(courseTitle(c))}"><div class="bg" style="background:${colorFor(c.title)}">${esc(initials(courseTitle(c)))}${coverImg(c)}</div>
    <div class="top"><span class="pill">${c.source === 'drive' ? 'Drive' : c.source === 'pc' ? esc(t('nav.local')) : 'Telegram'}</span><span class="spacer"></span><span class="pill accent">${p.pct}%</span>${dismissBtn(c)}</div>
    <div class="bottom"><b>${esc(courseTitle(c))}</b><small>${esc(tk('resume.done', c, { done: p.done, total: p.total }))}</small><div class="thin"><i style="width:${p.pct}%"></i></div></div></div>`;
}

// "Remove from In progress": hides the course from the in-progress lists without deleting progress.
function dismissBtn(c) {
  return `<button class="x-btn" data-dismiss="${esc(c.id)}" title="${esc(t('prog.dismiss'))}" aria-label="${esc(t('prog.dismiss'))}">${I.close}</button>`;
}
function bindDismiss(root) {
  $$('[data-dismiss]', root).forEach((b) => b.onclick = async (e) => {
    e.stopPropagation(); // don't open the course
    const id = b.dataset.dismiss;
    const c = state.courses.find((x) => x.id === id);
    state.dismissed[id] = Date.now();
    try { state.dismissed[id] = await api.dismissCourse(id); } catch {}
    toast(t('prog.dismissed', { name: c ? courseTitle(c) : '' }), 5000);
    renderPage();
  });
}

function scanNote() {
  return state.scan ? `<div class="scan-note"><span class="spinner"></span>${esc(t('scan', { done: state.scan.done, total: state.scan.total }))}</div>` : '';
}
function bindCards(root = $('#content')) {
  $$('.ccard, .rcard', root).forEach((el) => el.onclick = () => openCourse(el.dataset.id));
}

// ---------- Home
// Progresso do destaque em tracinhos: um por aula (ou por grupo de aulas, quando são muitas).
// Os já vistos ficam claros e o próximo sai um pouco da fila. O mesmo desenho do app de celular.
function heroSpines(done, total, pct) {
  if (!(total > 1)) return `<div class="thin"><i style="width:${pct}%"></i></div>`;
  const n = Math.min(total, 48), cur = done >= total ? n : Math.min(n - 1, Math.floor(done / (total / n)));
  let h = '';
  for (let i = 0; i < n; i++) h += `<i${i < cur ? ' class="d"' : i === cur ? ' class="n"' : ''}></i>`;
  return `<div class="dh-spines" style="--w:${Math.max(5, Math.min(14, Math.floor(340 / n) - 2))}px" aria-hidden="true">${h}</div>`;
}
function heroCard(c, p) {
  return `<div class="dh-hero" data-id="${esc(c.id)}"><div class="bg" style="background:${colorFor(c.title)}">${esc(initials(courseTitle(c)))}${coverImg(c)}</div>
    <div class="dh-body"><div class="dh-eyebrow">${esc(t('home.continue'))}</div><h2>${esc(courseTitle(c))}</h2>
    <p class="dh-sub">${esc(tk('resume.done', c, { done: p.done, total: p.total }))} · ${p.pct}%</p>
    ${heroSpines(p.done, p.total, p.pct)}
    <button class="dh-play" type="button">${I.play || '▶'} ${esc(t('home.continue'))}</button></div>
    <div class="dh-stand"><div class="dh-poster" style="background:${colorFor(c.title)}"><span>${esc(initials(courseTitle(c)))}</span>${coverImg(c)}<i class="dh-ribbon"></i></div></div></div>`;
}
function renderHome() {
  if (state.query.trim()) return renderHomeSearch();
  const mediaList = visibleCourses().filter(isMedia);
  const list = onlyCourses();
  const prog = inProgress().filter((x) => !isMedia(x.c));
  // Destaque: o que a pessoa mexeu por último, curso ou vídeo.
  let cont = contList((x) => MEDIA_KINDS.includes(x.kind));
  const heroMedia = cont.length && (!prog.length || cont[0].at > prog[0].p.lastAt) ? cont[0] : null;
  if (heroMedia) cont = cont.slice(1);
  const first = state.me && state.me.name ? state.me.name.split(' ')[0] : '';
  // O degradê fica só no texto: o emoji, pintado junto, virava uma mancha roxa.
  const hello = esc(first ? t('home.helloName', { name: first }) : t('home.hello')).replace(/\s*👋/u, '');
  const streak = (state.streak && state.streak.n) || 0;
  let html = `<div class="hello"><div><h2><span class="grad">${hello}</span> <span class="wave" aria-hidden="true">👋</span></h2><span class="muted">${esc(prog.length || heroMedia ? t('home.continueSub') : t('home.startSub'))}</span></div>${streak ? `<span class="streak"><i aria-hidden="true">🔥</i>${esc(t('home.streak', { n: streak }))}</span>` : ''}</div>`;
  if (heroMedia) html += contHero(heroMedia);
  else if (prog.length) html += heroCard(prog[0].c, prog[0].p);
  const more = heroMedia ? prog : prog.slice(1);
  html += shelf(t('home.continue'), cont.slice(0, 12).map(contCard).join(''), { cls: 'vrow wide' });
  if (more.length) {
    html += `<div class="dh-shelf"><div class="sec-head"><h2>${esc(t('home.coursesDoing'))}</h2></div><div class="dh-row">${more.slice(0, 8).map(({ c, p }) => resumeCard(c, p)).join('')}</div></div>`;
  }
  html += shelf(t('rd.continue'), readsHere().slice(0, 12).map(readCard).join(''), { cls: 'vrow books', more: `<a data-go="reading">${esc(t('nav.reading'))} ${I.chevR}</a>` });
  html += '<div id="homeNews"></div>';
  // o que já aparece acima não se repete na prateleira de cursos
  const shown = new Set(prog.slice(0, 9).map((x) => x.c.id));
  const rest = list.filter((c) => !shown.has(c.id));
  const recent = (rest.length ? rest : list).slice(0, 8);
  html += `<div class="dh-shelf"><div class="sec-head"><h2>${esc(t('home.yourCourses'))}</h2><a data-go="courses">${esc(t('home.seeAll', { n: list.length }))} ${I.chevR}</a></div>${scanNote()}`;
  html += recent.length ? `<div class="dh-row wide">${recent.map(courseCard).join('')}</div>` : (state.scan || mediaList.length ? '' : state.offline ? `<div class="empty">${esc(t('off.empty'))}</div>` : emptyCourses());
  html += '</div>';
  if (mediaList.length) {
    html += shelf(t('home.media'), mediaList.slice(0, 16).map(channelTile).join(''), { more: `<a data-go="videos">${esc(t('home.seeAll', { n: mediaList.length }))} ${I.chevR}</a>` });
  }
  $('#content').innerHTML = html;
  bindVideoCards();
  bindCards();
  bindBooks();
  homeNews();
  $$('.dh-hero[data-id]', $('#content')).forEach((el) => el.onclick = () => openCourse(el.dataset.id));
  bindDismiss($('#content'));
  $$('#content [data-go]').forEach((a) => a.onclick = () => go(a.dataset.go));
}

// Dias seguidos de uso (assistindo ou lendo) e os dias marcados no calendário.
async function loadStreak() { try { state.streak = await api.getStreak(); } catch { state.streak = state.streak || null; } }

// Busca do Início: procura em cursos, vídeos e leitura ao mesmo tempo.
function renderHomeSearch() {
  const all = visibleCourses().filter(matchesQuery);
  const courses = all.filter((c) => !isMedia(c) && c.kind !== 'comic'), media = all.filter(isMedia), books = all.filter((c) => c.kind === 'comic');
  const sec = (title, inner) => (inner ? `<div class="dh-shelf"><div class="sec-head"><h2>${esc(title)}</h2></div>${inner}</div>` : '');
  $('#content').innerHTML = (sec(t('nav.courses'), courses.length ? `<div class="cgrid">${courses.map(courseCard).join('')}</div>` : '')
    + sec(t('nav.videos'), media.length ? `<div class="vgrid">${media.map(channelTile).join('')}</div>` : '')
    + sec(t('nav.reading'), books.length ? `<div class="cgrid">${books.map(courseCard).join('')}</div>` : '')) || `<div class="empty">${esc(t('v.noMatch'))}</div>`;
  bindVideoCards(); bindCards();
}

function emptyCourses() { return `<div class="empty">${t('empty.courses')}</div>`; }

// ---------- My courses
const TABS = [
  ['all', 'tab.all', () => true],
  ['doing', 'tab.doing', (c, p) => p.started && p.pct < 100],
  ['new', 'tab.new', (c, p) => !p.started],
  ['done', 'tab.done', (c, p) => p.pct === 100],
  ['tg', null, isTg],
  ['pc', 'nav.local', (c) => c.source === 'pc'],
  ['drive', null, (c) => c.source === 'drive'],
];
const tabLabel = (k, key) => (key ? t(key) : k === 'tg' ? 'Telegram' : 'Google Drive');
function renderCourses() {
  const all = onlyCourses().filter(matchesQuery).map((c) => ({ c, p: courseProgress(c) }));
  const tab = TABS.find((x) => x[0] === state.tab) || TABS[0];
  const list = all.filter(({ c, p }) => tab[2](c, p))
    .sort((a, b) => (b.p.lastAt - a.p.lastAt) || courseTitle(a.c).localeCompare(courseTitle(b.c), LANG));
  let html = `<div class="tabs-line">${TABS.map(([k, key, f]) => `<span class="t ${k === tab[0] ? 'on' : ''}" data-tab="${k}">${esc(tabLabel(k, key))}<small>${all.filter(({ c, p }) => f(c, p)).length}</small></span>`).join('')}</div>${scanNote()}`;
  html += list.length ? `<div class="cgrid">${list.map(({ c }) => courseCard(c)).join('')}</div>` : (state.query ? `<div class="empty">${esc(t('courses.noMatch'))}</div>` : state.scan ? '' : state.offline ? `<div class="empty">${esc(t('off.empty'))}</div>` : emptyCourses());
  $('#content').innerHTML = html;
  $$('#content [data-tab]').forEach((el) => el.onclick = () => { state.tab = el.dataset.tab; renderCourses(); });
  bindCards();
}

// ---------- Sincronização da conta Lectern (a tela Conta fica em account.js)
// Rede fora do ar ou limite do servidor: o app tenta de novo sozinho, então não mostra o erro cru.
const SYNC_RETRY = /failed to fetch|fetch failed|network|QUOTA|HTTP (429|5\d\d)/i;
const syncErrText = (msg) => (!msg ? '' : SYNC_RETRY.test(msg) ? t('acc.syncRetry') : t('acc.syncErr', { msg }));
window.addEventListener('online', () => api.syncRetry().catch(() => {}));
// ---------- Progress
function renderProgress() {
  const act = activity();
  const started = visibleCourses().map((c) => ({ c, p: courseProgress(c) })).filter((x) => x.p.started).sort((a, b) => b.p.lastAt - a.p.lastAt);
  let html = `<div class="stats" style="grid-template-columns:repeat(4,1fr);margin-bottom:30px">
    <div class="stat"><b>${act.lessonsDone}</b><span>${esc(t('prog.lessonsDone'))}</span></div>
    <div class="stat"><b>${Math.round(act.secs / 3600)}h</b><span>${esc(t('prog.hours'))}</span></div>
    <div class="stat"><b>${started.filter((x) => x.p.pct < 100).length}</b><span>${esc(t('prog.coursesDoing'))}</span></div>
    <div class="stat"><b>${started.filter((x) => x.p.pct === 100).length}</b><span>${esc(t('prog.coursesDone'))}</span></div></div>`;
  html += `<div class="sec-head"><h2>${esc(t('prog.byCourse'))}</h2></div>`;
  html += started.length ? `<div class="rbox lp">${started.map(({ c, p }, i) => `<div class="lp-item" data-id="${esc(c.id)}"><div class="t"><span>${esc(courseTitle(c))}</span><span class="r">${esc(tk('resume.done', c, { done: p.done, total: p.total }))} · ${p.pct}%${dismissBtn(c)}</span></div><div class="lp-bar"><i style="width:${Math.max(p.pct, 2)}%;background:${BAR_COLORS[i % 4]}"></i></div></div>`).join('')}</div>`
    : `<div class="empty">${esc(t('prog.empty'))}</div>`;
  $('#content').innerHTML = html;
  $$('#content [data-id]').forEach((el) => el.onclick = () => openCourse(el.dataset.id));
  bindDismiss($('#content'));
}

// ---------- Google Drive (folders become courses)
const ROOT_KEYS = { root: 'drive.root', shared: 'drive.shared', drives: 'drive.drives' };

async function openDrive() {
  stopPlayer();
  state.view = { type: 'drive', root: 'root', trail: [], items: null, status: null };
  renderChrome();
  await refreshDrive();
}

async function refreshDrive() {
  const v = state.view; if (!v || v.type !== 'drive') return;
  try { v.status = await api.driveStatus(); } catch (e) { toast(e.message, 5000); return; }
  state.drive = v.status; renderPromo();
  renderDrive();
  if (v.status.connected) loadDriveFolder();
}

function driveWhere() { const v = state.view; return v.trail.length ? v.trail[v.trail.length - 1].id : v.root; }

async function loadDriveFolder() {
  const v = state.view; const where = driveWhere();
  v.items = null; v.error = null; renderDriveList();
  try {
    const items = await api.driveBrowse(where);
    if (state.view !== v || driveWhere() !== where) return;
    v.items = items;
  } catch (e) { v.items = []; v.error = e.message; }
  renderDriveList();
}

function renderDrive() {
  const v = state.view; const st = v.status; if (!st) return;
  const link = (url, text) => `<a href="#" data-ext="${url}">${text}</a>`;
  let html = `<div class="mhead"><div class="av drive-av">▲</div><div><h1>Google Drive</h1><div class="sub">${esc(t('drive.sub'))}</div></div></div>`;
  if (!st.hasCredentials) {
    html += `<div class="card dset"><h2>${esc(t('drive.step1'))}</h2>
      <ol class="steps">
        <li>${t('drive.s1', { console: link('https://console.cloud.google.com/projectcreate', 'Google Cloud Console') })}</li>
        <li>${t('drive.s2', { api: link('https://console.cloud.google.com/apis/library/drive.googleapis.com', 'Google Drive API') })}</li>
        <li>${t('drive.s3', { auth: link('https://console.cloud.google.com/auth/overview', 'Google Auth Platform') })}</li>
        <li>${t('drive.s4', { clients: link('https://console.cloud.google.com/auth/clients', esc(t('drive.clients'))) })}</li>
      </ol>
      <p class="muted tiny">${t('drive.tip')}</p>
      <label>Client ID<input id="gId" placeholder="123…apps.googleusercontent.com" autocomplete="off"></label>
      <label>Client secret<input id="gSecret" type="password" placeholder="GOCSPX-…" autocomplete="off"></label>
      <div class="error" id="gErr"></div><button class="btn primary" id="gSave">${esc(t('drive.save'))}</button>
      <p class="muted tiny">${esc(t('setup.local'))}</p></div>`;
  } else if (!st.connected) {
    html += `<div class="card dset"><h2>${esc(t('drive.step2'))}</h2>
      <p class="muted">${t('drive.connectText')}</p>
      <div class="error" id="gErr"></div><div class="row"><button class="btn primary" id="gConnect">${esc(t('drive.connect'))}</button><button class="btn" id="gReset">${esc(t('drive.changeCreds'))}</button></div></div>`;
  } else {
    const folders = st.folders || [];
    html += `<div class="section"><div class="row" style="margin-bottom:14px"><h2>${esc(t('drive.added', { n: folders.length }))}</h2><span class="spacer"></span><span class="muted tiny">${esc(st.email)}</span><button class="btn small" id="gDisconnect">${esc(t('drive.disconnect'))}</button></div>`
      + (folders.length
        ? '<div class="files">' + folders.map((f) => `<div class="file"><span class="ico">📁</span><div class="ft"><b>${esc(f.name)}</b></div><button class="btn small primary" data-open="${esc(f.id)}">${esc(t('drive.openCourse'))}</button><button class="btn small" data-rm="${esc(f.id)}">${esc(t('drive.remove'))}</button></div>`).join('') + '</div>'
        : `<p class="muted">${esc(t('drive.none'))}</p>`)
      + `</div><div class="section"><h2>${esc(t('drive.choose'))}</h2><div class="tabs-line" style="margin-bottom:6px">`
      + Object.entries(ROOT_KEYS).map(([k, key]) => `<span class="t ${v.root === k ? 'on' : ''}" data-root="${k}">${esc(t(key))}</span>`).join('')
      + '</div><div class="crumbs" id="gCrumbs"></div><div id="gList"></div></div>';
  }
  $('#content').innerHTML = html;
  bindExternalLinks($('#content'));
  const err = (e) => { const el = $('#gErr'); if (el) el.textContent = e.message; };
  if ($('#gSave')) $('#gSave').onclick = async () => { try { await api.driveSaveCredentials($('#gId').value, $('#gSecret').value); refreshDrive(); } catch (e) { err(e); } };
  if ($('#gReset')) $('#gReset').onclick = () => { v.status.hasCredentials = false; renderDrive(); };
  if ($('#gConnect')) $('#gConnect').onclick = async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = t('drive.waiting');
    try { await api.driveConnect(); toast(t('drive.connected')); await refreshDrive(); } catch (x) { err(x); b.disabled = false; b.textContent = t('drive.connect'); }
  };
  if ($('#gDisconnect')) $('#gDisconnect').onclick = async () => { if (confirm(t('drive.confirmDisconnect'))) { await api.driveDisconnect(); refreshDrive(); } };
  $$('#content [data-rm]').forEach((b) => b.onclick = async () => { await api.driveRemoveFolder(b.dataset.rm); await reloadCoursesQuiet(); refreshDrive(); });
  $$('#content [data-open]').forEach((b) => b.onclick = () => openCourse('gd:' + b.dataset.open));
  $$('#content [data-root]').forEach((c) => c.onclick = () => { v.root = c.dataset.root; v.trail = []; $$('#content [data-root]').forEach((x) => x.classList.toggle('on', x === c)); loadDriveFolder(); });
}

function renderDriveList() {
  const v = state.view; const list = $('#gList'); if (!list) return;
  $('#gCrumbs').innerHTML = [`<a href="#" data-crumb="-1">${esc(t(ROOT_KEYS[v.root]))}</a>`]
    .concat(v.trail.map((x, i) => `<a href="#" data-crumb="${i}">${esc(x.name)}</a>`)).join(' <span class="muted">›</span> ');
  $$('#gCrumbs [data-crumb]').forEach((a) => a.onclick = (e) => { e.preventDefault(); v.trail = v.trail.slice(0, Number(a.dataset.crumb) + 1); loadDriveFolder(); });
  if (!v.items) { list.innerHTML = '<div class="skeleton" style="height:60px"></div>'; return; }
  if (v.error) { list.innerHTML = `<div class="empty">${esc(v.error)}</div>`; return; }
  const added = new Set((v.status.folders || []).map((f) => f.id));
  const folders = v.items.filter((x) => x.kind === 'folder');
  const vids = v.items.filter((x) => x.kind === 'video').length;
  const files = v.items.length - folders.length - vids;
  const cur = v.trail[v.trail.length - 1];
  let html = cur ? `<div class="drow here"><span class="ico">📂</span><div class="ft"><b>${esc(t('drive.thisFolder', { name: cur.name }))}</b><small class="muted">${esc(t('drive.counts', { videos: vids, files }))}</small></div>${addBtn(cur, added)}</div>` : '';
  html += folders.map((f) => `<div class="drow" data-into="${esc(f.id)}"><span class="ico">${f.shortcut ? '↗' : '📁'}</span><div class="ft"><b>${esc(f.name)}</b></div>${addBtn(f, added)}</div>`).join('');
  if (!folders.length && !cur) html += `<div class="empty">${esc(t('drive.empty'))}</div>`;
  list.innerHTML = html;
  $$('#gList [data-into]').forEach((r) => r.onclick = (e) => {
    if (e.target.closest('button')) return;
    const f = v.items.find((x) => x.id === r.dataset.into);
    v.trail.push({ id: f.id, name: f.name });
    loadDriveFolder();
  });
  $$('#gList [data-add]').forEach((b) => b.onclick = async () => {
    const f = v.trail.concat(v.items).find((x) => x.id === b.dataset.add);
    v.status.folders = await api.driveAddFolder(f.id, f.name);
    toast(t('drive.addedToast', { name: f.name }));
    await reloadCoursesQuiet();
    renderDrive(); renderDriveList();
  });
}

function addBtn(f, added) {
  return added.has(f.id) ? `<span class="muted tiny">${esc(t('drive.isAdded'))}</span>` : `<button class="btn small" data-add="${esc(f.id)}">${esc(t('drive.add'))}</button>`;
}

// ---------- Vídeos do computador: cada pasta escolhida vira um item da biblioteca
const LOCAL_KINDS = [['video', 'kind.video'], ['movie', 'kind.movie'], ['series', 'kind.series'], ['anime', 'kind.anime'], ['sports', 'kind.sports'], ['course', 'kind.course']];
async function reloadLocal() {
  try { const list = await api.localCourses(); state.courses = list.concat(state.courses.filter((c) => c.source !== 'pc')); } catch (e) { toast(e.message, 5000); }
}
function renderLocal() {
  const list = state.courses.filter((c) => c.source === 'pc');
  $('#content').innerHTML = `<div class="section"><p class="muted">${esc(t('local.help'))}</p><button class="btn primary" id="pcAdd">${esc(t('local.add'))}</button></div>`
    + (list.length ? `<div class="files">${list.map((c) => `<div class="file"><span class="ico">📁</span><div class="ft"><b>${esc(c.title)}</b><small class="muted">${esc(c.count == null ? t('card.counting') : t('local.count', { n: c.count }))} · ${esc(c.path)}</small></div><select data-pc-kind="${esc(c.id)}" aria-label="${esc(t('local.kind'))}">${LOCAL_KINDS.map(([v, k]) => `<option value="${v}" ${c.kind === v ? 'selected' : ''}>${esc(t(k))}</option>`).join('')}</select><button class="btn small primary" data-pc-open="${esc(c.id)}">${esc(t('drive.openCourse'))}</button><button class="btn small" data-pc-rm="${esc(c.id)}">${esc(t('drive.remove'))}</button></div>`).join('')}</div>` : `<div class="empty">${esc(t('local.none'))}</div>`)
    + `<p class="muted tiny" style="margin-top:16px">${esc(t('local.tip'))}</p>`;
  const again = async () => { await reloadLocal(); if (state.view && state.view.type === 'local') renderLocal(); };
  $('#pcAdd').onclick = async () => { try { if (await api.localAddFolder()) await again(); } catch (e) { toast(e.message, 5000); } };
  $$('[data-pc-kind]').forEach((el) => el.onchange = async () => { try { await api.localSetKind(el.dataset.pcKind, el.value); } catch (e) { toast(e.message, 5000); } again(); });
  $$('[data-pc-open]').forEach((b) => b.onclick = () => openCourse(b.dataset.pcOpen));
  $$('[data-pc-rm]').forEach((b) => b.onclick = async () => { if (!confirm(t('local.rmAsk'))) return; try { await api.localRemoveFolder(b.dataset.pcRm); } catch (e) { toast(e.message, 5000); } again(); });
}
// O app não reconhece alguns formatos antigos (AVI, WMV...): abre no player do sistema.
const openOutside = (l) => api.localOpen(l.courseId, String(l.id)).catch((e) => toast(localErr(e.message), 6000));
const localErr = (m) => (/LOCAL_FOLDER/.test(m) ? t('local.missing') : /LOCAL_FILE/.test(m) ? t('local.fileMissing') : m);

// Refreshes only the Drive courses (without reloading Telegram channels).
async function reloadCoursesQuiet() {
  try {
    const dc = await api.driveCourses();
    state.courses = dc.concat(state.courses.filter((c) => c.source !== 'drive'));
  } catch {}
  renderRail();
}

// ---------- course page
let video = null;
let lastSave = 0;

// Filmes, séries e vídeos abrem primeiro na página do canal; com lessonId (ou vindo de lá) vai direto ao player.
// opts: { lessons: lista já carregada, from: { view, scroll } para voltar, play: já começa tocando }
async function openCourse(id, lessonId, opts = {}) {
  const course = state.courses.find((c) => String(c.id) === String(id));
  if (!course) return;
  id = course.id;
  if (course.kind === 'comic') return openComics(course);
  if (isMedia(course) && lessonId == null) return openMedia(course);
  stopPlayer(); closeTitle();
  state.query = ''; $('#search').value = '';
  state.view = { type: 'course', course, lessons: [], modules: [], open: new Set(), current: null, filter: 'all', tab: 'overview', materials: null, from: opts.from || null };
  const view = state.view;
  api.getMaterials(id).then((m) => { view.materials = m; }, () => { view.materials = []; }).then(() => {
    if (state.view !== view) return;
    updateMaterialsTab();
    if (view.tab === 'files') renderTab();
  });
  renderChrome();
  $('#content').innerHTML = `${courseCrumb(view)}${course.source === 'drive' && course.count == null ? `<div class="scan-note" id="loadNote"><span class="spinner"></span>${esc(t('drive.reading'))}</div>` : ''}<div class="course"><div><div class="skeleton" style="aspect-ratio:16/9;height:auto"></div></div><div class="skeleton" style="height:420px"></div></div>`;
  bindCrumb(view);
  try {
    const lessons = opts.lessons || await loadLessons(course);
    if (state.view !== view) return;
    if (!state.offline || course.source === 'pc') course.count = lessons.length;
    view.lessons = sortLessons(lessons);
    view.modules = modulesOf(view.lessons);
  } catch (e) {
    $('#content').innerHTML = `${courseCrumb(view)}<div class="empty">${esc(tk('course.loadErr', course))}<br><span class="tiny">${esc(localErr(e.message))}</span></div>`;
    bindCrumb(view);
    return;
  }
  const { lessons } = view;
  if (!lessons.length) { $('#content').innerHTML = `${courseCrumb(view)}<div class="empty">${esc(state.offline ? t('off.noneHere') : tk('course.noVideos', course))}</div>`; bindCrumb(view); return; }
  const prog = state.progress[id] || {};
  const start = lessons.find((l) => String(l.id) === String(lessonId))
    || lessons.find((l) => state.last && state.last.courseId === id && String(l.id) === String(state.last.lessonId))
    || lessons.find((l) => !(prog[l.id] && prog[l.id].done))
    || lessons[0];
  renderCourse();
  playLesson(start.id, !!opts.play);
  $('#content').scrollTop = 0;
}

// Caminho no topo do player, com botão de voltar para a página de onde a pessoa veio.
function courseCrumb(v) {
  const c = v.course, media = isMedia(c);
  return `<div class="crumb"><button class="back" data-cback title="${esc(t('v.back'))}" aria-label="${esc(t('v.back'))}">${I.back}</button><a data-ctop>${esc(t(media ? 'nav.videos' : 'nav.courses'))}</a>${I.chevR}${media ? `<a data-cback>${esc(courseTitle(c))}</a>` : `<span>${esc(courseTitle(c))}</span>`}</div>`;
}
function bindCrumb(v) {
  const c = v.course, top = () => go(isMedia(c) ? 'videos' : 'courses');
  const back = () => (!isMedia(c) ? top() : v.from ? backToMedia(v.from.view, v.from.scroll) : openMedia(c));
  $$('#content [data-ctop]').forEach((el) => el.onclick = top);
  $$('#content [data-cback]').forEach((el) => el.onclick = back);
}

// Reloads lessons without interrupting the video (e.g. Drive finished refreshing in the background).
async function refreshLessonsQuiet() {
  const v = state.view;
  try {
    const lessons = await loadLessons(v.course);
    if (state.view !== v || !lessons.length) return;
    v.course.count = lessons.length; v.lessons = sortLessons(lessons); v.modules = modulesOf(v.lessons);
    renderOutline(); toast(tk('course.updated', v.course));
  } catch {}
}

function sortLessons(list) {
  const arr = list.slice();
  if (state.settings.sort === 'natural') arr.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }) || orderOf(a) - orderOf(b));
  else arr.sort((a, b) => orderOf(a) - orderOf(b));
  return arr;
}

function moduleOf(l) { const v = state.view; return v.modules.find((m) => m.lessons.includes(l)); }

function renderCourse() {
  const v = state.view; const c = v.course;
  v._ffHtml = ''; // a barra de filtros de filmes é recriada junto com a página
  $('#content').innerHTML = `
    ${courseCrumb(v)}
    <div class="course">
      <div>
        <div class="player"><video id="video" controls controlsList="nodownload" preload="metadata"></video></div>
        <div class="lesson-head"><div class="lh"><div class="mod-label" id="modLabel"></div><h2 id="lessonTitle"></h2></div></div>
        <div class="controls">
          <button class="btn small" id="btnPrev" title="${esc(tk('course.prevTitle', c))}">${I.prev} ${esc(t('course.prev'))}</button>
          <button class="btn small" id="btnNext" title="${esc(tk('course.nextTitle', c))}">${esc(tk('course.next', c))} ${I.next}</button>
          <button class="btn small primary" id="btnDone">${I.check} ${esc(tk('course.complete', c))}</button>
          <span class="sep"></span>
          <label class="check ${c.kind === 'movie' ? 'hidden' : ''}"><input type="checkbox" id="chkAuto"> ${esc(tk('course.autoNext', c))}</label>
          ${document.pictureInPictureEnabled ? `<button class="btn small" id="btnPip" title="${esc(t('course.pipTitle'))}">${I.pip} ${esc(t('course.pip'))}</button>` : ''}
          <button class="btn small" id="btnCast" title="${esc(t('cast.btnTitle'))}">${I.cast} ${esc(t('cast.btn'))}</button>
          ${keysBtn()}
          <select id="rate" title="${esc(t('course.speed'))}">${[0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => `<option value="${r}">${r}x</option>`).join('')}</select>
        </div>
        <div class="ctabs"><div class="tab ${v.tab === 'overview' ? 'active' : ''}" data-tab="overview">${esc(t('tab.overview'))}</div><div class="tab ${v.tab === 'notes' ? 'active' : ''}" data-tab="notes">${esc(t('tab.notes'))}</div><div class="tab ${v.tab === 'files' ? 'active' : ''}" data-tab="files" id="tabFiles">${esc(t('tab.files'))}</div><div class="tab ${v.tab === 'more' ? 'active' : ''}" data-tab="more">${esc(t('tab.more'))}</div></div>
        <div class="tabbody" id="tabbody"></div>
      </div>
      <div class="outline">
        <div class="ol-head">
          <div class="r"><h3>${esc(tk('ol.title', c))}</h3><span id="olCount"></span></div>
          <div class="thin"><i id="olBar"></i></div>
          <div class="filters"><span class="chip ${v.filter === 'all' ? 'on' : ''}" data-f="all">${esc(tk('ol.all', c))}</span><span class="chip ${v.filter === 'todo' ? 'on' : ''}" data-f="todo">${esc(t('ol.todo'))}</span><span class="chip ${isFilmKind(c.kind) ? 'hidden' : ''}" id="chipExpand">${esc(t('ol.expand'))}</span><span class="chip ${c.source === 'pc' ? 'hidden' : ''}" id="chipDlAll" title="${esc(t('dl.get'))}">${I.dl} ${esc(t('dl.all'))}</span></div>
          <div class="film-filters" id="filmFilters"></div>
        </div>
        <div class="ol-list" id="olList"></div>
      </div>
    </div>`;
  video = $('#video');
  bindCrumb(v);
  $('#chkAuto').checked = !!state.settings.autoNext;
  $('#chkAuto').onchange = async (e) => { state.settings = await api.setSettings({ autoNext: e.target.checked }); };
  $('#rate').value = String(state.settings.rate || 1);
  $('#rate').onchange = async (e) => { video.playbackRate = Number(e.target.value); state.settings = await api.setSettings({ rate: Number(e.target.value) }); };
  $('#btnDone').onclick = toggleDone;
  $('#btnNext').onclick = () => step(1);
  $('#btnPrev').onclick = () => step(-1);
  $('#btnCast').onclick = () => (cast ? stopCast() : openCastMenu());
  renderCast();
  // Miniatura flutuante (picture-in-picture): fica por cima das outras janelas.
  if ($('#btnPip')) $('#btnPip').onclick = async () => {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch { toast(t('course.pipErr')); }
  };
  $$('.ol-head .chip[data-f]').forEach((ch) => ch.onclick = () => { v.filter = ch.dataset.f; v.win = null; $$('.ol-head .chip[data-f]').forEach((x) => x.classList.toggle('on', x === ch)); renderOutline(); });
  $('#chipDlAll').onclick = downloadAllVisible;
  $('#filmFilters').onchange = (e) => {
    const k = e.target.dataset && e.target.dataset.ff; if (!k) return;
    v.ff = { ...(v.ff || { sort: 'new' }), [k]: e.target.value };
    if (k === 'sort' && !e.target.value) v.ff.sort = 'new';
    v.win = null;
    renderOutline();
  };
  $('#chipExpand').onclick = () => {
    const all = v.open.size >= v.modules.length;
    v.open = all ? new Set([moduleOf(curLesson()).key]) : new Set(v.modules.map((m) => m.key));
    renderOutline();
  };
  $$('.ctabs .tab').forEach((el) => el.onclick = () => { v.tab = el.dataset.tab; $$('.ctabs .tab').forEach((x) => x.classList.toggle('active', x === el)); renderTab(); });
  video.addEventListener('timeupdate', onTime);
  video.addEventListener('pause', saveNow);
  video.addEventListener('ended', onEnded);
  video.addEventListener('error', () => toast(t(c.source === 'pc' ? 'local.cantPlay' : 'lesson.cantPlay'), 8000));
  // Hovering a lesson starts downloading its beginning.
  $('#olList').addEventListener('mouseover', (e) => {
    const el = e.target.closest('.lesson'); if (el) prefetch(lessonIdOf(el.dataset.id));
  });
  updateMaterialsTab();
}

// Course content: modules as an accordion; the current lesson's module stays open.
function renderOutline() {
  const v = state.view; if (!v || v.type !== 'course') return;
  const prog = state.progress[v.course.id] || {};
  const q = state.query.trim().toLowerCase();
  const isDone = (l) => !!(prog[l.id] && prog[l.id].done);
  const doneAll = v.lessons.filter(isDone).length;
  const pct = v.lessons.length ? Math.round((doneAll / v.lessons.length) * 100) : 0;
  $('#olCount').textContent = `${doneAll}/${v.lessons.length} · ${pct}%`;
  $('#olBar').style.width = pct + '%';
  $('#olBar').parentElement.classList.toggle('ok', pct === 100);
  const cur = curLesson(); const curMod = cur && moduleOf(cur);
  const multi = v.modules.length > 1;
  let html = '';
  let lastCat = null;
  // Canais de filmes: capa, nota e sinopse do TMDB, filtros e ordenação (como no celular).
  const film = isFilmCourse(v.course);
  const tmdbOf = (l) => (film && window.TMDB ? window.TMDB.info(l, lessonInfo(l).year) : null);
  v.ff ||= { sort: 'new' };
  const ffActive = film && !!(v.ff.lang || v.ff.q || v.ff.year || v.ff.genre);
  const shown = [];
  for (const m of v.modules) {
    let ls = m.lessons;
    if (v.filter === 'todo') ls = ls.filter((l) => !isDone(l));
    if (film) ls = sortFilms(filterFilms(ls, v.ff, tmdbOf), v.ff.sort, tmdbOf);
    // Search finds lessons by title and whole modules by name.
    const modHit = q && (m.title.toLowerCase().includes(q) || m.cat.toLowerCase().includes(q));
    if (q && !modHit) ls = ls.filter((l) => nice(l.title).toLowerCase().includes(q));
    if (!ls.length && (v.filter === 'todo' || q || ffActive)) continue;
    // Canal com milhares de vídeos: desenha só um trecho em volta do atual, com botões para ver o resto.
    const full = ls;
    const [wa, wb] = (v.win && v.win[m.key]) || windowOf(ls.length, cur ? ls.indexOf(cur) : -1);
    ls = ls.slice(wa, wb);
    const done = m.lessons.filter(isDone).length;
    const open = !multi || (q && !modHit) || v.open.has(m.key);
    const mp = Math.round((done / m.lessons.length) * 100);
    if (m.cat && m.cat !== lastCat) { html += `<div class="ol-cat">${esc(nice(m.cat))}</div>`; lastCat = m.cat; }
    html += `<div class="mod ${open ? 'open' : ''} ${m === curMod ? 'current' : ''} ${done === m.lessons.length ? 'complete' : ''}">`;
    if (multi) {
      html += `<div class="mod-h" data-mod="${esc(m.key)}"><div class="mod-n">${done === m.lessons.length ? I.check : esc(m.num)}</div>
        <div class="mod-t"><b>${esc(m.title)}</b><small>${esc(tk('ol.lessonsDone', v.course, { done, n: m.lessons.length }))}${m.duration ? ' · ' + fmtTotal(m.duration) : ''}</small><div class="thin ${mp === 100 ? 'ok' : ''}"><i style="width:${mp}%"></i></div></div>${I.chevD}</div>`;
    }
    if (open) {
      let lastSub = null;
      shown.push(...full);
      const moreBtn = (dir, n) => (n > 0 ? `<button class="btn small ol-more" data-olm="${esc(m.key)}" data-dir="${dir}" data-a="${wa}" data-b="${Math.min(wb, full.length)}" data-n="${full.length}">${esc(t(dir < 0 ? 'ol.before' : 'ol.after', { n: Math.min(120, n) }))}</button>` : '');
      html += '<div class="mod-body">' + moreBtn(-1, wa) + ls.map((l) => {
        const p = prog[l.id] || {};
        const part = !p.done && p.dur ? Math.min(100, (p.pos / p.dur) * 100) : 0;
        let head = '';
        if (l.sub && l.sub !== lastSub) { head = `<div class="mod-sub">${esc(nice(l.sub))}</div>`; lastSub = l.sub; }
        const active = l.id === v.current;
        const ti = tmdbOf(l);
        const meta = film ? filmMeta(l, ti, tmdbOf) : '';
        const st = ti && ti.p ? `<div class="st poster"><img alt="" loading="lazy" src="${esc(window.TMDB.posterUrl(ti.p))}"></div>` : `<div class="st">${p.done ? I.check : l.blocked ? I.lock : active ? I.play : I.dot}</div>`;
        return head + `<div class="lesson ${active ? 'active' : ''} ${p.done ? 'done' : ''} ${l.blocked ? 'locked' : ''}" data-id="${esc(l.id)}" ${l.blocked ? `title="${esc(t('ol.blockedTitle'))}"` : ''}>
          ${st}
          <div class="lt"><b>${esc(nice(l.title))}</b>${meta ? `<small class="fmeta">${esc(meta)}</small>` : ''}${ti && ti.o ? `<small class="syn">${esc(ti.o)}</small>` : ''}<small>${l.blocked ? esc(t('ol.blocked')) : fmtDur(l.duration)}${part > 2 ? `<span class="mini"><i style="width:${part}%"></i></span>` : ''}${dlBadge(l, v.course)}</small></div>${l.blocked || v.course.source === 'pc' ? '' : dlBtn(l, v.course)}${favBtn('l:' + (l.courseId || v.course.id) + ':' + l.id)}</div>`;
      }).join('') + moreBtn(1, full.length - wb) + '</div>';
    }
    html += '</div>';
  }
  $('#olList').innerHTML = html || `<div class="empty tiny">${esc(t('ol.empty'))}</div>`;
  $$('#olList .ol-more').forEach((b) => b.onclick = () => {
    const d = b.dataset, a = Number(d.a), z = Number(d.b), top = $('#olList').scrollTop;
    v.win = { ...(v.win || {}), [d.olm]: Number(d.dir) < 0 ? [Math.max(0, a - 120), z] : [a, Math.min(Number(d.n), z + 120)] };
    renderOutline(); $('#olList').scrollTop = top;
  });
  $$('#olList .mod-h').forEach((h) => h.onclick = () => {
    const k = h.dataset.mod;
    v.open.has(k) ? v.open.delete(k) : v.open.add(k);
    renderOutline();
  });
  $$('#olList .lesson').forEach((el) => el.onclick = () => playLesson(lessonIdOf(el.dataset.id), true));
  v._visible = shown;
  if (film) {
    renderFilmFilters(tmdbOf);
    if (window.TMDB) window.TMDB.enrich(shown.slice(0, 60), (l) => lessonInfo(l).year, () => { clearTimeout(v._tmT); v._tmT = setTimeout(() => { if (state.view === v) { renderOutline(); if (v.tab === 'overview') renderTab(); } }, 400); });
  }
}

const filmMeta = (l, ti, tmdbOf) => [ti && ti.r ? '★ ' + ti.r : '', (ti && ti.y) || l.year || lessonInfo(l).year || '', genresOf(l, tmdbOf).slice(0, 2).join(', ')].filter(Boolean).join(' · ');

function renderFilmFilters(tmdbOf) {
  const el = $('#filmFilters'); const v = state.view; if (!el || !v) return;
  const f = v.ff || { sort: 'new' };
  const has = !!(window.TMDB && window.TMDB.has);
  const sel = (k, label, opts, cur) => `<select data-ff="${k}" aria-label="${esc(label)}"><option value="">${esc(label)}</option>${opts.map(([val, name]) => `<option value="${esc(val)}" ${String(cur) === String(val) ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select>`;
  const sorts = [['new', 'film.new'], ['old', 'film.old'], ['az', 'film.az'], ['year', 'film.year'], ...(has ? [['rate', 'film.rate']] : []), ['dur', 'film.dur'], ['size', 'film.size']];
  const genres = allGenres(v.lessons, tmdbOf);
  const years = yearsOf(v.lessons);
  const html = `<select data-ff="sort" aria-label="${esc(t('film.sort'))}">${sorts.map(([val, k]) => `<option value="${val}" ${f.sort === val ? 'selected' : ''}>${esc(t(k))}</option>`).join('')}</select>`
    + sel('lang', t('film.lang'), [['dub', t('film.dub')], ['leg', t('film.leg')]], f.lang)
    + sel('q', t('film.quality'), [['4k', '4K'], ['1080', '1080p'], ['720', '720p'], ['sd', 'SD']], f.q)
    + (genres.length ? sel('genre', t('film.genre'), genres.map((g) => [g, g]), f.genre) : '')
    + (years.length ? sel('year', t('film.anyYear'), years.map((y) => [String(y), String(y)]), f.year) : '')
    + (has ? '' : `<p class="muted tiny film-note">${esc(t('film.noTmdb'))}</p>`)
    + (v._visible && !v._visible.length ? `<p class="muted tiny film-note">${esc(t('film.none'))}</p>` : '');
  if (html !== v._ffHtml) { v._ffHtml = html; el.innerHTML = html; }
}

const prefetched = new Set();
function prefetch(id) {
  const v = state.view; if (!v || v.type !== 'course' || id === v.current) return;
  const key = v.course.id + ':' + id; if (prefetched.has(key)) return;
  prefetched.add(key);
  api.prefetch(v.course.id, id).catch(() => {});
}

function updateMaterialsTab() {
  const el = $('#tabFiles'); const v = state.view; if (!el || !v) return;
  el.textContent = v.materials && v.materials.length ? t('tab.filesN', { n: v.materials.length }) : t('tab.files');
}

function fileIcon(name) {
  const n = String(name).toLowerCase();
  if (/[._](zip|rar|7z|tar|gz)(\.\d+)?$|\.(r\d\d|part\d+\.rar)$/.test(n)) return '🗜'; // includes split parts: .zip.001
  const ext = n.split('.').pop() || '';
  if (ext === 'pdf') return '📕';
  if (/^(png|jpe?g|gif|webp|svg)$/.test(ext)) return '🖼';
  if (/^(mp3|m4a|wav|ogg)$/.test(ext)) return '🎧';
  if (/^(xlsx?|csv)$/.test(ext)) return '📊';
  if (/^(docx?|txt|md)$/.test(ext)) return '📄';
  return '📎';
}

function orderOf(l) { return l.order != null ? l.order : l.id; }
function lessonIdOf(s) { const l = state.view && state.view.lessons && state.view.lessons.find((x) => String(x.id) === s); return l ? l.id : s; }
function curLesson() { const v = state.view; return v.lessons.find((l) => l.id === v.current); }

function updateDoneBtn(done) {
  const b = $('#btnDone'); if (!b) return;
  b.innerHTML = `${I.check} ${esc(tk(done ? 'course.completed' : 'course.complete', state.view && state.view.course))}`;
  b.classList.toggle('primary', !done); b.classList.toggle('done', !!done);
}

// keepVideo: redraw texts only (e.g. after changing the language) without reloading the video.
function playLesson(id, autoplay, keepVideo) {
  const v = state.view; if (!keepVideo) saveNow();
  v.current = id;
  v.win = null;
  const l = curLesson(); if (!l) return;
  const m = moduleOf(l);
  if (m) v.open.add(m.key);
  const p = (state.progress[v.course.id] || {})[id] || {};
  $('#lessonTitle').textContent = nice(l.title);
  const idx = v.lessons.indexOf(l);
  $('#modLabel').textContent = v.modules.length > 1 && m ? (isMedia(v.course) ? sectionLabel(m.section) || m.title : t('lesson.moduleLabel', { num: m.num, title: m.title })) : isFilmKind(v.course.kind) ? courseTitle(v.course) : tk('lesson.nOfM', v.course, { i: idx + 1, n: v.lessons.length });
  updateDoneBtn(p.done);
  if (!keepVideo) {
    if (l.blocked) toast(t('lesson.blockedToast'), 7000);
    video.src = `${state.base}/v/${enc(l.courseId)}/${enc(l.id)}`;
    video.playbackRate = Number(state.settings.rate || 1);
    const resumeAt = p.pos && !p.done && p.dur && p.pos < p.dur - 8 ? p.pos : 0;
    video.onloadedmetadata = () => { if (resumeAt > 3) video.currentTime = resumeAt; video.playbackRate = Number(state.settings.rate || 1); };
    if (cast) startCast({ id: cast.id, name: cast.name }, resumeAt); // transmitindo: a aula nova vai para a TV
    else if (autoplay) video.play().catch(() => {});
    if (v.lessons[idx + 1]) setTimeout(() => prefetch(v.lessons[idx + 1].id), 4000); // warm up the next lesson
  }
  renderTab(); renderOutline();
  const el = $(`#olList .lesson[data-id="${CSS.escape(String(id))}"]`); if (el) el.scrollIntoView({ block: 'nearest' });
}

async function renderTab() {
  const v = state.view; const l = curLesson(); if (!l) return;
  const body = $('#tabbody');
  if (v.tab === 'overview') {
    const m = moduleOf(l);
    const film = isFilmCourse(v.course);
    const tmdbOf = (x) => (film && window.TMDB ? window.TMDB.info(x, lessonInfo(x).year) : null);
    const ti = tmdbOf(l);
    const filmHead = ti ? `<div class="film-ov">${ti.p ? `<img alt="" src="${esc(window.TMDB.posterUrl(ti.p, 'w185'))}">` : ''}<div><div class="fmeta">${esc(filmMeta(l, ti, tmdbOf))}</div>${ti.o ? `<p>${esc(ti.o)}</p>` : ''}</div></div>` : '';
    body.innerHTML = `${filmHead}<div class="desc">${esc(l.caption || t('over.noDesc'))}</div>
      <div class="meta-line">${m && v.modules.length > 1 ? `<span>${esc(isMedia(v.course) ? sectionLabel(m.section) || m.title : t('over.module', { num: m.num, title: m.title }))}</span>` : ''}${l.duration ? `<span>${esc(t('over.duration', { d: fmtDur(l.duration) }))}</span>` : ''}${l.date ? `<span>${esc(t('over.published', { date: new Date(l.date * 1000).toLocaleDateString(LANG) }))}</span>` : ''}${l.size ? `<span>${fmtSize(l.size)}</span>` : ''}</div>`;
  } else if (v.tab === 'notes') {
    const note = await api.getNote(l.courseId, String(l.id));
    if (v.current !== l.id) return;
    body.innerHTML = `<textarea id="note" placeholder="${esc(tk('notes.ph', v.course))}"></textarea><p class="muted tiny">${esc(t('notes.saved'))}</p>`;
    const ta = $('#note'); ta.value = note; let tm;
    ta.oninput = () => { clearTimeout(tm); tm = setTimeout(() => api.setNote(l.courseId, String(l.id), ta.value), 400); };
  } else if (v.tab === 'files') {
    if (!v.materials) { body.innerHTML = `<p class="muted tiny">${esc(t('files.loading'))}</p>`; return; }
    if (!v.materials.length) { body.innerHTML = `<p class="muted">${esc(t('files.none'))}</p>`; return; }
    body.innerHTML = `<div class="files">${v.materials.map((f) => `
      <div class="file"><span class="ico">${fileIcon(f.fileName)}</span>
        <div class="ft"><b>${esc(f.fileName)}</b><small class="muted">${fmtSize(f.size)}${f.caption ? ' · ' + esc(f.caption.split('\n')[0].slice(0, 90)) : ''}</small></div>
        <button class="btn small" data-dl="${esc(f.id)}">${esc(t('files.download'))}</button></div>`).join('')}</div>
      ${v.materials.some((f) => /\.\d{3}$/.test(f.fileName)) ? `<p class="muted tiny">${esc(t('files.parts'))}</p>` : ''}`;
    $$('[data-dl]', body).forEach((b) => b.onclick = async () => {
      const f = v.materials.find((x) => String(x.id) === b.dataset.dl);
      b.disabled = true;
      try { const p = await api.download(f.courseId, f.id, f.fileName); if (p) toast(t('toast.savedTo', { path: p }), 5000); } catch (e) { toast(e.message, 5000); }
      b.disabled = false;
    });
  } else {
    body.innerHTML = `<div class="row" style="flex-wrap:wrap">${v.course.source === 'pc' ? `<button class="btn" id="btnOutside">${esc(t('local.outside'))}</button>` : `${l.blocked ? '' : dlBtn(l, v.course, true)}<button class="btn" id="btnDl">${esc(t('more.downloadVideo'))}</button>`}<button class="btn" id="btnRefresh" ${state.offline && v.course.source !== 'pc' ? 'disabled' : ''}>${esc(tk('more.refresh', v.course))}</button>
      <label class="check" style="margin-left:8px">${esc(tk('more.order', v.course))} <select id="selSort"><option value="chrono">${esc(t('more.orderIndex'))}</option><option value="natural">${esc(t('more.orderTitle'))}</option></select></label></div>
      <button class="btn" data-keys style="margin-top:14px">${KEYS_SVG} ${esc(t('rd.keys'))}</button>`;
    $('#selSort').value = state.settings.sort === 'natural' ? 'natural' : 'chrono';
    $('#selSort').onchange = async (e) => {
      state.settings = await api.setSettings({ sort: e.target.value });
      v.lessons = sortLessons(v.lessons); v.modules = modulesOf(v.lessons); renderOutline();
    };
    if ($('#btnOutside')) $('#btnOutside').onclick = () => openOutside(l);
    if ($('#btnDl')) $('#btnDl').onclick = async () => { try { const f = await api.download(l.courseId, l.id, l.fileName || `${nice(l.title)}.mp4`); if (f) toast(t('toast.savedTo', { path: f }), 5000); } catch (e) { toast(e.message, 5000); } };
    $('#btnRefresh').onclick = async () => {
      toast(t('toast.updating'));
      try {
        const lessons = await api.getLessons(v.course.id, true);
        v.course.count = lessons.length; v.lessons = sortLessons(lessons); v.modules = modulesOf(v.lessons);
        renderOutline(); toast(tk('toast.nLessons', v.course, { n: lessons.length }));
      } catch (e) { toast(e.message, 5000); }
    };
  }
}

// ---------- transmitir para a TV (DLNA)
// Enquanto transmite, o vídeo local fica pausado e a TV busca o arquivo direto do app, na rede local.
let cast = null; // { id, name, state, pos, dur, lessonId, timer, fails, played, lastSave }
const fmtClock = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(x).padStart(2, '0'); };

function closeCastMenu() { const m = $('#castMenu'); if (m) { m.remove(); tvListClose(); } document.removeEventListener('mousedown', closeCastMenuOutside, true); }
function closeCastMenuOutside(e) { if (!e.target.closest('#castMenu') && !e.target.closest('#btnCast')) closeCastMenu(); }

async function openCastMenu() {
  if ($('#castMenu')) return closeCastMenu();
  const menu = document.createElement('div');
  menu.id = 'castMenu'; menu.className = 'cast-menu';
  // Primeiro as TVs com o Lectern aberto na mesma conta (tv.js); depois as da rede, por DLNA.
  menu.innerHTML = `<div class="menu-title">${esc(t('tv.with'))}</div><div id="castTvs"></div><div class="menu-title">${esc(t('tv.dlna'))}</div><div id="castDlna"></div>`;
  const bar = $('#btnCast').parentElement, r = bar.getBoundingClientRect(), above = r.top - $('#content').getBoundingClientRect().top, below = innerHeight - r.bottom;
  if (below < 380 && above > below) menu.classList.add('up');
  menu.style.maxHeight = Math.max(180, Math.min(460, Math.max(above, below) - 18)) + 'px';
  bar.appendChild(menu);
  document.addEventListener('mousedown', closeCastMenuOutside, true);
  const course = state.view.course, box = $('#castDlna', menu);
  tvList($('#castTvs', menu), course, (tv) => { const l = curLesson(); closeCastMenu(); if (l) playOnTv(tv, course, l); });
  const search = async () => {
    box.innerHTML = `<div class="cast-msg"><span class="spinner"></span>${esc(t('cast.searching'))}</div>`;
    let list = [];
    try { list = await api.castDiscover(); } catch {}
    if (!menu.isConnected) return;
    box.innerHTML = list.length
      ? `${list.map((d) => `<button class="menu-item" data-cast="${esc(d.id)}">${esc(d.name)}${d.model ? `<div class="muted tiny">${esc(d.model)}</div>` : ''}</button>`).join('')}`
      : `<div class="cast-msg">${esc(t('cast.none'))}</div><button class="menu-item" id="castRetry">${esc(t('cast.retry'))}</button>`;
    if ($('#castRetry')) $('#castRetry').onclick = search;
    $$('[data-cast]', menu).forEach((b) => b.onclick = () => { const d = list.find((x) => x.id === b.dataset.cast); closeCastMenu(); startCast(d); });
  };
  search();
}

// Começa (ou troca de aula) na TV, a partir de onde o vídeo local estava.
async function startCast(dev, startAt) {
  const v = state.view; const l = curLesson(); if (!l || !video) return;
  const p = (state.progress[v.course.id] || {})[l.id] || {};
  const start = startAt != null ? startAt : (video.currentTime || (p.pos && !p.done ? p.pos : 0));
  try { video.pause(); } catch {}
  if (cast) clearInterval(cast.timer);
  cast = { id: dev.id, name: dev.name, state: 'loading', pos: start, dur: video.duration || p.dur || l.duration || 0, lessonId: l.id, fails: 0, stops: 0, since: Date.now(), played: false, lastSave: 0, timer: null, volume: cast && cast.id === dev.id ? cast.volume : null, volAt: 0 };
  renderCast();
  try {
    await api.castPlay(dev.id, l.courseId, String(l.id), nice(l.title), start);
  } catch (e) {
    if (cast && cast.lessonId === l.id) {
      // A TV toca o arquivo como ele é (sem conversão): recusou o formato, ou não alcançou este computador.
      toast(/CAST_FORMAT/.test(e.message) ? t('cast.refused') : /CAST_FETCH/.test(e.message) ? t('cast.blocked') : t('cast.failed', { msg: e.message }), 9000);
      stopCast();
    }
    return;
  }
  if (!cast || cast.lessonId !== l.id) return;
  cast.timer = setInterval(pollCast, 2000);
}

async function pollCast() {
  const c = cast; if (!c) return;
  let s;
  try { s = await api.castStatus(c.id); } catch {
    if (cast === c && ++c.fails >= 4) { toast(t('cast.lost', { name: c.name }), 6000); stopCast(); }
    return;
  }
  if (cast !== c) return;
  c.fails = 0;
  // A TV parou sozinha depois de tocar até perto do fim: a aula acabou.
  if (s.state === 'stopped' && c.played && c.dur && c.pos >= c.dur - 8) {
    setDone(true);
    const v = state.view; const i = v.lessons.findIndex((l) => l.id === v.current);
    if (state.settings.autoNext && v.course.kind !== 'movie' && v.lessons[i + 1]) step(1, true); else stopCast();
    return;
  }
  // Parada no meio (controle remoto da TV, ou outro app assumiu a tela): encerra a transmissão.
  // Duas leituras seguidas, porque algumas TVs passam por "parado" ao avançar/voltar.
  if (s.state === 'stopped' && c.played) { if (++c.stops >= 2) stopCast(); return; }
  c.stops = 0;
  // A TV recebeu o endereço mas não começou a tocar: formato que ela não suporta.
  // Se ela nem chegou a buscar o arquivo, o mais provável é o firewall deste computador.
  if (!c.played && s.state === 'stopped' && Date.now() - c.since > 30000) { toast(t(s.fetched ? 'cast.unsupported' : 'cast.blocked'), 10000); stopCast(); return; }
  if (Date.now() - c.volAt > 3000) c.volume = s.volume; // logo após mexer no volume, vale o que o usuário pediu
  c.state = s.state;
  if (s.state === 'playing') c.played = true;
  if (s.state !== 'stopped') { if (s.dur) c.dur = s.dur; if (s.pos || c.played) c.pos = s.pos; }
  if (c.played && Date.now() - c.lastSave > 5000) saveNow();
  const p = (state.progress[state.view.course.id] || {})[c.lessonId] || {};
  if (!p.done && c.dur && c.pos / c.dur > 0.92) setDone(true);
  renderCast();
}

function stopCast() {
  const c = cast; if (!c) return;
  clearInterval(c.timer);
  if (c.played) saveNow();
  cast = null;
  api.castStop(c.id).catch(() => {}); // também fecha o acesso ao vídeo pela rede
  if (video && c.played && c.pos > 0 && state.view && state.view.current === c.lessonId) { try { video.currentTime = c.pos; } catch {} }
  renderCast();
}

// Larga o controle sem mandar a TV parar (outro controle assumiu).
function dropCast() {
  const c = cast; if (!c) return;
  clearInterval(c.timer);
  if (c.played) saveNow();
  cast = null; renderCast();
}

function castSeek(sec) {
  const c = cast; if (!c || !c.dur) return;
  c.pos = Math.max(0, Math.min(c.dur - 2, sec));
  api.castControl(c.id, 'seek', c.pos).catch(() => {});
  renderCast();
}
function castVolume(v) {
  const c = cast; if (!c || c.volume == null) return;
  c.volume = Math.max(0, Math.min(100, Math.round(v))); c.volAt = Date.now();
  api.castControl(c.id, 'volume', c.volume).catch(() => {});
  renderCast();
}
function castToggle() {
  const c = cast; if (!c) return;
  const pause = c.state === 'playing';
  c.state = pause ? 'paused' : 'playing';
  api.castControl(c.id, pause ? 'pause' : 'resume').catch(() => {});
  renderCast();
}

// Painel por cima do player com os controles da TV.
function renderCast() {
  const box = $('.player'); const btn = $('#btnCast');
  if (btn) btn.classList.toggle('primary', !!cast);
  let ov = $('#castOv');
  if (!cast || !box) { if (ov) ov.remove(); return; }
  if (!ov) {
    ov = document.createElement('div'); ov.id = 'castOv'; ov.className = 'cast-ov';
    ov.innerHTML = `<div class="cast-ico">${I.cast}</div><div class="cast-name"></div><div class="cast-state muted"></div>
      <input type="range" class="cast-seek" min="0" max="1000" value="0">
      <div class="cast-time muted tiny"></div>
      <div class="cast-btns"><button class="btn small" data-c="back">−10s</button><button class="btn small primary" data-c="toggle"></button><button class="btn small" data-c="fwd">+10s</button><button class="btn small" data-c="stop">${esc(t('cast.stop'))}</button></div>
      <label class="cast-vol muted tiny" hidden><span>${esc(t('cast.volume'))}</span><input type="range" min="0" max="100" value="0"><b></b></label>`;
    box.appendChild(ov);
    const sk = $('.cast-seek', ov);
    sk.onpointerdown = () => { sk.dragging = true; };
    sk.onchange = () => { sk.dragging = false; if (cast && cast.dur) castSeek((sk.value / 1000) * cast.dur); };
    const vol = $('.cast-vol input', ov);
    vol.onpointerdown = () => { vol.dragging = true; };
    vol.oninput = () => { $('.cast-vol b', ov).textContent = vol.value; };
    vol.onchange = () => { vol.dragging = false; castVolume(Number(vol.value)); };
    $$('[data-c]', ov).forEach((b) => b.onclick = () => {
      const a = b.dataset.c;
      if (a === 'stop') stopCast(); else if (a === 'toggle') castToggle(); else if (cast) castSeek(cast.pos + (a === 'fwd' ? 10 : -10));
    });
  }
  $('.cast-name', ov).textContent = t('cast.to', { name: cast.name });
  $('.cast-state', ov).textContent = cast.state === 'loading' || !cast.played ? t('cast.loading') : '';
  $('[data-c="toggle"]', ov).textContent = cast.state === 'playing' ? t('cast.pause') : t('cast.play');
  $('.cast-time', ov).textContent = `${fmtClock(cast.pos)} / ${cast.dur ? fmtClock(cast.dur) : '--:--'}`;
  const sk = $('.cast-seek', ov);
  if (!sk.dragging) sk.value = cast.dur ? Math.round((cast.pos / cast.dur) * 1000) : 0;
  const vl = $('.cast-vol', ov), vol = $('input', vl);
  vl.hidden = cast.volume == null; // aparelho sem controle de volume: some
  if (cast.volume != null && !vol.dragging) { vol.value = cast.volume; $('b', vl).textContent = cast.volume; }
}

// ---------- progress
function onTime() {
  const v = state.view; if (!v || v.type !== 'course' || !video) return;
  const l = curLesson(); if (!l || !video.duration) return;
  if (Date.now() - lastSave > 5000) saveNow();
  const p = (state.progress[v.course.id] || {})[l.id] || {};
  if (!p.done && video.currentTime / video.duration > 0.92) setDone(true);
}

function saveNow() {
  const v = state.view; if (!v || v.type !== 'course' || !video || !v.current) return;
  // Transmitindo: quem sabe a posição é a TV (o vídeo local está parado).
  if (cast) { if (cast.lessonId !== v.current || !cast.played || !cast.dur) return; cast.lastSave = Date.now(); }
  else if (!video.duration) return;
  lastSave = Date.now();
  const id = v.current, cid = v.course.id;
  const patch = cast ? { pos: Math.floor(cast.pos), dur: Math.floor(cast.dur) } : { pos: Math.floor(video.currentTime), dur: Math.floor(video.duration) };
  const c = (state.progress[cid] ||= {});
  c[id] = { ...(c[id] || {}), ...patch, updated: Date.now() };
  state.last = { courseId: cid, lessonId: id };
  api.setProgress(cid, String(id), patch).catch(() => {});
}

function setDone(done) {
  const v = state.view; const l = curLesson(); if (!l) return;
  const c = (state.progress[v.course.id] ||= {});
  c[l.id] = { ...(c[l.id] || {}), done, updated: Date.now() };
  api.setProgress(v.course.id, String(l.id), { done }).catch(() => {});
  updateDoneBtn(done);
  renderOutline();
}
function toggleDone() {
  const v = state.view; const p = (state.progress[v.course.id] || {})[v.current] || {};
  setDone(!p.done);
}
function onEnded() {
  setDone(true);
  if (state.settings.autoNext && state.view.course.kind !== 'movie') step(1, true); // o "próximo" de um filme é outro filme, ou outra versão dele
}
function step(dir, autoplay = true) {
  const v = state.view; const i = v.lessons.findIndex((l) => l.id === v.current);
  const n = v.lessons[i + dir];
  if (n) playLesson(n.id, autoplay); else if (dir > 0) toast(tk('toast.end', v.course));
}


// ---------- baixar para assistir offline
// Quem baixa é o processo principal (pedaço a pedaço, retoma de onde parou); aqui ficam o botão, o aviso "Baixado" e a tela de armazenamento.
const DL_ICON = {
  dl: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  ok: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.8"/></svg>',
  wait: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  err: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><circle cx="12" cy="16.5" r=".6" fill="currentColor"/></svg>',
};
const dlKeyOf = (cid, id) => cid + ':' + id;
const dlOf = (cid, id) => state.dl[dlKeyOf(cid, id)] || null;
const dlPct = (e) => (e && e.size ? Math.min(99, Math.floor(((e.got || 0) / e.size) * 100)) : 0);
function dlErrText(code) {
  return ({ DL_SPACE: t('dl.space'), DL_PERM: t('dl.perm'), DL_DISK: t('dl.disk'), DL_INCOMPLETE: t('dl.incomplete') })[code] || code || t('dl.err');
}
function dlState(e) {
  if (!e) return { cls: '', icon: DL_ICON.dl, label: t('dl.get') };
  if (e.st === 'done') return { cls: 'done', icon: DL_ICON.ok, label: t('dl.done') };
  if (e.st === 'run') {
    const pct = dlPct(e), c = 2 * Math.PI * 9;
    return { cls: 'run', icon: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke-opacity=".25"/><circle cx="12" cy="12" r="9" fill="none" stroke-dasharray="${(c * pct / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 12 12)"/></svg>`, label: t('dl.running', { pct }) };
  }
  if (e.st === 'err') return { cls: 'err', icon: DL_ICON.err, label: dlErrText(e.err) };
  return { cls: 'queued', icon: DL_ICON.wait, label: t(e.st === 'paused' ? 'dl.paused' : 'dl.queued') };
}
function dlBtn(l, course, withLabel) {
  const cid = String(l.courseId || course.id);
  const s = dlState(dlOf(cid, l.id));
  return `<button type="button" class="dl-btn ${withLabel ? 'btn ' : ''}${s.cls}" data-dl-cid="${esc(cid)}" data-dl-id="${esc(l.id)}" data-dl-lbl="${withLabel ? 1 : 0}" title="${esc(s.label)}" aria-label="${esc(s.label)}">${s.icon}${withLabel ? `<span>${esc(s.label)}</span>` : ''}</button>`;
}
function dlBadge(l, course) {
  const e = dlOf(String(l.courseId || course.id), l.id);
  return e && e.st === 'done' ? `<span class="dl-badge">${esc(t('dl.done'))}</span>` : '';
}
function dlItem(l, course) {
  return { cid: String(l.courseId || course.id), id: l.id, kind: 'video', title: nice(l.title), course: courseTitle(course), size: l.size || 0 };
}
async function loadDownloads() {
  try {
    const list = await api.dlList(!!state.offline);
    state.dl = Object.fromEntries(list.map((e) => [e.key, e]));
  } catch { /* sem downloads */ }
  const v = state.view;
  if (v && v.type === 'course') renderOutline(); else if (v && v.type === 'downloads') renderDownloads();
}
async function dlRequest(items) {
  items = items.filter((it) => { const e = dlOf(it.cid, it.id); return !e || e.st === 'err' || e.st === 'paused'; });
  if (!items.length) return false;
  try {
    const list = await api.dlAdd(items);
    state.dl = Object.fromEntries(list.map((e) => [e.key, e]));
    toast(t('dl.queuedToast'));
    paintDl();
    return true;
  } catch (e) { toast(e.message, 6000); return false; }
}
async function dlRemove(key) {
  try { const list = await api.dlRemove(key); state.dl = Object.fromEntries(list.map((e) => [e.key, e])); } catch (e) { toast(e.message, 5000); }
  paintDl(true);
}
// Atualiza só os botões e avisos na tela (o download anda várias vezes por segundo).
function paintDl(full) {
  const v = state.view;
  $$('[data-dl-cid]').forEach((el) => {
    const s = dlState(dlOf(el.dataset.dlCid, el.dataset.dlId));
    const lbl = el.dataset.dlLbl === '1';
    el.className = 'dl-btn ' + (lbl ? 'btn ' : '') + s.cls;
    el.title = s.label; el.setAttribute('aria-label', s.label);
    el.innerHTML = s.icon + (lbl ? `<span>${esc(s.label)}</span>` : '');
  });
  if (v && v.type === 'course') {
    $$('#olList .lesson').forEach((row) => {
      const e = dlOf(String(v.course.id), lessonIdOf(row.dataset.id));
      const small = $('.lt small:last-child', row); if (!small) return;
      const b = $('.dl-badge', small), done = e && e.st === 'done';
      if (done && !b) small.insertAdjacentHTML('beforeend', `<span class="dl-badge">${esc(t('dl.done'))}</span>`);
      else if (!done && b) b.remove();
    });
  }
  if (v && v.type === 'downloads' && full) renderDownloads();
}
function onDlUpdate(ev) {
  const prev = state.dl[ev.key];
  if (ev.entry) state.dl[ev.key] = { key: ev.key, ...ev.entry }; else delete state.dl[ev.key];
  const v = state.view;
  const changed = !prev || !ev.entry || prev.st !== ev.entry.st || prev.err !== ev.entry.err;
  if (ev.entry && ev.entry.st === 'err') toast(`${ev.entry.title}: ${dlErrText(ev.entry.err)}`, 8000);
  if (v && v.type === 'downloads' && !changed) { // só andou: atualiza a barra da linha, sem refazer a tela
    const row = $(`[data-dlrow="${CSS.escape(ev.key)}"]`);
    if (row) { const pct = dlPct(ev.entry); $('.thin i', row).style.width = pct + '%'; $('.dl-st', row).textContent = t('dl.running', { pct }); return; }
  }
  paintDl(true);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-dl-cid]');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const v = state.view; if (!v || !v.course || !v.lessons) return;
  const cid = b.dataset.dlCid, id = b.dataset.dlId;
  const l = v.lessons.find((x) => String(x.id) === id && String(x.courseId || v.course.id) === cid) || v.lessons.find((x) => String(x.id) === id);
  const en = dlOf(cid, l ? l.id : id);
  const title = l ? nice(l.title) : (en && en.title) || '';
  if (!en || en.st === 'err' || en.st === 'paused') { if (l) dlRequest([dlItem(l, v.course)]); }
  else if (en.st === 'done') { if (confirm(t('dl.confirmDelete', { title }))) dlRemove(en.key); }
  else if (confirm(t('dl.confirmCancel', { title }))) dlRemove(en.key);
}, true);

// "Baixar todos": a lista que está na tela (já filtrada), pulando o que já foi baixado ou está na fila.
async function downloadAllVisible() {
  const v = state.view; if (!v || !v.course || !v.lessons) return;
  const items = (v._visible || []).filter((l) => !l.blocked).map((l) => dlItem(l, v.course)).filter((it) => { const e = dlOf(it.cid, it.id); return !e || e.st === 'err' || e.st === 'paused'; });
  if (!items.length) return toast(t('dl.allHave'), 5000);
  const size = items.reduce((n, it) => n + (it.size || 0), 0);
  if (!confirm(t('dl.allAsk', { n: items.length, size: size ? fmtSize(size) : '?' }))) return;
  dlRequest(items);
}

// Tela "Downloads e armazenamento": o que está salvo, espaço usado e livre, apagar um ou todos.
async function renderDownloads() {
  const v = state.view; if (!v || v.type !== 'downloads') return;
  try { v.space = await api.dlSpace(); } catch { v.space = v.space || {}; }
  if (state.view !== v) return;
  const sp = v.space || {};
  const all = Object.values(state.dl).sort((a, b) => ((a.st === 'done') - (b.st === 'done')) || ((b.at || 0) - (a.at || 0)));
  const pend = all.filter((e) => e.st !== 'done'), done = all.filter((e) => e.st === 'done');
  const row = (e) => {
    const pct = e.st === 'done' ? 100 : dlPct(e);
    const stTxt = e.st === 'done' ? fmtSize(e.size) : e.st === 'run' ? t('dl.running', { pct }) : e.st === 'err' ? dlErrText(e.err) : t(e.st === 'paused' ? 'dl.paused' : 'dl.queued');
    const acts = e.st === 'done'
      ? `<button class="btn small primary" data-dla="play" data-k="${esc(e.key)}">${esc(t('dl.play'))}</button><button class="btn small" data-dla="del" data-k="${esc(e.key)}">${esc(t('dl.delete'))}</button>`
      : e.st === 'err' || e.st === 'paused'
        ? `<button class="btn small primary" data-dla="retry" data-k="${esc(e.key)}">${esc(t('dl.retry'))}</button><button class="btn small" data-dla="del" data-k="${esc(e.key)}">${esc(t('dl.cancel'))}</button>`
        : `<button class="btn small" data-dla="del" data-k="${esc(e.key)}">${esc(t('dl.cancel'))}</button>`;
    return `<div class="dl-row" data-dlrow="${esc(e.key)}"><span class="ico">${e.kind === 'audio' ? '🎧' : '🎬'}</span><div class="ft"><b>${esc(e.title)}</b><small class="muted">${esc(e.course)} · <span class="dl-st${e.st === 'err' ? ' error' : ''}">${esc(stTxt)}</span></small>${e.st === 'done' ? '' : `<div class="thin"><i style="width:${pct}%"></i></div>`}</div>${acts}</div>`;
  };
  $('#content').innerHTML = `<div class="dl-wrap">
    <div class="card dl-head"><div><b>${esc(t('dl.used', { used: fmtSize(sp.used || 0) || '0 KB' }))}</b>${sp.free != null ? `<div class="muted">${esc(t('dl.free', { free: fmtSize(sp.free) }))}</div>` : ''}<div class="muted tiny">${esc(t('dl.folder', { dir: sp.dir || '' }))}</div></div>
      <div class="row"><button class="btn small" id="dlOpen">${esc(t('dl.openFolder'))}</button>${all.length ? `<button class="btn small" id="dlAll" style="color:#e5484d">${esc(t('dl.deleteAll'))}</button>` : ''}</div></div>
    <div id="dlCache"></div>
    ${pend.length ? `<div class="sec-head"><h2>${esc(t('dl.pending'))}</h2></div><div class="files">${pend.map(row).join('')}</div>` : ''}
    ${done.length ? `<div class="sec-head"><h2>${esc(t('dl.saved'))}</h2></div><div class="files">${done.map(row).join('')}</div>` : ''}
    ${all.length ? '' : `<div class="empty">${esc(t('dl.empty'))}</div>`}</div>`;
  // O resto do que o app guarda. Baixando, a tela é refeita várias vezes: o bloco pronto é reaproveitado.
  if (v.cache) $('#dlCache').replaceWith(v.cache); else { v.cache = $('#dlCache'); paintCache(v.cache); }
  $('#dlOpen').onclick = () => api.dlOpenFolder().catch((e) => toast(e.message, 5000));
  if ($('#dlAll')) $('#dlAll').onclick = async () => { if (!confirm(t('dl.confirmAll'))) return; try { const list = await api.dlRemoveAll(); state.dl = Object.fromEntries(list.map((e) => [e.key, e])); } catch (e) { toast(e.message, 5000); } renderDownloads(); };
  $$('#content [data-dla]').forEach((b) => b.onclick = async () => {
    const e = state.dl[b.dataset.k]; if (!e) return;
    const a = b.dataset.dla;
    if (a === 'del') {
      if (e.st === 'done' ? confirm(t('dl.confirmDelete', { title: e.title })) : confirm(t('dl.confirmCancel', { title: e.title }))) await dlRemove(e.key);
    } else if (a === 'retry') { try { const list = await api.dlRetry(e.key); state.dl = Object.fromEntries(list.map((x) => [x.key, x])); } catch (x) { toast(x.message, 5000); } renderDownloads(); }
    else if (a === 'play') { if (courseById(e.cid)) openCourse(e.cid, e.id, { play: true }); else toast(t('dl.noChannel'), 6000); }
  });
}

// ---------- favoritos: canais e aulas marcados com o coração
async function renderFavorites() {
  const v = state.view; if (!v || v.type !== 'favorites') return;
  const g = groupFavs(state.favs);
  const q = state.query.trim().toLowerCase();
  const byId = new Map(state.courses.map((c) => [String(c.id), c]));
  const chans = g.channels.map((id) => byId.get(id)).filter((c) => c && matchesQuery(c)).sort((a, b) => courseTitle(a).localeCompare(courseTitle(b), LANG));
  const lessonCourses = Object.keys(g.lessons).map((id) => byId.get(id)).filter(Boolean);
  const token = (v.token = {});
  $('#content').innerHTML = `<div class="fav-wrap">
    ${chans.length ? `<div class="sec-head"><h2>${esc(t('favs.channels'))}</h2></div><div class="cgrid">${chans.map(courseCard).join('')}</div>` : ''}
    <div id="favReads"></div>
    <div id="favLessons">${lessonCourses.length ? `<div class="sec-head"><h2>${esc(t('favs.lessons'))}</h2></div><div class="scan-note"><span class="spinner"></span>${esc(t('favs.loading'))}</div>` : ''}</div>
    ${!chans.length && !lessonCourses.length && !Object.keys(state.favs).some((k) => k.startsWith('m:')) ? `<div class="empty">${esc(t('favs.empty'))}</div>` : ''}</div>`;
  bindCards();
  api.favoriteReads().then((list) => {
    const box = $('#favReads'); if (!box || v.token !== token) return;
    list = list.filter((r) => courseById(r.courseId) && (!q || r.title.toLowerCase().includes(q)));
    box.innerHTML = shelf(t('rd.favs'), list.map(readCard).join(''), { cls: 'vgrid books' });
    bindBooks(box);
  }).catch(() => {});
  // As aulas vêm do cache dos canais (uma por canal); a lista aparece conforme chegam.
  const blocks = new Map();
  let next = 0;
  const paint = () => {
    const box = $('#favLessons'); if (!box || v.token !== token) return;
    const html = lessonCourses.map((c) => blocks.get(c.id)).filter(Boolean).join('');
    box.innerHTML = html ? `<div class="sec-head"><h2>${esc(t('favs.lessons'))}</h2></div>${html}` : (blocks.size >= lessonCourses.length && !chans.length ? `<div class="empty">${esc(t('favs.empty'))}</div>` : '');
    $$('#favLessons [data-flc]').forEach((el) => el.onclick = () => openCourse(el.dataset.flc, el.dataset.fll, { play: true }));
  };
  const worker = async () => {
    while (next < lessonCourses.length && v.token === token) {
      const c = lessonCourses[next++];
      let lessons = [];
      try { lessons = await loadLessons(c); } catch { /* canal indisponível */ }
      const ids = new Set(g.lessons[c.id].map(String));
      const rows = lessons.filter((l) => ids.has(String(l.id)) && (!q || nice(l.title).toLowerCase().includes(q) || courseTitle(c).toLowerCase().includes(q)));
      blocks.set(c.id, rows.length ? `<div class="fav-group"><div class="fav-ch">${esc(courseTitle(c))}</div>${rows.map((l) => `<div class="fav-lesson" data-flc="${esc(c.id)}" data-fll="${esc(l.id)}"><div class="fl-t"><b>${esc(nice(l.title))}</b><small class="muted">${esc(fmtDur(l.duration))}</small></div>${favBtn('l:' + (l.courseId || c.id) + ':' + l.id)}</div>`).join('')}</div>` : '');
      paint();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (v.token === token) paint();
}

// ---------- keyboard shortcuts
// Que tecla faz o quê está em keys-logic.js, a mesma lista do painel de atalhos.
document.addEventListener('keydown', (e) => {
  const v = state.view;
  if (!v || v.type !== 'course' || !video) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.type !== 'checkbox') return;
  const a = KeysLogic.actionOf(cast ? 'cast' : 'player', e);
  if (!a || (/louder|quieter/.test(a) && cast.volume == null)) return;
  e.preventDefault();
  if (cast) { // transmitindo: os atalhos controlam a TV
    ({ toggle: castToggle, back: () => castSeek(cast.pos - 10), fwd: () => castSeek(cast.pos + 10), prev: () => step(-1), next: () => step(1), louder: () => castVolume(cast.volume + 5), quieter: () => castVolume(cast.volume - 5) })[a]();
    return;
  }
  const seek = (s) => { video.currentTime = Math.max(0, Math.min(video.duration || 1e9, video.currentTime + s)); };
  const setRate = async (r) => { r = Math.max(0.5, Math.min(3, Math.round(r * 100) / 100)); video.playbackRate = r; state.settings = await api.setSettings({ rate: r }); const sel = $('#rate'); if (sel) sel.value = [0.75, 1, 1.25, 1.5, 1.75, 2].includes(r) ? String(r) : sel.value; toast(t('toast.speed', { r }), 900); };
  ({
    toggle: () => { if (video.paused) video.play().catch(() => {}); else video.pause(); },
    back5: () => seek(-5), fwd5: () => seek(5), back10: () => seek(-10), fwd10: () => seek(10), prev: () => step(-1), next: () => step(1),
    full: () => { if (document.fullscreenElement) document.exitFullscreen(); else video.requestFullscreen(); },
    faster: () => setRate(video.playbackRate + 0.25), slower: () => setRate(video.playbackRate - 0.25),
  })[a]();
});
window.addEventListener('beforeunload', saveNow);

