'use strict';
// Atualização por dentro do app: a mesma faixa aparece no topo da tela e em Conta > Sobre. Quem baixa, confere e abre o
// instalador é o processo principal (src/updater.js); aqui cada passo depende de um clique. Carregado depois de app.js.

let upd = null;                     // { name, url, notes, can } da versão nova
let updSt = { st: 'idle' };         // idle | run | ready | err
const RELEASES_PAGE = 'https://github.com/wanderalvess/Lectern-fork/releases';
api.onEvent((ev) => {
  if (ev.type !== 'update') return;
  const moved = ev.st !== updSt.st;
  updSt = ev;
  if (moved && ev.st !== 'idle' && ev.st !== 'run') updHide(false); // terminou ou falhou: a faixa volta
  paintUpd(!moved);
});

async function lookForUpdate(strict) {
  const u = await api.checkUpdate(!!strict);
  upd = u; if (u && u.state) updSt = u.state;
  paintUpd();
  return u;
}
const updHide = (on) => { updHide.on = on; };
const updPct = () => (updSt.size ? Math.min(99, Math.floor((updSt.got / updSt.size) * 100)) : 0);
const updRun = () => `${t('upd.running', { v: upd.name })}${updSt.size ? ` ${updPct()}% · ${fmtSize(updSt.got) || '0 KB'} / ${fmtSize(updSt.size)}` : ''}`;
const RETRY_UPD = ['UPD_NET', 'UPD_SPACE', 'UPD_DISK', 'UPD_HASH_BAD', 'UPD_SIZE'];
function updHtml(full) {
  const btn = (act, key, cls = '') => `<button class="btn small ${cls}" data-upd-do="${act}">${esc(t(key))}</button>`;
  const s = upd.can ? updSt.st : 'idle';
  if (s === 'run') return `<div class="upd-t"><b data-upd-run>${esc(updRun())}</b><div class="thin"><i style="width:${updPct()}%"></i></div></div>${btn('cancel', 'dl.cancel')}`;
  if (s === 'ready') return `<div class="upd-t"><b>${esc(t('upd.ready', { v: upd.name }))}</b><small>${esc(t('upd.readyD'))}</small></div>${btn('install', 'upd.install', 'primary')}`;
  if (s === 'err') return `<div class="upd-t"><b>${esc(t('upd.failed'))}</b><small>${esc(t('upd.e.' + (/^UPD_[A-Z_]+$/.test(updSt.err) && 'upd.e.' + updSt.err in STRINGS.en ? updSt.err : 'UPD_NET')))}</small></div>${RETRY_UPD.includes(updSt.err) ? btn('get', 'off.retry') : ''}${btn('page', 'upd.page', 'primary')}`;
  return `<div class="upd-t"><b>${esc(t('upd.title', { v: upd.name }))}</b>${upd.notes ? `<small class="${full ? '' : 'clip'}">${esc(upd.notes)}</small>` : ''}</div>${upd.can ? btn('page', 'upd.see') + btn('get', 'upd.get', 'primary') : btn('page', 'upd.btn', 'primary')}`;
}
// Na faixa do topo e em cada [data-upd] da tela. `light`: o download só andou, então os botões ficam como estão.
function paintUpd(light) {
  const bar = $('#updBar'), spots = $$('[data-upd]');
  bar.classList.toggle('hidden', !upd || !!updHide.on);
  if (!upd) { bar.innerHTML = ''; spots.forEach((x) => { x.innerHTML = ''; }); return; }
  if (light && updSt.st === 'run') {
    $$('[data-upd-run]').forEach((x) => { x.textContent = updRun(); $('.thin i', x.parentElement).style.width = updPct() + '%'; });
    return;
  }
  bar.innerHTML = updHtml(false) + `<button class="btn small upd-x" data-upd-do="hide" title="${esc(t('v.close'))}" aria-label="${esc(t('v.close'))}">${I.close}</button>`;
  spots.forEach((x) => { x.innerHTML = `<div class="set-group"><div class="set-row">${updHtml(true)}</div></div>`; });
}
async function installUpd(force) {
  try { await api.updateInstall(force); } catch (e) {
    const m = String(e.message || '');
    if (/UPD_BUSY/.test(m)) { if (confirm(t('upd.busyQ'))) return installUpd(true); return; }
    if (/UPD_OPEN/.test(m)) toast(t('upd.e.UPD_OPEN'), 8000); // o resto já virou aviso na faixa
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-upd-do]'); if (!b || !upd) return;
  const a = b.dataset.updDo;
  if (a === 'get') api.updateDownload().catch(() => {});
  else if (a === 'cancel') api.updateCancel().catch(() => {});
  else if (a === 'install') { b.disabled = true; installUpd(false).finally(() => { b.disabled = false; }); }
  else if (a === 'page') api.openExternal(upd.url || RELEASES_PAGE);
  else if (a === 'hide') { updHide(true); paintUpd(); }
});
