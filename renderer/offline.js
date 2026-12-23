'use strict';
// Abrir sem internet: quem já entrou no Telegram chega ao que está neste computador (baixados, Vídeos do PC, edições já lidas)
// enquanto o app tenta reconectar sozinho. A tela de entrar só aparece se não há conta ou se o Telegram encerrou a sessão.
// Carregado depois de app.js.

let tgTry = 0, tgTimer = null;
const SLOW_FIRST = 6000, SLOW_NEXT = 20000, WAIT_FIRST = 10000, WAIT_MAX = 60000, WAIT_SLOW = 25000;
const wait = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));

// Abre com a sessão salva e, se a conexão falhou, volta a tentar (intervalo crescente até 1 minuto).
async function openTelegram(every = WAIT_FIRST) {
  const run = ++tgTry;
  clearTimeout(tgTimer);
  const first = !state.entered && !!(await api.state()).hasSession;
  const p = api.init().catch(() => false);
  if (first && navigator.onLine === false) goOffline(); // o Windows já sabe que não há rede: nem espera
  const r = await Promise.race([p, wait(first ? SLOW_FIRST : SLOW_NEXT, 'slow')]);
  if (run !== tgTry) return;
  if (r === true) return goOnline();
  if (r !== 'slow' && (await api.state()).auth !== 'unreachable') return sessionOver();
  if (run !== tgTry) return;
  goOffline();
  if (r === 'slow') p.then((ok) => { if (ok && run === tgTry) { tgTry++; clearTimeout(tgTimer); goOnline(); } });
  tgTimer = setTimeout(() => openTelegram(Math.min(every * 1.5, WAIT_MAX)), r === 'slow' ? Math.max(every, WAIT_SLOW) : every);
}
function stopRetry() { tgTry++; clearTimeout(tgTimer); }
async function retryOnline() {
  const b = $('#offRetry'); if (b) { b.disabled = true; b.textContent = t('off.trying'); }
  // Caiu com o app aberto: o Telegram continua ligado e só é preciso voltar ao normal.
  if ((await api.state()).loggedIn && navigator.onLine !== false) goOnline();
  else await openTelegram();
  renderOffBar();
}

// Tem alguma coisa tocando ou aberta para ler? Então nada de trocar de tela.
const isBusy = () => !!((video && !video.paused) || cast || document.pictureInPictureElement || reader);

function goOffline() {
  if (state.offline) return;
  state.offline = true;
  renderOffBar();
  if (!state.entered) enterApp();
  else if (state.view && ['explore', 'account'].includes(state.view.type) && !$('#accBody input:focus')) renderPage(); // só o que está guardado
}

async function goOnline() {
  const was = state.offline;
  state.offline = false; state.ended = false;
  renderOffBar();
  if (!was || !state.entered) return enterApp();
  toast(t('off.back'));
  loadMe(); refreshDriveStatus(); loadDownloads();
  if (window.TMDB) window.TMDB.init();
  api.syncRetry().catch(() => {});
  try {
    const [courses, prog] = await Promise.all([api.listCourses(), api.getProgress()]);
    state.courses = courses; state.progress = prog.progress; state.last = prog.last; state.dismissed = prog.dismissed || {};
    const pending = courses.filter((c) => c.index == null).length;
    state.scan = pending ? { done: 0, total: pending } : null;
  } catch (e) { return toast(t('err.loadChannels', { msg: e.message }), 6000); }
  // O que está na tela continua; só a lista em volta é atualizada.
  const v = state.view; if (!v) return;
  if (v.course) { const c = courseById(v.course.id); if (c) v.course = c; }
  if (v.type === 'course') refreshLessonsQuiet();
  else if (v.type === 'media') loadLessons(v.course).then((l) => onMediaLessons(v.course.id, l), () => {});
  else if (v.type === 'comics') { if (!reader) loadShelf(v, true); }
  else if (['home', 'courses', 'videos', 'reading', 'progress', 'local', 'library', 'explore', 'account', 'favorites'].includes(v.type) && !$('#accBody input:focus')) { const top = $('#content').scrollTop; renderPage(); $('#content').scrollTop = top; }
}

// O Telegram encerrou a sessão (ou nunca houve uma): aí sim é preciso entrar. No meio de um vídeo, avisa e espera.
function sessionOver() {
  if (state.entered && isBusy()) { state.offline = true; state.ended = true; renderOffBar(); return; }
  stopRetry(); stopPlayer();
  state.offline = false; renderOffBar();
  startLogin();
}
async function askRelogin() {
  if (!state.ended && !confirm(t('login.againQ'))) return;
  stopRetry(); stopPlayer();
  await api.forgetSession();
  state.offline = false; state.ended = false; renderOffBar();
  startLogin();
}

function renderOffBar() {
  const bar = $('#offBar'); if (!bar) return;
  bar.classList.toggle('hidden', !state.offline);
  document.body.classList.toggle('is-offline', !!state.offline);
  if (!state.offline) { bar.innerHTML = ''; return; }
  bar.innerHTML = `${I.cloudOff}<span><b>${esc(t(state.ended ? 'off.ended' : 'off.title'))}</b> ${esc(t(state.ended ? 'off.endedHint' : 'off.hint'))}</span>
    ${state.ended ? '' : `<button class="btn small" id="offRetry">${esc(t('off.retry'))}</button>`}<button class="btn small ${state.ended ? 'primary' : 'link'}" id="offLogin">${esc(t(state.ended ? 'login.signIn' : 'login.again'))}</button>`;
  if ($('#offRetry')) $('#offRetry').onclick = retryOnline;
  $('#offLogin').onclick = askRelogin;
}

window.addEventListener('online', () => { if (state.offline && !state.ended) retryOnline(); });
window.addEventListener('offline', () => { if (state.entered) goOffline(); });
