// Fonte de vídeo por Media Source (MSE) para o modo TV.
// Na LG webOS (Chromium 87) o <video src> não toca o que vem do service worker nem de blob:, mas fetch() com Range
// pelo service worker funciona e o MSE toca MP4 fragmentado. Então: busca o arquivo em pedaços por fetch(), remonta
// em fMP4 (mp4-remux.js) e alimenta um SourceBuffer, com pouco buffer por causa da memória da TV (1 GB).
import { readBoxHeader, sniffContainer, parseMoov, mimeOf, buildInit, planFragments, fragmentAt, buildFragment, bufferPlan, Mp4Error } from './mp4-remux.js';

export const mseAvailable = () => typeof window !== 'undefined' && 'MediaSource' in window && typeof fetch === 'function';

const AHEAD = 40, BEHIND = 12, MAX_MOOV = 96 * 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Liga o vídeo de `url` ao elemento. `onFail(erro)` recebe { kind, detail }: 'container' (não é MP4; aqui entraria
// um demuxer de MKV), 'codec' (a TV não lê o vídeo ou o áudio), 'network' ou 'mse'. Devolve a função que desliga.
export function attachMse(video, url, { startAt = 0, onFail } = {}) {
  let dead = false, ms = null, sb = null, info = null, frags = [], next = 0, seq = 1;
  let pulse = null;
  let busy = false, again = false, token = 0, ctrl = null, ahead = AHEAD, total = 0, objUrl = '', reset = false;

  const fail = (e) => {
    if (dead || (e && e.name === 'AbortError')) return;
    const kind = e instanceof Mp4Error ? e.kind : (e && e.kind) || 'mse';
    if (onFail) onFail({ kind, detail: (e && (e.detail || e.message)) || String(e) });
  };
  const netError = (detail) => Object.assign(new Error(detail), { kind: 'network', detail });

  // bytes [a, b) do arquivo
  const range = async (a, b) => {
    ctrl = new AbortController();
    let r;
    try { r = await fetch(url, { headers: { Range: `bytes=${a}-${b - 1}` }, signal: ctrl.signal }); }
    catch (e) { if (e && e.name === 'AbortError') throw e; throw netError((e && e.message) || 'fetch'); }
    if (!r.ok) throw netError('HTTP ' + r.status);
    const m = /\/(\d+)\s*$/.exec(r.headers.get('Content-Range') || '');
    if (m) total = Number(m[1]);
    let u8 = new Uint8Array(await r.arrayBuffer());
    if (r.status === 200 && u8.length > b - a) u8 = u8.subarray(a, b); // o servidor ignorou o Range e mandou tudo
    return u8;
  };
  const rangeRetry = async (a, b) => {
    for (let i = 0; ; i++) {
      try { return await range(a, b); }
      catch (e) { if (dead || (e && e.name === 'AbortError') || i >= 2) throw e; await sleep(1200 * (i + 1)); }
    }
  };

  // O `moov` (índice do arquivo) pode estar no começo ou no fim: anda pelas caixas de cima lendo só os cabeçalhos.
  const findMoov = async () => {
    for (let off = 0, i = 0; i < 64; i++) {
      const head = await rangeRetry(off, off + 16);
      const h = readBoxHeader(head);
      if (i === 0 && sniffContainer(head) !== 'mp4') throw new Mp4Error('container', sniffContainer(head));
      if (!h) break;
      if (h.type === 'moov') {
        if (!h.size || h.size > MAX_MOOV) throw new Mp4Error('container', 'moov grande demais');
        return rangeRetry(off, off + h.size);
      }
      if (!h.size) break;
      off += h.size;
      if (total && off >= total) break;
    }
    throw new Mp4Error('container', 'sem moov');
  };

  const ranges = () => { const out = []; try { for (let i = 0; i < sb.buffered.length; i++) out.push([sb.buffered.start(i), sb.buffered.end(i)]); } catch {} return out; };
  const settle = (act) => new Promise((resolve, reject) => {
    const done = () => { sb.removeEventListener('updateend', done); sb.removeEventListener('error', bad); resolve(); };
    const bad = () => { sb.removeEventListener('updateend', done); sb.removeEventListener('error', bad); reject(new Error('SourceBuffer')); };
    sb.addEventListener('updateend', done); sb.addEventListener('error', bad);
    try { act(); } catch (e) { sb.removeEventListener('updateend', done); sb.removeEventListener('error', bad); reject(e); }
  });
  const removeRange = (a, b) => (b > a ? settle(() => sb.remove(a, b)) : Promise.resolve());

  // Um passo por vez: limpa o que ficou para trás, ou busca e entrega o próximo pedaço, ou espera o vídeo andar.
  async function tick() {
    if (dead || !sb || ms.readyState === 'closed') return;
    if (busy) { again = true; return; }
    busy = true;
    let more = false;
    const my = token;
    try {
      if (reset) { // salto para fora do buffer: joga tudo fora e recomeça do pedaço certo
        reset = false;
        if (ranges().length) await removeRange(0, Infinity);
        more = true;
      } else {
        const plan = bufferPlan({ now: video.currentTime, ranges: ranges(), ahead, behind: BEHIND });
        if (plan.remove) { await removeRange(plan.remove[0], plan.remove[1]); more = true; }
        else if (plan.want && next < frags.length) {
          const f = frags[next];
          const chunks = [];
          for (const [a, b] of f.spans) chunks.push({ start: a, data: await rangeRetry(a, b) });
          if (dead || my !== token) return; // saltou enquanto baixava: este pedaço não serve mais
          const seg = buildFragment(info, f, seq++, chunks);
          try { await settle(() => sb.appendBuffer(seg)); next++; more = true; }
          catch (e) {
            if (!e || e.name !== 'QuotaExceededError') throw e;
            // memória cheia: guarda menos à frente e solta quase tudo o que já passou; tenta de novo em seguida
            ahead = Math.max(8, ahead / 2);
            const now = video.currentTime, r = ranges();
            if (r.length && r[0][0] < now - 2) await removeRange(0, now - 2); else await sleep(1500);
            more = true;
          }
        } else if (next >= frags.length && ms.readyState === 'open') { try { ms.endOfStream(); } catch {} }
      }
    } catch (e) {
      if (my === token) fail(e);
    } finally {
      busy = false;
      if ((more || again) && !dead) { again = false; tick(); }
    }
  }

  const onSeek = () => {
    if (!sb) return;
    const t = video.currentTime;
    if (ranges().some(([s, e]) => t >= s - 0.05 && t < e - 0.05)) { tick(); return; }
    token++;
    if (ctrl) ctrl.abort();
    next = fragmentAt(frags, t);
    reset = true;
    tick();
  };

  (async () => {
    const moov = await findMoov();
    if (dead) return;
    info = parseMoov(moov);
    if (!info.video) throw new Mp4Error('codec', 'sem vídeo');
    const mime = mimeOf(info);
    if (!window.MediaSource.isTypeSupported(mime)) throw new Mp4Error('codec', mime);
    frags = planFragments(info);
    if (!frags.length) throw new Mp4Error('container', 'sem quadro-chave');
    next = fragmentAt(frags, startAt);
    ms = new window.MediaSource();
    objUrl = URL.createObjectURL(ms);
    const opened = new Promise((r) => ms.addEventListener('sourceopen', r, { once: true }));
    video.src = objUrl;
    await opened;
    if (dead) return;
    sb = ms.addSourceBuffer(mime);
    try { ms.duration = info.duration; } catch {}
    await settle(() => sb.appendBuffer(buildInit(info)));
    video.addEventListener('seeking', onSeek);
    video.addEventListener('timeupdate', tick);
    pulse = setInterval(tick, 1000); // pausado não há timeupdate: sem isto o buffer não enche durante o pause
    // retomar de onde parou: só depois que o vídeo conhece a duração (antes disso o salto se perde)
    if (startAt > 0.5) {
      const go = () => { try { if (Math.abs(video.currentTime - startAt) > 1) video.currentTime = startAt; } catch {} };
      if (video.readyState >= 1) go(); else video.addEventListener('loadedmetadata', go, { once: true });
    }
    tick();
  })().catch(fail);

  return () => {
    dead = true;
    clearInterval(pulse);
    token++;
    if (ctrl) ctrl.abort();
    video.removeEventListener('seeking', onSeek);
    video.removeEventListener('timeupdate', tick);
    if (objUrl) {
      try { video.removeAttribute('src'); video.load(); } catch {}
      URL.revokeObjectURL(objUrl);
    }
  };
}
