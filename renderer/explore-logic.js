// Lógica pura (sem DOM) do Explorar: listas que juntam vários canais e ficam guardadas, o que já foi lido, e o zoom das fotos.
// O carregamento é o do celular (mobile/src/ui/feed-store.js e news.js); aqui quem guarda no disco é passado de fora.
(function (root) {
  const keyOf = (n) => n.courseId + ':' + n.id;
  const newList = () => ({ items: [], cur: {}, done: {}, key: '', at: 0, filter: '', q: '', loading: false, more: false, error: '', hydrated: false });
  const byDate = (a, b) => b.date - a.date || b.id - a.id;

  // Carrega páginas dos canais `chs` para `L`. `page(canal, offsetId)` devolve { items, nextOffset, done }; `load`/`save` guardam a
  // lista entre uma abertura e outra. Sem `more` = atualizar a primeira página, sem apagar o que está na tela enquanto carrega.
  async function loadPaged(L, { chs, page, load, save, more = false, force = false, offline = false, fresh = 300000, now = Date.now, onChange = () => {} }) {
    const key = chs.map((c) => c.id).join(',');
    if (!chs.length || L.loading || L.more) return;
    if (!L.hydrated) {
      L.hydrated = true; L.loading = true;
      try {
        const s = load && await load();
        if (s && Array.isArray(s.items) && !L.items.length) {
          // Mudou a escolha de canais: aproveita o que ainda vale, mas conta como lista velha.
          const ids = new Set(chs.map((c) => c.id));
          const items = s.items.filter((n) => n && ids.has(n.courseId));
          if (items.length) Object.assign(L, { items, cur: s.cur || {}, done: s.done || {}, at: s.key === key || offline ? Number(s.at) || 0 : 0, key: s.key === key ? key : String(s.key || '') });
        }
      } catch { /* sem lista guardada */ }
      L.loading = false;
      if (L.items.length) onChange();
      if (L.loading || L.more) return; // a tela, ao redesenhar, já pediu a atualização
    }
    if (offline) { L.error = ''; onChange(); return; }
    if (!more && !force && key === L.key && L.items.length && now() - L.at < fresh) return;
    if (L.key !== key) {
      const ids = new Set(chs.map((c) => c.id));
      L.items = L.items.filter((n) => ids.has(n.courseId)); L.key = key;
      if (L.filter && !ids.has(L.filter)) L.filter = '';
      more = false;
    }
    L.loading = !more; L.more = more; L.error = '';
    onChange();
    const got = [], failed = new Set(), asked = chs.filter((c) => !(more && L.done[c.id]));
    let lastErr = '';
    await Promise.all(asked.map(async (c) => {
      try {
        const r = await page(c.id, more ? L.cur[c.id] || 0 : 0);
        L.cur[c.id] = r.nextOffset; L.done[c.id] = !!r.done;
        got.push(...r.items);
      } catch (e) { failed.add(c.id); lastErr = String((e && e.message) || e); }
    }));
    const okAny = failed.size < asked.length;
    if (okAny) {
      // Atualizar troca a lista dos canais que responderam; os que falharam mantêm o que já havia.
      const base = more ? L.items : L.items.filter((n) => failed.has(n.courseId));
      const have = new Set(base.map(keyOf));
      L.items = base.concat(got.filter((n) => !have.has(keyOf(n)) && have.add(keyOf(n))));
      L.at = now();
      if (save) { try { await save(packList(L, chs)); } catch { /* sem espaço: vale só nesta sessão */ } }
    }
    L.loading = false; L.more = false;
    if (!okAny) L.error = lastErr || 'erro';
    onChange();
  }

  // O que vai para o disco: as mais novas até `max`. Canal que perdeu itens no corte volta a ter "Ver mais" a partir dali.
  function packList(L, chs, max = 600) {
    const items = L.items.slice().sort(byDate), keep = items.slice(0, max), cur = { ...L.cur }, done = { ...L.done };
    for (const cid of new Set(items.slice(max).map((n) => n.courseId))) {
      const ids = keep.filter((n) => n.courseId === cid).map((n) => n.id);
      cur[cid] = ids.length ? Math.min(...ids) : 0; done[cid] = false;
    }
    return { key: L.key, items: keep, cur, done, at: L.at, channels: chs.map((c) => ({ id: c.id, title: c.title, kind: c.kind })) };
  }

  // Lista na ordem de data. Peças de um álbum sem texto não viram notícias repetidas.
  function mergeFeed(items, ids, albums = true) {
    const seen = new Set(), want = new Set(ids), album = (n) => n.courseId + ':' + n.group;
    const list = items.filter((n) => want.has(n.courseId)).sort(byDate);
    if (!albums) return list;
    const titled = new Set(list.filter((n) => n.group && n.title).map(album)); // a legenda pode estar em qualquer foto do álbum
    return list.filter((n) => {
      if (!n.group || n.title) return true;
      const k = album(n);
      if (titled.has(k) || seen.has(k)) return false;
      seen.add(k); return true;
    });
  }

  // Lidas: as últimas 600 chaves, da mais antiga para a mais nova.
  const READ_MAX = 600;
  const parseRead = (raw) => { try { const v = JSON.parse(raw || '[]'); return new Set(Array.isArray(v) ? v.map(String) : []); } catch { return new Set(); } };
  function addRead(set, key) { const s = new Set(set); s.delete(key); s.add(key); return new Set([...s].slice(-READ_MAX)); }
  // Nova = chegou depois da última visita e ainda não foi aberta. Na primeira visita nada é marcado (seriam todas).
  const isNew = (n, since, read) => since > 0 && n.date > since && !read.has(keyOf(n));
  const newest = (items) => items.reduce((m, n) => Math.max(m, Number(n.date) || 0), 0);

  // ---------- zoom: { s, x, y } = escala e deslocamento a partir do centro. `box`: { w, h } da área; `img`: { w, h } da foto a 100%.
  const ZOOM_MAX = 8, FIT = { s: 1, x: 0, y: 0 };
  function clampPan(z, box, img) {
    const mx = Math.max(0, (img.w * z.s - box.w) / 2), my = Math.max(0, (img.h * z.s - box.h) / 2);
    return { s: z.s, x: Math.max(-mx, Math.min(mx, z.x)) || 0, y: Math.max(-my, Math.min(my, z.y)) || 0 };
  }
  // Aumenta ou diminui mantendo parado o ponto (px, py), medido a partir do centro da área.
  function zoomAt(z, factor, px, py, box, img) {
    const s = Math.max(1, Math.min(ZOOM_MAX, z.s * factor));
    if (s <= 1.02) return { ...FIT };
    const k = s / z.s;
    return clampPan({ s, x: px - (px - z.x) * k, y: py - (py - z.y) * k }, box, img);
  }

  // Tipo da imagem pelos primeiros bytes (o Telegram também manda PNG, WebP e GIF como arquivo).
  function imageExt(b) {
    if (!b || b.length < 12) return '';
    if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
    return '';
  }

  const api = { keyOf, newList, loadPaged, packList, mergeFeed, parseRead, addRead, isNew, newest, clampPan, zoomAt, imageExt, FIT, READ_MAX, ZOOM_MAX };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ExploreLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
