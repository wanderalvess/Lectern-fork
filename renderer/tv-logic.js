// TV com o Lectern aberto: o que mostrar no controle, sem tela. O estado vem da TV pela conta (src/tv-client.js): é só dado.
(function (root) {
  const LIVE = ['loading', 'playing', 'paused', 'ended', 'blocked', 'error'];
  // Posição agora, a partir do último estado e de quando ele chegou (a mesma conta de core/tv-remote.js).
  function estimatePos(s, seenAt, now) {
    if (!s || !LIVE.includes(s.st)) return 0;
    const pos = s.st === 'playing' ? s.pos + (Math.max(0, now - seenAt) / 1000) * (s.rate || 1) : s.pos;
    return s.dur ? Math.min(s.dur, pos) : pos;
  }
  // opt: o que o último toque deve causar ({ st, pos, beat, until }); vale até a TV publicar de novo ou o prazo acabar.
  function viewOf(tv, opt, pending, now) {
    if (!tv) return null;
    const keep = !!opt && opt.beat === tv.beat && now < opt.until, s = tv.state || { st: 'idle' };
    const st = (keep && opt.st) || s.st, live = s.st !== 'idle' && !pending && !tv.gone;
    return { st, live, keep, pos: keep && opt.pos != null ? opt.pos : estimatePos(s, tv.seenAt, now), dur: live ? s.dur || 0 : 0, playing: st === 'playing' || st === 'loading' };
  }
  // A TV com o Lectern só abre canais do Telegram: o Google Drive fica neste computador, e as pastas dele só chegam a celulares.
  const whyNot = (course) => (!course ? 'none' : course.source === 'drive' ? 'drive' : course.source === 'pc' ? 'pc' : '');
  // Vídeo anterior na ordem do canal (a TV só tem o comando "próximo").
  function before(lessons, id) { const i = lessons.findIndex((l) => String(l.id) === String(id)); return i > 0 ? lessons[i - 1] : null; }

  const api = { estimatePos, viewOf, whyNot, before };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TvLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
