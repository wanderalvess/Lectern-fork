// Biblioteca a partir do que já está guardado neste computador, sem falar com o Telegram nem com o Drive:
// a lista de vídeos em cache (com temporada e episódio), o que dá para ver sem internet e o que está pela metade.
const { cleanTitle } = require('../core/lessons');
const { lessonTag } = require('../core/course-index');
const { episodeInfo, episodeLabel } = require('../core/movies');

const isTgId = (cid) => !/^(gd|pc):/.test(String(cid));
const isEpisodic = (kind) => kind === 'series' || kind === 'anime';
const orderOf = (l) => (l.order != null ? l.order : l.id);

function kindOf(store, tg, cid) {
  cid = String(cid);
  if (cid.startsWith('pc:')) { const f = ((store.data.local || {}).folders || []).find((x) => 'pc:' + x.id === cid); return (f && f.kind) || 'video'; }
  if (cid.startsWith('gd:')) return 'course';
  return tg._isLibrary(cid) ? tg._kindOf(cid, '') : 'course';
}

// Mesma apresentação de getLessons (core/telegram.js), só com o cache: fixados fora, temporada/episódio e seção do índice.
function cachedLessons(store, tg, cid) {
  cid = String(cid);
  const c = store.data.lessons[cid];
  if (!c || !Array.isArray(c.items)) return [];
  if (!isTgId(cid)) return c.items;
  const isLib = tg._isLibrary(cid), kind = isLib ? tg._kindOf(cid, '') : '';
  const sec = tg._sections(cid);
  const pinned = new Set(isLib ? (store.data.pinned || {})[cid] || [] : []);
  return c.items.filter((l) => !pinned.has(l.id)).map((l0) => {
    let l = !isLib && l0.caption ? { ...l0, title: cleanTitle(l0.caption, l0.fileName, '') || l0.title } : l0;
    if (isEpisodic(kind)) { const e = episodeInfo(l0.caption, l0.fileName); if (e) l = { ...l0, title: episodeLabel(e), section: e.season ? 'Temporada ' + e.season : (l0.section || '') }; }
    if (!l.title) l = { ...l, title: l.fileName || l.caption || '' };
    if (/[\u200b-\u200f\u2060\ufeff]/.test(l.title)) l = { ...l, title: l.title.replace(/[\u200b-\u200f\u2060\ufeff]/g, '').trim() };
    const s = sec[lessonTag(l.caption)];
    return s ? { ...l, section: s.section, sub: s.sub } : l;
  });
}

const doneVideos = (list) => list.filter((e) => e.st === 'done' && (e.kind || 'video') === 'video');

// Canais do Telegram com vídeos baixados: aparecem na biblioteca mesmo sem conexão. (Drive e pastas do PC já se listam sozinhos.)
function offlineCourses(list, store, tg) {
  const by = new Map();
  for (const e of doneVideos(list)) {
    const cid = String(e.cid);
    if (!isTgId(cid)) continue;
    const hid = (store.data.hidden || {})[cid];
    if (hid && hid.on) continue;
    if (!by.has(cid)) by.set(cid, { title: e.course || '', n: 0 });
    by.get(cid).n++;
  }
  return [...by].map(([id, g]) => {
    const kind = kindOf(store, tg, id), total = cachedLessons(store, tg, id).length;
    return { id, title: g.title || id, kind, library: kind !== 'course', hasIndex: kind === 'course', index: true, hidden: false, offline: true, saved: g.n, count: Math.max(total, g.n), meta: tg._meta(id), username: '', isGroup: false, participants: 0 };
  });
}

// Só os vídeos deste canal que estão no disco. Sem a lista em cache, monta com o que o download guardou.
function offlineLessons(list, store, tg, cid) {
  cid = String(cid);
  const mine = doneVideos(list).filter((e) => String(e.cid) === cid);
  const ids = new Set(mine.map((e) => String(e.id)));
  const out = cachedLessons(store, tg, cid).filter((l) => ids.has(String(l.id)));
  const have = new Set(out.map((l) => String(l.id)));
  for (const e of mine) if (!have.has(String(e.id))) out.push({ id: e.id, courseId: cid, title: e.title || String(e.id), caption: '', fileName: '', section: '', duration: 0, size: e.size || 0 });
  return out;
}

// "Continuar": vídeos parados no meio, do mais recente para o mais antigo, com o título que já está guardado.
// Séries e cursos entram uma vez só, no episódio certo (se o último foi visto até o fim, vale o próximo).
function continueList(store, tg, { limit = 20 } = {}) {
  const out = [], dismissed = store.data.dismissed || {};
  const courses = Object.entries(store.data.progress || {})
    .map(([cid, map]) => ({ cid, map: map || {}, at: Object.values(map || {}).reduce((m, p) => Math.max(m, (p && p.updated) || 0), 0) }))
    .filter((c) => c.at && !((dismissed[c.cid] || 0) >= c.at))
    .sort((a, b) => b.at - a.at).slice(0, 60);
  for (const { cid, map } of courses) {
    const lessons = cachedLessons(store, tg, cid);
    if (!lessons.length) continue;
    const kind = kindOf(store, tg, cid), byId = new Map(lessons.map((l) => [String(l.id), l]));
    const push = (l, p) => out.push({ courseId: cid, lessonId: l.id, kind, title: l.title, section: l.section || '', duration: l.duration || 0, pos: (p && p.pos) || 0, dur: (p && p.dur) || 0, at: (p && p.updated) || 0 });
    const touched = Object.entries(map).filter(([id]) => byId.has(id)).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0));
    if (kind === 'movie' || kind === 'video' || kind === 'sports') {
      for (const [id, p] of touched) if (!p.done && p.pos > 0) push(byId.get(id), p);
      continue;
    }
    if (!touched.length) continue;
    const [lastId, lastP] = touched[0];
    if (!lastP.done) { push(byId.get(lastId), lastP); continue; }
    const seq = lessons.slice().sort((a, b) => (orderOf(a) > orderOf(b) ? 1 : orderOf(a) < orderOf(b) ? -1 : 0));
    const i = seq.findIndex((l) => String(l.id) === lastId);
    const next = seq.slice(i + 1).concat(seq.slice(0, i)).find((l) => !(map[l.id] && map[l.id].done));
    if (next) push(next, { ...(map[next.id] || {}), updated: lastP.updated });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, limit);
}

// "Lendo agora" / "Continuar lendo": páginas guardadas que têm título (o leitor grava os dois).
function recentReads(store, limit = 12) {
  return Object.entries(store.data.comics || {})
    .flatMap(([cid, m]) => Object.entries(m || {}).filter(([, v]) => v && v.t).map(([id, v]) => ({ courseId: cid, id, title: v.t, page: v.page || 0, ...(v.pos ? { format: 'epub' } : {}), at: v.at || 0 })))
    .sort((a, b) => b.at - a.at).slice(0, limit);
}
function favoriteReads(store) {
  return Object.entries(store.data.favorites || {}).filter(([k, v]) => v && v.on && k.startsWith('m:') && v.t)
    .map(([k, v]) => { const cut = k.lastIndexOf(':'); return { courseId: k.slice(2, cut), id: k.slice(cut + 1), title: v.t, at: v.at || 0 }; })
    .sort((a, b) => b.at - a.at);
}

module.exports = { kindOf, cachedLessons, offlineCourses, offlineLessons, continueList, recentReads, favoriteReads };
