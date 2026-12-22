// Ponte entre o Service Worker (que atende o <video>) e o GramJS rodando na página.
// O SW recebe `Range: bytes=a-b`, pede os bytes aqui e devolve 206 ao <video>.
// Itens baixados (ui/downloads.js) são lidos do arquivo do aparelho em vez do Telegram.
import { dlLocal, dlRead } from '../ui/downloads.js';
import { isPcId } from './pc.js';

// Atende um pedido de Range do Service Worker como um stream: manda o cabeçalho (`head`) e
// depois um pedaço por `pull` do SW (contrapressão), até o fim do intervalo ou `cancel`.
async function serveRange(tg, pc, port, courseId, lessonId, range) {
  let cancelled = false;
  let credits = 0;
  let pumping = false;
  let it = null;
  let done = false;

  const pump = async () => {
    if (pumping || done || !it) return; // `it` só existe depois do cabeçalho; os pulls antes disso ficam como crédito
    pumping = true;
    try {
      while (credits > 0 && !cancelled && !done) {
        credits--;
        const r = await it.next();
        if (cancelled) break;
        if (r.done) { done = true; port.postMessage({ type: 'end' }); break; }
        const c = r.value;
        const body = c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength);
        port.postMessage({ type: 'chunk', body }, [body]);
      }
    } catch (err) {
      done = true;
      port.postMessage({ type: 'error', error: (err && err.message) || 'Stream error' });
    } finally {
      pumping = false;
    }
    if (credits > 0 && !cancelled && !done) pump();
  };

  port.onmessage = (e) => {
    const t = e.data && e.data.type;
    if (t === 'pull') { credits++; pump(); }
    else if (t === 'cancel') { cancelled = true; done = true; }
  };

  try {
    // Baixado no aparelho: lê do arquivo (abre na hora e funciona sem internet; nem consulta o Telegram).
    const local = dlLocal(courseId, lessonId);
    let total, mime;
    if (local) { total = Number(local.size); mime = local.mime; }
    else if (isPcId(courseId)) ({ size: total, mime } = await pc.mediaInfo(courseId, lessonId));
    else {
      const msg = await tg.getMessage(courseId, lessonId);
      const doc = msg && msg.media && msg.media.document;
      if (!doc) return port.postMessage({ type: 'head', ok: false, status: 404, error: 'Media not found' });
      total = Number(doc.size); mime = doc.mimeType;
      tg.prefetchHead(courseId, lessonId, undefined, total);
    }
    const match = /bytes=(\d*)-(\d*)/.exec(range || '');
    let start = match && match[1] ? parseInt(match[1], 10) : 0;
    let end = match && match[2] ? parseInt(match[2], 10) : total - 1;
    if (match && !match[1] && match[2]) { // "bytes=-N": os últimos N bytes
      start = Math.max(0, total - parseInt(match[2], 10));
      end = total - 1;
    }
    end = Math.min(end, total - 1);
    // Progresso para a UI: ao abrir, o player percorre o arquivo (pulando entre blocos), então
    // a posição pedida mostra o quanto da "preparação" já foi feito.
    try { window.dispatchEvent(new CustomEvent('lectern:media-progress', { detail: { courseId, lessonId, pos: start, total } })); } catch {}
    if (!(start >= 0) || start >= total || start > end) {
      return port.postMessage({ type: 'head', ok: false, status: 416, error: 'Range Not Satisfiable' });
    }

    it = (local ? dlRead(local, start, end) : (isPcId(courseId) ? pc : tg).streamRange(courseId, lessonId, start, end))[Symbol.asyncIterator]();
    port.postMessage({
      type: 'head',
      ok: true,
      status: 206,
      headers: {
        'Content-Type': mime && /^(video|audio)\//.test(mime) ? mime : 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${total}`,
      },
    });
    pump();
  } catch (err) {
    port.postMessage({ type: 'head', ok: false, status: 500, error: (err && err.message) || 'Stream error' });
  }
}

export function attachMediaBridge(tg, pc) {
  if (!('serviceWorker' in navigator)) return;

  navigator.serviceWorker.addEventListener('message', async (event) => {
    const port = event.ports && event.ports[0];
    if (!port || !event.data) return;

    if (event.data.type === 'tg-avatar-request') {
      try {
        const key = await tg.getAvatarPath(event.data.courseId, event.data.big);
        const buf = tg.thumbCache.get ? tg.thumbCache.get(key) : null;
        if (!buf) return port.postMessage({ ok: false });
        const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        port.postMessage({ ok: true, body: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) });
      } catch {
        port.postMessage({ ok: false });
      }
      return;
    }

    if (event.data.type !== 'tg-range-request') return;

    const { courseId, lessonId, range } = event.data;
    serveRange(tg, pc, port, courseId, lessonId, range);
  });
}
