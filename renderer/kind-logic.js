// Tipos de canal: sugestão pelo nome, tipo atual, filtros e contagens da tela Bibliotecas e de "Montar sua biblioteca".
// As regras de sugestão são as do celular (mobile/src/ui/suggest-kind.js); test/run.js confere que as duas dão o mesmo resultado.
(function (root) {
  const RULES = [
    ['video', /trailers?|clipes?|\bshorts\b/],
    ['anime', /animes?\b|ani\s?cat|otaku|dragon ball|one piece|naruto|bleach|shingeki/],
    ['comic', /quadrinh|\bhqs?\b|comics?\b|c[oó]mics?\b|gibis?\b|mang[aá]s?\b|manhwa|\bscans?\b/],
    ['book', /livros?\b|e-?books?\b|\bbooks?\b|\bepubs?\b|libros?\b|audiolivro/],
    ['movie', /filmes?\b|movies?\b|\bcine|pel[ií]culas?\b/],
    ['series', /s[eé]ries?\b|temporadas?\b|epis[oó]dios?\b|doramas?\b|novelas?\b/],
    ['sports', /futebol|f[uú]tbol|esportes?\b|sports?\b|deportes?\b|\bnba\b|\bufc\b|f[oó]rmula ?1|\bgols\b/],
    ['deals', /promo|cupo(m|ns|n|nes)\b|ofertas?\b|descontos?\b|descuentos?\b|\bdeals?\b|achadinh/],
    ['news', /not[ií]cias?\b|\bnews\b|jornal|peri[oó]dico/],
    ['recipes', /receitas?\b|recipes?\b|recetas?\b|culin[aá]ria/],
    ['jobs', /\bvagas?\b|empregos?\b|\bjobs?\b|empleos?\b|freelas?\b/],
    ['photos', /\bfotos?\b|photos?\b|wallpapers?|imagens\b|im[aá]genes\b/],
    ['audio', /m[uú]sicas?\b|\bmusic\b|podcasts?\b|[aá]udios?\b|playlists?\b/],
    ['video', /cursos?\b|aulas?\b|forma[cç][aã]o|\bmba\b|bootcamp|treinamento|courses?\b|v[ií]deos?\b/],
  ];
  // `current`: tipo que o canal já tem hoje ('none' quando não tem nenhum).
  function suggestKind(c, current = 'none') {
    if (current && current !== 'none') return current;
    if (c.hidden) return 'none';
    if (c.hasIndex) return 'course';
    const title = String(c.title || '').toLowerCase();
    for (const [kind, re] of RULES) if (re.test(title)) return kind;
    return 'none';
  }

  // Ordem em que os tipos aparecem (filtros, seletor e grupos de "Montar sua biblioteca").
  const KIND_ORDER = ['course', 'movie', 'series', 'anime', 'video', 'sports', 'comic', 'book', 'news', 'deals', 'recipes', 'jobs', 'photos', 'audio', 'none'];
  const LIBRARY = ['movie', 'series', 'anime', 'video', 'sports'];
  const TEXT = ['news', 'deals', 'recipes', 'jobs'];
  const FEEDS = [...TEXT, 'photos', 'audio'];
  const GROUP = { course: 'video', movie: 'video', series: 'video', anime: 'video', video: 'video', sports: 'video', comic: 'reading', book: 'reading', news: 'explore', deals: 'explore', recipes: 'explore', jobs: 'explore', photos: 'explore', audio: 'explore', none: 'none' };

  // Tipo atual do canal, ou 'none' se não for nada disso.
  function selKind(c) {
    if (c.kind === 'comic') return c.reading === 'book' ? 'book' : 'comic';
    if (FEEDS.includes(c.kind)) return c.kind;
    if (c.library && LIBRARY.includes(c.kind)) return c.kind;
    if (c.hasIndex && c.kind === 'course') return 'course';
    return 'none';
  }
  // Opções do seletor: "Cursos" só faz sentido em canal com índice de aulas.
  const kindOptions = (c) => KIND_ORDER.filter((k) => k !== 'course' || c.hasIndex);

  // Situação do canal para a lista: some do app, ainda verificando, sem vídeos…
  function statusOf(c) {
    if (c.hidden) return 'hidden';
    const k = selKind(c);
    if (k === 'none') return c.index == null && !c.picked ? 'checking' : 'none';
    return k !== 'comic' && k !== 'book' && !FEEDS.includes(k) && c.count === 0 ? 'noVideos' : 'shown';
  }

  // O canal depois de escolher um tipo, igual ao que listCourses devolveria (a tela muda na hora, sem esperar o Telegram).
  function applyKind(c, kind) {
    const out = { ...c, picked: kind, library: LIBRARY.includes(kind), count: null, meta: {} };
    delete out.reading;
    if (out.library) { out.kind = kind; out.index = true; }
    else if (kind === 'course') { out.kind = c.hasIndex ? 'course' : null; out.index = !!c.hasIndex; }
    else if (kind === 'none') { out.kind = null; out.index = false; }
    else { out.kind = kind === 'book' ? 'comic' : kind; out.index = false; if (kind === 'book') out.reading = 'book'; }
    return out;
  }

  const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Filtros com contagem: todos, cada tipo que existe, sem tipo e ocultos. O filtro em uso continua na lista mesmo zerado.
  function kindFilters(list, cur = 'all') {
    const n = {};
    let hidden = 0;
    for (const c of list) { if (c.hidden) hidden++; else { const k = selKind(c); n[k] = (n[k] || 0) + 1; } }
    return [['all', list.length], ...KIND_ORDER.map((k) => [k, n[k] || 0]), ['hidden', hidden]].filter(([k, v]) => k === 'all' || v > 0 || k === cur);
  }
  // `keep`: canais que acabaram de mudar e continuam no lugar até a pessoa trocar de filtro (nada some debaixo do mouse).
  function filterChannels(list, { filter = 'all', query = '', keep } = {}) {
    const q = fold(query).trim();
    return list.filter((c) => (!q || fold(c.title).includes(q))
      && ((keep && keep.has(c.id)) || filter === 'all' || (filter === 'hidden' ? !!c.hidden : !c.hidden && selKind(c) === filter)));
  }

  // "Montar sua biblioteca": tipo de cada canal (o que a pessoa ajustou, senão a sugestão), grupos e resumo.
  function planSetup(list, touched = {}) {
    const picks = new Map(), groups = new Map(KIND_ORDER.map((k) => [k, []])), sum = { video: 0, reading: 0, explore: 0, none: 0 };
    for (const c of list) {
      if (c.hidden) continue;
      const k = touched[c.id] || suggestKind(c, selKind(c));
      picks.set(c.id, k); groups.get(k).push(c); sum[GROUP[k]]++;
    }
    return { picks, groups, sum, changes: list.filter((c) => picks.has(c.id) && picks.get(c.id) !== selKind(c)).map((c) => [c.id, picks.get(c.id)]) };
  }

  const api = { suggestKind, selKind, kindOptions, statusOf, applyKind, kindFilters, filterChannels, planSetup, KIND_ORDER, KIND_GROUP: GROUP, FEEDS, TEXT, LIBRARY };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KindLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
