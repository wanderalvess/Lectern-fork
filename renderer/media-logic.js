// Lógica pura (sem DOM) de filmes/séries e favoritos, igual à do celular: limpar o nome para buscar no TMDB,
// ano/idioma/qualidade tirados do próprio Telegram, filtros e ordenação, e chaves de favoritos.
// Funciona no navegador (window.MediaLogic) e no Node (testes).
(function (root) {
  const MEDIA_KINDS = ['movie', 'series', 'anime', 'video', 'sports'];
  // Canais em que a página mostra capa, nota, ano e sinopse do TMDB por filme.
  const isFilmKind = (kind) => kind === 'movie' || kind === 'video';

  function cleanName(title) {
    return String(title || '')
      .replace(/\((?:19|20)\d\d\)|\[[^\]]*\]/g, ' ')
      .replace(/\b(dublado|legendado|dual [áa]udio|nacional|4k|2160p|1080p|720p|480p|hd|fhd|web-?dl|blu-?ray|hdrip|x26[45]|(?:19|20)\d\d)\b/gi, ' ')
      .replace(/[._]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Ano, idioma (dub/leg) e qualidade (4k/1080/720/sd) pelo título, legenda, nome do arquivo e altura do vídeo.
  function lessonInfo(l) {
    if (l._i) return l._i;
    const txt = `${l.title} ${l.caption || ''} ${l.fileName || ''} ${l.audio || ''}`;
    const y = /(?:^|[^0-9])((?:19[3-9]|20[0-3])[0-9])(?![0-9])/.exec(txt);
    const lang = /dublad|dual|pt-?br|portugu[eê]s/i.test(txt) ? 'dub' : /legendad|leg|subbed|sub/i.test(txt) ? 'leg' : '';
    const hh = l.h || 0;
    const q = /2160|4k|uhd/i.test(txt) || hh >= 1900 ? '4k' : /1080|fhd|full ?hd/i.test(txt) || hh >= 1000 ? '1080' : /720|hd/i.test(txt) || hh >= 700 ? '720' : (hh || /480|360|sd/i.test(txt)) ? 'sd' : '';
    const info = { year: Number(l.year) || (y ? Number(y[1]) : 0), lang, q };
    try { Object.defineProperty(l, '_i', { value: info, enumerable: false, writable: true }); } catch { /* objeto congelado */ }
    return info;
  }

  // Gêneros do filme: os do post do canal (quando há) e os do TMDB.
  function genresOf(l, tmdbOf) {
    const ti = tmdbOf && tmdbOf(l);
    return [...new Set([...(l.genres || []), ...((ti && ti.g) || [])])];
  }
  const allGenres = (list, tmdbOf) => [...new Set(list.flatMap((l) => genresOf(l, tmdbOf)))].sort((a, b) => a.localeCompare(b, 'pt'));

  // f: { lang, q, year, genre }; tmdbOf(l) devolve os dados do TMDB (ou null).
  function filterFilms(list, f, tmdbOf) {
    f = f || {};
    return list.filter((l) => {
      const i = lessonInfo(l);
      if (f.lang && i.lang !== f.lang) return false;
      if (f.q && i.q !== f.q) return false;
      if (f.year && String(i.year) !== String(f.year)) return false;
      if (f.genre && !genresOf(l, tmdbOf).includes(f.genre)) return false;
      return true;
    });
  }

  function sortFilms(list, sort, tmdbOf) {
    const r = (l) => (((tmdbOf && tmdbOf(l)) || {}).r || 0);
    const by = {
      new: (a, b) => Number(b.id) - Number(a.id),
      old: (a, b) => Number(a.id) - Number(b.id),
      az: (a, b) => String(a.title).localeCompare(String(b.title), 'pt'),
      year: (a, b) => lessonInfo(b).year - lessonInfo(a).year || Number(b.id) - Number(a.id),
      rate: (a, b) => r(b) - r(a),
      dur: (a, b) => (b.duration || 0) - (a.duration || 0),
      size: (a, b) => (b.size || 0) - (a.size || 0),
    };
    return list.slice().sort(by[sort] || by.new);
  }

  const yearsOf = (list) => [...new Set(list.map((l) => lessonInfo(l).year).filter(Boolean))].sort((a, b) => b - a);

  // Favoritos: 'c:<canal>' e 'l:<canal>:<aula>' (o id de canal do Drive tem ':', então corta pelo último).
  function parseFavKey(key) {
    const k = String(key || '');
    if (k.startsWith('c:') && k.length > 2) return { type: 'c', courseId: k.slice(2) };
    if (k.startsWith('l:')) {
      const rest = k.slice(2), i = rest.lastIndexOf(':');
      if (i > 0 && i < rest.length - 1) return { type: 'l', courseId: rest.slice(0, i), lessonId: rest.slice(i + 1) };
    }
    return null;
  }
  // {canais: [id], aulas: {canal: [id de aula]}} a partir do mapa de favoritos.
  function groupFavs(favs) {
    const out = { channels: [], lessons: {} };
    for (const key of Object.keys(favs || {})) {
      const p = parseFavKey(key);
      if (!p) continue;
      if (p.type === 'c') out.channels.push(p.courseId);
      else (out.lessons[p.courseId] ||= []).push(p.lessonId);
    }
    return out;
  }

  // Nome de arquivo seguro para o Windows (sem caracteres proibidos nem nome reservado).
  function safeFileName(s, max = 90) {
    let n = String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, max).trim();
    if (!n || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n = 'video';
    return n;
  }

  const api = { MEDIA_KINDS, isFilmKind, cleanName, lessonInfo, filterFilms, sortFilms, yearsOf, genresOf, allGenres, parseFavKey, groupFavs, safeFileName };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MediaLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
