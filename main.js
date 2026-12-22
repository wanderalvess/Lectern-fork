const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const { Store } = require('./src/store');
const { TelegramService } = require('./src/telegram');
const { createMediaServer } = require('./src/server');
const { DlnaCast } = require('./src/cast');
const { CastBridge } = require('./src/cast-bridge');
const { LocalService, isLocalId } = require('./src/local');
const { PcShare } = require('./src/pc-share');
const { DriveService, isDriveId } = require('./src/drive');
const { Downloads } = require('./src/downloads');
const { SyncService } = require('./core/sync');
const { APP_NAME, resolveLang } = require('./renderer/i18n');

// The app used to be called "TeleCursos": keep the user's data (session, progress, notes)
// by moving the old data folder to the new name on first launch.
(function migrateUserData() {
  try {
    const current = app.getPath('userData');
    const legacy = path.join(app.getPath('appData'), 'TeleCursos');
    if (!fs.existsSync(current) && fs.existsSync(legacy)) {
      try { fs.renameSync(legacy, current); } catch { app.setPath('userData', legacy); }
    }
  } catch {}
})();

if (!app.requestSingleInstanceLock()) app.quit();

let win, store, tg, sync, drive, local, media, cast, bridge, share, downloads, mediaBase = '';

// Fonte de um curso: Telegram, Google Drive ou pasta deste computador. Só o Telegram usa id numérico de aula.
const sourceOf = (courseId) => (isLocalId(courseId) ? local : isDriveId(courseId) ? drive : tg);
const lessonKey = (courseId, lessonId) => (sourceOf(courseId) === tg ? Number(lessonId) : String(lessonId));

function send(ev) {
  if (win && !win.isDestroyed()) win.webContents.send('event', ev);
}

function createWindow() {
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    icon: path.join(__dirname, 'build', 'icon.png'),
    width: 1320,
    height: 820,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: '#0f1117',
    title: APP_NAME,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Links externos abrem no navegador; a janela nunca navega para fora do app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

async function boot() {
  const dir = app.getPath('userData');
  store = new Store(dir, safeStorage);
  // First run: follow the system language (English, Spanish or Brazilian Portuguese).
  if (!store.data.settings.lang) { store.setSettings({ lang: resolveLang(app.getLocale()) }); store.flush(); }
  tg = new TelegramService({ store, dataDir: dir });
  sync = new SyncService(store);
  sync.sync().catch(() => {}); // ao abrir: traz o progresso de outros aparelhos (se houver conta)
  tg.on('event', send);
  drive = new DriveService({ store, dataDir: dir, openBrowser: (url) => shell.openExternal(url) });
  drive.on('event', send);
  local = new LocalService({ store });
  local.on('event', send);
  // Baixados para ver offline: Vídeos/Lectern (a pasta Vídeos pode não existir em alguns sistemas: cai em Documentos).
  let dlDir;
  try { dlDir = path.join(app.getPath('videos'), 'Lectern'); } catch { dlDir = path.join(app.getPath('documents'), 'Lectern'); }
  if (process.env.LECTERN_DL_DIR) dlDir = process.env.LECTERN_DL_DIR; // só para testes
  downloads = new Downloads({ tg, drive, dir: dlDir, indexFile: path.join(dir, 'downloads.json'), send });
  media = createMediaServer(tg, drive, downloads, local);
  mediaBase = await media.start();
  cast = new DlnaCast();

  const h = (name, fn) => ipcMain.handle(name, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (err) { return { ok: false, error: (err && (err.errorMessage || err.message)) || String(err) }; }
  });

  h('state', async () => ({
    hasCredentials: tg.hasCredentials(),
    loggedIn: tg.loggedIn,
    auth: tg.auth,
    base: mediaBase,
    settings: store.data.settings,
    encrypted: safeStorage.isEncryptionAvailable(),
  }));
  h('saveCredentials', (id, hash) => tg.saveCredentials(id, hash));
  h('init', () => tg.init());
  h('login', () => { tg.login().catch((e) => send({ type: 'login-failed', message: e.message })); return true; });
  h('submit', (kind, value) => tg.submit(kind, value));
  h('logout', () => tg.logout());
  h('forgetSession', () => tg.forgetSession());
  h('me', () => tg.me());
  // Cursos = canais do Telegram com índice + pastas do Google Drive adicionadas.
  let known = new Map(); // id -> { title, kind }, para a ponte com o celular
  const listAll = async () => {
    const all = [...local.listCourses(), ...drive.listCourses(), ...(tg.loggedIn ? await tg.listCourses() : [])];
    known = new Map(all.map((c) => [String(c.id), { title: c.title, kind: c.kind }]));
    return all;
  };
  h('listCourses', listAll);
  h('syncStatus', () => sync.status());
  h('syncSignIn', (email, password, create) => sync.signIn(email, password, !!create));
  h('syncSignOut', async () => { const r = await sync.signOut(); if (share) share.check(); return r; });
  h('syncSummary', () => sync.summary());
  h('syncSendVerification', () => sync.sendVerification());
  h('syncRefreshVerified', () => sync.refreshVerified());
  h('syncChangePassword', (p) => sync.changePassword(p));
  h('syncDeleteAccount', () => sync.deleteAccount());
  h('getPhone', () => store.getSecret('phone') || '');
  h('setPhone', (v) => { const p = String(v || '').trim(); if (p) store.setSecret('phone', p); else store.delSecret('phone'); if (sync.signedIn) sync.sync().catch(() => {}); return true; });
  h('forgetPhone', () => sync.forgetPhone());
  h('syncResetPassword', (email) => sync.resetPassword(email));
  h('syncNow', () => sync.sync());
  h('setHidden', (courseId, on) => store.setHidden(String(courseId), !!on));
  h('setLibrary', (courseId, on) => tg.setLibrary(String(courseId), !!on));
  h('getLessons', (courseId, refresh) => sourceOf(courseId).getLessons(courseId, { refresh }));
  h('getMaterials', (courseId) => sourceOf(courseId).getMaterials(courseId));
  h('getComics', (courseId) => (isDriveId(courseId) ? drive.getComics(String(courseId)) : tg.getComics(String(courseId))));
  h('getComicsPage', async (courseId, opts = {}) => {
    if (!isDriveId(courseId)) return tg.getComicsPage(String(courseId), opts);
    const q = String(opts.search || '').toLowerCase(), lim = opts.limit || 60, from = Number(opts.offsetId) || 0;
    const all = (await drive.getComics(String(courseId))).filter((c) => !q || (c.title + ' ' + c.fileName).toLowerCase().includes(q));
    return { items: all.slice(from, from + lim), nextOffset: from + lim, done: from + lim >= all.length };
  });
  h('getFavorites', () => Object.fromEntries(Object.entries(store.data.favorites || {}).filter(([, v]) => v.on).map(([k]) => [k, 1])));
  h('setFavorite', (key, on) => { (store.data.favorites ||= {})[String(key)] = { on: !!on, at: Date.now() }; store.save(); return true; });
  h('getComicProgress', (courseId) => (store.data.comics || {})[String(courseId)] || {});
  h('setComicPage', (courseId, itemId, page, pos) => {
    const all = (store.data.comics ||= {});
    const cid = String(courseId);
    (all[cid] ||= {})[String(itemId)] = { page: Number(page) || 0, ...(pos > 0 ? { pos: Math.min(1, Number(pos)) } : {}), at: Date.now() };
    store.save();
    return true;
  });
  h('getComicFile', (courseId, msgId, format) => (isDriveId(courseId) ? drive.getComicFile(String(courseId), String(msgId), format) : tg.getComicFile(String(courseId), msgId, format)));
  h('getFeedPage', (courseId, opts) => tg.getFeedPage(String(courseId), opts || {}));
  h('getPhotosPage', (courseId, opts) => tg.getPhotosPage(String(courseId), opts || {}));
  h('getAudioPage', (courseId, opts) => tg.getAudioPage(String(courseId), opts || {}));
  h('setKind', (courseId, kind) => tg.setKind(String(courseId), String(kind)));
  h('prefetch', (courseId, lessonId) => { sourceOf(courseId).prefetch(courseId, lessonKey(courseId, lessonId)).catch(() => {}); return true; });
  // Pastas de vídeos deste computador
  h('localAddFolder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? null : local.addFolder(r.filePaths[0]);
  });
  h('localCourses', () => local.listCourses());
  h('localRemoveFolder', (id) => local.removeFolder(String(id)));
  h('localSetKind', (id, kind) => local.setKind(String(id), String(kind)));
  h('localOpen', async (courseId, lessonId) => { const r = await shell.openPath(local.fileOf(String(courseId), String(lessonId)).file); if (r) throw new Error(r); return true; });
  // Google Drive
  h('driveStatus', () => drive.status());
  h('driveCourses', () => drive.listCourses());
  h('driveSaveCredentials', (id, secret) => drive.saveCredentials(id, secret));
  h('driveConnect', () => drive.connect());
  h('driveDisconnect', () => drive.disconnect());
  h('driveBrowse', (where) => drive.browse(where));
  h('driveAddFolder', (id, name) => drive.addFolder(id, name));
  h('driveRemoveFolder', (id) => drive.removeFolder(id));
  h('getProgress', () => ({ progress: store.getProgress(), last: store.data.last, dismissed: store.data.dismissed }));
  h('dismissCourse', (courseId) => store.dismissCourse(courseId));
  h('setProgress', (courseId, lessonId, patch) => store.setProgress(courseId, lessonId, patch));
  h('getNote', (courseId, lessonId) => store.getNote(courseId, lessonId));
  h('setNote', (courseId, lessonId, text) => store.setNote(courseId, lessonId, text));
  h('setSettings', (patch) => { const s = store.setSettings(patch); if (share && patch && 'pcShare' in patch) share.check(); return s; });
  // Aviso de versão nova: o mesmo version.json do celular traz o campo `desktop` com a versão do instalador.
  h('appVersion', () => app.getVersion());
  h('checkUpdate', async () => {
    try {
      const r = await fetch('https://lectern-sync-wa.web.app/version.json?t=' + Date.now(), { signal: AbortSignal.timeout(6000) });
      const d = (await r.json()).desktop;
      if (!d || !d.version) return null;
      const num = (v) => String(v).split('.').map((x) => parseInt(x, 10) || 0);
      const a = num(d.version), b = num(app.getVersion());
      for (let i = 0; i < 3; i++) { if ((a[i] || 0) > (b[i] || 0)) return { name: String(d.version), url: String(d.url || ''), notes: String(d.notes || '') }; if ((a[i] || 0) < (b[i] || 0)) break; }
    } catch { /* sem rede: sem aviso */ }
    return null;
  });
  // Transmitir para a TV (DLNA): o vídeo só fica acessível na rede local enquanto se transmite.
  h('castDiscover', () => cast.discover());
  const playOnTv = async (deviceId, courseId, lessonId, title, start) => {
    const dev = cast.device(String(deviceId));
    const base = await media.startLan(dev.localIp);
    const { mime } = await sourceOf(courseId).getMediaInfo(courseId, lessonKey(courseId, lessonId));
    // A extensão acompanha o tipo: algumas TVs decidem o formato pelo nome do arquivo.
    const ext = { 'video/x-matroska': 'mkv', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-msvideo': 'avi', 'video/mp2t': 'ts', 'video/mpeg': 'mpg', 'video/x-ms-wmv': 'wmv', 'video/x-ms-asf': 'asf', 'video/x-flv': 'flv', 'video/3gpp': '3gp' }[mime] || (/^audio\//.test(mime) ? 'mp3' : 'mp4');
    const url = `${base}/v/${encodeURIComponent(courseId)}/${encodeURIComponent(lessonId)}/video.${ext}`;
    try {
      return await cast.load(dev.id, url, { title: String(title || 'Lectern'), mime, start: Number(start) || 0 });
    } catch (e) {
      // CAST_FORMAT / CAST_FETCH: o renderer troca por uma mensagem clara.
      if (e.kind) throw new Error(`CAST_${e.kind.toUpperCase()}`);
      throw e;
    }
  };
  h('castPlay', async (deviceId, ...rest) => { await bridge.release(String(deviceId)); return playOnTv(deviceId, ...rest); });
  h('castControl', (deviceId, action, value) => {
    const id = String(deviceId);
    if (action === 'pause') return cast.pause(id);
    if (action === 'resume') return cast.resume(id);
    if (action === 'seek') return cast.seek(id, Number(value) || 0);
    if (action === 'volume') return cast.setVolume(id, value);
    throw new Error('Unknown cast action');
  });
  // fetched: a TV já buscou o vídeo neste computador (se não, o firewall pode estar barrando).
  h('castStatus', async (deviceId) => {
    const id = String(deviceId);
    const [st, volume] = await Promise.all([cast.status(id), cast.volume(id)]);
    return { ...st, volume, fetched: media.lanHits() > 0 };
  });
  h('castStop', async (deviceId) => {
    try { await cast.stop(String(deviceId)); } catch { /* TV já desligada ou fora da rede */ }
    media.stopLan();
    return true;
  });
  // Celular -> este computador -> TV: opcional, ligada em Conta online.
  // O computador não suspende enquanto toca na TV ou um celular assiste (cada um pede e solta o seu).
  const keepAwake = () => {
    let id = null;
    return (on) => {
      if (on && id == null) id = powerSaveBlocker.start('prevent-app-suspension');
      else if (!on && id != null) { powerSaveBlocker.stop(id); id = null; }
    };
  };
  bridge = new CastBridge({
    cast, sync, playOn: playOnTv, send,
    enabled: () => !!store.data.settings.tvBridge && sync.signedIn,
    lessons: async (c) => {
      const list = (await sourceOf(c).getLessons(c, {})).slice();
      const at = (l) => (l.order != null ? l.order : l.id);
      if (store.data.settings.sort === 'natural') return list.sort((a, b) => String(a.title).localeCompare(String(b.title), undefined, { numeric: true, sensitivity: 'base' }) || at(a) - at(b));
      return list.sort((a, b) => at(a) - at(b));
    },
    course: async (c) => { if (!known.has(String(c))) await listAll(); return known.get(String(c)); },
    saveProgress: (c, l, patch) => { store.setProgress(c, l, patch); send({ type: 'bridge-progress', courseId: c, lessonId: l, patch }); },
    autoNext: () => !!store.data.settings.autoNext,
    closeMedia: () => media.stopLan(),
    onActive: keepAwake(),
  });
  bridge.start();
  // Pastas deste computador no celular: opcional, ligada em Conta online.
  share = new PcShare({ local, store, sync, enabled: () => !!store.data.settings.pcShare && sync.signedIn, onActive: keepAwake() });
  share.start();
  // TMDB (capa, nota, sinopse dos filmes): a chave é a da conta Lectern. Só caminhos de leitura de busca/gêneros.
  h('tmdbHas', () => !!store.getSecret('tmdb'));
  h('tmdbSetKey', (k) => { const v = String(k || '').trim(); if (v) store.setSecret('tmdb', v); else store.delSecret('tmdb'); if (sync.signedIn) sync.sync().catch(() => {}); return !!v; });
  h('tmdb', async (p) => {
    const k = store.getSecret('tmdb');
    if (!k) throw new Error('401');
    p = String(p || '');
    if (!/^\/(search\/(movie|tv)|genre\/(movie|tv)\/list)(\?|$)/.test(p)) throw new Error('400');
    const long = k.length > 60; // token v4 (Bearer) ou chave v3 (api_key)
    const r = await fetch('https://api.themoviedb.org/3' + p + (long ? '' : (p.includes('?') ? '&' : '?') + 'api_key=' + encodeURIComponent(k)), { ...(long ? { headers: { Authorization: 'Bearer ' + k } } : {}), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  });
  // Downloads offline
  h('dlList', () => { if (tg.loggedIn || drive.status().connected) downloads.resume(); return downloads.list(); }); // retoma o que ficou pela metade
  h('dlAdd', (items) => downloads.add((Array.isArray(items) ? items : []).slice(0, 2000)));
  h('dlRemove', (key) => downloads.remove(String(key)));
  h('dlRemoveAll', () => downloads.removeAll());
  h('dlRetry', (key) => downloads.retry(String(key)));
  h('dlSpace', () => downloads.space());
  h('dlOpenFolder', async () => { fs.mkdirSync(downloads.dir, { recursive: true }); const r = await shell.openPath(downloads.dir); if (r) throw new Error(r); return true; });
  h('openExternal', (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
  h('download', async (courseId, lessonId, suggested) => {
    if (isLocalId(courseId)) throw new Error('LOCAL_FILE'); // já está no disco
    const r = await dialog.showSaveDialog(win, { defaultPath: suggested || `lesson-${lessonId}.mp4` });
    if (r.canceled || !r.filePath) return false;
    await sourceOf(courseId).downloadTo(courseId, lessonId, r.filePath);
    return r.filePath;
  });

  createWindow();
}

app.whenReady().then(boot);
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
// Ao sair: guarda, envia à conta o que estava esperando e tira as TVs deste computador da lista do celular (até 3 s).
let leaving = false;
app.on('before-quit', (e) => {
  try { store && store.flush(); } catch {}
  if (!leaving && sync && sync.signedIn) {
    leaving = true;
    e.preventDefault();
    const jobs = [sync.flush(), bridge && bridge.stop()].map((p) => Promise.resolve(p).catch(() => {}));
    Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 3000))]).then(() => app.quit());
    return;
  }
  try { share && share.stop(); } catch {}
  try { media && media.stop(); } catch {}
});
app.on('window-all-closed', () => app.quit());
