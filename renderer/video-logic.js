// Lógica pura (sem DOM) das páginas de vídeo: junta versões do mesmo filme, separa temporadas, acha onde continuar
// e diz qual palavra usar (filme, episódio, vídeo ou aula). Funciona no navegador (window.VideoLogic) e no Node (testes).
(function (root) {
  const ML = typeof module === 'object' && module.exports ? require('./media-logic') : root.MediaLogic;
  const { cleanName, lessonInfo } = ML;

  // Palavra certa por tipo: '' = aula (curso), 'ep' = episódio, 'mov' = filme, 'vid' = vídeo.
  const UNIT = { series: 'ep', anime: 'ep', movie: 'mov', video: 'vid', sports: 'vid' };
  const unitOf = (kind) => UNIT[kind] || '';
  const isShowKind = (kind) => kind === 'series' || kind === 'anime';

  const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const orderOf = (l) => (l.order != null ? l.order : l.id);
  const cmp = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }));
  const natural = (a, b) => cmp(String(a), String(b));

  // Mesmo nome e mesmo ano = um cartaz só, com as versões (dublado, legendado, qualidades) dentro.
  // Publicação sem ano entra no título de mesmo nome quando só existe um ano para ele (não dá para confundir refilmagens).
  function groupTitles(lessons) {
    const map = new Map(), byName = new Map();
    lessons.forEach((l, i) => {
      const name = cleanName(l.title) || String(l.title || l.fileName || '');
      const year = lessonInfo(l).year || 0;
      const n = fold(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || String(l.id);
      const k = n + '|' + (year || '');
      let e = map.get(k);
      if (!e) {
        e = { key: k, name, year, vs: [], at: i };
        map.set(k, e);
        if (!byName.has(n)) byName.set(n, []);
        byName.get(n).push(e);
      }
      e.vs.push(l);
    });
    for (const list of byName.values()) {
      if (list.length !== 2) continue;
      const none = list.find((e) => !e.year), dated = list.find((e) => e.year);
      if (none && dated) { dated.vs.push(...none.vs); dated.at = Math.min(dated.at, none.at); map.delete(none.key); }
    }
    return [...map.values()];
  }

  // Versão que abre primeiro: o idioma pedido, senão dublado, senão a primeira; empate = melhor imagem até 1080p (4K pesa demais).
  const Q = { 1080: 3, 720: 2, '4k': 1, sd: 0 };
  function pickVersion(e, lang) {
    const best = (list) => list.slice().sort((a, b) => (Q[lessonInfo(b).q] ?? -1) - (Q[lessonInfo(a).q] ?? -1))[0];
    const of = (x) => e.vs.filter((l) => lessonInfo(l).lang === x);
    return best(lang && of(lang).length ? of(lang) : of('dub').length ? of('dub') : e.vs);
  }

  // Onde a pessoa está neste título: a versão mais recente que ela abriu.
  function titleProgress(e, prog) {
    let hit = null;
    for (const l of e.vs) {
      const p = (prog || {})[l.id];
      if (p && (p.done || p.pos > 0) && (!hit || (p.updated || 0) > (hit.p.updated || 0))) hit = { l, p };
    }
    if (!hit) return { state: 'new', pct: 0, l: null, at: 0 };
    const pct = hit.p.done ? 100 : hit.p.dur ? Math.min(99, Math.round((hit.p.pos / hit.p.dur) * 100)) : 1;
    return { state: hit.p.done ? 'done' : 'doing', pct, l: hit.l, at: hit.p.updated || 0 };
  }

  // Filtra e ordena títulos. f: { cat: ''|'cont'|'new'|'done'|'fav'|'dl', lang, q, year, genre, sort, text }
  function filterTitles(groups, f, { tmdbOf, prog, isFav, isDl } = {}) {
    f = f || {};
    const film = ML.filterFilms, words = fold(f.text).split(/\s+/).filter(Boolean);
    const out = [];
    for (const e of groups) {
      if (words.length) { const s = fold(e.name + ' ' + e.vs[0].title); if (!words.every((w) => s.includes(w))) continue; }
      const st = f.cat === 'cont' || f.cat === 'new' || f.cat === 'done' ? titleProgress(e, prog).state : '';
      if (f.cat === 'cont' && st !== 'doing') continue;
      if (f.cat === 'new' && st !== 'new') continue;
      if (f.cat === 'done' && st !== 'done') continue;
      if (f.cat === 'fav' && !(isFav && e.vs.some(isFav))) continue;
      if (f.cat === 'dl' && !(isDl && e.vs.some(isDl))) continue;
      if ((f.lang || f.q || f.year || f.genre) && !film(e.vs, { lang: f.lang, q: f.q, genre: f.genre, year: f.year && String(e.year) === String(f.year) ? '' : f.year }, tmdbOf).length) continue;
      out.push(e);
    }
    return sortTitles(out, f.sort, { tmdbOf, prog, cont: f.cat === 'cont' });
  }

  // O número da mensagem do Telegram cresce com o tempo; pasta do computador não tem isso e usa a data do arquivo.
  const whenOf = (e) => (e._w ??= e.vs.reduce((m, l) => Math.max(m, typeof l.id === 'number' ? l.id : Number(l.date) || 0), 0));
  function sortTitles(list, sort, { tmdbOf, prog, cont } = {}) {
    if (cont) return list.slice().sort((a, b) => titleProgress(b, prog).at - titleProgress(a, prog).at);
    const ti = (e) => (tmdbOf && tmdbOf(e.vs[0])) || {};
    const max = (e, k) => e.vs.reduce((m, l) => Math.max(m, l[k] || 0), 0);
    const by = {
      new: (a, b) => whenOf(b) - whenOf(a) || a.at - b.at,
      old: (a, b) => whenOf(a) - whenOf(b) || a.at - b.at,
      az: (a, b) => natural(a.name, b.name),
      year: (a, b) => (b.year || Number(ti(b).y) || 0) - (a.year || Number(ti(a).y) || 0) || whenOf(b) - whenOf(a),
      rate: (a, b) => (ti(b).r || 0) - (ti(a).r || 0),
      dur: (a, b) => max(b, 'duration') - max(a, 'duration'),
      size: (a, b) => max(b, 'size') - max(a, 'size'),
    };
    return list.slice().sort(by[sort] || by.new);
  }

  // Temporadas de uma série: pela seção do episódio ("Temporada 2", pasta ou índice do canal).
  // Numeradas em ordem; as outras (OVA, filmes…) depois, na ordem em que aparecem; sem seção por último.
  const SEASON = /^\s*(?:temporada|season|temp\.?|t|s)\s*0*(\d{1,3})\b|^\s*0*(\d{1,3})\s*[ªa]?\s*temporada\b/i;
  function seasonsOf(lessons) {
    const map = new Map();
    for (const l of lessons) {
      const name = String(l.section || '').trim(), m = SEASON.exec(name);
      const num = m ? Number(m[1] || m[2]) : null, key = num != null ? 's' + num : name;
      if (!map.has(key)) map.set(key, { key, num, name, items: [], at: map.size });
      map.get(key).items.push(l);
    }
    const out = [...map.values()].sort((a, b) => (a.num == null) - (b.num == null) || (a.num ?? 0) - (b.num ?? 0) || (!a.name) - (!b.name) || a.at - b.at);
    for (const s of out) s.items.sort((a, b) => cmp(orderOf(a), orderOf(b)));
    return out;
  }
  const seasonDone = (s, prog) => s.items.filter((l) => prog && prog[l.id] && prog[l.id].done).length;

  // Botão principal da série: continuar o episódio parado, ir para o próximo, começar ou rever.
  // Número do episódio: o que está escrito no título ("Episódio 12", "S02E12", "12 - Nome"); senão, a posição na temporada.
  function episodeNumber(l, items) {
    const s = String((l && l.title) || '');
    const m = /\bS\d{1,3}\s*[ ._-]?\s*E(\d{1,4})\b/i.exec(s) || /\bep(?:is[oó]dio|isode|\.)?\s*[-#:.]?\s*(\d{1,4})\b/i.exec(s) || /^\s*#?(\d{1,3})\s*(?:[-–—.:)]|$)/.exec(s);
    return m ? Number(m[1]) : (items || []).indexOf(l) + 1;
  }
  function resumeTarget(seasons, prog) {
    prog = prog || {};
    const seq = seasons.flatMap((s) => s.items);
    if (!seq.length) return null;
    let last = -1, at = -1;
    seq.forEach((l, i) => { const p = prog[l.id]; if (p && (p.done || p.pos > 0) && (p.updated || 0) > at) { at = p.updated || 0; last = i; } });
    if (last < 0) return { l: seq[0], mode: 'start' };
    if (!prog[seq[last].id].done) return { l: seq[last], mode: 'resume' };
    const pending = (l) => !(prog[l.id] && prog[l.id].done);
    const next = seq.slice(last + 1).find(pending) || seq.find(pending);
    return next ? { l: next, mode: 'next' } : { l: seq[0], mode: 'again' };
  }

  // Lista muito grande no painel do player: só um pedaço em volta do que está tocando.
  function windowOf(n, cur, size = 120, before = 20) {
    if (n <= size) return [0, n];
    const from = cur > before ? Math.min(cur - before, n - size) : 0;
    return [from, from + size];
  }

  const api = { UNIT, unitOf, isShowKind, fold, groupTitles, pickVersion, titleProgress, filterTitles, sortTitles, seasonsOf, seasonDone, episodeNumber, resumeTarget, windowOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VideoLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
