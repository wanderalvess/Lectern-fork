import { TelegramService } from '../../core/telegram.js';
import { SyncService } from '../../core/sync.js';
import { MobileStorage } from './adapters/storage.js';
import { SW_BASE } from './adapters/swbase.js';
import { createPcSource, isPcId } from './adapters/pc.js';
import { detectTv } from './ui/tv-focus.js';
import { Capacitor, registerPlugin } from '@capacitor/core';

const MIME = { pdf: 'application/pdf', zip: 'application/zip', rar: 'application/vnd.rar', txt: 'text/plain', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', epub: 'application/epub+zip', mp3: 'audio/mpeg', mp4: 'video/mp4', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const mimeOf = (name) => MIME[String(name || '').split('.').pop().toLowerCase()] || 'application/octet-stream';
const toBase64 = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };

const DRIVE_UNAVAILABLE = () => Promise.reject(new Error('Google Drive indisponível no celular'));

export function createMobileApi() {
  const store = new MobileStorage();
  const tg = new TelegramService({ store, maxParallel: 8, ahead: 3, senders: 4, patchMdat: true, device: detectTv() ? 'Lectern TV' : '' });
  const sync = new SyncService(store);

  const listeners = new Set();
  const emit = (ev) => listeners.forEach((fn) => fn(ev));
  tg.on('event', emit);
  // Vídeos do computador (rede local): só no app Android, que tem o plugin; o navegador não deixa uma página https falar com ele.
  const link = Capacitor.getPlatform() === 'android' && !detectTv() ? registerPlugin('PcLink') : null;
  const pc = createPcSource({
    store, emit,
    transport: link && (async (q) => { const r = await link.get(q); const bin = atob(r.data); const body = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) body[i] = bin.charCodeAt(i); return { status: r.status, body }; }),
  });
  const src = (courseId) => (isPcId(courseId) ? pc : tg);

  // A tela Conta acompanha cada sincronização, inclusive as automáticas.
  sync.onStatus = (s) => emit({ type: 'sync', sync: s });
  if (typeof window !== 'undefined') window.addEventListener('online', () => sync.retryNow());
  if (sync.signedIn && store.data.sync && store.data.sync.error) sync.schedule(); // a última falhou e o app fechou: tenta ao abrir

  // Saiu da tela: o Android pode encerrar o app a qualquer momento, então o progresso pendente sobe agora.
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) sync.flush(); });

  const api = {
    state: async () => ({
      base: SW_BASE,
      hasCredentials: !!(store.getSecret('apiId') && store.getSecret('apiHash')),
      hasSession: !!store.getSecret('session'),
      auth: tg.auth,
      settings: store.data.settings,
      sync: store.data.sync,
      library: store.data.library,
      organized: Object.keys(store.data.kinds || {}).length > 0, // já escolheu o tipo de algum canal, neste ou em outro aparelho da conta
    }),
    saveCredentials: async (id, hash) => {
      store.setSecret('apiId', id);
      store.setSecret('apiHash', hash);
      if (sync.signedIn) sync.sync().catch(() => {}); // sobe para a conta: o próximo aparelho não precisa digitar
      return true;
    },
    hasTmdb: async () => !!store.getSecret('tmdb'),
    setTmdbKey: async (k) => { const v = String(k || '').trim(); if (v) store.setSecret('tmdb', v); else store.delSecret('tmdb'); if (sync.signedIn) sync.sync().catch(() => {}); return !!v; },
    tmdb: async (path) => {
      const k = store.getSecret('tmdb');
      if (!k) throw new Error('401');
      const long = k.length > 60; // token v4 (Bearer) ou chave v3 (api_key)
      const r = await fetch('https://api.themoviedb.org/3' + path + (long ? '' : (path.includes('?') ? '&' : '?') + 'api_key=' + encodeURIComponent(k)), long ? { headers: { Authorization: 'Bearer ' + k } } : {});
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    },
    init: () => tg.init(),
    login: () => tg.login(),
    submit: async (kind, value) => tg.submit(kind, value),
    logout: () => tg.logout(),
    forgetSession: () => tg.forgetSession(),
    // Login por QR: a TV mostra (qrLogin*), o celular aprova (acceptLoginToken) e lista/encerra as sessões.
    qrLoginStart: () => { tg.qrLogin().then((done) => { if (done) sync.pairClear().catch(() => {}); }); return true; },
    qrLoginStop: async () => { tg.qrLoginStop(); if (sync.signedIn) sync.pairClear().catch(() => {}); },
    // Código curto: TV e celular na mesma conta Lectern trocam o token por um documento temporário da conta.
    pairPublish: (token, code) => sync.pairPublish(token, code),
    pairFetch: (code) => sync.pairFetch(code),
    // Celular como controle remoto da TV (documentos de estado e de comandos; ver mobile/src/ui/tv-remote.js).
    remoteTvPut: (tvId, data) => sync.remotePut('tv', tvId, data),
    remoteTvGet: (tvId) => sync.remoteGet('tv', tvId),
    remoteTvList: async () => pc.see(await sync.remoteList()),
    remoteCmdPut: (tvId, data) => sync.remotePut('cmd', tvId, data),
    remoteCmdGet: (tvId) => sync.remoteGet('cmd', tvId),
    remoteWakePut: (data) => sync.remotePut('wake', '', data),
    remoteWakeGet: () => sync.remoteGet('wake', ''),
    acceptLoginToken: (token) => tg.acceptLoginToken(token),
    listSessions: () => tg.listSessions(),
    endSession: (hash) => tg.endSession(hash),
    me: () => tg.me(),
    listCourses: async () => [...(await tg.listCourses()), ...pc.listCourses()],
    pcCourses: () => pc.listCourses(),
    syncStatus: async () => store.data.sync,
    syncSignIn: (email, password, create) => sync.signIn(email, password, !!create),
    syncSignOut: () => { pc.forget(); return sync.signOut(); },
    syncSummary: async () => sync.summary(),
    syncSendVerification: () => sync.sendVerification(),
    syncRefreshVerified: () => sync.refreshVerified(),
    syncChangePassword: (p) => sync.changePassword(p),
    syncDeleteAccount: async () => { const r = await sync.deleteAccount(); pc.forget(); return r; },
    getPhone: async () => store.getSecret('phone') || '',
    setPhone: async (v) => { const p = String(v || '').trim(); if (p) store.setSecret('phone', p); else store.delSecret('phone'); if (sync.signedIn) sync.sync().catch(() => {}); return true; },
    forgetPhone: () => sync.forgetPhone(),
    syncResetPassword: (email) => sync.resetPassword(email),
    syncNow: () => sync.sync(),
    setHidden: async (courseId, on) => store.setHidden(courseId, !!on),
    getComics: (courseId) => tg.getComics(courseId),
    getComicsPage: (courseId, opts) => tg.getComicsPage(courseId, opts),
    getFeedPage: (courseId, opts) => tg.getFeedPage(courseId, opts),
    getFeedPhoto: (courseId, msgId) => tg.getFeedPhoto(courseId, msgId),
    getPhotoBytes: (courseId, msgId, big) => tg.getPhotoBytes(courseId, msgId, !!big),
    getPhotosPage: (courseId, opts) => tg.getPhotosPage(courseId, opts),
    getAudioPage: (courseId, opts) => tg.getAudioPage(courseId, opts),
    getComicFile: (courseId, msgId, format, onProgress) => tg.getComicFile(courseId, msgId, format === 'cbr' ? 'raw' : format, onProgress),
    getComicRange: (courseId, msgId, offset, length) => tg.getComicRange(courseId, msgId, offset, length),
    getFavorites: async () => Object.fromEntries(Object.entries(store.data.favorites || {}).filter(([, v]) => v.on).map(([k]) => [k, 1])),
    // aulas/filmes favoritos com título (do índice já guardado no aparelho), para a tela Início
    getFavoriteLessons: async () => {
      const out = [];
      for (const [k, v] of Object.entries(store.data.favorites || {})) {
        if (!v.on || !k.startsWith('l:')) continue;
        const cut = k.lastIndexOf(':'), cid = k.slice(2, cut), lid = k.slice(cut + 1); // o id do canal pode ter ':' (pc:...)
        const it = ((store.data.lessons[cid] || {}).items || []).find((x) => String(x.id) === lid);
        if (it) out.push({ courseId: cid, id: it.id, title: it.title, at: v.at || 0 });
      }
      return out.sort((a, b) => b.at - a.at);
    },
    setFavorite: async (key, on, title) => { (store.data.favorites ||= {})[String(key)] = { on: !!on, at: Date.now(), ...(title ? { t: String(title).slice(0, 160) } : {}) }; store.save(); return true; },
    // quadrinhos favoritos (o título vai junto no favorito, para a tela Início)
    getFavoriteComics: async () => Object.entries(store.data.favorites || {})
      .filter(([k, v]) => v.on && k.startsWith('m:') && v.t)
      .map(([k, v]) => { const [, cid, id] = k.split(':'); return { courseId: cid, id, title: v.t, at: v.at || 0 }; })
      .sort((a, b) => b.at - a.at),
    getComicProgress: async (courseId) => (store.data.comics || {})[String(courseId)] || {},
    getStreak: async () => store.getStreak(),
    getRecentComics: async () => Object.entries(store.data.comics || {}).flatMap(([cid, m]) => Object.entries(m || {}).filter(([, v]) => v && v.t).map(([id, v]) => ({ courseId: cid, id, title: v.t, page: v.page || 0, at: v.at || 0 }))).sort((x, y) => y.at - x.at).slice(0, 8),
    setComicPage: async (courseId, itemId, page, pos, title) => {
      const all = (store.data.comics ||= {});
      (all[String(courseId)] ||= {})[String(itemId)] = { page, ...(pos > 0 ? { pos: Math.min(1, Number(pos)) } : {}), ...(title ? { t: String(title).slice(0, 120) } : {}), at: Date.now() };
      store.touchDay();
      store.save();
      return true;
    },
    setLibrary: async (courseId, on) => tg.setLibrary(courseId, !!on),
    setKind: async (courseId, kind) => tg.setKind(courseId, kind),
    getLessons: (courseId, refresh, onPartial, shouldStop) => src(courseId).getLessons(courseId, { refresh: !!refresh, onPartial, shouldStop }),
    getMaterials: async (courseId) => (isPcId(courseId) ? [] : tg.getMaterials(courseId)),
    prefetch: async (courseId, lessonId) => (isPcId(courseId) ? true : tg.prefetch(courseId, lessonId)),
    mediaInfo: (courseId, msgId) => (isPcId(courseId) ? pc.mediaInfo(courseId, msgId) : tg.getMediaInfo(courseId, msgId)),
    downloadChunks: (courseId, msgId, fromChunk) => src(courseId).downloadChunks(courseId, msgId, fromChunk),
    getProgress: async () => store.getProgress(),
    dismissCourse: async (courseId) => store.dismissCourse(courseId),
    setProgress: async (courseId, lessonId, patch) => store.setProgress(courseId, lessonId, patch),
    getNote: async (courseId, lessonId) => store.getNote(courseId, lessonId),
    setNote: async (courseId, lessonId, text) => store.setNote(courseId, lessonId, text),
    setSettings: async (patch) => store.setSettings(patch),
    openExternal: async (url) => { window.open(url, '_blank', 'noopener'); },
    download: async (courseId, lessonId, name) => {
      const msg = await tg.getMessage(courseId, lessonId);
      const buf = await tg.client.downloadMedia(msg, {});
      if (!buf) throw new Error('Falha ao baixar arquivo');
      if (Capacitor.getPlatform() === 'android') { // app instalado: abre a folha de compartilhar/salvar do Android
        if (buf.length > 60 * 1024 * 1024) throw new Error('Arquivo grande demais para salvar por aqui (limite de 60 MB)');
        await registerPlugin('Photo').share({ data: toBase64(buf), name: name || `material_${lessonId}`, mime: mimeOf(name) });
        return true;
      }
      const blob = new Blob([buf]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name || `material_${lessonId}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return true;
    },
    driveStatus: async () => ({ connected: false, available: false, folders: [] }),
    driveCourses: DRIVE_UNAVAILABLE,
    driveSaveCredentials: DRIVE_UNAVAILABLE,
    driveConnect: DRIVE_UNAVAILABLE,
    driveDisconnect: DRIVE_UNAVAILABLE,
    driveBrowse: DRIVE_UNAVAILABLE,
    driveAddFolder: DRIVE_UNAVAILABLE,
    driveRemoveFolder: DRIVE_UNAVAILABLE,
    onEvent: (fn) => { listeners.add(fn); },
  };

  window.api = api;
  return { api, store, tg, sync, pc };
}
