// Capa, sinopse, nota e gênero dos filmes, buscados no TMDB pelo nome (só o título sai do aparelho).
// Guarda tudo em cache local; só consulta os filmes que aparecem na tela.
const KEY = 'lectern-tmdb';
// O que vem do TMDB é dado de fora: só entra no formato esperado (caminho de imagem, ano com 4 dígitos).
const poster = (p) => (/^\/[\w.-]{1,80}\.(jpg|jpeg|png|webp)$/i.test(String(p || '')) ? String(p) : '');
const yearFrom = (d) => { const y = String(d || '').slice(0, 4); return /^\d{4}$/.test(y) ? y : ''; };
let cache = {};
try { cache = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { cache = {}; }
let genres = null;
let saveT = null;
const queue = [];
const pending = new Set();
let running = 0;

const persist = () => { if (saveT) return; saveT = setTimeout(() => { saveT = null; try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* cheio */ } }, 1500); };

export function cleanName(title) {
  return String(title || '')
    .replace(/\((?:19|20)\d\d\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(dublado|legendado|dual [áa]udio|nacional|4k|2160p|1080p|720p|480p|hd|fhd|web-?dl|blu-?ray|hdrip|x26[45]|(?:19|20)\d\d)\b/gi, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const keyOf = (name, year) => `${name.toLowerCase()}|${year || ''}`;

export function tmdbInfo(l, year) {
  const k = keyOf(cleanName(l.title), year);
  return cache[k] || null; // 0 = não achou
}
export function tmdbGenres() {
  const set = new Set();
  for (const v of Object.values(cache)) if (v && v.g) v.g.forEach((g) => set.add(g));
  return [...set].sort((a, b) => a.localeCompare(b, 'pt'));
}

// Classificação indicativa do Brasil ('L', '10', '12', '14', '16', '18'); '' = não informada.
async function loadCert(api, id) {
  try {
    const r = await api.tmdb(`/movie/${id}/release_dates`);
    const br = (r.results || []).find((x) => x.iso_3166_1 === 'BR');
    const cert = br && (br.release_dates || []).map((d) => String(d.certification || '').trim()).find(Boolean);
    return cert && /^[A-Za-z0-9+ -]{1,6}$/.test(cert) ? cert.toUpperCase() : '';
  } catch { return ''; }
}
export const CERTS = ['L', '10', '12', '14', '16', '18'];

async function load(api, name, year) {
  if (!genres) {
    const g = await api.tmdb('/genre/movie/list?language=pt-BR');
    genres = Object.fromEntries((g.genres || []).map((x) => [x.id, x.name]));
  }
  const q = encodeURIComponent(name);
  let r = await api.tmdb(`/search/movie?query=${q}&language=pt-BR&include_adult=false${year ? '&year=' + year : ''}`);
  let m = r.results && r.results[0];
  if (!m && year) { r = await api.tmdb(`/search/movie?query=${q}&language=pt-BR&include_adult=false`); m = r.results && r.results[0]; }
  if (!m) return 0;
  const c = await loadCert(api, m.id);
  return { id: m.id, c, p: poster(m.poster_path), o: String(m.overview || '').slice(0, 2000), g: (m.genre_ids || []).map((i) => genres[i]).filter(Boolean), r: Math.round((m.vote_average || 0) * 10) / 10, y: yearFrom(m.release_date) };
}

// Pede os dados de uma lista de filmes; chama onUpdate quando algum chega.
export function enrich(api, items, infoOf, onUpdate) {
  queue.length = 0; // a lista na tela mudou: só interessa o que está visível agora
  for (const k of [...pending]) if (!running) pending.delete(k);
  for (const l of items) {
    const name = cleanName(l.title);
    if (!name) continue;
    const year = infoOf(l).year;
    const k = keyOf(name, year);
    if (pending.has(k)) continue;
    const cur = cache[k];
    if (k in cache && !(cur && cur.id && cur.c === undefined)) continue; // entradas antigas ganham a classificação
    pending.add(k);
    queue.push({ k, name, year, certOf: cur && cur.id ? cur : null });
  }
  const pump = () => {
    while (running < 4 && queue.length) {
      const job = queue.shift();
      running++;
      (job.certOf ? loadCert(api, job.certOf.id).then((c) => ({ ...job.certOf, c })) : load(api, job.name, job.year))
        .then((v) => { cache[job.k] = v; persist(); onUpdate(); })
        .catch((e) => { if (/401|403/.test(String(e.message))) queue.length = 0; })
        .finally(() => { pending.delete(job.k); running--; pump(); });
    }
  };
  pump();
}

// Séries: o nome do curso ("Black Clover Dublado - ...") vira a busca no TMDB; vale para todos os episódios.
let tvGenres = null;
export const showName = (title) => cleanName(String(title || '').split(/\s[-–—|:]\s/)[0]);
const tvKey = (name) => 'tv:' + name.toLowerCase();
export function tvCached(name) { const v = cache[tvKey(name)]; return v === undefined ? undefined : v; }
export async function loadTv(api, name) {
  if (!name) return 0;
  const k = tvKey(name);
  if (k in cache) return cache[k];
  if (!tvGenres) {
    const g = await api.tmdb('/genre/tv/list?language=pt-BR');
    tvGenres = Object.fromEntries((g.genres || []).map((x) => [x.id, x.name]));
  }
  const r = await api.tmdb(`/search/tv?query=${encodeURIComponent(name)}&language=pt-BR&include_adult=false`);
  const m = r.results && r.results[0];
  const v = m ? { id: m.id, n: String(m.name || '').slice(0, 200), p: poster(m.poster_path), o: String(m.overview || '').slice(0, 2000), g: (m.genre_ids || []).map((i) => tvGenres[i]).filter(Boolean), r: Math.round((m.vote_average || 0) * 10) / 10, y: yearFrom(m.first_air_date) } : 0;
  cache[k] = v; persist();
  return v;
}
