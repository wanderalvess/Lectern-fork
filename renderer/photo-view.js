'use strict';
// Foto em tela cheia: zoom com a roda do mouse, os botões ou dois cliques, arrastar, setas e salvar no computador.
// Usada pelo Explorar e pela foto de uma notícia. A conta do zoom está em explore-logic.js.

function openPhotos(list, i) {
  const back = document.activeElement;
  const btn = (k, title, d) => `<button class="icon-btn" data-pv="${k}" title="${esc(title)}" aria-label="${esc(title)}"><svg viewBox="0 0 24 24">${d}</svg></button>`;
  const box = document.createElement('div');
  box.className = 'ex-modal pv ds-on-media';
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', t('exp.photo'));
  box.innerHTML = `<div class="pv-top"><span class="pv-n"></span><span class="spacer"></span>${btn('out', t('rd.zoomOut'), '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/>')}<button class="pv-pct" data-pv="reset" title="${esc(t('rd.zoomReset'))}">100%</button>${btn('in', t('rd.zoomIn'), '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6M11 8v6"/>')}${btn('save', t('exp.save'), '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>')}${btn('close', t('exp.close'), '<path d="M6 6l12 12M18 6 6 18"/>')}</div>
    <div class="pv-stage"></div><button class="ex-nav prev" data-pv="prev" aria-label="${esc(t('comics.prev'))}">‹</button><button class="ex-nav next" data-pv="next" aria-label="${esc(t('comics.next'))}">›</button><div class="pv-cap"></div>`;
  const stage = $('.pv-stage', box);
  let z = { ...XL.FIT }, img = null, dim = { w: 0, h: 0 }, run = 0, drag = null;

  const area = () => ({ w: stage.clientWidth, h: stage.clientHeight });
  function apply(smooth) {
    if (img) { img.style.transition = smooth ? 'transform .16s ease' : 'none'; img.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.s})`; }
    stage.classList.toggle('zoomed', z.s > 1);
    $('.pv-pct', box).textContent = Math.round(z.s * 100) + '%';
  }
  // Foto inteira na área; a definitiva não passa do tamanho real, a miniatura estica até a grande chegar.
  function fit() {
    if (!img || !img.naturalWidth) return;
    const a = area(), n = list[i], w = n.w || img.naturalWidth, h = n.h || img.naturalHeight, full = img.dataset.big || (n.w && n.h);
    const k = Math.min(a.w / w, a.h / h, full ? 1 : Infinity);
    dim = { w: w * k, h: h * k };
    img.style.width = dim.w + 'px'; img.style.height = dim.h + 'px';
    z = XL.clampPan(z, a, dim); apply();
  }
  function put(el, big) {
    if (big) el.dataset.big = '1';
    el.alt = list[i].caption || ''; el.draggable = false;
    stage.replaceChildren(el); img = el; fit();
  }
  function show() {
    const mine = ++run, n = list[i];
    z = { ...XL.FIT }; img = null; drag = null;
    stage.innerHTML = '<span class="spinner"></span>'; apply();
    $('.pv-n', box).textContent = list.length > 1 ? `${i + 1} / ${list.length}` : '';
    $('.pv-cap', box).textContent = n.caption || ''; $('.pv-cap', box).hidden = !n.caption;
    $('.prev', box).hidden = i === 0; $('.next', box).hidden = i >= list.length - 1;
    const small = new Image(), big = new Image();
    let failed = 0;
    const bad = () => { if (mine === run && ++failed === 2) stage.innerHTML = `<p class="pv-msg">${esc(t(state.offline ? 'exp.noPhoto' : 'exp.err'))}</p>`; };
    small.onload = () => { if (mine === run && !img) put(small); };
    big.onload = () => { if (mine === run) put(big, true); };
    small.onerror = bad; big.onerror = bad;
    small.src = photoUrl(n); big.src = photoUrl(n, true);
    for (const x of [list[i + 1], list[i - 1]]) if (x) new Image().src = photoUrl(x);
  }
  const step = (d) => { if (list[i + d]) { i += d; show(); } };
  const zoom = (f, px = 0, py = 0, smooth) => { if (img) { z = XL.zoomAt(z, f, px, py, area(), dim); apply(smooth); } };
  const point = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
  async function save() {
    const b = $('[data-pv="save"]', box), n = list[i]; if (b.disabled) return; b.disabled = true;
    try { const p = await api.savePhoto(n.courseId, n.id, n.caption || ''); if (p) toast(t('toast.savedTo', { path: p }), 5000); } catch { toast(t('exp.saveErr'), 5000); }
    b.disabled = false;
  }
  function close() {
    run++; box.remove(); document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', fit);
    if (back && back.isConnected) back.focus({ preventScroll: true });
  }
  const acts = { in: () => zoom(1.4, 0, 0, true), out: () => zoom(1 / 1.4, 0, 0, true), reset: () => { z = { ...XL.FIT }; apply(true); }, prev: () => step(-1), next: () => step(1), save, close };
  function onKey(e) {
    const k = KeysLogic.actionOf('photo', e);
    if (k) { e.preventDefault(); e.stopPropagation(); acts[k](); }
    else if (e.key === 'Tab') { const all = $$('button', box).filter((b) => !b.hidden && !b.disabled), j = all.indexOf(document.activeElement); e.preventDefault(); all[(j + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus(); }
  }
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-pv]'); if (b) acts[b.dataset.pv](); });
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = point(e); zoom(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) / 400), x, y); }, { passive: false });
  stage.addEventListener('dblclick', (e) => { const [x, y] = point(e); if (z.s > 1) acts.reset(); else zoom(2.5, x, y, true); });
  stage.addEventListener('pointerdown', (e) => { if (e.button === 0) { drag = { x: e.clientX, y: e.clientY, zx: z.x, zy: z.y, moved: false, out: e.target === stage }; stage.setPointerCapture(e.pointerId); } });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (z.s > 1 && drag.moved) { stage.classList.add('drag'); z = XL.clampPan({ s: z.s, x: drag.zx + dx, y: drag.zy + dy }, area(), dim); apply(); }
  });
  const end = (e) => { const d = drag; drag = null; stage.classList.remove('drag'); if (e.type === 'pointerup' && d && d.out && !d.moved && z.s === 1) close(); }; // clicou fora da foto
  stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
  document.addEventListener('keydown', onKey, true); window.addEventListener('resize', fit);
  document.body.appendChild(box);
  show();
  $('[data-pv="close"]', box).focus();
}
