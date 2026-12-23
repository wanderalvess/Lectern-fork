// Vídeos do computador no celular: acha o computador pela conta Lectern e pede a lista e os pedaços dos vídeos direto
// a ele, pela rede local (core/pc-link.js diz como). Mesma interface das outras fontes: lista, aulas, trechos e download.
import { PIECE, isLanIp, validKey, linkKeys, signedPath, open } from '../../../core/pc-link.js';

export const isPcId = (courseId) => String(courseId).startsWith('pc:');
// O computador é da mesma conta, mas o que ele manda é dado de fora: só entram os campos esperados, no tipo esperado.
const SAFE_ID = /^pc:[A-Za-z0-9]{1,64}$/;
const KINDS = ['course', 'movie', 'series', 'anime', 'video', 'sports'];
const str = (v, max) => String(v ?? '').slice(0, max);
const cleanCourse = (c) => ({ id: String(c.id), title: str(c.title, 200), kind: KINDS.includes(c.kind) ? c.kind : 'video', count: c.count == null ? null : Math.max(0, Math.floor(Number(c.count)) || 0) });
const cleanLesson = (l, courseId) => ({
  id: String(l.id), courseId, title: str(l.title, 300), fileName: str(l.fileName, 300), section: str(l.section, 300), sub: str(l.sub, 600), caption: str(l.sub, 600),
  size: Math.max(0, Number(l.size) || 0), mime: /^video\/[\w.+-]{1,40}$/.test(String(l.mime)) ? String(l.mime) : 'video/mp4', date: Math.max(0, Math.floor(Number(l.date)) || 0), order: Math.max(0, Math.floor(Number(l.order)) || 0), duration: 0,
});
const RETRY = 60000;      // o computador não respondeu: tenta de novo depois disso (ou quando a pessoa abre a pasta)
const REFRESH = 60000;

// transport({ host, port, path, timeout }) -> { status, body: Uint8Array }; null = este aparelho não tem como (versão web).
export function createPcSource({ store, transport, emit = () => {}, now = Date.now }) {
  const run = new Map(); // id do computador -> { keys, key, host, skew, askedAt, busy, on }
  const pcs = () => (store.data.pcs ||= {});
  const st = (id) => { if (!run.has(id)) run.set(id, { skew: 0, askedAt: 0, on: false }); return run.get(id); };

  async function ask(id, path, timeout) {
    const pc = pcs()[id], s = st(id);
    if (!pc) throw new Error('PC_OFF');
    if (s.key !== pc.key) { s.keys = await linkKeys(pc.key); s.key = pc.key; }
    const once = async (host) => {
      const q = await signedPath(s.keys, path, now() + s.skew);
      const r = await transport({ host, port: pc.port, path: q.url, timeout });
      if (r.status === 200) return { host, data: await open(s.keys, q.text, r.body) };
      const e = new Error(r.status === 410 ? 'PC_GONE' : 'PC_OFF');
      if (r.status === 409) e.clock = Number(new TextDecoder().decode(r.body));
      e.status = r.status;
      throw e;
    };
    // o computador pode ter mais de um endereço (cabo, Wi-Fi, rede virtual): vale o primeiro que responder certo
    const any = () => new Promise((ok, no) => {
      const list = pc.ips.filter(isLanIp); let left = list.length, last = new Error('PC_OFF');
      if (!left) no(last);
      for (const h of list) once(h).then(ok, (e) => { if (e.status) last = e; if (!--left) no(last); });
    });
    const go = () => (s.host && pc.ips.includes(s.host) ? once(s.host).catch((e) => { if (e.status) throw e; s.host = ''; return any(); }) : any());
    try {
      const r = await go().catch((e) => { if (!e.clock) throw e; s.skew = e.clock - now(); return go(); }); // relógios diferentes: acerta e repete
      s.host = r.host; s.on = true;
      return r.data;
    } catch (e) {
      if (!e.status) { s.on = false; throw new Error('PC_OFF'); }
      throw e;
    }
  }
  const askJson = async (id, path) => JSON.parse(new TextDecoder().decode(await ask(id, path, 20000))); // pasta grande sendo lida demora; computador desligado falha antes, na conexão

  // Relê a lista de pastas de um computador. Avisa a tela só se algo mudou.
  async function refresh(id) {
    const s = st(id);
    if (s.busy) return s.busy;
    s.askedAt = now();
    return (s.busy = (async () => {
      const was = s.on;
      let changed = false;
      try {
        const r = await askJson(id, '/lib'), pc = pcs()[id];
        if (!pc) return;
        const courses = (Array.isArray(r.courses) ? r.courses : []).filter((c) => c && SAFE_ID.test(String(c.id))).slice(0, 500).map(cleanCourse);
        changed = JSON.stringify(courses) !== JSON.stringify(pc.courses);
        if (changed || pc.name !== r.name) { pc.name = String(r.name || 'PC').slice(0, 60); pc.courses = courses; store.save(); }
      } catch {}
      if (changed || was !== s.on) emit({ type: 'pc-courses' });
    })().finally(() => { s.busy = null; }));
  }
  const owner = (courseId) => {
    const have = Object.keys(pcs()).filter((id) => (pcs()[id].courses || []).some((c) => c.id === String(courseId)));
    return have.find((id) => st(id).on) || have[0];
  };
  const lessonOf = (courseId, lessonId) => ((store.data.lessons[courseId] || {}).items || []).find((x) => x.id === String(lessonId));

  const api = {
    available: !!transport,
    // Registros da conta (os mesmos que o controle remoto já lê): separa os computadores e devolve só as TVs.
    see(docs) {
      if (transport) {
        const found = {};
        for (const d of docs) {
          const p = d && d.pc;
          if (!p || !validKey(p.key) || !(p.port > 0 && p.port < 65536) || !Array.isArray(p.ips)) continue;
          const old = pcs()[d.id] || {};
          found[d.id] = { ...old, ips: p.ips.map(String).filter(isLanIp).slice(0, 4), port: p.port, key: p.key };
        }
        const same = JSON.stringify(found) === JSON.stringify(pcs());
        const gone = Object.keys(pcs()).some((id) => !found[id]);
        if (!same) { store.data.pcs = found; store.save(); }
        if (gone) emit({ type: 'pc-courses' }); // opção desligada no computador
        for (const id of Object.keys(found)) if (!same || now() - st(id).askedAt > (st(id).on ? REFRESH : RETRY)) refresh(id);
      }
      return docs.filter((d) => !(d && d.share));
    },
    // Saiu da conta Lectern: o celular esquece os computadores dela.
    forget() {
      if (!Object.keys(pcs()).length) return;
      for (const p of Object.values(pcs())) for (const c of p.courses || []) delete store.data.lessons[c.id];
      store.data.pcs = {}; run.clear(); store.save();
    },
    listCourses() {
      if (!transport) return [];
      const seen = new Set(), out = [];
      const ids = Object.keys(pcs()).sort((a, b) => st(b).on - st(a).on);
      for (const id of ids) for (const c of pcs()[id].courses || []) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const hid = (store.data.hidden || {})[c.id];
        out.push({ id: c.id, title: String(c.title || ''), kind: c.kind, source: 'pc', pcId: id, pcName: pcs()[id].name || 'PC', pcOn: st(id).on, index: true, hasIndex: false, library: true, hidden: !!(hid && hid.on), count: c.count, username: '', isGroup: false });
      }
      return out;
    },
    async getLessons(courseId) {
      const id = owner(courseId), cached = store.data.lessons[courseId];
      try {
        const got = await askJson(id, `/c/${encodeURIComponent(courseId)}`);
        const items = (Array.isArray(got) ? got : []).filter((l) => l && /^[A-Za-z0-9]{1,64}$/.test(String(l.id))).map((l) => cleanLesson(l, courseId));
        store.data.lessons[courseId] = { items, syncedAt: now() };
        store.save();
        return items;
      } catch (e) { if (cached) return cached.items; throw e; } // computador desligado: fica a lista guardada
      finally { emit({ type: 'pc-state', courseId, on: !!id && st(id).on }); }
    },
    async mediaInfo(courseId, lessonId) {
      const l = lessonOf(courseId, lessonId) || (await api.getLessons(courseId)).find((x) => x.id === String(lessonId));
      if (!l) throw new Error('PC_GONE');
      return { size: l.size, mime: l.mime };
    },
    // Trecho [start, end], em pedaços; o seguinte é pedido enquanto o atual é usado.
    async *streamRange(courseId, lessonId, start, end) {
      const get = (a) => { const p = ask(owner(courseId), `/v/${encodeURIComponent(courseId)}/${encodeURIComponent(lessonId)}/${a}-${Math.min(end, a + PIECE - 1)}`, 15000); p.catch(() => {}); return p; };
      let next = start <= end ? get(start) : null;
      for (let a = start; a <= end; a += PIECE) {
        const cur = next;
        next = a + PIECE <= end ? get(a + PIECE) : null;
        const buf = await cur;
        if (buf.length !== Math.min(PIECE, end - a + 1)) throw new Error('PC_GONE'); // o arquivo mudou no computador
        yield buf;
      }
    },
    async *downloadChunks(courseId, lessonId, from = 0) {
      const { size } = await api.mediaInfo(courseId, lessonId);
      let i = from;
      for await (const buf of api.streamRange(courseId, lessonId, from * PIECE, size - 1)) yield { i: i++, buf, size, chunk: PIECE };
    },
  };
  return api;
}
