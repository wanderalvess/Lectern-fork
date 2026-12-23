'use strict';
// TV com o Lectern aberto na mesma conta: a lista (em "Transmitir para" e em Conta > TV e celular) e o controle.
// Quem lê e escreve na conta é o processo principal (src/tv-client.js), só enquanto a lista ou o controle está na tela.
// Nome da TV e título vêm de fora: sempre escapados. Carregado depois de app.js e dialog.js.

let tvSt = { signedIn: true, looking: false, err: '', problem: null, tvs: [] };
let tvBox = null; // { el, pick } a lista que está na tela
let tvCtl = null; // o controle aberto
api.onEvent((ev) => { if (ev.type !== 'tvs') return; tvSt = ev; paintTvs(); if (tvCtl) tvCtl.paint(); });

const TV_SVG = svgIcon(KIND_SVG.series);
const tvStatus = (tv) => (tv.state.st === 'idle' ? t('tv.st.idle') : `${t('tv.st.' + tv.state.st)} · ${nice(tv.state.title)}`);
const tvErr = (m) => t(/QUOTA/.test(m) ? 'tv.quota' : /TV_GONE/.test(m) ? 'tv.gone' : /NOT_SIGNED_IN/.test(m) ? 'tv.need' : 'tv.net');

// Mostra as TVs em `el` e começa a procurar. `pick(tv)`: escolher uma manda o vídeo; sem ele, só há o botão Controlar.
function tvList(el, course, pick) {
  const why = pick ? TvLogic.whyNot(course) : '';
  if (why || state.offline) { el.innerHTML = `<div class="cast-msg">${esc(t(state.offline ? 'tv.offline' : 'tv.no.' + why))}</div>`; return; }
  tvBox = { el, course, pick };
  tvSt = { ...tvSt, looking: true, err: '', tvs: [] };
  paintTvs();
  api.tvOpen().catch(() => {});
}
function tvListClose() { if (!tvBox) return; tvBox = null; api.tvClose().catch(() => {}); }
function paintTvs() {
  const b = tvBox; if (!b) return;
  if (!b.el.isConnected) return tvListClose(); // a pessoa foi para outra tela
  const msg = (text, extra = '') => `<div class="cast-msg">${extra}${esc(text)}</div>`;
  const html = !tvSt.signedIn ? msg(t('tv.need'))
    : tvSt.err ? msg(tvErr(tvSt.err))
      : !tvSt.tvs.length ? (tvSt.looking ? msg(t('tv.looking'), '<span class="spinner"></span>') : `${msg(t('tv.none'))}<button class="menu-item" data-tv-again>${esc(t('cast.retry'))}</button>`)
        : tvSt.tvs.map((tv, i) => {
          const text = `${TV_SVG}<span><b>${esc(tv.name)}</b><small>${esc(tvStatus(tv))}</small></span>`, busy = tv.state.st !== 'idle';
          return `<div class="tv-row">${b.pick ? `<button class="menu-item tv-pick" data-tv-pick="${i}">${text}</button>` : `<div class="tv-pick">${text}</div>`}${busy || !b.pick ? `<button class="btn small" data-tv-ctl="${i}">${esc(t('tv.control'))}</button>` : ''}</div>`;
        }).join('');
  if (b.html === html) return;
  const at = b.el.contains(document.activeElement) ? $$('button', b.el).indexOf(document.activeElement) : -1;
  b.html = html; b.el.innerHTML = html;
  if (at >= 0) { const x = $$('button', b.el)[at]; if (x) x.focus(); }
  const tvs = tvSt.tvs;
  $$('[data-tv-pick]', b.el).forEach((x) => { x.onclick = () => b.pick(tvs[x.dataset.tvPick]); });
  $$('[data-tv-ctl]', b.el).forEach((x) => { x.onclick = () => { const tv = tvs[x.dataset.tvCtl]; closeCastMenu(); openTvControl(tv); }; });
  if ($('[data-tv-again]', b.el)) $('[data-tv-again]', b.el).onclick = () => tvList(b.el, b.course, b.pick);
}

// De onde continuar: a posição do vídeo aberto aqui, ou o progresso guardado.
function tvStart(course, l) {
  const v = state.view, here = v && v.type === 'course' && v.current === l.id && video ? video.currentTime : 0;
  const p = (state.progress[course.id] || {})[l.id] || {};
  return Math.floor(here || (p.pos > 5 && !p.done ? p.pos : 0));
}
function playOnTv(tv, course, l) {
  const pos = tvStart(course, l);
  if (video) { try { video.pause(); } catch {} }
  const ctl = openTvControl(tv, { c: String(course.id), l: String(l.id), title: nice(l.title), sub: courseTitle(course) });
  api.tvSend(tv.id, 'play', { c: String(course.id), l: String(l.id), pos }).catch((e) => ctl.fail(e));
}

// Controle: o que a TV toca, posição e botões. Fechar a janela não para a TV; as leituras da conta param.
// `hold`: vídeo que acabou de ser enviado e a TV ainda não confirmou.
function openTvControl(tv0, hold = null) {
  if (tvCtl) tvCtl.close();
  let opt = null, drag = false, err = '', last = null;
  tvSt = { ...tvSt, problem: null }; // aviso de um pedido anterior não vale para este
  const id = tv0.id, b = (act, icon, label, cls = '') => `<button class="tvc-b ${cls}" data-tvc="${act}" title="${esc(t(label))}" aria-label="${esc(t(label))}">${icon}</button>`;
  const arc = (d, n) => `<svg viewBox="0 0 24 24"><path d="${d}"/><text x="12" y="15.2" text-anchor="middle">${n}</text></svg>`;
  const act = (a) => {
    const v = last; if (!v) return;
    if (a === 'close') return ctl.close();
    if (a === 'stop') { api.tvSend(id, 'stop').catch(() => {}); return ctl.close(); } // vale também enquanto o vídeo está sendo enviado
    if (!v.live) return;
    const seek = (to) => { if (v.dur) { to = Math.max(0, Math.min(v.dur, to)); send('seek', { to }, { pos: to }); } };
    if (a === 'toggle') send(v.playing ? 'pause' : 'resume', null, { st: v.playing ? 'paused' : 'playing', pos: v.playing ? v.pos : null });
    else if (a === 'back') seek(v.pos - 10); else if (a === 'fwd') seek(v.pos + 10);
    else if (a === 'next') { if (v.s.next) send('next', null, { st: 'loading' }); }
    else if (a === 'prev') prev(v.s);
  };
  const dlg = openDialog({
    cls: 'tvc', label: t('tv.control'),
    html: `<header>${TV_SVG}<div><h2 id="tvcName"></h2><small id="tvcSt" role="status"></small></div></header>
      <div class="tvc-now"><b id="tvcTitle"></b><span id="tvcSub"></span></div>
      <input type="range" id="tvcSeek" min="0" max="1000" value="0" aria-label="${esc(t('tv.seek'))}"><div class="tvc-times"><span id="tvcPos"></span><span id="tvcDur"></span></div>
      <div class="tvc-main">${b('prev', I.prev, 'tv.prev')}${b('back', arc('M12 4a8 8 0 1 1-7.4 5M12 4 8.6 1.2M12 4 8.6 6.8', 10), 'tv.back')}${b('toggle', '', 'tv.toggle', 'big')}${b('fwd', arc('M12 4a8 8 0 1 0 7.4 5M12 4l3.4-2.8M12 4l3.4 2.8', 10), 'tv.fwd')}${b('next', I.next, 'tv.next')}</div>
      <p class="tvc-msg" id="tvcMsg" role="alert"></p>
      <footer><button class="btn small" data-tvc="stop">${esc(t('tv.stop'))}</button><span class="muted">${esc(t('tv.note'))}</span></footer>`,
    onKey(e) {
      if (e.key === ' ' && document.activeElement.matches('button:focus-visible')) return false; // chegou no botão pelo Tab: o Espaço aperta ele
      const a = KeysLogic.actionOf('tv', e);
      if (a) act(a);
      return !!a;
    },
    onClose() { clearInterval(tick); if (tvCtl === ctl) tvCtl = null; api.tvUnwatch().catch(() => {}); bringBack(); },
  });
  const q = (s) => $(s, dlg.el), seek = q('#tvcSeek');
  const now = () => tvSt.tvs.find((x) => x.id === id) || (tvSt.tvs.length ? null : tv0);

  function paint() {
    if (!dlg.el.isConnected) return;
    const tv = now(), v = TvLogic.viewOf(tv, opt, !!hold, Date.now()), s = tv ? tv.state : { st: 'idle' };
    if (opt && !(v && v.keep)) opt = null;
    if (hold && s.st !== 'idle' && s.l === hold.l && s.c === hold.c) { hold = null; return paint(); }
    if (hold && tvSt.problem && tvSt.problem.id === id) { err = t(tvSt.problem.code === 'NO_CHANNEL' ? 'tv.noChannel' : 'tv.noAnswer'); hold = null; return paint(); }
    last = v && { ...v, s };
    const gone = !tv || tv.gone, live = !!v && v.live;
    q('#tvcName').textContent = (tv || tv0).name;
    q('#tvcSt').textContent = gone ? t('tv.goneShort') : hold ? t('tv.sending') : t('tv.st.' + v.st);
    q('#tvcTitle').textContent = hold ? hold.title : s.st === 'idle' ? t('tv.idleT') : nice(s.title);
    q('#tvcSub').textContent = hold ? hold.sub : s.st === 'idle' ? t('tv.idleD') : s.sub;
    const dur = live ? v.dur : 0, pos = live ? v.pos : 0;
    if (!drag) { seek.value = dur ? Math.round((pos / dur) * 1000) : 0; q('#tvcPos').textContent = fmtClock(pos); }
    seek.style.setProperty('--at', seek.value / 10 + '%');
    q('#tvcDur').textContent = dur ? fmtClock(dur) : '--:--';
    const icon = v && v.playing ? 'pause' : 'play', big = q('[data-tvc="toggle"]');
    if (big.dataset.icon !== icon) { big.dataset.icon = icon; big.innerHTML = icon === 'pause' ? '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>' : I.play; big.title = t(icon === 'pause' ? 'cast.pause' : 'cast.play'); big.setAttribute('aria-label', big.title); }
    for (const x of $$('[data-tvc]', dlg.el)) x.disabled = !live;
    q('[data-tvc="stop"]').disabled = !live && !hold;
    if (live) { q('[data-tvc="next"]').disabled = !s.next; q('[data-tvc="next"]').title = s.next ? `${t('tv.next')}: ${nice(s.next)}` : t('tv.next'); q('[data-tvc="prev"]').disabled = !courseById(s.c); }
    seek.disabled = !live || !dur;
    q('#tvcMsg').textContent = err || (tvSt.err ? tvErr(tvSt.err) : gone ? t('tv.gone') : live && (s.st === 'blocked' || s.st === 'error') ? t('tv.hint.' + s.st) : '');
  }
  function fail(e) { hold = null; opt = null; err = tvErr(String((e && e.message) || e)); paint(); }
  function send(type, args, expect) {
    const tv = now(); if (!tv) return;
    err = '';
    opt = { st: last.st, pos: null, ...expect, beat: tv.beat, until: Date.now() + 5000 };
    paint();
    api.tvSend(id, type, args).catch(fail);
  }
  async function prev(s) {
    const c = courseById(s.c); if (!c) return;
    let list = []; try { list = await loadLessons(c); } catch {}
    const l = TvLogic.before(list, s.l);
    if (!dlg.el.isConnected) return;
    if (!l) { toast(t('tv.first')); return; }
    err = ''; tvSt = { ...tvSt, problem: null }; hold = { c: String(c.id), l: String(l.id), title: nice(l.title), sub: courseTitle(c) }; paint();
    api.tvSend(id, 'play', { c: hold.c, l: hold.l, pos: tvStart(c, l) }).catch(fail);
  }
  // O vídeo aberto aqui é o que estava na TV: fica na mesma posição, para continuar deste computador.
  function bringBack() {
    const v = state.view, s = last && last.live && last.s;
    if (!s || !video || !v || v.type !== 'course' || String(v.course.id) !== s.c || String(v.current) !== s.l || !['playing', 'paused', 'loading'].includes(s.st)) return;
    if (last.pos > 3) { try { video.currentTime = last.pos; } catch {} }
  }
  dlg.el.addEventListener('click', (e) => { const x = e.target.closest('[data-tvc]'); if (x && !x.disabled) act(x.dataset.tvc); });
  seek.onpointerdown = () => { drag = true; };
  seek.oninput = () => { drag = true; if (last) q('#tvcPos').textContent = fmtClock((seek.value / 1000) * last.dur); seek.style.setProperty('--at', seek.value / 10 + '%'); };
  seek.onchange = () => { drag = false; if (last && last.live && last.dur) { const to = (seek.value / 1000) * last.dur; send('seek', { to }, { pos: to }); } };
  const tick = setInterval(paint, 500);
  const ctl = tvCtl = { paint, fail, close: dlg.close };
  paint();
  api.tvWatch(id).catch(fail);
  return ctl;
}
