// Foco espacial do modo TV: dado o item atual e os candidatos (retângulos na tela), escolhe para onde a seta leva.
// Sem DOM aqui: `tv.js` mede os elementos e chama `pickNext`. Testado em test/run.js.

const DIRS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);

// Índice do melhor candidato na direção `dir`, ou -1 se não há nada para lá.
// Regras: o candidato precisa estar além da borda do item atual (com uma pequena folga para vizinhos que se
// encostam); quem está alinhado no outro eixo ganha; na horizontal só vale quem divide a mesma faixa
// (uma seta para o lado nunca pula para outra prateleira).
export function pickNext(cur, cands, dir) {
  const d = DIRS[dir];
  if (!d || !cur) return -1;
  const horiz = d[0] !== 0;
  const pool = [];
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    if (!c || c === cur) continue;
    const slack = Math.min(horiz ? cur.right - cur.left : cur.bottom - cur.top, horiz ? c.right - c.left : c.bottom - c.top) * 0.3;
    let gap; // distância no eixo do movimento
    if (dir === 'right') gap = c.left - cur.right;
    else if (dir === 'left') gap = cur.left - c.right;
    else if (dir === 'down') gap = c.top - cur.bottom;
    else gap = cur.top - c.bottom;
    if (gap < -slack) continue;
    // precisa avançar de verdade: o centro do candidato fica além do centro do atual
    const cc = horiz ? (c.left + c.right) / 2 - (cur.left + cur.right) / 2 : (c.top + c.bottom) / 2 - (cur.top + cur.bottom) / 2;
    if ((horiz ? d[0] : d[1]) * cc <= 0.5) continue;
    const ov = horiz ? overlap(cur.top, cur.bottom, c.top, c.bottom) : overlap(cur.left, cur.right, c.left, c.right);
    if (horiz && ov <= 0) continue;
    const centers = horiz ? Math.abs((c.top + c.bottom) / 2 - (cur.top + cur.bottom) / 2) : Math.abs((c.left + c.right) / 2 - (cur.left + cur.right) / 2);
    pool.push({ i, gap: Math.max(0, gap), side: ov > 0 ? 0 : -ov, centers });
  }
  if (!pool.length) return -1;
  // Na vertical vale a fileira mais próxima (um botão à esquerda desce para o controle da linha de baixo, mesmo que
  // ele fique à direita); dentro dela, o item mais alinhado. Na horizontal, o vizinho mais próximo.
  const near = Math.min(...pool.map((p) => p.gap));
  const tol = horiz ? 0 : Math.max(16, Math.min(80, (cur.bottom - cur.top) * 0.6));
  let best = null;
  for (const p of pool) {
    if (!horiz && p.gap > near + tol) continue;
    const score = horiz ? p.gap + p.centers * 0.05 : p.side * 3 + p.centers * 0.05 + p.gap * 0.01;
    if (!best || score < best.score) best = { i: p.i, score };
  }
  return best.i;
}

// Tecla do controle (ou do teclado) → ação. `keyCode` cobre os controles de TV, que nem sempre mandam `key`.
export function keyAction(e) {
  const k = e.key, c = e.keyCode;
  if (k === 'ArrowLeft' || c === 37) return 'left';
  if (k === 'ArrowRight' || c === 39) return 'right';
  if (k === 'ArrowUp' || c === 38) return 'up';
  if (k === 'ArrowDown' || c === 40) return 'down';
  if (k === 'Enter' || c === 13) return 'ok';
  if (c === 461 || c === 10009 || k === 'GoBack' || k === 'BrowserBack' || k === 'Escape' || c === 27) return 'back'; // 461: webOS, 10009: Tizen
  if (k === 'Backspace' || c === 8) return 'backspace';
  if (c === 415 || k === 'MediaPlay') return 'play';
  if (c === 19 || k === 'MediaPause' || k === 'Pause') return 'pause';
  if (c === 10252 || c === 179 || k === 'MediaPlayPause') return 'playpause';
  if (c === 413 || k === 'MediaStop') return 'stop';
  if (c === 417 || k === 'MediaFastForward') return 'ff';
  if (c === 412 || k === 'MediaRewind') return 'rw';
  if (c === 10233 || k === 'MediaTrackNext') return 'next';
  return '';
}

// Avanço ao segurar esquerda/direita no player: começa em 10 s e acelera conforme a tecla repete.
export function seekStep(repeats) {
  return repeats < 4 ? 10 : repeats < 12 ? 30 : repeats < 30 ? 60 : 180;
}

// É uma TV? User agent de webOS, Tizen, Android TV e afins.
export function isTvUserAgent(ua) {
  return /Web0S|webOS|Tizen|SMART-TV|SmartTV|Android TV|GoogleTV|BRAVIA|AFT[A-Z]|HbbTV|NetCast|VIDAA|CrKey/i.test(String(ua || ''));
}

// `?tv=1` liga e `?tv=0` desliga, e a escolha fica guardada; sem parâmetro vale o que foi guardado, senão o user agent.
export function decideTv(search, saved, ua) {
  const m = /[?&]tv=([^&#]*)/.exec(String(search || ''));
  if (m) { const on = !/^(0|false|off|)$/i.test(m[1]); return { tv: on, save: on ? '1' : '0' }; }
  if (saved === '1') return { tv: true };
  if (saved === '0') return { tv: false };
  return { tv: isTvUserAgent(ua) };
}

// Decisão para esta página (uma vez só): lê a URL, o que ficou guardado e o user agent.
let detected = null;
export function detectTv() {
  if (detected != null) return detected;
  if (typeof window === 'undefined') return (detected = false);
  let saved = null;
  try { saved = localStorage.getItem('lectern-tv'); } catch {}
  const r = decideTv(location.search, saved, navigator.userAgent);
  if (r.save) { try { localStorage.setItem('lectern-tv', r.save); } catch {} }
  return (detected = r.tv);
}
