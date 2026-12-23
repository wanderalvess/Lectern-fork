// Canais de filmes: um post de texto com título, ano, áudio, gênero e sinopse,
// seguido pela mensagem com o vídeo.
//
//   Missão No Mar Vermelho
//   📆 Ano: 2019
//   📣 Áudio: DUB
//   ✍️ Gênero: #Drama #Suspense
//   🧑‍💻 Sinopse: ...

const YEAR_RE = /(?:📆\s*)?\bAno\s*:\s*(\d{4})/i;
const AUDIO_RE = /(?:📣\s*)?[ÁA]udio\s*:\s*([^\n]+)/i;
const GENRE_RE = /(?:✍️?\s*)?G[êe]nero\s*:\s*([^\n]+)/i;
const PLOT_RE = /(?:🧑‍💻\s*)?Sinopse\s*:\s*([\s\S]*?)(?:\n\s*\n|$)/i;

// Um post de filme tem "Sinopse:" e pelo menos mais um campo (Ano/Gênero/Áudio).
function isMoviePost(text) {
  if (!text) return false;
  const t = String(text);
  return PLOT_RE.test(t) && (YEAR_RE.test(t) || GENRE_RE.test(t) || AUDIO_RE.test(t));
}

function parseMoviePost(text) {
  const t = String(text || '');
  const title = t.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^(?:📆|📣|✍|🧑)/u.test(l) && !/^\w+\s*:/.test(l)) || '';
  const year = (YEAR_RE.exec(t) || [])[1] || '';
  const audio = ((AUDIO_RE.exec(t) || [])[1] || '').trim();
  const genres = [...((GENRE_RE.exec(t) || [])[1] || '').matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]);
  const plot = ((PLOT_RE.exec(t) || [])[1] || '').trim();
  return { title, year, audio, genres, plot };
}

// Trechos do canal onde pode estar a sinopse de cada vídeo: as mensagens logo antes dele. Vídeos próximos dividem o mesmo
// trecho; entre vídeos distantes, a conversa no meio não é lida. Devolve [de, até] (ids, inclusive), do mais antigo ao mais novo.
const POST_WINDOW = 100; // uma página do Telegram
function postRanges(videoIds, window = POST_WINDOW) {
  const out = [];
  for (const id of videoIds.slice().sort((a, b) => a - b)) {
    const from = Math.max(1, id - window), last = out[out.length - 1];
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], id);
    else out.push([from, id]);
  }
  return out;
}

// Dado um vídeo, descobre o post que o descreve: o último post de filme anterior a ele
// que ainda não foi usado por outro vídeo. `posts`: [{id, text}]; `videoIds`: ids de vídeos.
function matchPosts(posts, videoIds) {
  const out = new Map();
  const used = new Set();
  const ps = posts.slice().sort((a, b) => a.id - b.id);
  let pi = 0, last = null;
  for (const vid of videoIds.slice().sort((a, b) => a - b)) {
    while (pi < ps.length && ps[pi].id < vid) last = ps[pi++];
    if (last && !used.has(last.id)) { out.set(vid, last); used.add(last.id); }
  }
  return out;
}

// Séries/animes: "Chaotic T02 E26 Dublado", "S01E03", "2ª Temporada ... Episódio 08".
function parseEpisode(text) {
  const t = String(text || '')
    .replace(/https?:\/\/\S+/g, ' ').replace(/@\w+/g, ' ')
    .replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  let season = 0, episode = 0, series = '';
  const se = /\b[ST](\d{1,2})\s*[. ]?\s*E(\d{1,3})\b/i.exec(t);
  if (se) {
    season = +se[1]; episode = +se[2];
    series = t.slice(0, se.index).replace(/[\s|•·:–—-]+$/, '').trim();
  } else {
    const sm = /(\d{1,2})\s*[ªaº]?\s*temporada|temporada\s*(\d{1,2})/i.exec(t);
    const em = /epis[óo]dio\s*(\d{1,3})/i.exec(t) || /\bep\.?\s*(\d{1,3})\b/i.exec(t);
    if (!em) return null;
    episode = +em[1];
    season = sm ? +(sm[1] || sm[2]) : 1;
  }
  const am = /\b(dublado|legendado|dual\s*[áa]udio)\b/i.exec(t);
  const audio = am ? am[1].replace(/\s+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '';
  return { series, season, episode, audio };
}

const episodeSection = (e) => (e.series ? e.series + ' · ' : '') + 'Temporada ' + e.season;
const episodeTitle = (e) => 'Episódio ' + String(e.episode).padStart(2, '0') + (e.audio ? ' · ' + e.audio : '');


// Lê temporada, episódio, nome e áudio da legenda e do nome do arquivo de séries/animes
// ("S02E05", "T1E13", "Episódio 90", "Episode : 177", "Dragon Ball Clássico E02", legenda só "01").
function episodeInfo(caption, fileName) {
  const clean = (x) => String(x || '').replace(/https?:\/\/\S+/g, ' ').replace(/@\w+/g, ' ').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, ' ');
  const cap = clean(caption);
  const fn = clean(String(fileName || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_]+/g, ' '));
  const lines = cap.split(/\r?\n/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const first = lines[0] || '';
  let season = 0, ep = 0;
  for (const src of [cap, fn]) {
    const se = /\b[ST](\d{1,2})\s*[. ]?\s*E(\d{1,3})\b/i.exec(src);
    if (se) { season = +se[1]; ep = +se[2]; break; }
  }
  if (!season) {
    for (const src of [cap, fn]) {
      const sm = /\(S(\d{1,2})\)|\bS(\d{1,2})\b|(\d{1,2})\s*[ªaº]?\s*temporada|temporada\s*(\d{1,2})/i.exec(src);
      if (sm) { season = +(sm[1] || sm[2] || sm[3] || sm[4]); break; }
    }
  }
  if (!ep) {
    for (const src of [cap, fn]) {
      const em = /(?:epis[oó]d(?:io|e)?|\bep\.?)\s*:?\s*(\d{1,3})\b/i.exec(src) || /\bE(\d{1,3})\b/.exec(src);
      if (em) { ep = +em[1]; break; }
    }
  }
  if (!ep && /^\d{1,3}$/.test(first)) ep = +first;
  if (!ep) return null;
  const nm = /epis[oó]d(?:io|e)?\s*\d+\s*[-–:]\s*([^\n]+)/i.exec(cap);
  const name = nm ? nm[1].replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').replace(/\s+/g, ' ').trim() : '';
  const am = /\b(dublado|legendado|dual\s*[áa]udio)\b/i.exec(cap + ' ' + fn);
  const audio = am ? am[1].replace(/\s+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '';
  return { season, episode: ep, name, audio };
}
const episodeLabel = (e) => 'Episódio ' + String(e.episode).padStart(2, '0') + (e.name ? ' · ' + e.name : e.audio ? ' · ' + e.audio : '');

module.exports = { isMoviePost, parseMoviePost, matchPosts, postRanges, parseEpisode, episodeTitle, episodeSection, episodeInfo, episodeLabel };
