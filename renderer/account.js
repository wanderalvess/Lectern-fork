'use strict';
// Conta, dividida em categorias, e o que é comum entre ela e outras telas: armazenamento (também em Downloads) e Sobre.
// Carregado depois de app.js, library.js e explore.js.

const ACC_ICON = {
  main: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  tv: KIND_SVG.series,
  prefs: '<path d="M4 7h2M12 7h8M4 17h8M18 17h2"/><circle cx="9" cy="7" r="2.6"/><circle cx="15" cy="17" r="2.6"/>',
  films: KIND_SVG.movie,
  store: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.6v.2"/>',
};
const ACC_SECS = Object.keys(ACC_ICON);
const DEV_ICON = { phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>', pc: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>', tv: KIND_SVG.series, web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>' };

// Título e explicação são sempre escapados aqui; `ctl` já é HTML.
const setRow = (title, hint, ctl = '', id = '') => `<div class="set-row"><div class="set-t"><b>${esc(title)}</b>${hint || id ? `<small${id ? ` id="${id}"` : ''}>${esc(hint || '')}</small>` : ''}</div>${ctl}</div>`;
const setMore = (title, hint, body) => `<details class="set-more"><summary><div class="set-t"><b>${esc(title)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</div>${I.chevD}</summary><div class="set-in">${body}</div></details>`;
const setGroup = (title, body, hint = '') => `<section class="set-sec">${title ? `<h3>${esc(title)}</h3>` : ''}${hint ? `<p class="muted">${esc(hint)}</p>` : ''}<div class="set-group">${body}</div></section>`;
const switchBox = (id, on, label) => `<input type="checkbox" class="switch" role="switch" id="${id}" aria-label="${esc(label)}" ${on ? 'checked' : ''}>`;

function renderAccount() {
  const v = state.view;
  v.sec = ACC_SECS.includes(v.sec) ? v.sec : ACC_SECS.includes(state.accSec) ? state.accSec : 'main';
  state.accSec = v.sec;
  $('#content').innerHTML = `<div class="acc"><nav class="acc-nav" aria-label="${esc(t('nav.account'))}">${ACC_SECS.map((k) => `<button data-acc="${k}" class="${k === v.sec ? 'on' : ''}" ${k === v.sec ? 'aria-current="true"' : ''}>${svgIcon(ACC_ICON[k])}<span>${esc(t('ac.' + k))}</span></button>`).join('')}</nav>
    <div class="acc-pane"><header><h2>${esc(t('ac.' + v.sec))}</h2><p class="muted">${esc(t(`ac.${v.sec}D`))}</p></header><div id="accBody"></div></div></div>`;
  $$('#content [data-acc]').forEach((b) => b.onclick = () => accGo(b.dataset.acc));
  const body = $('#accBody');
  ({ main: accMain, tv: accTv, prefs: accPrefs, films: accFilms, store: accStore, about: aboutInto })[v.sec](body);
}
function accGo(sec) { state.view.sec = sec; renderAccount(); $('#content').scrollTop = 0; const b = $(`[data-acc="${sec}"]`); if (b) b.focus({ preventScroll: true }); }

// ---------- Sua conta
async function accMain(el) {
  const me = state.me || {}, name = me.name || me.username || 'Telegram';
  el.innerHTML = setGroup('Telegram', `<div class="set-row"><span class="acc-av">${esc(initials(name))}</span><div class="set-t"><b>${esc(name)}</b>${me.username ? `<small>@${esc(me.username)}</small>` : ''}</div><span class="badge${state.offline ? ' off' : ''}">${esc(t(state.offline ? 'ac.tgOff' : 'ac.tgOn'))}</span><button class="btn small danger" id="accTgOut">${esc(t('menu.logout'))}</button></div>`)
    + `<div id="accLectern"></div>`
    + setGroup(t('ac.devices'), '<div id="accDevs"></div>', t('ac.devicesD'));
  $('#accTgOut').onclick = logout;
  loadSessions();
  await accLectern();
}

async function accLectern() {
  const box = $('#accLectern'); if (!box) return;
  let st = { signedIn: false }, sum = {};
  try { st = await api.syncStatus() || st; } catch {}
  if (st.signedIn) { try { sum = await api.syncSummary() || {}; } catch {} }
  if (!box.isConnected) return;
  const verified = !!st.verified, up = state.accMode === 'up';
  if (st.signedIn) api.syncRefreshVerified().then((x) => { if (!!x !== verified && box.isConnected && !box.contains(document.activeElement)) accLectern(); }).catch(() => {});
  const when = st.lastSync ? new Date(st.lastSync).toLocaleString(LANG) : t('acc.never');
  const sumTxt = [t('acc.sumProgress'), sum.tmdb && 'TMDB', sum.telegramKeys && 'API ID/Hash', sum.phone && t('acc.sumPhone')].filter(Boolean).join(', ');
  box.innerHTML = setGroup(t('ac.lectern'), st.signedIn
    ? `<div class="set-row"><div class="set-t"><b><span class="dot-ok"></span>${esc(t('acc.as', { email: st.email }))}</b><small id="accLast">${esc(t('acc.last', { when }))}</small><small class="error" id="accSyncErr">${esc(syncErrText(st.error))}</small></div><button class="btn small primary" id="accSync">${esc(t('acc.sync'))}</button></div>
       ${setRow(t('acc.summary').replace(/:\s*$/, ''), sumTxt)}
       <div class="set-row" id="accVerified"><div class="set-t"><b>${esc(t(verified ? 'acc.verified' : 'acc.unverified'))}</b></div>${verified ? '' : `<button class="btn small" id="accVerify">${esc(t('acc.verifySend'))}</button>`}</div>
       ${setMore(t('ac.phoneT'), t('ac.phoneD'), `<input id="accPhone" type="tel" autocomplete="tel" aria-label="${esc(t('ac.phoneT'))}" placeholder="+5511999999999"><button class="btn" id="accPhoneSave">${esc(t('acc.phoneSave'))}</button><button class="btn link" id="accForget">${esc(t('acc.forgetPhone'))}</button>`)}
       ${setMore(t('acc.changePass'), '', `<span class="pw"><input id="accNewPass" type="password" autocomplete="new-password" aria-label="${esc(t('acc.newPass'))}" placeholder="${esc(t('acc.newPass'))}">${eyeBtn('accNewPass')}</span><button class="btn" id="accChangePass">${esc(t('acc.changePass'))}</button>`)}
       ${setMore(t('ac.danger'), t('ac.dangerD'), `<button class="btn danger" id="accDelete">${esc(t('acc.deleteAccount'))}</button>`)}
       <div class="set-row"><div class="set-t"></div><button class="btn small" id="accOut">${esc(t('acc.signout'))}</button></div>`
    : `<div class="set-in"><p class="muted">${esc(t('acc.help'))}</p>
       <div class="acc-form"><input id="accEmail" type="email" aria-label="${esc(t('acc.email'))}" placeholder="${esc(t('acc.email'))}" autocomplete="username" value="${esc(state.accEmail || '')}">
       <span class="pw"><input id="accPass" type="password" aria-label="${esc(t('acc.pass'))}" placeholder="${esc(t('acc.pass'))}" autocomplete="${up ? 'new-password' : 'current-password'}">${eyeBtn('accPass')}</span>
       ${up ? `<span class="pw"><input id="accPass2" type="password" aria-label="${esc(t('acc.pass2'))}" placeholder="${esc(t('acc.pass2'))}" autocomplete="new-password">${eyeBtn('accPass2')}</span>` : ''}
       <div id="accErr" class="error" role="alert"></div><div id="accOk" class="ok-note" role="status"></div>
       <div class="row" style="flex-wrap:wrap"><button class="btn primary" id="accGo">${esc(t(up ? 'acc.create' : 'acc.signin'))}</button><button class="btn" id="accMode">${esc(t(up ? 'acc.have' : 'acc.create'))}</button>${up ? '' : `<button class="btn link" id="accForgot">${esc(t('acc.forgot'))}</button>`}</div></div></div>`);
  if (st.signedIn) bindLecternIn(); else bindLecternOut(up);
}

const reloginMsg = (e) => (/CREDENTIAL_TOO_OLD|TOKEN_EXPIRED/.test(e.message || '') ? t('acc.reloginNeeded') : t('acc.err', { msg: e.message }));
async function accRun(btn, fn) {
  btn.disabled = true;
  try { await fn(); toast(t('acc.ok')); await loadAfterSync(); }
  catch (e) {
    // sessão da conta vencida: volta para o login em vez de ficar falhando em silêncio
    if (/INVALID_REFRESH_TOKEN|TOKEN_EXPIRED|USER_NOT_FOUND|USER_DISABLED|NOT_SIGNED_IN|CREDENTIAL_TOO_OLD/.test(e.message || '')) { await api.syncSignOut(); toast(t('acc.expired'), 7000); accLectern(); return; }
    toast(SYNC_RETRY.test(e.message || '') ? t('acc.syncRetry') : t('acc.err', { msg: e.message }), 6000);
  }
  btn.disabled = false;
}
async function loadAfterSync() {
  const prog = await api.getProgress();
  state.progress = prog.progress; state.last = prog.last; state.dismissed = prog.dismissed || {};
  try { state.favs = (await api.getFavorites()) || {}; } catch {}
  refreshCoursesSoon(); // a conta também traz o tipo dos canais e os ocultos
  accLectern();
}

function bindLecternOut(up) {
  const err = (key) => { $('#accOk').textContent = ''; $('#accErr').textContent = key ? t(key) : ''; return !key; };
  $('#accEmail').oninput = (e) => { state.accEmail = e.target.value; };
  $('#accGo').onclick = (e) => {
    const email = $('#accEmail').value.trim(), pass = $('#accPass').value;
    if (!email || !pass) return err('acc.missing');
    if (!EMAIL_RE.test(email)) return err('acc.emailBad');
    if (up && pass.length < 6) return err('acc.weak');
    if (up && pass !== $('#accPass2').value) return err('acc.mismatch');
    err('');
    accRun(e.currentTarget, () => api.syncSignIn(email, pass, up));
  };
  $('#accMode').onclick = () => { state.accMode = up ? 'in' : 'up'; accLectern(); };
  if ($('#accForgot')) $('#accForgot').onclick = async () => {
    const email = $('#accEmail').value.trim(), b = $('#accForgot');
    if (!EMAIL_RE.test(email)) return err('acc.forgotNeedEmail');
    err(''); b.disabled = true;
    try { await api.syncResetPassword(email); if ($('#accOk')) $('#accOk').textContent = t('acc.forgotSent', { email }); }
    catch (ex) { if ($('#accErr')) $('#accErr').textContent = t('acc.err', { msg: ex.message }); }
    b.disabled = false;
  };
  $$('.acc-form input').forEach((i) => i.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') $('#accGo').click(); }));
}

function bindLecternIn() {
  $('#accSync').onclick = (e) => accRun(e.currentTarget, () => api.syncNow());
  $('#accOut').onclick = async () => { await api.syncSignOut(); localStorage.removeItem('lectern-phone'); accLectern(); };
  api.getPhone().then((p) => { if (p && $('#accPhone') && !$('#accPhone').value) $('#accPhone').value = p; }).catch(() => {});
  $('#accPhoneSave').onclick = async () => {
    const v = $('#accPhone').value.trim().replace(/[\s()-]/g, '');
    if (v && !/^\+\d{8,15}$/.test(v)) return toast(t('acc.phoneBad'), 5000);
    await api.setPhone(v).catch(() => {});
    localStorage.setItem('lectern-phone', v);
    toast(t('acc.phoneSaved'));
  };
  $('#accForget').onclick = async () => { if (!confirm(t('acc.forgetPhoneConfirm'))) return; await api.forgetPhone().catch(() => {}); localStorage.removeItem('lectern-phone'); if ($('#accPhone')) $('#accPhone').value = ''; toast(t('acc.ok')); };
  if ($('#accVerify')) $('#accVerify').onclick = async () => { try { await api.syncSendVerification(); toast(t('acc.verifySent'), 5000); } catch (e) { toast(reloginMsg(e), 6000); } };
  $('#accChangePass').onclick = async () => {
    const v = $('#accNewPass').value;
    if (v.length < 6) return toast(t('acc.weak'), 5000);
    try { await api.syncChangePassword(v); if ($('#accNewPass')) $('#accNewPass').value = ''; toast(t('acc.passChanged')); } catch (e) { toast(reloginMsg(e), 6000); }
  };
  $('#accDelete').onclick = async () => {
    if (!confirm(t('acc.deleteConfirm'))) return;
    try { await api.syncDeleteAccount(); localStorage.removeItem('lectern-phone'); accLectern(); } catch (e) { toast(reloginMsg(e), 6000); }
  };
}

// ---------- aparelhos conectados ao Telegram (nomes vêm de fora: sempre escapados)
const devIcon = (s) => svgIcon(DEV_ICON[/\btv\b/i.test(s.device + ' ' + s.app) ? 'tv' : /web/i.test(s.app + ' ' + s.platform) ? 'web' : /android|ios|iphone|ipad/i.test(s.platform + ' ' + s.device) ? 'phone' : 'pc']);
async function loadSessions() {
  const box = $('#accDevs'); if (!box) return;
  if (state.offline) { box.innerHTML = setRow(t('ac.devOff'), ''); return; }
  if (!box.children.length) box.innerHTML = `<div class="set-row"><span class="spinner"></span><div class="set-t">${esc(t('ac.devLoading'))}</div></div>`;
  let list;
  try { list = await api.tgSessions() || []; } catch {
    if (!box.isConnected) return;
    box.innerHTML = setRow(t('ac.devErr'), '', `<button class="btn small" id="devRetry">${esc(t('off.retry'))}</button>`);
    $('#devRetry').onclick = () => { box.innerHTML = ''; loadSessions(); };
    return;
  }
  if (!box.isConnected) return;
  const name = (s) => s.device || t('ac.devUnknown');
  list = list.slice().sort((a, b) => (b.current - a.current) || (b.active - a.active));
  box.innerHTML = list.map((s, i) => `<div class="set-row dev"><i class="dev-ic">${devIcon(s)}</i><div class="set-t"><b>${esc(name(s))}</b><small>${esc([s.app, s.where, !s.current && s.active ? t('ac.devSeen', { when: exAgo(s.active) }) : ''].filter(Boolean).join(' · '))}</small></div>${s.current ? `<span class="badge">${esc(t('ac.devThis'))}</span>` : `<button class="btn small danger" data-dev="${i}" aria-label="${esc(t('ac.devEnd'))}: ${esc(name(s))}">${esc(t('ac.devEnd'))}</button>`}</div>`).join('')
    + (list.some((s) => !s.current) ? '' : setRow(t('ac.devOnly'), ''));
  $$('[data-dev]', box).forEach((b) => b.onclick = async () => {
    const s = list[b.dataset.dev];
    if (!s || s.current || !confirm(t('ac.devAsk', { name: name(s) }))) return;
    b.disabled = true;
    try { await api.tgEndSession(s.hash); toast(t('ac.devEnded', { name: name(s) }), 5000); }
    catch (e) { const m = e.message || ''; toast(/FRESH_RESET/.test(m) ? t('ac.devFresh') : /SESSION_GONE|HASH_INVALID/.test(m) ? t('ac.devGone') : /SESSION_CURRENT/.test(m) ? t('ac.devSelf') : t('ac.devFail', { msg: m }), 8000); }
    loadSessions();
  });
}

// ---------- TV e celular
async function accTv(el) { // primeiro as TVs para controlar daqui; depois o que este computador oferece
  let st = {}; try { st = await api.syncStatus() || {}; } catch {}
  if (!el.isConnected) return;
  if (!st.signedIn) {
    el.innerHTML = setGroup('', setRow(t('ac.lectern'), t('ac.tvNeed'), `<button class="btn small primary" id="accGoMain">${esc(t('acc.signin'))}</button>`));
    $('#accGoMain').onclick = () => accGo('main');
    return;
  }
  el.innerHTML = setGroup(t('tv.with'), `<div class="set-row"><div class="set-t"><b>${esc(t('tv.accT'))}</b><small>${esc(t('tv.accD'))}</small></div><button class="btn small" id="accFindTv">${esc(t('tv.find'))}</button></div><div id="accTvs"></div>`)
    + setGroup(t('ac.offer'), setRow(t('bridge.opt'), t('bridge.help'), switchBox('accBridge', state.settings.tvBridge, t('bridge.opt'))) + setRow(t('share.opt'), t('share.help'), switchBox('accShare', state.settings.pcShare, t('share.opt'))));
  $('#accFindTv').onclick = () => tvList($('#accTvs'), null, null); // só lê a conta quando a pessoa pede
  $('#accBridge').onchange = async (e) => { state.settings = await api.setSettings({ tvBridge: e.target.checked }); };
  $('#accShare').onchange = async (e) => { state.settings = await api.setSettings({ pcShare: e.target.checked }); };
}

// ---------- Preferências
function accPrefs(el) {
  const opts = (list, cur) => list.map(([k, l]) => `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
  el.innerHTML = setGroup(t('ac.look'),
      setRow(t('lang.label'), '', `<select class="lang-select" aria-label="${esc(t('lang.label'))}">${opts(Object.entries(LANGS), LANG)}</select>`)
      + setRow(t('theme.label'), '', `<select class="theme-sel" aria-label="${esc(t('theme.label'))}">${opts(['light', 'dark', 'system'].map((k) => [k, t('theme.' + k)]), getTheme())}</select>`))
    + setGroup(t('ac.play'), setRow(t('ac.autoNext'), t('ac.autoNextD'), switchBox('accAuto', state.settings.autoNext, t('ac.autoNext'))) + setRow(t('rd.keys'), t('k.accD'), `<button class="btn small" data-keys>${esc(t('ac.open'))}</button>`))
    + setGroup(t('ac.channels'),
      setRow(t('nav.library'), t('ac.libD'), `<button class="btn small" data-to="library">${esc(t('ac.open'))}</button>`)
      + setRow(t('su.title'), t('su.hint'), `<button class="btn small" data-to="setup" ${state.offline ? 'disabled' : ''}>${esc(t('su.open'))}</button>`)
      + setRow(t('ac.groups'), t('ac.groupsD'), switchBox('accGroups', state.settings.includeGroups, t('ac.groups')))
      + setRow('Google Drive', t('drive.sub'), `<button class="btn small" data-to="drive">${esc(t('ac.open'))}</button>`));
  $('#accAuto').onchange = async (e) => { state.settings = await api.setSettings({ autoNext: e.target.checked }); };
  $('#accGroups').onchange = async (e) => { state.settings = await api.setSettings({ includeGroups: e.target.checked }); $('#optGroups').checked = !!state.settings.includeGroups; refreshCoursesSoon(); };
  $$('[data-to]', el).forEach((b) => b.onclick = () => go(b.dataset.to));
}

// ---------- Capas de filmes (TMDB)
async function accFilms(el) {
  const link = (n) => `<a href="#" data-tmdb-link="${n === 1 ? 'signup' : 'settings/api'}">themoviedb.org/${n === 1 ? 'signup' : 'settings/api'}</a>`;
  let has = false; try { has = !!(await api.tmdbHas()); } catch {}
  if (!el.isConnected) return;
  el.innerHTML = setGroup('', setRow(t(has ? 'ac.tmdbOn' : 'ac.tmdbOff'), t('acc.tmdbLabel'))
    + `<div class="set-in"><input id="accTmdb" type="password" autocomplete="off" spellcheck="false" aria-label="${esc(t('acc.tmdbPh'))}" placeholder="${esc(has ? '••••••••••••' : t('acc.tmdbPh'))}"><button class="btn primary" id="accTmdbSave">${esc(t('acc.tmdbSave'))}</button></div>`)
    + setGroup(t('acc.tmdbHow'), `<div class="set-in"><ol class="acc-steps">${[1, 2, 3, 4].map((n) => `<li>${t('acc.tmdbS' + n, { link: n < 3 ? link(n) : '' })}</li>`).join('')}</ol></div>`);
  $$('[data-tmdb-link]', el).forEach((a) => a.onclick = (e) => { e.preventDefault(); api.openExternal('https://www.themoviedb.org/' + a.dataset.tmdbLink); });
  $('#accTmdbSave').onclick = async () => {
    try { await api.tmdbSetKey($('#accTmdb').value.trim()); if (window.TMDB) await window.TMDB.init(); toast(t('acc.tmdbSaved')); if (el.isConnected) accFilms(el); } catch (e) { toast(t('acc.err', { msg: e.message }), 6000); }
  };
}

// ---------- Armazenamento (nesta categoria e em Downloads)
const sizeOr = (b) => fmtSize(b) || t('st.empty');
async function accStore(el) {
  el.innerHTML = '<div id="stVideos"></div><div id="stCache"></div>';
  paintCache($('#stCache', el));
  let sp = {}; try { sp = await api.dlSpace() || {}; } catch {}
  const box = $('#stVideos', el); if (!box || !box.isConnected) return;
  const n = Object.values(state.dl).filter((e) => e.st === 'done').length;
  box.innerHTML = setGroup('', `<div class="set-row">${stIcon('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', 214)}<div class="set-t"><b>${esc(t('st.videos'))}</b><small>${esc([t('st.videosD', { n }), sp.free != null ? t('dl.free', { free: fmtSize(sp.free) }) : ''].filter(Boolean).join(' · '))}</small></div><b class="st-size">${esc(sizeOr(sp.used))}</b><button class="btn small" id="stGo">${esc(t('st.manage'))}</button></div>`);
  $('#stGo').onclick = () => go('downloads');
}
const stIcon = (d, h) => `<i class="ki" style="--h:${h}" aria-hidden="true">${svgIcon(d)}</i>`;
async function paintCache(box) {
  if (!box) return;
  const [rd, fd] = await Promise.all([api.readingSpace().catch(() => null), api.feedSpace().catch(() => null)]);
  if (!box.isConnected) return;
  const r = rd || {}, f = fd || {}, fUsed = (f.photos || 0) + (f.lists || 0);
  const row = (icon, title, hint, used, id, empty) => `<div class="set-row">${icon}<div class="set-t"><b>${esc(title)}</b><small>${esc(hint)}</small></div><b class="st-size">${esc(sizeOr(used))}</b><button class="btn small" id="${id}" ${empty ? 'disabled' : ''}>${esc(t('st.clear'))}</button></div>`;
  box.innerHTML = setGroup(t('st.cache'),
    row(stIcon(KIND_SVG.comic, 32), t('st.reading'), t('st.readingD', { n: r.items || 0, c: r.covers || 0 }), r.used, 'stReading', !r.items && !r.covers)
    + row(stIcon(KIND_SVG.news, 188), t('st.explore'), t('st.exploreD', { n: f.items || 0, c: f.photoCount || 0 }), fUsed, 'stExplore', !fUsed)
    + (f.limits ? setRow(t('st.limit'), '', `<select id="stLimit" aria-label="${esc(t('st.limit'))}">${f.limits.map((mb) => `<option value="${Number(mb)}" ${mb === f.limit ? 'selected' : ''}>${esc(fmtSize(mb * 1048576).replace('.0', ''))}</option>`).join('')}</select>`) : ''));
  const clear = (id, q, fn) => { $('#' + id, box).onclick = async (e) => { if (!confirm(t(q))) return; e.currentTarget.disabled = true; try { await fn(); toast(t('st.cleared')); } catch (x) { toast(x.message, 5000); } paintCache(box); }; };
  clear('stReading', 'st.readingQ', () => api.readingClear());
  clear('stExplore', 'st.exploreQ', async () => { await api.feedClear(); exForget(); });
  if ($('#stLimit', box)) $('#stLimit', box).onchange = async (e) => { try { await api.feedLimit(Number(e.target.value)); } catch (x) { toast(x.message, 5000); } paintCache(box); };
}

// ---------- Sobre: versão, novidades e privacidade (categoria da Conta e página própria do menu)
async function aboutInto(el) {
  const A = window.ABOUT;
  const block = (title, body) => `<section class="ab-block"><h4>${title}</h4>${body}</section>`;
  let ver = ''; try { ver = await api.appVersion(); } catch {}
  if (!el.isConnected) return;
  const news = A.notes(LANG).map(([v, title, items]) => block(`<span class="ab-ver">${esc(v)}</span> ${esc(title)}`, `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`)).join('');
  const legal = A.legal(LANG).map(([title, ...ps]) => block(esc(title), ps.map((p) => `<p>${esc(p)}</p>`).join(''))).join('');
  el.innerHTML = `<div class="ab-wrap">
    <div class="card ab-head"><div><b>Lectern</b><div class="muted">${esc(t('about.version', { v: ver || '—' }))}</div></div><div><button class="btn small" id="abCheck">${esc(t('about.check'))}</button><div class="muted tiny" id="abMsg" role="status"></div></div></div>
    <div data-upd></div>
    <h2 class="ab-h">${esc(t('about.news'))}</h2>${news}
    <h2 class="ab-h">${esc(t('about.legal'))}</h2>${legal}</div>`;
  paintUpd();
  const msg = $('#abMsg');
  $('#abCheck').onclick = async () => {
    msg.textContent = t('about.checking');
    try {
      const u = await lookForUpdate(true);
      msg.textContent = u ? '' : t('about.upToDate');
    } catch { msg.textContent = t('about.err'); }
  };
}
const renderAbout = () => aboutInto($('#content'));
