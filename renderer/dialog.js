'use strict';
// Janela por cima da tela (controle da TV e atalhos) e o painel de atalhos, aberto por "?" ou pelos botões [data-keys].
// As teclas são ouvidas antes de todas as telas: com uma janela aberta, nada do que está atrás responde. Carregado depois de app.js.

const dialogs = [];
// onKey(e) devolve true quando já cuidou da tecla. Devolve { el, close }.
function openDialog({ cls = '', label, html, onKey, onClose }) {
  const back = document.activeElement, box = document.createElement('div');
  box.className = 'sheet dlg';
  box.innerHTML = `<div class="sheet-box ${cls}" role="dialog" aria-modal="true" tabindex="-1" aria-label="${esc(label)}"><button class="sheet-x" data-dx title="${esc(t('v.close'))}" aria-label="${esc(t('v.close'))}">${I.close}</button>${html}</div>`;
  const d = {
    el: box, onKey,
    close() {
      const i = dialogs.indexOf(d); if (i < 0) return;
      dialogs.splice(i, 1); box.remove();
      if (back && back.isConnected) back.focus({ preventScroll: true });
      if (onClose) onClose();
    },
  };
  box.addEventListener('click', (e) => { if (e.target === box || e.target.closest('[data-dx]')) d.close(); });
  // Leitor em tela cheia: só o que está dentro dele aparece. O vídeo em tela cheia não aceita nada por cima: sai antes.
  const full = document.fullscreenElement;
  if (full && full.tagName === 'VIDEO') document.exitFullscreen().catch(() => {});
  (full && full.tagName !== 'VIDEO' ? full : document.body).appendChild(box);
  dialogs.push(d);
  $('.sheet-box', box).focus({ preventScroll: true }); // na janela, não no ×: o Espaço não pode fechar sem querer
  return d;
}

const isTyping = () => { const a = document.activeElement; return !!a && (/TEXTAREA|SELECT/.test(a.tagName) || (a.tagName === 'INPUT' && !/checkbox|range|button/.test(a.type)) || a.isContentEditable); };
window.addEventListener('keydown', (e) => {
  const d = dialogs[dialogs.length - 1], app = KeysLogic.actionOf('app', e);
  if (!d && e.key === 'Escape' && $('#castMenu')) { e.preventDefault(); e.stopPropagation(); closeCastMenu(); $('#btnCast').focus(); return; }
  if (!d) { if (app === 'keys' && state.entered && !isTyping()) { e.preventDefault(); e.stopPropagation(); openKeys(); } return; }
  e.stopPropagation();
  if (e.key === 'Tab') {
    const all = $$('button,input,select,a[href],summary', d.el).filter((x) => !x.disabled && x.offsetParent), i = all.indexOf(document.activeElement);
    if (all.length) { e.preventDefault(); all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus(); }
  } else if (app === 'keys') { e.preventDefault(); openKeys(); }
  else if (d.onKey && d.onKey(e)) e.preventDefault();
  else if (e.key === 'Escape') { e.preventDefault(); d.close(); }
}, true);

// ---------- atalhos de teclado
let keysDlg = null;
// Onde a pessoa está agora: a parte do painel que vem primeiro.
function keysHere() {
  if ($('.pv')) return 'photo';
  if (tvCtl) return 'tv';
  if (reader) return reader.src && reader.src.kind === 'text' ? 'text' : 'pages';
  if (state.view && state.view.type === 'course') return cast ? 'cast' : 'player';
  return 'app';
}
function openKeys() {
  if (keysDlg) return keysDlg.close();
  const here = keysHere(), order = [here, ...['app', 'player', 'cast', 'tv', 'pages', 'text', 'photo'].filter((k) => k !== here)];
  const row = (r) => `<div class="ks-row"><span class="ks-k">${r.groups.map((g) => g.map((k) => `<kbd>${esc(k)}</kbd>`).join('')).join(`<i>${esc(t('k.or'))}</i>`)}</span><span>${esc(r.label)}</span></div>`;
  const part = (k) => `<section class="ks-sec${k === here ? ' here' : ''}"><h3>${esc(t('k.in.' + k))}${k === here && k !== 'app' ? `<em>${esc(t('k.here'))}</em>` : ''}</h3>${KeysLogic.rowsOf(k, t).map(row).join('')}</section>`;
  keysDlg = openDialog({ cls: 'keys-box', label: t('rd.keys'), onClose: () => { keysDlg = null; }, html: `<header><h2>${esc(t('rd.keys'))}</h2><p class="muted">${esc(t('k.intro'))}</p></header><div class="ks-grid">${order.map(part).join('')}</div>` });
}
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-keys]')) { $('#userMenu').classList.add('hidden'); openKeys(); } });
const KEYS_SVG = svgIcon('<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14h9"/>');
const keysBtn = () => `<button class="btn small keys-btn" data-keys title="${esc(t('rd.keys'))} (?)" aria-label="${esc(t('rd.keys'))}">${KEYS_SVG}</button>`;
