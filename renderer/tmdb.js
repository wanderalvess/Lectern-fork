// Capa, nota, ano, gêneros e sinopse dos filmes, buscados no TMDB pelo nome (só o título sai do computador).
// A chave é a mesma da conta Lectern (sincroniza com o celular). A busca roda no processo principal (api.tmdb);
// aqui fica só o cache local (mesmo formato do celular) e a fila.
(function () {
  const { cleanName } = window.MediaLogic;
  const KEY = 'lectern-tmdb';
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { cache = {}; }
  let genres = null, saveT = null, running = 0, hasKey = false;
  const queue = [];
  const pending = new Set();
  const failed = new Set(); // falhou de rede nesta sessão: não insiste a cada redesenho
  const persist = () => { if (saveT) return; saveT = setTimeout(() => { saveT = null; try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* cheio */ } }, 1500); };
  const keyOf = (name, year) => `${name.toLowerCase()}|${year || ''}`;

  async function load(name, year) {
    if (!genres) {
      const g = await window.api.tmdb('/genre/movie/list?language=pt-BR');
      genres = Object.fromEntries((g.genres || []).map((x) => [x.id, x.name]));
    }
    const q = encodeURIComponent(name);
    let r = await window.api.tmdb(`/search/movie?query=${q}&language=pt-BR&include_adult=false${year ? '&year=' + year : ''}`);
    let m = r.results && r.results[0];
    if (!m && year) { r = await window.api.tmdb(`/search/movie?query=${q}&language=pt-BR&include_adult=false`); m = r.results && r.results[0]; }
    if (!m) return 0;
    return { id: m.id, p: m.poster_path || '', o: m.overview || '', g: (m.genre_ids || []).map((i) => genres[i]).filter(Boolean), r: Math.round((m.vote_average || 0) * 10) / 10, y: (m.release_date || '').slice(0, 4) };
  }

  // Séries: o nome do canal ("Nome da Série Dublado - …") vira a busca; vale para todos os episódios.
  let tvGenres = null;
  const showName = (title) => cleanName(String(title || '').split(/\s[-–—|:]\s/)[0]);
  const tvKey = (name) => 'tv:' + name.toLowerCase();
  async function loadTv(title) {
    const name = showName(title);
    if (!name || !hasKey) return 0;
    const k = tvKey(name);
    if (k in cache) return cache[k];
    if (!tvGenres) {
      const g = await window.api.tmdb('/genre/tv/list?language=pt-BR');
      tvGenres = Object.fromEntries((g.genres || []).map((x) => [x.id, x.name]));
    }
    const r = await window.api.tmdb(`/search/tv?query=${encodeURIComponent(name)}&language=pt-BR&include_adult=false`);
    const m = r.results && r.results[0];
    cache[k] = m ? { id: m.id, n: m.name || '', p: m.poster_path || '', o: m.overview || '', g: (m.genre_ids || []).map((i) => tvGenres[i]).filter(Boolean), r: Math.round((m.vote_average || 0) * 10) / 10, y: (m.first_air_date || '').slice(0, 4) } : 0;
    persist();
    return cache[k];
  }

  window.TMDB = {
    loadTv,
    tvCached(title) { return cache[tvKey(showName(title))] || null; },
    // Dados do filme, 0 = não achou (ou falhou agora), undefined = ainda não buscou.
    state(l, year) { const k = keyOf(cleanName(l.title), year); return k in cache ? cache[k] : failed.has(k) ? 0 : undefined; },
    async init() { try { hasKey = await window.api.tmdbHas(); } catch { hasKey = false; } return hasKey; },
    get has() { return hasKey; },
    info(l, year) { const v = cache[keyOf(cleanName(l.title), year)]; return v || null; }, // 0/undefined = não achou
    genres() {
      const set = new Set();
      for (const v of Object.values(cache)) if (v && v.g) v.g.forEach((g) => set.add(g));
      return [...set].sort((a, b) => a.localeCompare(b, 'pt'));
    },
    posterUrl(p, size = 'w154') { return p ? `https://image.tmdb.org/t/p/${size}${p}` : ''; },
    // Pede os dados dos filmes visíveis; chama onUpdate quando algum chega.
    enrich(items, yearOf, onUpdate) {
      if (!hasKey) return;
      for (const j of queue.splice(0)) pending.delete(j.k); // a lista mudou: só interessa o que está na tela
      for (const l of items) {
        const name = cleanName(l.title);
        if (!name) continue;
        const year = yearOf(l);
        const k = keyOf(name, year);
        if (pending.has(k) || failed.has(k) || k in cache) continue;
        pending.add(k);
        queue.push({ k, name, year });
      }
      const pump = () => {
        while (running < 4 && queue.length) {
          const job = queue.shift();
          running++;
          load(job.name, job.year)
            .then((v) => { cache[job.k] = v; persist(); onUpdate(); })
            .catch((e) => { failed.add(job.k); if (/401|403/.test(String(e.message))) { queue.length = 0; hasKey = false; } })
            .finally(() => { pending.delete(job.k); running--; pump(); });
        }
      };
      pump();
    },
  };
})();
