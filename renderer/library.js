'use strict';
// Bibliotecas (tipo de cada canal, filtros, ocultar) e "Montar sua biblioteca". Carregado depois de app.js e videos.js;
// a parte sem tela está em kind-logic.js.

const { suggestKind, selKind, kindOptions, statusOf, applyKind, kindFilters, filterChannels, planSetup, KIND_ORDER } = window.KindLogic;
const svgIcon = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
// Os mesmos desenhos e cores do celular (mobile/src/ui/icons.js e app.js).
const KIND_SVG = {
  course: '<rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  movie: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  series: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 21h8M9 3l3 3 3-3"/>',
  anime: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9l6 3-6 3z"/>',
  sports: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H4v2a4 4 0 0 0 4 4M16 6h4v2a4 4 0 0 1-4 4"/><path d="M12 13v4M8 21h8M10 17h4"/>',
  comic: '<path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H11v17H4.5A2.5 2.5 0 0 0 2 22.5z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H13v17h6.5a2.5 2.5 0 0 1 2.5 2.5z"/>',
  book: '<path d="M5 3h12a2 2 0 0 1 2 2v16H7a2 2 0 0 1-2-2z"/><path d="M5 19a2 2 0 0 1 2-2h12"/>',
  news: '<path d="M4 4h13a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2z"/><path d="M19 9h1a1 1 0 0 1 1 1v8a2 2 0 0 1-2 2"/><path d="M8 8h7M8 12h7M8 16h4"/>',
  deals: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/>',
  recipes: '<path d="M7 14a4 4 0 1 1 1.5-7.7A4 4 0 0 1 16 6a4 4 0 0 1 1 8z"/><path d="M7 14v6h10v-6"/>',
  jobs: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  photos: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 9"/>',
  audio: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="7" rx="1.5"/><rect x="17" y="14" width="4" height="7" rx="1.5"/>',
  none: '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.8 9.8 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3 3.6M6.5 7.6A17 17 0 0 0 2 12s3.6 6 10 6a9.5 9.5 0 0 0 4-.9"/>',
};
const EYE = svgIcon('<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'), EYE_OFF = svgIcon(KIND_SVG.none);
const KIND_HUE = { course: 214, movie: 340, series: 262, anime: 300, video: 200, sports: 140, comic: 32, book: 24, news: 188, deals: 48, recipes: 18, jobs: 230, photos: 168, audio: 280, none: 220 };
const kindIcon = (k) => `<i class="ki" style="--h:${KIND_HUE[k]}" aria-hidden="true">${svgIcon(KIND_SVG[k])}</i>`;
const kindName = (k) => t(k === 'course' ? 'lib.k.course' : k === 'none' ? 'lib.k.none' : k === 'comic' ? 'comics.label' : 'kind.' + k);
const channelAv = (c) => `<span class="lib-av" style="background:${colorFor(c.title)}">${esc(initials(courseTitle(c)))}${coverImg(c, 'a')}</span>`;
const kindBtn = (attr, c, k, label) => `<button class="kind-btn${k === 'none' ? ' is-none' : ''}" ${attr}="${esc(c.id)}" aria-haspopup="dialog" aria-label="${esc(t('lib.pick'))}: ${esc(nice(c.title))}">${kindIcon(k)}<span>${esc(label || kindName(k))}</span>${I.chevD}</button>`;

// ---------- escolher o tipo (janela com ícone e explicação de cada um)
function pickKind(c, cur, onPick) {
  const back = document.activeElement;
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-box kind-box" role="dialog" aria-modal="true" aria-label="${esc(t('lib.pick'))}">
    <button class="sheet-x" data-kx aria-label="${esc(t('v.close'))}">${I.close}</button>
    <div class="kind-head">${channelAv(c)}<div><h2>${esc(nice(c.title))}</h2><p class="muted">${esc(t('lib.pick'))}</p></div></div>
    <div class="kind-list" role="radiogroup">${kindOptions(c).map((k) => `<button class="kind-opt${k === cur ? ' on' : ''}" role="radio" aria-checked="${k === cur}" data-kp="${k}">${kindIcon(k)}<span><b>${esc(kindName(k))}</b><small>${esc(t('kd.' + k))}</small></span>${k === cur ? `<em>${I.check}</em>` : ''}</button>`).join('')}</div></div>`;
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey, true); if (back && back.isConnected) back.focus(); };
  const onKey = (e) => {
    const opts = $$('[data-kp]', box), i = opts.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) { e.preventDefault(); opts[(i + (/Down|Right/.test(e.key) ? 1 : -1) + opts.length) % opts.length].focus(); }
    else if (e.key === 'Tab') { const all = $$('button', box), j = all.indexOf(document.activeElement); e.preventDefault(); all[(j + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus(); }
  };
  box.onclick = (e) => {
    const o = e.target.closest('[data-kp]');
    if (o) { close(); if (o.dataset.kp !== cur) onPick(o.dataset.kp); }
    else if (e.target === box || e.target.closest('[data-kx]')) close();
  };
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(box);
  ($('.kind-opt.on', box) || $('.kind-opt', box)).focus();
}

// ---------- mudar tipo e ocultar: a tela muda na hora; a lista completa vem do Telegram um pouco depois
let coursesEdit = 0;
const swapCourse = (id, fn) => { const i = state.courses.findIndex((c) => c.id === id); if (i >= 0) state.courses[i] = fn(state.courses[i]); };
function refreshCoursesSoon() {
  const mine = ++coursesEdit;
  clearTimeout(refreshCoursesSoon._t);
  if (state.offline) return;
  refreshCoursesSoon._t = setTimeout(async () => {
    let list; try { list = await api.listCourses(); } catch { return; }
    if (mine !== coursesEdit || state.offline) return; // mudou outra coisa enquanto buscava
    state.courses = list;
    const pending = list.filter((c) => c.index == null).length;
    state.scan = pending ? { done: 0, total: pending } : null;
    renderSoon();
  }, 1200);
}
async function changeKind(id, kind) {
  await api.setKind(id, kind);
  swapCourse(id, (c) => applyKind(c, kind));
  refreshCoursesSoon();
}

// ---------- Bibliotecas
function renderLibrary() {
  const v = state.view, all = state.courses.filter(isTg);
  v.keep = v.keep || new Set();
  const cur = v.filter || 'all', hidden = all.filter((c) => c.hidden).length;
  const list = filterChannels(all, { filter: cur, query: state.query, keep: v.keep }).sort((a, b) => nice(a.title).localeCompare(nice(b.title), LANG));
  const label = (k) => (k === 'all' ? t('lib.all') : k === 'hidden' ? t('lib.hiddenF') : kindName(k));
  const row = (c) => {
    const k = selKind(c), st = statusOf(c);
    const meta = st === 'shown' ? (c.count != null && k !== 'comic' && k !== 'book' ? tk('card.lessons', c, { n: c.count }) : t('kd.' + k)) : t('lib.s.' + st);
    return `<div class="lib-row${c.hidden ? ' is-hidden' : ''}">${channelAv(c)}<div class="lib-name"><b>${esc(nice(c.title))}</b><small class="st-${st}">${st === 'checking' ? '<span class="spinner"></span>' : ''}${esc(meta)}</small></div>
      ${kindBtn('data-kind', c, k)}<button class="icon-btn lib-eye${c.hidden ? ' off' : ''}" data-hide="${esc(c.id)}" title="${esc(t(c.hidden ? 'lib.showOne' : 'lib.hideOne'))}" aria-label="${esc(t(c.hidden ? 'lib.showOne' : 'lib.hideOne'))}">${c.hidden ? EYE_OFF : EYE}</button></div>`;
  };
  $('#content').innerHTML = `<div class="pg">
    <div class="pg-head"><div><p class="muted">${esc(t('lib.help'))}</p><b class="lib-sum">${esc(t('lib.sum', { n: all.length, v: all.length - hidden, h: hidden }))}</b></div>
      <button class="btn" id="libSetup" ${state.offline || !all.length ? 'disabled' : ''}>${svgIcon(KIND_SVG.anime)} ${esc(t('su.title'))}</button></div>
    ${state.offline ? `<p class="note">${esc(t('lib.offline'))}</p>` : ''}
    ${all.length ? `<div class="chips" role="group" aria-label="${esc(t('kind.label'))}">${kindFilters(all, cur).map(([k, n]) => `<button class="chip${k === cur ? ' on' : ''}" aria-pressed="${k === cur}" data-lf="${k}">${esc(label(k))}<small>${n}</small></button>`).join('')}</div>` : ''}
    <div class="lib-list">${list.map(row).join('')}</div>
    ${list.length ? '' : `<div class="empty">${esc(t(!all.length ? 'lib.empty' : state.query ? 'v.noMatch' : 'lib.none'))}</div>`}</div>`;
  const redraw = () => { if (state.view !== v) return; const y = $('#content').scrollTop, f = document.activeElement && document.activeElement.dataset; const sel = f && (f.kind ? `[data-kind="${CSS.escape(f.kind)}"]` : f.hide ? `[data-hide="${CSS.escape(f.hide)}"]` : ''); renderLibrary(); $('#content').scrollTop = y; if (sel && $(sel)) $(sel).focus({ preventScroll: true }); };
  $('#libSetup').onclick = () => go('setup');
  $$('#content [data-lf]').forEach((b) => b.onclick = () => { v.filter = b.dataset.lf; v.keep = new Set(); renderLibrary(); $('#content').scrollTop = 0; });
  $$('#content [data-kind]').forEach((b) => b.onclick = () => {
    const c = courseById(b.dataset.kind); if (!c) return;
    pickKind(c, selKind(c), async (k) => {
      try { await changeKind(c.id, k); v.keep.add(c.id); toast(t('lib.changed', { name: nice(c.title), kind: kindName(k) })); } catch (e) { toast(e.message, 5000); }
      redraw();
    });
  });
  $$('#content [data-hide]').forEach((b) => b.onclick = async () => {
    const c = courseById(b.dataset.hide); if (!c) return;
    const on = !c.hidden;
    try { await api.setHidden(c.id, on); } catch (e) { return toast(e.message, 5000); }
    swapCourse(c.id, (x) => ({ ...x, hidden: on })); v.keep.add(c.id);
    if (!on) refreshCoursesSoon(); // o canal oculto não é verificado nem contado: agora precisa ser
    toast(t(on ? 'lib.didHide' : 'lib.didShow', { name: nice(c.title) }));
    redraw();
  });
}

// ---------- Montar sua biblioteca
const SETUP_KEY = 'lectern-setup';
// Aparece sozinha uma vez, só para quem nunca escolheu tipo nem ocultou canal (nem neste computador, nem pela conta).
async function maybeSetup() {
  if (state.offline || localStorage.getItem(SETUP_KEY) === 'done') return;
  if (!state.view || state.view.type !== 'home' || !state.courses.some((c) => isTg(c) && !c.hidden)) return;
  const v = state.view;
  let organized = true; try { organized = await api.hasOrganized(); } catch {}
  if (!organized && state.view === v && !state.query) go('setup');
}
function setupDone(msg) { localStorage.setItem(SETUP_KEY, 'done'); go('home'); if (msg) toast(msg, 5000); }

function renderSetup() {
  const v = state.view, list = state.courses.filter(isTg);
  v.touched = v.touched || {};
  const plan = planSetup(list, v.touched), total = plan.picks.size, shown = total - plan.sum.none;
  const checking = list.filter((c) => !c.hidden && c.index == null).length;
  const sum = [['video', 'su.nVideo'], ['reading', 'su.nReading'], ['explore', 'su.nExplore'], ['none', 'su.nNone']].filter(([k]) => plan.sum[k]).map(([k, key]) => `<span>${esc(t(key, { n: plan.sum[k] }))}</span>`).join('');
  const dis = v.busy ? 'disabled' : '';
  const row = (c, k) => `<div class="lib-row">${channelAv(c)}<div class="lib-name"><b>${esc(nice(c.title))}</b>${c.username ? `<small>@${esc(c.username)}</small>` : ''}</div>${kindBtn(`${dis} data-su`, c, k, k === 'none' ? t('su.choose') : '')}${k === 'none' ? '' : `<button class="icon-btn lib-eye" ${dis} data-out="${esc(c.id)}" title="${esc(t('su.leave'))}" aria-label="${esc(t('su.leave'))}">${EYE_OFF}</button>`}</div>`;
  const sections = KIND_ORDER.map((k) => {
    const items = plan.groups.get(k).sort((a, b) => nice(a.title).localeCompare(nice(b.title), LANG));
    if (!items.length) return '';
    const none = k === 'none';
    return `<section class="su-sec"><div class="su-head">${kindIcon(k)}<div><b>${esc(kindName(k))}<small>${items.length}</small></b><span class="muted">${esc(t(none ? 'su.noneD' : 'kd.' + k))}</span></div>${none ? `<button class="btn small" id="suNone" aria-expanded="${!!v.showNone}">${esc(v.showNone ? t('su.noneHide') : t('su.noneShow', { n: items.length }))}</button>` : ''}</div>
      ${none && !v.showNone ? '' : `<div class="lib-list">${items.map((c) => row(c, k)).join('')}</div>`}</section>`;
  }).join('');
  const y = $('#content').scrollTop;
  $('#content').innerHTML = `<div class="pg su"><p class="muted">${esc(t('su.intro'))}</p>
    ${total ? `<div class="su-sum">${sum}</div>` : `<div class="empty">${esc(t('su.empty'))}</div>`}
    ${checking ? `<p class="note"><span class="spinner"></span>${esc(t('su.checking', { n: checking }))}</p>` : ''}
    ${sections}
    <div class="su-bar"><button class="btn link" id="suLater" ${dis}>${esc(t('su.later'))}</button><button class="btn primary" id="suOk" ${dis || (shown ? '' : 'disabled')}>${v.busy ? `<span class="spinner"></span>${esc(t('su.saving'))}` : esc(t('su.confirm', { n: shown }))}</button></div></div>`;
  $('#content').scrollTop = y;
  if ($('#suNone')) $('#suNone').onclick = () => { v.showNone = !v.showNone; renderSetup(); };
  $$('#content [data-su]').forEach((b) => b.onclick = () => { const c = courseById(b.dataset.su); if (c) pickKind(c, plan.picks.get(c.id), (k) => { v.touched[c.id] = k; if (state.view === v) renderSetup(); }); });
  $$('#content [data-out]').forEach((b) => b.onclick = () => { v.touched[b.dataset.out] = 'none'; renderSetup(); });
  $('#suLater').onclick = () => setupDone();
  $('#suOk').onclick = async () => {
    const todo = plan.changes; let bad = 0;
    v.busy = true; renderSetup();
    for (const [id, k] of todo) { try { await changeKind(id, k); } catch { bad++; } }
    if (state.view === v) setupDone(bad ? t('su.fail', { n: bad }) : t('su.done')); else localStorage.setItem(SETUP_KEY, 'done');
  };
}
