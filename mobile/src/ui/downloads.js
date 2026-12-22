// Vídeos e áudios baixados para ver/ouvir sem internet e abrir na hora.
// Quem baixa é a página (Telegram no WebView), um item por vez, em pedaços de baixa prioridade; o plugin nativo `Downloads`
// grava os pedaços num arquivo da pasta do app e o player toca esse arquivo direto (sem Service Worker, sem rede).
// Retomar: o arquivo guarda o que já veio; ao recomeçar, continua do último pedaço inteiro.
// Sem Wi-Fi (e com "Baixar só no Wi-Fi" ligado), os itens esperam o Wi-Fi, salvo os que o usuário liberou nos dados móveis.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { onWifi } from './comic-cover.js';

const IDX = 'lectern.dl';
const WIFI = 'lectern.dlWifi';
const SPARE = 200 * 1024 * 1024; // espaço livre que sempre sobra no aparelho
const native = Capacitor.getPlatform() === 'android' ? registerPlugin('Downloads') : null;
// No navegador (tela de teste com dados de exemplo) o mock pode oferecer um armazenamento em memória.
const B = () => native || (typeof window !== 'undefined' && window.__lecternDlBackend) || null;

let api = null;
let idx = {};
try { idx = JSON.parse(localStorage.getItem(IDX) || '{}'); } catch { idx = {}; }
const listeners = new Set();
const cancelled = new Set();
let running = null; // chave do item baixando agora
let saveT = null;
let waitT = null;

// Vídeo do computador (canal "pc:...") tem id de texto; o do Telegram é número.
const idOf = (cid, v) => (String(cid).startsWith('pc:') ? String(v) : Number(v));
export const dlKey = (cid, id) => cid + ':' + id;
export const dlSupported = () => !!B();
export const dlGet = (cid, id) => idx[dlKey(cid, id)] || null;
export const dlAll = () => Object.values(idx);
export const dlOnChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const dlWifiOnly = () => localStorage.getItem(WIFI) !== '0';
export function dlSetWifiOnly(on) { try { localStorage.setItem(WIFI, on ? '1' : '0'); } catch {} pump(); }
export const dlDoneSize = () => dlAll().reduce((s, e) => s + (e.st === 'done' ? e.size || 0 : e.got || 0), 0);
export const dlBusy = () => dlAll().filter((e) => e.st === 'queued' || e.st === 'run' || e.st === 'wait');

function save(now) {
  const w = () => { saveT = null; try { localStorage.setItem(IDX, JSON.stringify(idx)); } catch {} };
  if (now) { clearTimeout(saveT); w(); } else if (!saveT) saveT = setTimeout(w, 1500);
}
function changed() { listeners.forEach((fn) => { try { fn(); } catch {} }); }

const EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac' };
const fileName = (e) => `${String(e.cid).replace(/[^A-Za-z0-9-]/g, '_')}_${e.id}.${EXT[e.mime] || (String(e.mime).startsWith('audio/') ? 'mp3' : 'mp4')}`;

// No celular o player usa o mesmo endereço do streaming (Service Worker) e a ponte em adapters/media.js lê do arquivo
// (dlLocal/dlRead): o servidor de arquivos do Capacitor ignora o início do trecho pedido, então pular no vídeo falharia.
// Só a tela de teste (armazenamento em memória com `url`) devolve uma URL direta aqui.
export function dlUrl(cid, id) {
  const e = dlLocal(cid, id);
  const b = B();
  return e && b && b !== native && b.url ? b.url(e.file) : null; // no Android o plugin não tem url(): lê pelo Service Worker
}

// Item inteiro no aparelho ({ file, size, mime }) ou null.
export function dlLocal(cid, id) {
  const e = dlGet(cid, id);
  return e && e.st === 'done' && e.file && e.size ? e : null;
}

// Tira do índice o que está marcado como baixado mas já não existe (ou ficou menor) no aparelho (limpou o armazenamento, apagou a pasta).
export async function dlVerify() {
  const b = B();
  if (!b || !b.stat) return;
  let ch = false;
  for (const e of dlAll().filter((x) => x.st === 'done' && x.file)) {
    try {
      const st = await b.stat({ name: e.file });
      if (!st || !st.exists || (e.size && Number(st.size) < e.size)) { delete idx[dlKey(e.cid, e.id)]; ch = true; }
    } catch {}
  }
  if (ch) { save(true); changed(); }
}

// Bytes [start, end] (inclusive) do arquivo baixado, em pedaços.
export async function* dlRead(e, start, end, step = 512 * 1024) {
  const b = B();
  for (let off = start; off <= end; off += step) {
    const r = await b.read({ name: e.file, offset: off, length: Math.min(step, end - off + 1) });
    const bin = atob(r.data); const buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i); // fetch('data:') é barrado pela CSP
    if (!buf.byteLength) return;
    yield buf;
  }
}

export async function dlSpace() {
  try { return await B().space(); } catch { return null; }
}

// Chamado uma vez ao abrir o app: confere o índice com os arquivos e retoma a fila.
export async function dlInit(a) {
  if (api) return;
  api = a;
  const b = B();
  if (!b) return;
  try {
    const files = new Map(((await b.list()).files || []).map((f) => [f.name, f.size]));
    const known = new Set();
    for (const [k, e] of Object.entries(idx)) {
      if (e.file) known.add(e.file);
      if (e.st === 'run') e.st = 'queued';
      if (e.st === 'done' && !files.has(e.file)) delete idx[k]; // apagado por fora (limpeza do sistema)
      else if (e.file && files.has(e.file) && e.st !== 'done') e.got = files.get(e.file);
    }
    for (const name of files.keys()) if (!known.has(name)) b.remove({ name }).catch(() => {}); // sobra sem índice
  } catch {}
  save(true);
  changed();
  pump();
  window.addEventListener('online', () => pump());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pump(); });
}

// items: [{ cid, id, kind: 'video'|'audio', title, course, size }]. `data` = pode usar os dados móveis.
export function dlAdd(items, { data = false } = {}) {
  for (const it of items) {
    const k = dlKey(it.cid, it.id);
    const cur = idx[k];
    if (cur && (cur.st === 'done' || cur.st === 'run')) continue;
    idx[k] = { ...(cur || {}), cid: it.cid, id: it.id, kind: it.kind || 'video', title: it.title || '', course: it.course || '', size: it.size || (cur && cur.size) || 0, got: (cur && cur.got) || 0, st: 'queued', data: !!data || !!(cur && cur.data), at: Date.now(), err: '' };
    cancelled.delete(k);
  }
  save(true); changed(); pump();
}

// Remove da fila e apaga o arquivo (baixado ou pela metade).
export async function dlRemove(keys) {
  for (const k of [].concat(keys)) {
    const e = idx[k];
    if (!e) continue;
    if (running === k) cancelled.add(k);
    delete idx[k];
    if (e.file) { try { await B().remove({ name: e.file }); } catch {} }
  }
  save(true); changed();
}

export const dlRetry = (k) => { const e = idx[k]; if (e) { e.st = 'queued'; e.err = ''; save(true); changed(); pump(); } };

// ---------- botão de baixar (vídeos e áudio) ----------
// Um botão por item: baixar / progresso / esperando Wi-Fi / baixado / erro. Atualiza sozinho conforme o download anda.
const SVG = {
  dl: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/></svg>',
  ok: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.8"/></svg>',
  wait: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  err: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><circle cx="12" cy="16.5" r=".6" fill="currentColor"/></svg>',
};
const escA = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let T = (k) => k;

function ring(pct) {
  const r = 9, c = 2 * Math.PI * r;
  return `<svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="${r}" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="2.4"/><circle cx="12" cy="12" r="${r}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="${(c * pct / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 12 12)"/></svg>`;
}
function btnState(e) {
  if (!e) return { cls: '', inner: SVG.dl, label: T('m.dl.get') };
  const pct = e.size ? Math.floor((e.got || 0) / e.size * 100) : 0;
  if (e.st === 'done') return { cls: 'done', inner: SVG.ok, label: T('m.dl.done') };
  if (e.st === 'run') return { cls: 'run', inner: ring(pct), label: T('m.dl.running', { pct }) };
  if (e.st === 'wait') return { cls: 'wait', inner: SVG.wait, label: T('m.dl.waitWifi') };
  if (e.st === 'err') return { cls: 'err', inner: SVG.err, label: T('m.dl.error') };
  return { cls: 'queued', inner: pct ? ring(pct) : SVG.wait, label: T('m.dl.queued') };
}

// it = { cid, id, kind, title, course, size }
export function dlButton(it) {
  if (!dlSupported()) return '';
  const s = btnState(dlGet(it.cid, it.id));
  return `<button class="m-icon-btn m-dl-btn ${s.cls}" data-dl-cid="${escA(it.cid)}" data-dl-mid="${it.id}" data-dl-kind="${escA(it.kind || 'video')}" data-dl-title="${escA(it.title)}" data-dl-course="${escA(it.course || '')}" data-dl-size="${Number(it.size) || 0}" aria-label="${escA(s.label)}" title="${escA(s.label)}">${s.inner}</button>`;
}

function paintButtons() {
  document.querySelectorAll('[data-dl-mid]').forEach((el) => {
    const s = btnState(dlGet(el.dataset.dlCid, idOf(el.dataset.dlCid, el.dataset.dlMid)));
    el.className = 'm-icon-btn m-dl-btn ' + s.cls;
    el.setAttribute('aria-label', s.label); el.title = s.label;
    if (el.innerHTML !== s.inner) el.innerHTML = s.inner;
  });
}

import { fmtBytes as fmtSize } from './comic-cache.js'; // o mesmo formato da tela de Armazenamento

// Pedir para baixar (um ou vários). Fora do Wi-Fi com "só no Wi-Fi" ligado, pergunta se usa os dados móveis.
export async function dlRequest(items) {
  items = items.filter((it) => { const e = dlGet(it.cid, it.id); return !e || e.st === 'err'; });
  if (!items.length) return;
  let data = false;
  if (dlWifiOnly() && !(await onWifi())) {
    const size = items.reduce((s, it) => s + (Number(it.size) || 0), 0);
    data = confirm(size ? T('m.dl.dataAsk', { size: fmtSize(size) }) : T('m.dl.dataAskNoSize'));
  }
  dlAdd(items, { data });
}

// Liga os botões (uma vez): clique é tratado aqui antes do clique da linha (que tocaria o item).
export function dlUiSetup(t) {
  T = t;
  if (dlUiSetup.done) return;
  dlUiSetup.done = true;
  dlOnChange(paintButtons);
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest && ev.target.closest('[data-dl-mid]');
    if (!el) return;
    ev.stopPropagation(); ev.preventDefault();
    const d = el.dataset;
    const it = { cid: d.dlCid, id: idOf(d.dlCid, d.dlMid), kind: d.dlKind, title: d.dlTitle, course: d.dlCourse, size: Number(d.dlSize) || 0 };
    const e = dlGet(it.cid, it.id);
    const k = dlKey(it.cid, it.id);
    if (!e) dlRequest([it]);
    else if (e.st === 'err') { if (e.err === 'space') alert(T('m.dl.noSpace')); dlRetry(k); }
    else if (e.st === 'done') { if (confirm(T('m.dl.confirmDelete', { title: it.title || e.title }))) dlRemove(k); }
    else if (confirm(T('m.dl.confirmCancel', { title: it.title || e.title }))) dlRemove(k);
  }, true);
}

const toB64 = (u8) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => { const s = String(r.result); res(s.slice(s.indexOf(',') + 1)); };
  r.onerror = () => rej(r.error);
  r.readAsDataURL(new Blob([u8]));
});

async function netOk(e) { return e.data || !dlWifiOnly() || onWifi(); }

let lastNote = 0;
function notify(force) {
  const b = B();
  if (!b || !b.keep) return;
  const busy = dlBusy();
  if (!running || !busy.length) { b.keep({ on: false }).catch(() => {}); return; }
  if (!force && Date.now() - lastNote < 1500) return;
  lastNote = Date.now();
  const e = idx[running];
  const pct = e && e.size ? Math.floor(e.got / e.size * 100) : -1;
  b.keep({ on: true, title: busy.length > 1 ? `Baixando (${busy.length})` : 'Baixando', text: e ? e.title : '', pct }).catch(() => {});
}

let pumping = false;
async function pump() {
  if (pumping || !api || !B()) return;
  pumping = true;
  clearTimeout(waitT); waitT = null;
  try {
    for (;;) {
      const queue = dlAll().filter((e) => e.st === 'queued' || e.st === 'wait').sort((a, b) => a.at - b.at);
      let next = null;
      let dirty = false;
      for (const e of queue) {
        const ok = await netOk(e);
        if (ok && !next) next = e;
        const st = ok ? 'queued' : 'wait'; // "esperando o Wi-Fi" só para quem de fato espera
        if (e.st !== st) { e.st = st; dirty = true; }
      }
      if (dirty) { save(); changed(); }
      if (!next) break;
      await runOne(next);
    }
  } finally {
    pumping = false; running = null; notify(true);
    // itens esperando o Wi-Fi: confere de tempos em tempos
    if (dlAll().some((e) => e.st === 'wait')) waitT = setTimeout(pump, 30000);
  }
}

async function runOne(e) {
  const k = dlKey(e.cid, e.id);
  const b = B();
  running = k; e.st = 'run'; e.err = ''; save(); changed(); notify(true);
  try {
    if (!e.mime || !e.size) { const info = await api.mediaInfo(e.cid, e.id); e.mime = info.mime; e.size = info.size; }
    e.file = e.file || fileName(e);
    const sp = await dlSpace();
    if (sp && sp.free < (e.size - (e.got || 0)) + SPARE) throw new Error('space');
    const st = await b.stat({ name: e.file });
    const have = st && st.exists ? Number(st.size) : 0;
    const CH = e.chunk || 512 * 1024;
    const from = Math.floor(have / CH);
    e.got = from * CH;
    let n = 0;
    for await (const c of api.downloadChunks(e.cid, e.id, from)) {
      if (cancelled.has(k) || !idx[k]) { cancelled.delete(k); b.remove({ name: e.file }).catch(() => {}); return; }
      e.chunk = c.chunk; e.size = c.size;
      const u8 = c.buf instanceof Uint8Array ? c.buf : new Uint8Array(c.buf);
      await b.write({ name: e.file, offset: c.i * c.chunk, data: await toB64(u8) });
      e.got = c.i * c.chunk + u8.length;
      save(); changed(); notify();
      // Saiu do Wi-Fi no meio: para e espera (o que já veio fica guardado).
      if (++n % 8 === 0 && !(await netOk(e))) { e.st = 'wait'; save(true); changed(); return; }
    }
    if (!idx[k]) { b.remove({ name: e.file }).catch(() => {}); return; }
    if (e.got < e.size) throw new Error('incompleto');
    if (b.prepare) await b.prepare({ name: e.file }).catch(() => {});
    e.st = 'done'; e.at = Date.now(); e.data = false;
  } catch (err) {
    if (!idx[k]) return;
    e.st = 'err'; e.err = String((err && err.message) || err).slice(0, 120);
  } finally {
    save(true); changed();
  }
}
