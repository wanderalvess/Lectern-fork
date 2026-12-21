// Sugestão do tipo de um canal para o primeiro acesso ("Montar sua biblioteca").
// Ordem: o que a pessoa já escolheu > canal com índice de curso > palavras do título > não mostrar.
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
export function suggestKind(c, current = 'none') {
  if (current && current !== 'none') return current;
  if (c.hidden) return 'none';
  if (c.hasIndex) return 'course';
  const title = String(c.title || '').toLowerCase();
  for (const [kind, re] of RULES) if (re.test(title)) return kind;
  return 'none';
}

// Grupos do resumo: "12 de vídeo, 3 de leitura, 2 em Explorar, 40 para ocultar".
export const KIND_GROUP = { course: 'video', movie: 'video', series: 'video', anime: 'video', video: 'video', sports: 'video', comic: 'reading', book: 'reading', news: 'explore', deals: 'explore', recipes: 'explore', jobs: 'explore', photos: 'explore', audio: 'explore', none: 'none' };
export function summarize(picks) {
  const out = { video: 0, reading: 0, explore: 0, none: 0 };
  for (const k of Object.values(picks)) out[KIND_GROUP[k] || 'none']++;
  return out;
}
