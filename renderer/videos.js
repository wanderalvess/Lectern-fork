'use strict';
// Aba Vídeos, catálogo de filmes (cartazes) e página da série. O vídeo toca na página do player (app.js).
// Carregado depois de app.js; usa $, $$, esc, t, tk, api, state, go, openCourse… de lá e a lógica pura de video-logic.js.

const { groupTitles, pickVersion, titleProgress, filterTitles, sortTitles, seasonsOf, seasonDone, episodeNumber, resumeTarget, isShowKind } = window.VideoLogic;
const GRID_FIRST = 48, GRID_STEP = 48, ROW_MAX = 16;
const KIND_KEY = { movie: 'kind.movie', series: 'kind.series', anime: 'kind.anime', video: 'kind.video', sports: 'kind.sports' };

// ---------- listas que crescem conforme a rolagem (nunca desenha milhares de cartões de uma vez)
// draw(item, i) devolve o HTML de um cartão; onMore(n) avisa quantos já apareceram.
function growingGrid(box, items, draw, { first = GRID_FIRST, step = GRID_STEP, onMore } = {}) {
  if (box._io) box._io.disconnect();
  let n = Math.min(items.length, Math.max(first, 1));
  box.innerHTML = items.slice(0, n).map(draw).join('');
  if (onMore) onMore(n);
  if (n >= items.length) return;
  const end = document.createElement('div'); end.className = 'grow-end'; box.appendChild(end);
  const io = box._io = new IntersectionObserver((es) => {
    if (!es.some((e) => e.isIntersecting)) return;
    if (!box.isConnected) return io.disconnect();
    const next = Math.min(items.length, n + step);
    end.insertAdjacentHTML('beforebegin', items.slice(n, next).map((x, i) => draw(x, n + i)).join(''));
    n = next;
    if (onMore) onMore(n);
    if (n >= items.length) { io.disconnect(); end.remove(); } else { io.unobserve(end); io.observe(end); } // ainda à vista? continua
  }, { root: $('#content'), rootMargin: '900px 0px' });
  io.observe(end);
}

// ---------- peças
const thumbUrl = (cid, id) => (String(cid).startsWith('pc:') ? '' : `${state.base}/t/${enc(cid)}/${enc(id)}`);
const lazyImg = (src, cls = '') => (src ? `<img alt="" loading="lazy" decoding="async" class="${cls}" src="${esc(src)}">` : '');
const pctOf = (p) => (p.done ? 100 : p.dur ? Math.min(99, Math.round((p.pos / p.dur) * 100)) : 0);
const sectionLabel = (s) => { const m = /^\s*(?:temporada|season)\s*0*(\d{1,3})\s*$/i.exec(s || ''); return m ? t('sv.season', { n: Number(m[1]) }) : nice(s || ''); };

// Cartaz de canal (aba Vídeos).
function channelTile(c) {
  const p = courseProgress(c);
  const n = c.count != null ? tk('card.lessons', c, { n: c.count }) : t('v.counting');
  const kind = c.source === 'pc' ? t('nav.local') : t(KIND_KEY[c.kind] || 'kind.video');
  const show = isShowKind(c.kind) && p.started && p.pct > 0;
  return `<div class="vtile" data-id="${esc(c.id)}" tabindex="0" role="button" aria-label="${esc(courseTitle(c))}">
    <div class="vtile-cover" style="background:${colorFor(c.title)}">${c.source === 'pc' ? I.folder : `<span>${esc(initials(courseTitle(c)))}</span>`}${coverImg(c)}<span class="pill">${esc(kind)}</span>${favBtn('c:' + c.id)}${show ? `<div class="vbar"><i style="width:${p.pct}%"></i></div>` : ''}</div>
    <b>${esc(courseTitle(c))}</b><small>${esc(n)}</small></div>`;
}

// Cartão "Continuar" (um vídeo parado no meio, ou o próximo episódio).
// Filme aparece com o nome limpo (sem qualidade, idioma e ano do nome do arquivo).
const contTitle = (x) => (x.kind === 'movie' && window.MediaLogic.cleanName(x.title)) || nice(x.title);
function contCard(x) {
  const c = courseById(x.courseId); if (!c) return '';
  const pct = x.dur ? Math.min(99, Math.round((x.pos / x.dur) * 100)) : 0;
  const left = x.dur && x.pos ? t('v.left', { time: fmtTotal(Math.max(60, x.dur - x.pos)) }) : x.duration ? fmtTotal(x.duration) : '';
  const sub = [courseTitle(c), sectionLabel(x.section), left].filter(Boolean).join(' · ');
  return `<div class="wcard" data-cont-c="${esc(x.courseId)}" data-cont-l="${esc(x.lessonId)}" tabindex="0" role="button">
    <div class="wcard-cover" style="background:${colorFor(x.title)}"><span>${esc(initials(nice(x.title)))}</span>${lazyImg(thumbUrl(x.courseId, x.lessonId))}<span class="wplay">${I.play}</span>${pct ? `<div class="vbar"><i style="width:${pct}%"></i></div>` : ''}</div>
    <b>${esc(contTitle(x))}</b><small>${esc(sub)}</small></div>`;
}
function contHero(x) {
  const c = courseById(x.courseId); if (!c) return '';
  const pct = x.dur ? Math.min(99, Math.round((x.pos / x.dur) * 100)) : 0;
  const sub = [c.title && courseTitle(c) !== nice(x.title) ? courseTitle(c) : '', sectionLabel(x.section), x.dur && x.pos ? t('v.left', { time: fmtTotal(Math.max(60, x.dur - x.pos)) }) : fmtTotal(x.duration)].filter(Boolean).join(' · ');
  const show = isShowKind(x.kind) || x.kind === 'course';
  return `<div class="dh-hero" data-cont-c="${esc(x.courseId)}" data-cont-l="${esc(x.lessonId)}"><div class="bg" style="background:${colorFor(c.title)}">${esc(initials(courseTitle(c)))}${coverImg(c)}${lazyImg(show ? '' : thumbUrl(x.courseId, x.lessonId))}</div>
    <div class="dh-body"><div class="dh-eyebrow">${esc(t('home.continue'))}</div><h2>${esc(contTitle(x))}</h2><p class="dh-sub">${esc(sub)}</p>
    ${pct ? `<div class="thin"><i style="width:${pct}%"></i></div>` : ''}<button class="dh-play" type="button">${I.play} ${esc(t('home.continue'))}</button></div></div>`;
}
const courseById = (id) => state.courses.find((c) => String(c.id) === String(id));
// Só o que dá para abrir agora (canal na lista, não escondido; sem internet, só o que está neste computador).
function contList(want) {
  return (state.cont || []).filter((x) => {
    const c = courseById(x.courseId);
    if (!c || c.hidden || (want && !want(x))) return false;
    if (!state.offline || c.source === 'pc') return true;
    const e = dlOf(String(x.courseId), x.lessonId); return !!e && e.st === 'done';
  });
}
async function loadContinue() {
  try { state.cont = await api.getContinue(); } catch { state.cont = state.cont || []; }
  return state.cont;
}

function shelf(title, inner, { more = '', cls = 'vrow' } = {}) {
  return inner ? `<section class="dh-shelf"><div class="sec-head"><h2>${esc(title)}</h2>${more}</div><div class="${cls}">${inner}</div></section>` : '';
}
// Cliques e teclado dos cartões (Enter/Espaço também abrem).
function bindVideoCards(root = $('#content')) {
  root.onclick = (e) => {
    const el = e.target.closest('[data-cont-c],.vtile[data-id]');
    if (!el || e.target.closest('[data-dismiss]')) return;
    if (el.dataset.contC) openCourse(el.dataset.contC, el.dataset.contL, { play: true }); else openCourse(el.dataset.id);
  };
}
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[role="button"][tabindex]')) { e.preventDefault(); e.target.click(); }
});

// ---------- aba Vídeos
function renderVideos() {
  const v = state.view;
  const all = visibleCourses().filter(isMedia);
  const list = all.filter(matchesQuery);
  const kinds = MEDIA_KINDS.filter((k) => all.some((c) => c.kind === k));
  const prog = (c) => courseProgress(c);
  const filters = [
    ['all', t('tab.all'), () => true],
    ...(kinds.length > 1 ? kinds.map((k) => [k, t(KIND_KEY[k]), (c) => c.kind === k]) : []),
    ['doing', t('tab.doing'), (c) => { const p = prog(c); return p.started && p.pct < 100; }],
    ['fav', t('nav.favs'), (c) => !!state.favs['c:' + c.id]],
    ['pc', t('nav.local'), (c) => c.source === 'pc'],
  ].filter(([k, , f]) => k === 'all' || k === v.filter || all.some(f));
  const cur = filters.find(([k]) => k === (v.filter || 'all')) || filters[0];
  const home = cur[0] === 'all' && !state.query;
  let html = `<div class="chips" role="tablist">${filters.map(([k, label]) => `<button class="chip ${k === cur[0] ? 'on' : ''}" data-vf="${k}">${esc(label)}</button>`).join('')}</div>${scanNote()}`;
  if (!all.length) html += state.scan ? '' : `<div class="empty">${esc(t(state.offline ? 'off.noVideos' : 'v.empty'))}</div>`;
  else if (home) {
    const cont = contList((x) => MEDIA_KINDS.includes(x.kind));
    if (cont.length) html += contHero(cont[0]);
    html += shelf(t('v.continue'), cont.slice(1, ROW_MAX).map(contCard).join(''), { cls: 'vrow wide' });
    for (const k of kinds) {
      const mine = all.filter((c) => c.kind === k).sort((a, b) => (prog(b).lastAt - prog(a).lastAt) || courseTitle(a).localeCompare(courseTitle(b), LANG));
      html += shelf(t(KIND_KEY[k]), mine.slice(0, 20).map(channelTile).join(''), { more: mine.length > 6 ? `<a data-vf="${k}">${esc(t('home.seeAll', { n: mine.length }))} ${I.chevR}</a>` : '' });
    }
  } else {
    const shown = list.filter(cur[2]).sort((a, b) => (prog(b).lastAt - prog(a).lastAt) || courseTitle(a).localeCompare(courseTitle(b), LANG));
    html += shown.length ? `<div class="vgrid">${shown.map(channelTile).join('')}</div>` : `<div class="empty">${esc(t('v.noMatch'))}</div>`;
  }
  $('#content').innerHTML = html;
  bindVideoCards();
  $$('#content [data-vf]').forEach((el) => el.onclick = (e) => { e.stopPropagation(); v.filter = el.dataset.vf; renderVideos(); $('#content').scrollTop = 0; });
}

// ---------- página do canal: catálogo de filmes/vídeos ou série
async function openMedia(course) {
  stopPlayer();
  state.query = ''; $('#search').value = '';
  const v = state.view = { type: 'media', course, lessons: [], groups: [], f: { cat: '', sort: 'new' }, season: null, shown: 0, loading: true };
  renderChrome();
  $('#content').scrollTop = 0;
  renderMedia();
  try {
    const lessons = await loadLessons(course);
    if (state.view !== v) return;
    setMediaLessons(v, lessons); v.loading = false;
  } catch (e) {
    if (state.view !== v) return;
    v.loading = false; v.error = localErr(e.message);
  }
  renderMedia();
  if (isShowKind(course.kind)) loadShowInfo(v);
}
function setMediaLessons(v, lessons) {
  v.lessons = lessons;
  if (!v.loading || lessons.length > (v.course.count || 0)) v.course.count = lessons.length;
  v.groups = isShowKind(v.course.kind) ? [] : groupTitles(lessons);
  v.seasons = isShowKind(v.course.kind) ? seasonsOf(lessons) : [];
}
// Volta do player para a página de onde a pessoa saiu, no mesmo lugar da rolagem.
function backToMedia(v, scroll) {
  stopPlayer();
  state.view = v; v.sheet = null;
  state.query = v.q || ''; $('#search').value = state.query;
  renderChrome(); renderMedia();
  $('#content').scrollTop = scroll || 0;
}

const mediaCrumb = (v) => `<div class="crumb"><button class="back" data-back title="${esc(t('v.back'))}" aria-label="${esc(t('v.back'))}">${I.back}</button><a data-back>${esc(t('nav.videos'))}</a>${I.chevR}<span>${esc(courseTitle(v.course))}</span></div>`;
const loadingBox = () => `<div class="vgrid posters">${'<div class="skeleton poster"></div>'.repeat(12)}</div>`;
function renderMedia() {
  const v = state.view; if (!v || v.type !== 'media') return;
  if (!v.lessons.length) {
    const msg = v.error ? `${esc(tk('course.loadErr', v.course))}<br><span class="tiny">${esc(v.error)}</span>` : esc(t(state.offline ? 'off.noneHere' : 'v.noVideos'));
    $('#content').innerHTML = mediaCrumb(v) + (v.loading ? `<div class="scan-note"><span class="spinner"></span>${esc(t('v.reading'))}</div>${loadingBox()}` : `<div class="empty">${msg}</div>`);
  } else if (isShowKind(v.course.kind)) renderShow(v);
  else renderCatalog(v);
  $$('#content [data-back]').forEach((b) => b.onclick = () => go('videos'));
}

// ----- catálogo (filmes, vídeos, esportes)
const isPosterKind = (c) => c.kind === 'movie';
const tmdbFor = (c) => (isFilmCourse(c) && window.TMDB ? (l) => window.TMDB.info(l, lessonInfo(l).year) : null);
const isLessonFav = (c) => (l) => !!state.favs[`l:${l.courseId || c.id}:${l.id}`];
const isLessonDl = (c) => (l) => { const e = dlOf(String(l.courseId || c.id), l.id); return !!e && e.st === 'done'; };

function titleCard(v, e, i) {
  const c = v.course, poster = isPosterKind(c), l = pickVersion(e, v.f.lang), pr = titleProgress(e, state.progress[c.id]);
  const raw = tmdbFor(c) ? window.TMDB.state(e.vs[0], lessonInfo(e.vs[0]).year) : 0, ti = raw || null; // undefined = ainda não buscou
  const langs = [...new Set(e.vs.map((x) => lessonInfo(x).lang).filter(Boolean))].map((x) => t(x === 'dub' ? 'v.dubShort' : 'v.legShort'));
  const meta = [ti && ti.r ? '★ ' + ti.r : '', e.year || (ti && ti.y) || '', poster ? '' : fmtDur(l.duration), langs.join(' · ')].filter(Boolean).join(' · ');
  // Sem capa do TMDB, usa a miniatura do próprio Telegram.
  const img = ti && ti.p ? window.TMDB.posterUrl(ti.p, 'w342') : !poster || !window.TMDB.has || state.offline || raw === 0 ? thumbUrl(c.id, l.id) : '';
  return `<div class="pcard ${poster ? '' : 'land'}" data-g="${esc(e.key)}" data-paint="${raw === undefined ? 1 : 0}" tabindex="0" role="button" aria-label="${esc(e.name)}">
    <div class="pcard-cover" style="background:${colorFor(e.name)}"><span>${esc(nice(e.name))}</span>${lazyImg(img)}${pr.state === 'done' ? `<em class="seen" title="${esc(t('v.watched'))}">${I.check}</em>` : ''}${e.vs.length > 1 ? `<em class="vers">${esc(t('v.versions', { n: e.vs.length }))}</em>` : ''}${pr.state === 'doing' ? `<div class="vbar"><i style="width:${pr.pct}%"></i></div>` : ''}</div>
    <b>${esc(nice(e.name))}</b><small>${esc(meta)}</small></div>`;
}

function renderCatalog(v) {
  const c = v.course, tmdbOf = tmdbFor(c), prog = state.progress[c.id] || {};
  const f = v.f, poster = isPosterKind(c);
  const doneN = v.groups.reduce((n, e) => n + (titleProgress(e, prog).state === 'done' ? 1 : 0), 0);
  const has = (fn) => v.groups.some((e) => e.vs.some(fn));
  const cats = [['', t(poster ? 'v.catHome' : 'tab.all')], ...(poster ? [['all', t('tab.all')]] : []), ['cont', t('tab.doing')], ['fav', t('nav.favs')], ['dl', t('dl.saved')], ['done', t('v.watchedMany')]]
    .filter(([k]) => !k || k === 'all' || k === f.cat || (k === 'cont' ? v.groups.some((e) => titleProgress(e, prog).state === 'doing') : k === 'fav' ? has(isLessonFav(c)) : k === 'dl' ? c.source !== 'pc' && has(isLessonDl(c)) : doneN > 0));
  const sel = (k, label, opts) => (opts.length ? `<select data-ff="${k}" aria-label="${esc(label)}" class="${f[k] ? 'on' : ''}"><option value="">${esc(label)}</option>${opts.map(([val, name]) => `<option value="${esc(val)}" ${String(f[k] || '') === String(val) ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select>` : '');
  if (!v.opts || v.opts.n !== v.lessons.length) { // lista grande: calcula as opções uma vez só
    const langs = new Set(), qs = new Set();
    for (const l of v.lessons) { const i = lessonInfo(l); if (i.lang) langs.add(i.lang); if (i.q) qs.add(i.q); }
    v.opts = { n: v.lessons.length, langs, qs, years: yearsOf(v.lessons) };
  }
  const o = v.opts, genres = tmdbOf || v.lessons.some((l) => l.genres) ? allGenres(v.lessons, tmdbOf) : [];
  const sorts = [['new', 'film.new'], ['old', 'film.old'], ['az', 'film.az'], ...(o.years.length ? [['year', 'film.year']] : []), ...(tmdbOf && window.TMDB.has ? [['rate', 'film.rate']] : []), ['dur', 'film.dur'], ['size', 'film.size']];
  $('#content').innerHTML = `${mediaCrumb(v)}
    <div class="mp-head"><div class="mp-av" style="background:${colorFor(c.title)}">${c.source === 'pc' ? I.folder : esc(initials(courseTitle(c)))}${coverImg(c)}</div>
      <div class="mp-t"><h1>${esc(courseTitle(c))}</h1><small>${esc([tk('v.titles', c, { n: v.groups.length, c: v.groups.length.toLocaleString(LANG) }), doneN ? t('v.nWatched', { n: doneN }) : ''].filter(Boolean).join(' · '))}${v.loading ? ` · <span class="spinner"></span> ${esc(t('v.reading'))}` : ''}</small></div>
      <span class="mp-fav">${favBtn('c:' + c.id)}</span><button class="btn small" id="mpRefresh" ${state.offline && c.source !== 'pc' ? 'disabled' : ''}>${esc(t('v.refresh'))}</button></div>
    <div class="mp-bar"><div class="chips">${cats.map(([k, label]) => `<button class="chip ${k === (f.cat || '') ? 'on' : ''}" data-cat="${k}">${esc(label)}</button>`).join('')}</div>
      <div class="film-filters wide" id="mpFilters"><select data-ff="sort" aria-label="${esc(t('film.sort'))}">${sorts.map(([val, k]) => `<option value="${val}" ${f.sort === val ? 'selected' : ''}>${esc(t(k))}</option>`).join('')}</select>
      ${sel('lang', t('film.lang'), [['dub', t('film.dub')], ['leg', t('film.leg')]].filter(([k]) => o.langs.has(k)))}${sel('q', t('film.quality'), [['4k', '4K'], ['1080', '1080p'], ['720', '720p'], ['sd', 'SD']].filter(([k]) => o.qs.has(k)))}${sel('genre', t('film.genre'), genres.map((g) => [g, g]))}${sel('year', t('film.anyYear'), o.years.map((y) => [y, y]))}</div></div>
    ${tmdbOf && !window.TMDB.has && poster && !state.offline ? `<p class="muted tiny film-note">${esc(t('film.noTmdb'))}</p>` : ''}
    <div id="mpBody"></div>`;
  $('#mpRefresh').onclick = () => refreshMedia(v);
  $$('#content [data-cat]').forEach((b) => b.onclick = () => { f.cat = b.dataset.cat; v.shown = 0; renderCatalog(v); rebindBack(); });
  $('#mpFilters').onchange = (e) => { const k = e.target.dataset.ff; if (!k) return; f[k] = e.target.value || (k === 'sort' ? 'new' : ''); e.target.classList.toggle('on', k !== 'sort' && !!f[k]); v.shown = 0; renderCatalogBody(v); };
  renderCatalogBody(v);
}
const rebindBack = () => $$('#content [data-back]').forEach((b) => b.onclick = () => go('videos'));

function renderCatalogBody(v) {
  const box = $('#mpBody'); if (!box) return;
  const c = v.course, f = v.f, tmdbOf = tmdbFor(c), prog = state.progress[c.id] || {}, poster = isPosterKind(c);
  const ctx = { tmdbOf, prog, isFav: isLessonFav(c), isDl: isLessonDl(c) };
  const filtered = !!(f.cat || f.lang || f.q || f.year || f.genre || v.q || (f.sort && f.sort !== 'new'));
  const list = filterTitles(v.groups, { ...f, cat: f.cat === 'all' ? '' : f.cat, text: v.q }, ctx);
  const cls = poster ? 'posters' : 'lands';
  const row = (title, items) => shelf(title, items.slice(0, ROW_MAX).map((e) => titleCard(v, e)).join(''), { cls: `vrow ${cls}` });
  let head = '';
  if (!filtered) {
    head += row(t('v.continue'), filterTitles(v.groups, { cat: 'cont' }, ctx));
    if (poster && list.length > 24) {
      head += row(t('v.recent'), list);
      const y = new Date().getFullYear();
      const fresh = list.filter((e) => e.year >= y - 1); if (fresh.length >= 4) head += row(t('v.releases'), sortTitles(fresh, 'year', ctx));
      const count = {};
      for (const e of list) for (const g of genresOf(e.vs[0], tmdbOf)) count[g] = (count[g] || 0) + 1;
      for (const g of Object.keys(count).filter((x) => count[x] >= 6).sort((a, b) => count[b] - count[a]).slice(0, 5)) head += row(g, list.filter((e) => genresOf(e.vs[0], tmdbOf).includes(g)));
    }
    if (head) head += `<div class="sec-head all-head"><h2>${esc(tk('v.allTitle', c))}</h2></div>`;
  } else if (list.length) head = `<p class="muted tiny res-n">${esc(tk('v.titles', c, { n: list.length, c: list.length.toLocaleString(LANG) }))}</p>`;
  if (!list.length) { box.innerHTML = `<div class="empty">${esc(t('film.none'))}<br><button class="btn small" id="mpClear" style="margin-top:14px">${esc(t('comics.clearFilters'))}</button></div>`; $('#mpClear').onclick = () => { v.f = { cat: '', sort: 'new' }; v.q = ''; state.query = ''; $('#search').value = ''; renderCatalog(v); rebindBack(); }; return; }
  box.innerHTML = `${head}<div class="vgrid ${cls}" id="mpGrid"></div>`;
  v.byKey = new Map(v.groups.map((e) => [e.key, e]));
  watchPosters(v);
  growingGrid($('#mpGrid'), list, (e) => titleCard(v, e), { first: Math.max(v.shown || 0, GRID_FIRST), onMore: (n) => { v.shown = n; watchPosters(v); } });
  box.onclick = (e) => { const el = e.target.closest('.pcard'); if (el) openTitle(v, v.byKey.get(el.dataset.g)); };
}

// Capas do TMDB: pede só as dos cartazes à vista e troca a imagem no lugar, sem redesenhar a página.
let posterIO = null;
function watchPosters(v) {
  if (!tmdbFor(v.course) || !window.TMDB.has || state.offline) return;
  if (!posterIO || posterIO.view !== v || posterIO.box !== $('#mpBody')) {
    if (posterIO) posterIO.disconnect();
    const seen = new Set();
    let to = null;
    posterIO = new IntersectionObserver((es) => {
      for (const e of es) (e.isIntersecting ? seen.add(e.target) : seen.delete(e.target));
      clearTimeout(to);
      to = setTimeout(() => {
        if (state.view !== v) return;
        const items = [...seen].filter((el) => el.isConnected && el.dataset.paint === '1').map((el) => v.byKey.get(el.dataset.g)).filter(Boolean).map((e) => e.vs[0]);
        window.TMDB.enrich(items, (l) => lessonInfo(l).year, () => { clearTimeout(v._pt); v._pt = setTimeout(() => paintPosters(v), 120); });
      }, 180);
    }, { root: $('#content'), rootMargin: '300px 0px' });
    posterIO.view = v; posterIO.box = $('#mpBody');
  }
  $$('.pcard[data-paint="1"]:not([data-w])').forEach((el) => { el.dataset.w = 1; posterIO.observe(el); });
}
function paintPosters(v) {
  if (state.view !== v) return;
  $$('.pcard[data-paint="1"]').forEach((el) => {
    const e = v.byKey.get(el.dataset.g), ti = e && window.TMDB.state(e.vs[0], lessonInfo(e.vs[0]).year);
    if (ti === undefined || !e) return;
    const tmp = document.createElement('div'); tmp.innerHTML = titleCard(v, e);
    const src = $('.pcard-cover img', tmp);
    if (src && !$('.pcard-cover img', el)) { const im = document.createElement('img'); im.alt = ''; im.src = src.src; im.className = 'fadein'; $('.pcard-cover', el).insertBefore(im, $('.pcard-cover', el).children[1] || null); }
    $('small', el).textContent = $('small', tmp).textContent;
    el.dataset.paint = 0; posterIO && posterIO.unobserve(el);
  });
  if (v.sheet) renderTitle(v);
}

// ----- ficha do título: sinopse e versões
function openTitle(v, e) {
  if (!e) return;
  if (e.vs.length === 1 && !isPosterKind(v.course)) return playFrom(v, e.vs[0]); // vídeo solto: abre direto
  v.sheet = e; v.back = document.activeElement;
  let el = $('#sheet');
  if (!el) { el = document.createElement('div'); el.id = 'sheet'; el.className = 'sheet'; document.body.appendChild(el); }
  renderTitle(v);
  $('#screen-main').inert = true; // Tab não vai para a página de trás
  const b = $('#shPlay'); if (b) b.focus();
  if (tmdbFor(v.course) && window.TMDB.has && !state.offline) window.TMDB.enrich([e.vs[0]], (l) => lessonInfo(l).year, () => { if (v.sheet === e) renderTitle(v); });
}
function closeTitle() {
  const el = $('#sheet'); if (!el) return;
  el.remove(); $('#screen-main').inert = false;
  const v = state.view;
  if (v && v.sheet) { v.sheet = null; if (v.back && v.back.isConnected) v.back.focus({ preventScroll: true }); }
}
const Q_LABEL = { '4k': '4K', 1080: '1080p', 720: '720p', sd: 'SD' };
function renderTitle(v) {
  const el = $('#sheet'), e = v.sheet; if (!el || !e) return;
  const c = v.course, prog = state.progress[c.id] || {}, pr = titleProgress(e, prog), tmdbOf = tmdbFor(c), ti = tmdbOf && tmdbOf(e.vs[0]);
  const main = pr.state === 'doing' ? pr.l : pickVersion(e, v.f.lang);
  const img = ti && ti.p ? window.TMDB.posterUrl(ti.p, 'w342') : thumbUrl(c.id, main.id);
  const syn = (ti && ti.o) || main.plot || e.vs.map((x) => x.plot).find(Boolean) || '';
  const p = pr.l && prog[pr.l.id];
  const cta = pr.state === 'doing' ? t('v.resumeAt', { time: fmtClock(p.pos) }) : pr.state === 'done' ? t('v.again') : t('v.watch');
  const ver = (l) => {
    const i = lessonInfo(l), lp = prog[l.id] || {};
    const name = [i.lang ? t(i.lang === 'dub' ? 'film.dub' : 'film.leg') : '', Q_LABEL[i.q] || ''].filter(Boolean).join(' · ') || nice(l.title);
    const meta = [fmtDur(l.duration), fmtSize(l.size), lp.done ? t('v.watched') : lp.pos ? t('v.stoppedAt', { time: fmtClock(lp.pos) }) : ''].filter(Boolean).join(' · ');
    return `<div class="ver" data-ver="${esc(l.id)}" tabindex="0" role="button"><span class="ver-p">${I.play}</span><div><b>${esc(name)}</b><small>${esc(meta)}</small></div>
      <button class="mini-b ${lp.done ? 'on' : ''}" data-seen="${esc(l.id)}" title="${esc(t(lp.done ? 'v.unwatch' : 'v.markWatched'))}" aria-label="${esc(t(lp.done ? 'v.unwatch' : 'v.markWatched'))}">${I.check}</button>${l.blocked || c.source === 'pc' ? '' : dlBtn(l, c)}${favBtn('l:' + (l.courseId || c.id) + ':' + l.id)}</div>`;
  };
  el.innerHTML = `<div class="sheet-box" role="dialog" aria-modal="true" aria-label="${esc(e.name)}"><button class="sheet-x" data-x aria-label="${esc(t('v.close'))}">${I.close}</button>
    <div class="sheet-cover" style="background:${colorFor(e.name)}"><span>${esc(nice(e.name))}</span>${lazyImg(img)}</div>
    <div class="sheet-b"><h2>${esc(nice(e.name))}</h2><div class="fmeta">${esc(filmMeta(e.vs[0], ti, tmdbOf))}</div>
      <p class="sheet-syn">${esc(syn || t('v.noSyn'))}</p>
      <div class="row"><button class="btn primary" id="shPlay">${I.play} ${esc(cta)}</button></div>
      <h3>${esc(t(e.vs.length > 1 ? 'v.pickVersion' : 'v.file'))}</h3><div class="vers-list">${e.vs.map(ver).join('')}</div></div></div>`;
  el.onclick = (ev) => {
    if (ev.target === el || ev.target.closest('[data-x]')) return closeTitle();
    const s = ev.target.closest('[data-seen]');
    if (s) { const l = e.vs.find((x) => String(x.id) === s.dataset.seen); markSeen(c, l, !(prog[l.id] && prog[l.id].done)); renderTitle(v); return repaintTitle(v, e); }
    if (ev.target.closest('#shPlay')) return playFrom(v, main);
    const r = ev.target.closest('[data-ver]');
    if (r) playFrom(v, e.vs.find((x) => String(x.id) === r.dataset.ver));
  };
}
function repaintTitle(v, e) {
  $$(`.pcard[data-g="${CSS.escape(e.key)}"]`).forEach((el) => { const tmp = document.createElement('div'); tmp.innerHTML = titleCard(v, e); const n = tmp.firstElementChild; n.dataset.paint = 0; el.replaceWith(n); });
}
function markSeen(c, l, done) {
  const m = (state.progress[c.id] ||= {});
  m[l.id] = { ...(m[l.id] || {}), done, updated: Date.now() };
  api.setProgress(c.id, String(l.id), { done }).catch(() => {});
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#sheet')) { e.stopPropagation(); closeTitle(); } });

// Abre no player guardando esta página para o botão voltar.
function playFrom(v, l) {
  const scroll = $('#content').scrollTop;
  closeTitle();
  openCourse(v.course.id, l.id, { lessons: v.lessons, from: { view: v, scroll }, play: true });
}

async function refreshMedia(v) {
  toast(t('toast.updating'));
  try {
    const lessons = await api.getLessons(v.course.id, true);
    if (state.view !== v) return;
    setMediaLessons(v, lessons); renderMedia(); toast(tk('toast.nLessons', v.course, { n: lessons.length }));
  } catch (e) { toast(localErr(e.message), 5000); }
}

// ----- página da série / anime
async function loadShowInfo(v) {
  // Pasta do computador: o nome só vai para o TMDB quando a pessoa diz que são filmes.
  if (v.course.source === 'pc' || !window.TMDB || !window.TMDB.has || state.offline) return;
  const before = v.show;
  try { v.show = await window.TMDB.loadTv(courseTitle(v.course)); } catch { return; }
  if (v.show && v.show !== before && state.view === v) renderMedia();
}
function renderShow(v) {
  const c = v.course, prog = state.progress[c.id] || {}, seasons = v.seasons;
  const total = v.lessons.length, done = v.lessons.filter((l) => prog[l.id] && prog[l.id].done).length, pct = total ? Math.round((done / total) * 100) : 0;
  const target = resumeTarget(seasons, prog), ti = v.show || (window.TMDB && window.TMDB.tvCached(courseTitle(c))) || null;
  if (!v.season || !seasons.some((s) => s.key === v.season)) v.season = (seasons.find((s) => target && s.items.includes(target.l)) || seasons[0]).key;
  const where = target && seasons.find((s) => s.items.includes(target.l));
  const epName = target ? [seasons.length > 1 && where && where.num != null ? t('sv.sN', { n: where.num }) : '', t('sv.epN', { n: episodeNumber(target.l, where.items) })].filter(Boolean).join(' · ') : '';
  const cta = !target ? '' : target.mode === 'start' ? t('sv.start') : target.mode === 'again' ? t('sv.again') : target.mode === 'resume' ? t('sv.resume', { ep: epName }) : t('sv.next', { ep: epName });
  const named = seasons.filter((s) => s.num != null).length;
  const meta = [ti && ti.r ? '★ ' + ti.r : '', (ti && ti.y) || '', named > 1 ? t('sv.nSeasons', { n: named }) : '', tk('card.lessons', c, { n: total }), ti && ti.g ? ti.g.slice(0, 3).join(', ') : ''].filter(Boolean).join(' · ');
  const syn = (ti && ti.o) || '';
  const sName = (s) => (s.num != null ? t('sv.season', { n: s.num }) : s.name ? nice(s.name) : seasons.length > 1 ? t('sv.others') : t('sv.episodes'));
  const tabs = seasons.length > 12
    ? `<select id="svSel" aria-label="${esc(t('sv.pick'))}">${seasons.map((s) => `<option value="${esc(s.key)}" ${s.key === v.season ? 'selected' : ''}>${esc(sName(s))} (${seasonDone(s, prog)}/${s.items.length})</option>`).join('')}</select>`
    : `<div class="chips">${seasons.map((s) => `<button class="chip ${s.key === v.season ? 'on' : ''}" data-season="${esc(s.key)}">${esc(sName(s))}<small>${seasonDone(s, prog)}/${s.items.length}</small></button>`).join('')}</div>`;
  $('#content').innerHTML = `${mediaCrumb(v)}
    <section class="show ds-on-media"><div class="show-bg" style="background:${colorFor(c.title)}">${coverImg(c)}</div>
      <div class="show-poster" style="background:${colorFor(c.title)}"><span>${esc(initials(courseTitle(c)))}</span>${ti && ti.p ? lazyImg(window.TMDB.posterUrl(ti.p, 'w342')) : coverImg(c)}</div>
      <div class="show-b"><h1>${esc(courseTitle(c))}</h1><div class="show-meta">${esc(meta)}</div>${syn ? `<p class="show-syn">${esc(syn)}</p>` : ''}
        ${done || (target && target.mode === 'resume') ? `<div class="show-prog"><div class="thin"><i style="width:${pct}%"></i></div><small>${esc(tk('resume.done', c, { done, total }))}</small></div>` : ''}
        <div class="row">${target ? `<button class="btn primary" id="svPlay">${I.play} ${esc(cta)}</button>` : ''}<span class="mp-fav">${favBtn('c:' + c.id)}</span></div></div></section>
    <div class="mp-bar">${tabs}<div class="film-filters wide"><button class="chip ${v.todo ? 'on' : ''}" id="svTodo">${esc(t('sv.todo'))}</button>${c.source === 'pc' || state.offline ? '' : `<button class="chip" id="svDl">${I.dl} ${esc(t('sv.dlSeason'))}</button>`}<button class="chip" id="mpRefresh" ${state.offline && c.source !== 'pc' ? 'disabled' : ''}>${esc(t('v.refresh'))}</button></div></div>
    <div class="eps" id="svList"></div>`;
  if ($('#svPlay')) $('#svPlay').onclick = () => playFrom(v, target.l);
  $('#mpRefresh').onclick = () => refreshMedia(v);
  $('#svTodo').onclick = () => { v.todo = !v.todo; renderShow(v); rebindBack(); };
  if ($('#svDl')) $('#svDl').onclick = downloadAllVisible;
  const pick = (k) => { v.season = k; v.shown = 0; const top = $('#content').scrollTop; renderShow(v); rebindBack(); $('#content').scrollTop = top; };
  $$('#content [data-season]').forEach((b) => b.onclick = () => pick(b.dataset.season));
  if ($('#svSel')) $('#svSel').onchange = (e) => pick(e.target.value);
  renderEpisodes(v, target && target.l);
}
// target: episódio em destaque (o próximo a ver); vale também quando só a lista é redesenhada, como na busca.
function renderEpisodes(v, target = v.target) {
  v.target = target;
  const c = v.course, prog = state.progress[c.id] || {}, s = v.seasons.find((x) => x.key === v.season), q = window.VideoLogic.fold(v.q || '');
  let list = q ? v.seasons.flatMap((x) => x.items).filter((l) => window.VideoLogic.fold(`${l.title} ${l.section || ''} ${l.fileName || ''}`).includes(q)) : s.items;
  if (v.todo) list = list.filter((l) => !(prog[l.id] && prog[l.id].done));
  v._visible = list; // "Baixar temporada" usa a lista da tela
  const box = $('#svList');
  if (!list.length) { box.innerHTML = `<div class="empty">${esc(t(q ? 'sv.noMatch' : 'sv.allSeen'))}</div>`; return; }
  const numOf = (l) => { const ss = q ? v.seasons.find((x) => x.items.includes(l)) : s; return episodeNumber(l, ss.items); };
  growingGrid(box, list, (l) => {
    const p = prog[l.id] || {}, pct = pctOf(p);
    const meta = [fmtDur(l.duration), p.done ? t('v.watched') : p.pos > 0 ? t('v.stoppedAt', { time: fmtClock(p.pos) }) : '', q ? sectionLabel(l.section) : ''].filter(Boolean).join(' · ');
    return `<div class="ep ${p.done ? 'done' : ''} ${target === l ? 'next' : ''}" data-ep="${esc(l.id)}" tabindex="0" role="button"><div class="ep-cover" style="background:${colorFor(l.title + l.id)}"><span>${numOf(l)}</span>${lazyImg(thumbUrl(c.id, l.id))}<span class="wplay">${I.play}</span>${pct && !p.done ? `<div class="vbar"><i style="width:${pct}%"></i></div>` : ''}</div>
      <div class="ep-t"><b>${esc(nice(l.title))}</b><small>${esc(meta)}${dlBadge(l, c)}</small></div>
      <button class="mini-b ${p.done ? 'on' : ''}" data-seen="${esc(l.id)}" title="${esc(t(p.done ? 'v.unwatch' : 'v.markWatched'))}" aria-label="${esc(t(p.done ? 'v.unwatch' : 'v.markWatched'))}">${I.check}</button>${l.blocked || c.source === 'pc' ? '' : dlBtn(l, c)}${favBtn('l:' + (l.courseId || c.id) + ':' + l.id)}</div>`;
  }, { first: Math.max(v.shown || 0, 60), step: 60, onMore: (n) => { v.shown = n; } });
  box.onclick = (e) => {
    const m = e.target.closest('[data-seen]');
    const id = m ? m.dataset.seen : (e.target.closest('[data-ep]') || { dataset: {} }).dataset.ep;
    const l = id != null && v.lessons.find((x) => String(x.id) === id); if (!l) return;
    if (m) { markSeen(c, l, !(prog[l.id] && prog[l.id].done)); const top = $('#content').scrollTop; renderShow(v); rebindBack(); $('#content').scrollTop = top; } else playFrom(v, l);
  };
}

// Busca do topo dentro da página do canal.
let mediaSearchT = null;
function searchMedia(q) {
  const v = state.view; v.q = q.trim(); v.shown = 0;
  clearTimeout(mediaSearchT);
  mediaSearchT = setTimeout(() => { if (state.view !== v || !v.lessons.length) return; if (isShowKind(v.course.kind)) renderEpisodes(v); else renderCatalogBody(v); }, 140);
}

// Lista chegando aos poucos (canal grande) ou atualizada em segundo plano.
function onMediaLessons(cid, lessons, partial) {
  const v = state.view; if (!v || v.type !== 'media' || String(v.course.id) !== String(cid)) return;
  if (partial && !v.loading) return;
  if (v.sheet) return; // não mexe na página atrás da ficha aberta
  setMediaLessons(v, lessons);
  const top = $('#content').scrollTop; renderMedia(); $('#content').scrollTop = top;
}
