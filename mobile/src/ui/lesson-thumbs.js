// Miniatura de verdade nas aulas, episódios e filmes: a que o próprio Telegram guarda no arquivo do vídeo (~15 KB).
// Pede só o que está na tela, duas por vez, e para enquanto um vídeo toca. O que já veio fica no cache de imagens.
import { mcImage } from './media-cache.js';

const MAX_URLS = 400; // miniaturas abertas em memória; as demais voltam do cache do aparelho
const RETRY = 60 * 1000; // rede que falhou tenta de novo depois disso
const urls = new Map(); // "canal:aula" -> blob URL
const failed = new Map(); // "canal:aula" -> até quando não tentar
const visible = new Set();
let running = 0, io = null, opt = null;

export const lessonThumb = (cid, id) => urls.get(cid + ':' + id) || '';
// Vídeo sem miniatura não vai ganhar uma: não insiste. Erro de rede, sim.
export const retryAt = (err, now) => (/sem (miniatura|foto)/.test((err && err.message) || '') ? Infinity : now + RETRY);

const show = (el, u) => {
  if (!el.isConnected || el.querySelector('img')) return;
  const img = new Image();
  img.className = 'm-lt'; img.alt = ''; img.src = u;
  el.prepend(img);
  el.classList.add('has');
};

async function pump() {
  while (opt && running < 2 && !opt.paused()) {
    const el = [...visible].find((x) => x.isConnected);
    if (!el) return;
    visible.delete(el);
    const { ltc: cid, lti: id } = el.dataset, key = cid + ':' + id;
    if (urls.has(key)) { show(el, urls.get(key)); continue; }
    if ((failed.get(key) || 0) > Date.now()) continue;
    running++;
    const { api, net } = opt;
    try {
      const u = await mcImage('photos', 'v' + key, () => api.getPhotoBytes(cid, Number(id), false), await net());
      if (u) {
        urls.set(key, u);
        if (urls.size > MAX_URLS) { const [k, old] = urls.entries().next().value; urls.delete(k); URL.revokeObjectURL(old); }
        // a lista pode ter sido redesenhada enquanto a imagem vinha
        document.querySelectorAll(`[data-lti="${CSS.escape(id)}"]`).forEach((x) => { if (x.dataset.ltc === cid) show(x, u); });
      }
    } catch (e) { failed.set(key, retryAt(e, Date.now())); }
    running--;
  }
}

// `options`: { api, net() pode usar a rede agora?, paused() vídeo aberto? }
export function bindLessonThumbs(root, options) {
  opt = options;
  if (io) io.disconnect();
  visible.clear();
  io = new IntersectionObserver((es) => {
    es.forEach((e) => { if (e.isIntersecting) visible.add(e.target); else visible.delete(e.target); });
    pump();
  }, { rootMargin: '200px' });
  root.querySelectorAll('[data-lti]:not(.has)').forEach((el) => io.observe(el));
}
