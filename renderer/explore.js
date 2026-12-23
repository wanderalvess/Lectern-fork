'use strict';
// Explorar (desktop): notícias, fotos e áudio dos canais marcados com esses tipos em Bibliotecas.
// Reaproveita o núcleo do celular (getFeedPage / getPhotosPage / getAudioPage). As listas ficam guardadas no computador
// (src/feeds.js): a tela abre na hora com o que foi visto da última vez e funciona sem internet. A foto grande é de photo-view.js.
const XL = window.ExploreLogic;
const EX = { seg: '', feed: XL.newList(), photos: XL.newList(), audio: XL.newList(), view: null, since: 0 };
const EX_CFG = { feed: { kinds: window.KindLogic.TEXT, fn: 'getFeedPage', limit: 20 }, photos: { kinds: ['photos'], fn: 'getPhotosPage', limit: 48 }, audio: { kinds: ['audio'], fn: 'getAudioPage', limit: 40 } };
const EX_MAX = 8; // canais lidos por vez em cada aba
const AU_POS = 'lectern.auPos', NEWS_READ = 'lectern.nwRead', NEWS_SEEN = 'lectern.nwSeen';
const AU_KEYS = { feed: 'exp.news', photos: 'exp.photos', audio: 'exp.audio' };
let exAudio = null;

// Notícias primeiro: se houver canais demais, são elas que aparecem também no Início.
const exChannels = (kinds) => state.courses.filter((c) => kinds.includes(c.kind) && !c.hidden).sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
const exSegs = () => Object.keys(EX_CFG).map((k) => [k, exChannels(EX_CFG[k].kinds)]).filter(([, l]) => l.length);
const exNorm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const exAgo = (sec) => {
  const d = Math.max(0, Date.now() / 1000 - sec);
  const rtf = new Intl.RelativeTimeFormat(LANG, { numeric: 'auto', style: 'short' });
  if (d < 3600) return rtf.format(-Math.max(1, Math.round(d / 60)), 'minute');
  if (d < 86400) return rtf.format(-Math.round(d / 3600), 'hour');
  if (d < 86400 * 7) return rtf.format(-Math.round(d / 86400), 'day');
  return new Date(sec * 1000).toLocaleDateString(LANG, { day: '2-digit', month: 'short' });
};
// Rótulo de um link: sempre começa pelo site de verdade (um "usuario@" no endereço não esconde para onde vai).
const exLabel = (u, max) => {
  try { const x = new URL(String(u).replace(/&amp;/g, '&')); return esc((x.hostname.replace(/^www\./, '') + (x.pathname === '/' ? '' : x.pathname) + x.search).slice(0, max)); }
  catch { return esc(String(u).slice(0, max)); }
};
const exLinkify = (text) => esc(text).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${exLabel(u, 56)}</a>`).replace(/\n/g, '<br>');
const exFmt = (s) => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };


// ---------- lidas e novas
let exRead = XL.parseRead(localStorage.getItem(NEWS_READ));
const exSeen = () => Number(localStorage.getItem(NEWS_SEEN)) || 0;
function exMarkRead(key) { exRead = XL.addRead(exRead, key); try { localStorage.setItem(NEWS_READ, JSON.stringify([...exRead])); } catch {} }
const exNewsCls = (n, since) => (exRead.has(XL.keyOf(n)) ? ' read' : XL.isNew(n, since, exRead) ? ' new' : '');
const photoUrl = (n, big) => `${state.base}/${big ? 'P' : 'p'}/${enc(n.courseId)}/${enc(n.id)}`;

// ---------- carregar
function exLoad(kind, opts = {}) {
  const cfg = EX_CFG[kind], L = EX[kind], chs = exChannels(cfg.kinds).slice(0, EX_MAX);
  if (!L.loading && !L.more) L.asked = [state.view, chs.map((c) => c.id).join(','), state.offline]; // já pedido nesta tela: redesenhar não pede de novo
  return XL.loadPaged(L, {
    ...opts, chs, offline: !!state.offline,
    page: (id, offsetId) => api[cfg.fn](id, { limit: cfg.limit, offsetId }),
    load: () => api.feedLoad(kind), save: (d) => api.feedSave(kind, d),
    onChange: () => exChanged(kind),
  });
}
function exEnsure(kind) {
  const L = EX[kind], a = L.asked || [];
  if (a[0] !== state.view || a[1] !== exChannels(EX_CFG[kind].kinds).slice(0, EX_MAX).map((c) => c.id).join(',') || a[2] !== state.offline) exLoad(kind);
}
// Limpou o que estava guardado: as listas começam de novo.
function exForget() { for (const k of Object.keys(EX_CFG)) EX[k] = XL.newList(); }
// A lista mudou: redesenha só se ela está na tela.
function exChanged(kind) {
  const v = state.view && state.view.type;
  if (v === 'explore' && EX.seg === kind) renderExplore(true);
  else if (v === 'home' && kind === 'feed') paintHomeNews();
}

// ---------- tela
function renderExplore(keep) {
  const segs = exSegs();
  const el = $('#content');
  if (keep) $('#screen-main').classList.remove('enter');
  if (!segs.length) { el.innerHTML = `<div class="empty">${esc(t(state.offline ? 'exp.offEmpty' : 'exp.none'))}</div>`; return; }
  if (!segs.some(([k]) => k === EX.seg)) EX.seg = segs[0][0];
  if (EX.view !== state.view) { EX.view = state.view; EX.since = exSeen(); } // "novas" = desde a visita anterior
  const kind = EX.seg, S = EX[kind];
  const chs = segs.find(([k]) => k === kind)[1].slice(0, EX_MAX);
  const names = new Map(chs.map((c) => [c.id, nice(c.title)]));
  if (S.filter && !names.has(S.filter)) S.filter = '';
  exEnsure(kind);
  const q = exNorm(S.q || '').trim();
  const all = XL.mergeFeed(S.items, chs.map((c) => c.id), kind === 'feed');
  let list = S.filter ? all.filter((n) => n.courseId === S.filter) : all;
  if (q) list = list.filter((n) => exNorm((n.title || '') + ' ' + (n.body || '') + ' ' + (n.artist || '')).includes(q));
  const nNew = kind === 'feed' ? all.filter((n) => XL.isNew(n, EX.since, exRead)).length : 0;
  const more = !state.offline && list.length && chs.some((c) => !S.done[c.id] && (!S.filter || c.id === S.filter));
  const status = S.loading && S.items.length ? `<span class="spinner"></span>${esc(t('exp.updating'))}` : S.error && S.items.length ? esc(t('exp.stale')) : S.at && S.items.length ? esc(t('exp.updated', { when: exAgo(S.at / 1000) })) : '';
  const head = `<div class="ex-bar">${segs.length > 1 ? `<div class="ex-seg">${segs.map(([k]) => `<button class="ex-segbtn${k === kind ? ' on' : ''}" aria-pressed="${k === kind}" data-exseg="${k}">${esc(t(AU_KEYS[k]))}</button>`).join('')}</div>` : ''}${chs.length > 1 ? `<div class="ex-chips"><button class="ex-chip${S.filter ? '' : ' on'}" data-exf="">${esc(t('exp.all'))}</button>${chs.map((c) => `<button class="ex-chip${S.filter === c.id ? ' on' : ''}" data-exf="${esc(c.id)}">${esc(nice(c.title))}</button>`).join('')}</div>` : ''}${kind !== 'photos' ? `<input id="exq" class="ex-q" type="search" aria-label="${esc(t('exp.search'))}" placeholder="${esc(t('exp.search'))}" value="${esc(S.q || '')}">` : ''}<div class="ex-end">${nNew ? `<span class="ex-new">${esc(t('exp.nNew', { n: nNew }))}</span>` : ''}<small class="ex-st muted" role="status">${status}</small><button class="icon-btn" id="exRefresh" ${state.offline || S.loading ? 'disabled' : ''} title="${esc(t('top.reload'))}" aria-label="${esc(t('top.reload'))}"><svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button></div></div>`;
  let body = '';
  if (list.length) body = `<div class="${{ feed: 'ex-news', photos: 'ex-grid', audio: 'ex-tracks' }[kind]}" id="exList"></div>`;
  else if (S.loading) body = `<div class="empty">${esc(t('exp.loading'))}</div>`;
  else if (S.error && !S.items.length) body = `<div class="empty">${esc(t('exp.err'))}<br><span class="muted">${esc(S.error)}</span></div>`;
  else body = `<div class="empty">${esc(t(q ? 'v.noMatch' : state.offline ? 'exp.offEmpty' : 'exp.empty'))}</div>`;
  const foot = more ? `<div class="ex-more"><button class="btn" id="exMore" ${S.more ? 'disabled' : ''}>${esc(t(S.more ? 'exp.loading' : 'exp.more'))}</button></div>` : '';
  const scroll = keep ? el.scrollTop : 0;
  const hadFocus = document.activeElement && document.activeElement.id === 'exq', caret = hadFocus ? document.activeElement.selectionStart : 0;
  if (!keep) S.shown = 0;
  el.innerHTML = head + body + foot;
  const card = {
    feed: (n) => `<article class="ex-card${n.hasPhoto ? ' ph' : ''}${exNewsCls(n, EX.since)}" data-exnews="${esc(XL.keyOf(n))}" role="button" tabindex="0">${n.hasPhoto ? `<img loading="lazy" alt="" src="${esc(photoUrl(n))}">` : ''}<div class="ex-tx"><div class="ex-meta"><b>${esc(names.get(n.courseId) || '')}</b><span>${esc(exAgo(n.date))}</span><em>${esc(t('exp.new'))}</em></div><h3>${esc(n.title || n.summary || t('exp.untitled'))}</h3>${n.summary && n.title ? `<p>${esc(n.summary)}</p>` : ''}${n.host ? `<span class="ex-host">${esc(n.host)}</span>` : ''}</div></article>`,
    photos: (n, i) => `<button class="ex-cell" data-exph="${i}" aria-label="${esc(n.caption || t('exp.photo'))}"><img loading="lazy" alt="" src="${esc(photoUrl(n))}"></button>`,
    audio: (n, i) => `<button class="ex-track${exAudio && exAudio.key === XL.keyOf(n) ? ' on' : ''}" data-exau="${i}"><span class="ex-tn">${i + 1}</span><span class="ex-tt"><b>${esc(n.title)}</b><small>${esc([n.artist, names.get(n.courseId)].filter(Boolean).join(' · '))}</small></span><span class="ex-td">${n.duration ? exFmt(n.duration) : ''}</span></button>`,
  }[kind];
  if (list.length) growingGrid($('#exList'), list, card, { first: Math.max(GRID_FIRST, S.shown || 0), onMore: (n) => { S.shown = n; } });
  el.scrollTop = scroll;
  if (hadFocus && $('#exq')) { $('#exq').focus({ preventScroll: true }); $('#exq').setSelectionRange(caret, caret); }
  if (kind === 'feed' && XL.newest(all) > exSeen()) { try { localStorage.setItem(NEWS_SEEN, String(XL.newest(all))); } catch {} }
  exBind(list, S, names);
}

function exBind(list, S, names) {
  $$('#content [data-exseg]').forEach((b) => b.onclick = () => { EX.seg = b.dataset.exseg; renderExplore(); });
  $$('#content [data-exf]').forEach((b) => b.onclick = () => { S.filter = b.dataset.exf; renderExplore(); });
  const q = $('#exq'); if (q) q.oninput = () => { S.q = q.value; S.shown = 0; renderExplore(true); };
  $('#exRefresh').onclick = () => exLoad(EX.seg, { force: true });
  const m = $('#exMore'); if (m) m.onclick = () => exLoad(EX.seg, { more: true });
  const box = $('#exList'); if (!box) return;
  box.onclick = (e) => { // um só ouvinte: a lista cresce conforme a rolagem
    const el = e.target.closest('[data-exnews],[data-exph],[data-exau]'); if (!el) return;
    if (el.dataset.exph) openPhotos(list, Number(el.dataset.exph));
    else if (el.dataset.exau) exPlay(list, Number(el.dataset.exau));
    else { const n = list.find((x) => XL.keyOf(x) === el.dataset.exnews); if (n) { el.classList.add('read'); el.classList.remove('new'); exArticle(n, names.get(n.courseId) || ''); } }
  };
}

// ---------- notícia aberta
function exArticle(n, channel) {
  exMarkRead(XL.keyOf(n));
  const back = document.activeElement;
  const rest = (n.links || []).filter((u) => /^https?:\/\//i.test(u) && !(n.body || '').includes(u));
  const box = document.createElement('div');
  box.className = 'ex-modal';
  box.innerHTML = `<div class="ex-sheet" role="dialog" aria-modal="true" aria-label="${esc(n.title || t('exp.news'))}"><button class="icon-btn ex-x" aria-label="${esc(t('exp.close'))}">${I.close}</button><div class="ex-meta"><b>${esc(channel)}</b><span>${esc(exAgo(n.date))}</span></div>${n.hasPhoto ? `<button class="ex-photo" title="${esc(t('exp.photoTip'))}" aria-label="${esc(t('exp.photo'))}"><img alt="" src="${esc(photoUrl(n))}"></button>` : ''}<h2>${esc(n.title || '')}</h2><div class="ex-body">${exLinkify(n.body || '')}</div>${rest.length ? `<div class="ex-links">${rest.map((u) => `<a class="btn" href="${esc(u)}" target="_blank" rel="noopener">${exLabel(u, 40)}</a>`).join('')}</div>` : ''}</div>`;
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); if (back && back.isConnected) back.focus({ preventScroll: true }); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  box.onclick = (e) => { if (e.target === box || e.target.closest('.ex-x')) close(); else if (e.target.closest('.ex-photo')) openPhotos([{ courseId: n.courseId, id: n.id, caption: n.title }], 0); };
  document.addEventListener('keydown', onKey);
  document.body.appendChild(box);
  $('.ex-x', box).focus();
  if (n.hasPhoto) { // a miniatura (guardada) aparece na hora; a foto grande entra por cima quando chega
    const big = new Image();
    big.onload = () => { const im = $('.ex-photo img', box); if (im) im.src = big.src; else if ($('.ex-photo', box)) { big.alt = ''; $('.ex-photo', box).appendChild(big); } };
    big.onerror = () => { const p = $('.ex-photo', box); if (p && !$('img', p)) p.remove(); };
    big.src = photoUrl(n, true);
  }
}

// ---------- Início: últimas notícias (só canais do tipo Notícias)
function homeNewsHtml() {
  const chs = exChannels(['news']).slice(0, EX_MAX);
  if (!chs.length) return '';
  const names = new Map(chs.map((c) => [c.id, nice(c.title)])), since = exSeen();
  const top = XL.mergeFeed(EX.feed.items, [...names.keys()]).slice(0, 4);
  if (!top.length) return '';
  return `<section class="dh-shelf"><div class="sec-head"><h2>${esc(t('home.news'))}</h2><a data-hn-all tabindex="0" role="button">${esc(t('home.newsAll'))} ${I.chevR}</a></div><div class="hn">${top.map((n) => `<div class="hn-card${exNewsCls(n, since)}" data-hn="${esc(XL.keyOf(n))}" role="button" tabindex="0"><div><div class="ex-meta"><b>${esc(names.get(n.courseId))}</b><span>${esc(exAgo(n.date))}</span><em>${esc(t('exp.new'))}</em></div><h3>${esc(n.title || n.summary || t('exp.untitled'))}</h3></div>${n.hasPhoto ? `<span class="hn-ph"><img loading="lazy" alt="" src="${esc(photoUrl(n))}"></span>` : ''}</div>`).join('')}</div></section>`;
}
function paintHomeNews() {
  const box = $('#homeNews'); if (!box) return;
  box.innerHTML = homeNewsHtml();
  const all = $('[data-hn-all]', box); if (all) all.onclick = () => { EX.seg = 'feed'; go('explore'); };
  $$('[data-hn]', box).forEach((el) => el.onclick = () => {
    const n = EX.feed.items.find((x) => XL.keyOf(x) === el.dataset.hn), c = n && courseById(n.courseId); if (!n) return;
    el.classList.add('read'); el.classList.remove('new');
    exArticle(n, c ? nice(c.title) : '');
  });
}
function homeNews() { if (!$('#homeNews')) return; paintHomeNews(); if (exChannels(['news']).length) exEnsure('feed'); }

// ---- player de áudio (barra fixa embaixo; continua tocando ao trocar de tela)
const auPos = () => { try { return JSON.parse(localStorage.getItem(AU_POS) || '{}'); } catch { return {}; } };
function exPlay(list, i) {
  const n = list[i]; if (!n) return;
  // Sem conexão só toca o que foi baixado; o resto ficaria esperando para sempre.
  if (state.offline && (dlOf(n.courseId, n.id) || {}).st !== 'done') return toast(t('exp.offAudio'), 5000);
  let bar = $('#exbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'exbar'; bar.className = 'ex-bar-player';
    bar.innerHTML = `<audio id="exaudio" preload="metadata"></audio><button class="icon-btn" id="exPrev">⏮</button><button class="icon-btn" id="exPlay">▶</button><button class="icon-btn" id="exNext">⏭</button><div class="ex-now"><b id="exTitle"></b><small id="exSub"></small></div><span id="exCur">0:00</span><input id="exSeek" type="range" min="0" max="1000" value="0"><span id="exTot">0:00</span><button class="btn small" id="exSpeed">1×</button><button class="icon-btn" id="exClose">✕</button>`;
    document.body.appendChild(bar);
    document.body.classList.add('ex-has-bar');
  }
  const au = $('#exaudio');
  const speeds = [1, 1.25, 1.5, 1.75, 2, 0.75];
  exAudio = { list, i, key: n.courseId + ':' + n.id };
  const save = (force) => { if (!au.duration || !exAudio) return; const all = auPos(); if (au.currentTime > au.duration - 8) delete all[exAudio.key]; else all[exAudio.key] = { p: Math.floor(au.currentTime), t: Date.now() }; if (force || Math.random() < 0.1) try { localStorage.setItem(AU_POS, JSON.stringify(all)); } catch {} };
  au.src = `${state.base}/v/${enc(n.courseId)}/${n.id}`;
  au.playbackRate = Number(localStorage.getItem('lectern.auSpeed')) || 1;
  const from = (auPos()[exAudio.key] || {}).p || 0;
  au.onloadedmetadata = () => { if (from > 5 && from < au.duration - 8) au.currentTime = from; $('#exTot').textContent = exFmt(au.duration); };
  au.onerror = () => { if (au.getAttribute('src')) toast(t(state.offline ? 'exp.offAudio' : 'exp.audioErr'), 5000); };
  au.play().catch(() => {});
  $('#exTitle').textContent = n.title; $('#exSub').textContent = n.artist || nice((state.courses.find((c) => c.id === n.courseId) || {}).title || '');
  $('#exSpeed').textContent = au.playbackRate + '×';
  au.onplay = () => { $('#exPlay').textContent = '⏸'; };
  au.onpause = () => { $('#exPlay').textContent = '▶'; save(true); };
  au.onended = () => { save(true); if (exAudio.i < exAudio.list.length - 1) exPlay(exAudio.list, exAudio.i + 1); };
  au.ontimeupdate = () => { $('#exCur').textContent = exFmt(au.currentTime); if (au.duration) $('#exSeek').value = Math.round(au.currentTime / au.duration * 1000); save(false); };
  $('#exPlay').onclick = () => { if (au.paused) au.play(); else au.pause(); };
  $('#exPrev').onclick = () => { if (exAudio.i > 0) exPlay(exAudio.list, exAudio.i - 1); };
  $('#exNext').onclick = () => { if (exAudio.i < exAudio.list.length - 1) exPlay(exAudio.list, exAudio.i + 1); };
  $('#exSeek').oninput = (e) => { if (au.duration) au.currentTime = au.duration * e.target.value / 1000; };
  $('#exSpeed').onclick = () => { const s = speeds[(speeds.indexOf(au.playbackRate) + 1) % speeds.length]; au.playbackRate = s; localStorage.setItem('lectern.auSpeed', String(s)); $('#exSpeed').textContent = s + '×'; };
  $('#exClose').onclick = () => { save(true); au.pause(); au.removeAttribute('src'); bar.remove(); document.body.classList.remove('ex-has-bar'); exAudio = null; if (state.view && state.view.type === 'explore') renderExplore(true); };
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: n.title, artist: n.artist || '', album: '' });
      navigator.mediaSession.setActionHandler('play', () => au.play());
      navigator.mediaSession.setActionHandler('pause', () => au.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => $('#exPrev').click());
      navigator.mediaSession.setActionHandler('nexttrack', () => $('#exNext').click());
    } catch { /* sem media session */ }
  }
  if (state.view && state.view.type === 'explore') renderExplore(true);
}
