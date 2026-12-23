// Modo TV: liga a classe `tv` no <body>, leva o foco com as setas do controle e mostra o teclado na tela.
// Nada aqui roda no celular ou no tablet: `tvInit` sai na primeira linha quando não é TV.
import './tv.css';
import { pickNext, keyAction, detectTv } from './tv-focus.js';

export const TV = detectTv();

const CANVAS = 1440; // a tela é montada como se tivesse 1440×810 e ampliada até a largura real (1080p = 1,33×)
const FOCUSABLE = 'button, a[href], input, select, textarea, [data-open-course], [data-play-lesson], [data-tv-focus]';
const SKIP = '.hh-title, .hh-poster, .m-fav, .m-rail-mark, [data-tv-skip], [type="hidden"], [type="range"]';
const LAYERS = '[data-tv-layer], #m-sheet, #p-end';
const TEXT_TYPES = ['', 'text', 'search', 'email', 'password', 'tel', 'number', 'url'];

let ctx = { screen: () => '', defaults: () => [], back: () => false, playerKey: null, playerKeyUp: null, type: null, onFocus: null };
let activeTrack = null;
let cur = null, curSig = '', lastScreen = '', syncQueued = false;
const mem = {}; // tela → item que estava em foco (para voltar ao mesmo lugar)

const isText = (el) => !!el && ((el.tagName === 'INPUT' && TEXT_TYPES.includes((el.getAttribute('type') || '').toLowerCase())) || el.tagName === 'TEXTAREA');
const visible = (el) => !!el && el.isConnected && !el.disabled && el.getClientRects().length > 0; // sem getComputedStyle: é chamado para cada item a cada tecla
const rectOf = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
const inNav = (el) => !!el.closest('.m-tabs');

function topLayer() {
  const ls = [...document.querySelectorAll(LAYERS)].filter(visible);
  return ls.length ? ls[ls.length - 1] : document.getElementById('app');
}
function focusables(layer) {
  if (!layer) return [];
  return [...layer.querySelectorAll(FOCUSABLE)].filter((el) => {
    if (el.matches(SKIP) || !visible(el)) return false;
    const up = el.parentElement && el.parentElement.closest(FOCUSABLE); // botão dentro de um cartão: o cartão é o alvo
    return !(up && layer.contains(up) && !up.matches(SKIP));
  });
}
// Assinatura do item, para reencontrá-lo depois que a tela é redesenhada.
function baseSig(el) {
  const data = Object.keys(el.dataset).filter((k) => k !== 'tries').sort().map((k) => k + '=' + el.dataset[k]).join('&');
  return el.tagName + '#' + el.id + '|' + data + (el.id || data ? '' : '|' + el.className.replace(/\s*tv-focus/, '') + '|' + (el.textContent || '').trim().slice(0, 40));
}
function sigOf(el, list) {
  const b = baseSig(el);
  let n = 0;
  for (const x of list) { if (x === el) break; if (baseSig(x) === b) n++; }
  return b + '~' + n;
}
function findSig(list, sig) {
  if (!sig) return null;
  const i = sig.lastIndexOf('~');
  const b = sig.slice(0, i), n = Number(sig.slice(i + 1));
  const same = list.filter((x) => baseSig(x) === b);
  return same[n] || same[same.length - 1] || null;
}

// Prateleira: o trilho desliza por `transform` (só composição, sem layout) até o cartão em foco caber na janela.
function slide(el) {
  const track = el.closest('.tv-track');
  if (activeTrack && activeTrack !== track) activeTrack.classList.remove('tv-active');
  activeTrack = track;
  if (!track) return;
  track.classList.add('tv-active'); // `will-change` só no trilho em uso
  const cur = track._x || 0, w = track.parentElement.clientWidth - 60, gap = 26;
  const left = el.offsetLeft, right = left + el.offsetWidth;
  let x = left - gap < cur ? left - gap : right + gap > cur + w ? right + gap - w : cur;
  x = Math.max(0, Math.min(Math.max(0, track.scrollWidth - w), x));
  if (x !== cur || !track._x) { track._x = x; track.style.transform = x ? `translate3d(${-x}px,0,0)` : ''; }
}

function setFocus(el, scroll = 'center', list = null) {
  if (!el) return;
  if (cur && cur !== el) cur.classList.remove('tv-focus');
  document.querySelectorAll('.tv-focus').forEach((x) => { if (x !== el) x.classList.remove('tv-focus'); });
  cur = el;
  el.classList.add('tv-focus');
  const layer = topLayer();
  curSig = sigOf(el, list || focusables(layer));
  if (layer && layer.id === 'app' && !inNav(el)) mem[ctx.screen()] = curSig; // o menu não conta: voltar a uma tela cai no conteúdo dela
  const act = document.activeElement;
  if (act && act !== document.body && act !== el && act.blur) act.blur(); // o foco "de verdade" não fica preso num botão antigo
  if (ctx.onFocus) ctx.onFocus(el); // o app monta mais cartões perto do foco, sem redesenhar a tela
  slide(el);
  if (!scroll || inNav(el)) return;
  if (el.closest('.hh, .sv-hero, .m-detail-hero, .m-topbar')) { window.scrollTo(0, 0); return; } // destaque: mostra a tela desde o topo
  try { el.scrollIntoView({ block: scroll, inline: scroll === 'nearest' ? 'nearest' : 'center', behavior: 'auto' }); } catch { el.scrollIntoView(); }
}

function defaultTarget(layer, list) {
  for (const sel of (layer.id === 'app' ? ctx.defaults() : [])) {
    const el = list.find((x) => x.matches(sel));
    if (el) return el;
  }
  return list.find((x) => !inNav(x)) || list[0] || null;
}

// Depois de qualquer redesenho: devolve o foco ao mesmo item, ao último desta tela ou ao item inicial dela.
function sync() {
  syncQueued = false;
  if (!TV) return;
  const scr = ctx.screen();
  const layer = topLayer();
  if (scr === 'player' && layer && layer.id === 'app') { if (cur) cur.classList.remove('tv-focus'); cur = null; lastScreen = scr; return; }
  const changed = scr !== lastScreen;
  lastScreen = scr;
  // campo de texto em uso: o redesenho da busca não pode tirar o foco dele (o teclado da TV fecharia a cada letra)
  const typing = document.activeElement;
  if (!changed && isText(typing) && visible(typing) && layer && layer.contains(typing)) { if (cur !== typing) setFocus(typing, false); return; }
  if (!changed && cur && visible(cur) && layer && layer.contains(cur)) { if (!cur.classList.contains('tv-focus')) cur.classList.add('tv-focus'); return; }
  const list = focusables(layer);
  if (!list.length) { cur = null; return; }
  let el = cur && !visible(cur) ? findSig(list, curSig) : null;
  const stayInNav = el && inNav(el); // trocou de tela pelo menu: o foco continua no menu
  if (!stayInNav && (changed || !el)) el = (layer.id === 'app' && findSig(list, mem[scr])) || el || defaultTarget(layer, list);
  setFocus(el, changed ? 'center' : 'nearest');
}
export function tvRefocus() { if (TV && !syncQueued) { syncQueued = true; Promise.resolve().then(sync); } }

function move(dir) {
  const layer = topLayer();
  if (!cur || !visible(cur) || !layer.contains(cur)) { sync(); if (cur) return; }
  const all = focusables(layer);
  if (!cur) { setFocus(defaultTarget(layer, all)); return; }
  const nav = inNav(cur);
  const group = all.filter((el) => inNav(el) === nav);
  const i = pickNext(rectOf(cur), group.map(rectOf), dir);
  if (i >= 0) { setFocus(group[i], 'center', all); return; }
  // troca entre o menu lateral e o conteúdo
  if (nav && dir === 'right') {
    const content = all.filter((el) => !inNav(el));
    setFocus(findSig(content, mem[ctx.screen()]) || defaultTarget(layer, content.length ? content : all));
  } else if (!nav && dir === 'left') {
    const tabs = all.filter(inNav);
    if (tabs.length) setFocus(tabs.find((x) => x.classList.contains('active')) || tabs[0]);
  }
}

function activate() {
  if (!cur || !visible(cur)) { sync(); return; }
  if (isText(cur)) { openOsk(cur); return; }
  cur.click();
}

// ---------------- teclado na tela ----------------
const ROWS = {
  full: ['1234567890', 'qwertyuiop', 'asdfghjkl-', 'zxcvbnm._@'],
  sym: ['!?#$%&*+=/', '\\:;,\'"()[]', '{}<>~^|`_-', '€£¥§°ªº¿¡·'],
  grid: ['abcdef', 'ghijkl', 'mnopqr', 'stuvwx', 'yz1234', '567890'],
};
const escAttr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Teclas como HTML. `layout: 'grid'` é o teclado compacto da busca; 'full' é o completo (e-mail, senha, chaves).
export function oskKeysHtml(st, t) {
  const grid = st.layout === 'grid';
  const rows = grid ? ROWS.grid : st.sym ? ROWS.sym : ROWS.full;
  const key = (ch) => { const c = st.shift && !st.sym ? ch.toUpperCase() : ch; return `<button class="tvk-key" data-osk="${escAttr(c)}">${escAttr(c)}</button>`; };
  const act = (id, label, cls = '') => `<button class="tvk-key tvk-act ${cls}" data-osk="${id}">${label}</button>`;
  return `<div class="tvk-keys ${grid ? 'grid' : 'full'}">
    ${rows.map((r) => `<div class="tvk-row">${[...r].map(key).join('')}</div>`).join('')}
    <div class="tvk-row tvk-actions">
      ${grid ? '' : act('shift', '⇧', st.shift ? 'on' : '') + act('sym', st.sym ? 'abc' : '#+=', st.sym ? 'on' : '')}
      ${act('space', t('m.tv.kb.space'), 'wide')}${act('back', '⌫')}${act('clear', t('m.tv.kb.clear'))}
      ${grid ? '' : act('ok', 'OK', 'primary')}
    </div>
  </div>`;
}
// Aplica uma tecla ao estado { value, shift, sym }. Devolve 'ok' quando a pessoa terminou.
export function oskPress(st, key) {
  if (key === 'shift') st.shift = !st.shift;
  else if (key === 'sym') st.sym = !st.sym;
  else if (key === 'space') st.value += ' ';
  else if (key === 'back') st.value = [...st.value].slice(0, -1).join('');
  else if (key === 'clear') st.value = '';
  else if (key === 'ok') return 'ok';
  else st.value += key;
  return '';
}

let osk = null; // teclado aberto por cima da tela, ligado a um campo pelo id
function oskPaint(keys) {
  const el = document.getElementById('tvk');
  if (!el) return;
  const shown = osk.mask ? '•'.repeat(Math.max(0, [...osk.value].length - 1)) + [...osk.value].slice(-1).join('') : osk.value;
  el.querySelector('#tvk-val').textContent = shown;
  if (keys) { el.querySelector('#tvk-keys').innerHTML = oskKeysHtml(osk, ctx.t); tvRefocus(); }
}
function oskApply(key) {
  const before = osk.shift + '|' + osk.sym;
  const done = oskPress(osk, key);
  const input = document.getElementById(osk.id);
  if (input && input.value !== osk.value) { input.value = osk.value; input.dispatchEvent(new Event('input', { bubbles: true })); }
  if (done) { closeOsk(); return; }
  oskPaint(before !== osk.shift + '|' + osk.sym);
}
export function openOsk(input) {
  if (!input.id) input.id = 'tvk-target';
  closeOsk();
  osk = { id: input.id, value: input.value || '', shift: false, sym: false, layout: 'full', mask: input.type === 'password' };
  const el = document.createElement('div');
  el.id = 'tvk'; el.className = 'tvk-back'; el.setAttribute('data-tv-layer', '');
  el.innerHTML = `<div class="tvk-panel"><div class="tvk-label">${escAttr(input.getAttribute('aria-label') || input.placeholder || '')}</div>
    <div class="tvk-field"><span id="tvk-val"></span><i class="tvk-caret"></i></div><div id="tvk-keys"></div></div>`;
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-osk]'); if (b) oskApply(b.dataset.osk); });
  document.body.appendChild(el);
  oskPaint(true);
}
export function closeOsk() {
  if (!osk) return false;
  const id = osk.id;
  osk = null;
  document.getElementById('tvk')?.remove();
  cur = null;
  const input = document.getElementById(id);
  if (input && visible(input)) setFocus(input, 'nearest'); else tvRefocus();
  return true;
}

// ---------------- teclas ----------------
const printable = (e) => (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey ? e.key : '');

// ---------------- medidor (?tv=1&fps=1) ----------------
// Quadros por segundo, pior quadro do último segundo, tempo da última tecla até a tela pintar e nós no DOM.
const meter = { on: false, keyMs: 0 };
function startMeter() {
  meter.on = true;
  const el = document.createElement('div');
  el.className = 'tv-fps';
  document.body.appendChild(el);
  let last = performance.now(), mark = last, n = 0, worst = 0;
  const loop = (t) => {
    const d = t - last; last = t; n++;
    if (d > worst) worst = d;
    if (t - mark >= 1000) {
      const mem = performance.memory ? ` · ${Math.round(performance.memory.usedJSHeapSize / 1048576)} MB` : '';
      el.textContent = `${Math.round((n * 1000) / (t - mark))} fps · pior ${Math.round(worst)} ms · tecla ${Math.round(meter.keyMs)} ms · ${document.getElementsByTagName('*').length} nós · ${document.images.length} img${mem}`;
      mark = t; n = 0; worst = 0;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

function onKey(e) {
  if (meter.on) { const t0 = performance.now(); requestAnimationFrame(() => requestAnimationFrame(() => { meter.keyMs = performance.now() - t0; })); }
  const a = keyAction(e);
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (osk) { // teclado na tela aberto: o teclado físico também escreve
    const ch = printable(e);
    if (a === 'back') { closeOsk(); stop(); }
    else if (a === 'backspace') { oskApply('back'); stop(); }
    else if (a === 'ok' || ['left', 'right', 'up', 'down'].includes(a)) { if (a === 'ok') activate(); else move(a); stop(); }
    else if (ch) { oskApply(ch === ' ' ? 'space' : ch); stop(); }
    return;
  }
  const act = document.activeElement;
  if (isText(act)) { // campo em uso com o teclado da própria TV (ou um teclado físico): não atrapalha
    if (a === 'back') { act.blur(); stop(); }
    return;
  }
  if (ctx.playerKey && ctx.screen() === 'player' && topLayer().id === 'app') {
    if (a && ctx.playerKey(a, e)) stop();
    return;
  }
  if (ctx.type) { // tela de busca: digitar direto também funciona
    const ch = printable(e);
    if (ch && ch !== ' ' && ctx.type(ch)) { stop(); return; }
    if (a === 'backspace' && ctx.type('', true)) { stop(); return; }
  }
  if (!a) return;
  if (['left', 'right', 'up', 'down'].includes(a)) { move(a); stop(); }
  else if (a === 'ok') { activate(); stop(); }
  else if (a === 'back' || a === 'backspace' || a === 'stop') { if (ctx.back()) stop(); }
}
function onKeyUp(e) {
  if (!osk && ctx.playerKeyUp && ctx.screen() === 'player') ctx.playerKeyUp(keyAction(e), e);
}

function fit() {
  const z = Math.max(0.5, window.innerWidth / CANVAS);
  document.body.style.zoom = String(z);
  document.body.style.setProperty('--tv-h', Math.round(window.innerHeight / z) + 'px');
}

// `hooks`: { screen(), defaults(), back(), t } e, enquanto o player está aberto, playerKey/playerKeyUp.
export function tvInit(hooks) {
  if (!TV) return;
  ctx = Object.assign(ctx, hooks);
  document.documentElement.classList.add('tv');
  document.body.classList.add('tv');
  // Movimento reduzido é o padrão na TV (processador fraco); `?motion=1` liga as transições e `?motion=0` desliga.
  const mo = /[?&]motion=([01])/.exec(location.search);
  if (mo) { try { localStorage.setItem('lectern-tv-motion', mo[1]); } catch {} }
  let motion = '0';
  try { motion = localStorage.getItem('lectern-tv-motion') || '0'; } catch {}
  if (motion !== '1') document.body.classList.add('tv-calm');
  if (/[?&]fps=1/.test(location.search)) startMeter();
  fit();
  window.addEventListener('resize', fit);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKeyUp, true);
  new MutationObserver(tvRefocus).observe(document.body, { childList: true, subtree: true });
  // Clique do ponteiro num campo de texto: abre o teclado do app, como o OK do controle. O teclado da própria TV
  // fecha quando o ponteiro vai até ele, então o campo nem chega a receber o foco de verdade.
  window.addEventListener('mousedown', (e) => { if (isText(e.target)) e.preventDefault(); }, true);
  window.addEventListener('click', (e) => {
    if (!isText(e.target)) return;
    e.preventDefault();
    e.target.blur();
    setFocus(e.target, false);
    openOsk(e.target);
  }, true);
  // ponteiro (controle com cursor, mouse): o item sob o cursor ganha o foco, sem rolar a tela
  let lastMove = 0;
  window.addEventListener('mousemove', (e) => {
    if (e.timeStamp - lastMove < 80) return;
    lastMove = e.timeStamp;
    if (isText(document.activeElement)) return; // digitando: o ponteiro que passa por cima de outro item não fecha o teclado
    const el = e.target.closest && e.target.closest(FOCUSABLE);
    const layer = topLayer();
    if (el && el !== cur && layer.contains(el) && focusables(layer).includes(el)) setFocus(el, false);
  });
  tvRefocus();
}
export function tvSet(hooks) { Object.assign(ctx, hooks); }
