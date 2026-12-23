const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu, powerSaveBlocker, session } = require('electron');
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
const { ReadingService } = require('./src/reading');
const { FeedStore, photoFileName } = require('./src/feeds');
const { TvClient } = require('./src/tv-client');
const { Updater } = require('./src/updater');
const library = require('./src/library');
const { SyncService } = require('./core/sync');
const { APP_NAME, resolveLang, translate } = require('./renderer/i18n');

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

let win, store, tg, sync, drive, local, media, cast, bridge, share, downloads, reading, feeds, tvs, updater, mediaBase = '';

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
    backgroundColor: '#0B0C10', // a cor da abertura: a janela não pisca ao abrir
    title: APP_NAME,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged, // no app instalado não há ferramentas de desenvolvedor
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Links externos abrem no navegador; a janela nunca navega para fora do app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('did-start-loading', () => { tvs.reset(); tg.qrLoginStop(); }); // recarregou: ninguém está com a TV ou o QR na tela
  // Fechar no meio da atualização joga fora o que já baixou: pergunta antes.
  win.on('close', (e) => {
    if (!updater.running) return;
    const t = (k) => translate(store.data.settings.lang, k);
    const r = dialog.showMessageBoxSync(win, { type: 'question', message: t('upd.closeQ'), detail: t('upd.closeD'), buttons: [t('upd.closeNo'), t('upd.closeYes')], defaultId: 0, cancelId: 0, noLink: true });
    if (r === 1) updater.cancel(); else e.preventDefault();
  });
}

// O botão "Atualizar" só abre a página de versões do projeto ou a hospedagem dele, sempre por https.
function updateUrl(u) {
  try {
    const x = new URL(String(u || ''));
    if (x.protocol === 'https:' && !x.username && (x.hostname === 'lectern-sync-wa.web.app' || (x.hostname === 'github.com' && x.pathname.startsWith('/wanderalvess/Lectern-fork/')))) return x.href;
  } catch {}
  return 'https://github.com/wanderalvess/Lectern-fork/releases';
}

// A janela só precisa de tela cheia. Câmera, microfone, localização, notificações, USB etc. ficam negados,
// venha o pedido de onde vier.
function lockPermissions() {
  const ALLOWED = new Set(['fullscreen']);
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, done) => done(ALLOWED.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED.has(permission));
}
// Nenhuma página dentro do app cria <webview>, abre outra janela ou navega para fora.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (e) => e.preventDefault());
  if (contents.getType() !== 'window') {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (e) => e.preventDefault());
  }
});

async function boot() {
  lockPermissions();
  const dir = app.getPath('userData');
  store = new Store(dir, safeStorage);
  // First run: follow the system language (English, Spanish or Brazilian Portuguese).
  if (!store.data.settings.lang) { store.setSettings({ lang: resolveLang(app.getLocale()) }); store.flush(); }
  tg = new TelegramService({ store, dataDir: dir });
  sync = new SyncService(store);
  sync.onStatus = (s) => send({ type: 'sync', sync: s }); // a tela Conta online acompanha também as automáticas
  sync.sync().catch(() => {}); // ao abrir: traz o progresso de outros aparelhos (se houver conta)
  tg.on('event', send);
  drive = new DriveService({ store, dataDir: dir, openBrowser: (url) => shell.openExternal(url) });
  drive.on('event', send);
  local = new LocalService({ store });
  local.on('event', send);
  // Baixados para ver offline: Vídeos/Lectern (a pasta Vídeos pode não existir em alguns sistemas: cai em Documentos).
  let dlDir;
  try { dlDir = path.join(app.getPath('videos'), 'Lectern'); } catch { dlDir = path.join(app.getPath('documents'), 'Lectern'); }
  if (!app.isPackaged && process.env.LECTERN_DL_DIR) dlDir = process.env.LECTERN_DL_DIR; // só para testes (o app instalado ignora)
  downloads = new Downloads({ tg, drive, dir: dlDir, indexFile: path.join(dir, 'downloads.json'), send });
  reading = new ReadingService({ tg, drive, dir: path.join(dir, 'reading'), send });
  feeds = new FeedStore({ dir: path.join(dir, 'feeds'), thumbs: tg.thumbCache.dir, limitMb: () => store.data.settings.feedLimit });
  tg.thumbCache.onPhoto = () => feeds.photoSaved();
  media = createMediaServer(tg, drive, downloads, local);
  mediaBase = await media.start();
  cast = new DlnaCast();
  tvs = new TvClient({ sync, send, paused: () => !win || win.isDestroyed() || win.isMinimized() });
  updater = new Updater({
    dir: path.join(dir, 'updates'), current: app.getVersion(), enabled: process.platform === 'win32', send,
    open: (file) => shell.openPath(file), quit: () => app.quit(),
    busy: () => downloads.list().some((e) => e.st === 'run' || e.st === 'queued'),
  });

  const h = (name, fn) => ipcMain.handle(name, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (err) { return { ok: false, error: (err && (err.errorMessage || err.message)) || String(err) }; }
  });

  h('state', async () => ({
    hasCredentials: tg.hasCredentials(),
    loggedIn: tg.loggedIn,
    auth: tg.auth,
    hasSession: !!store.getSecret('session'), // tem conta guardada: sem internet, abre mesmo assim
    base: mediaBase,
    settings: store.data.settings,
    encrypted: safeStorage.isEncryptionAvailable(),
  }));
  h('saveCredentials', (id, hash) => tg.saveCredentials(id, hash));
  h('init', () => tg.init());
  h('login', () => { tg.login().catch((e) => send({ type: 'login-failed', message: e.message })); return true; });
  h('submit', (kind, value) => tg.submit(kind, value));
  // Entrar por QR: o código (token) só vai para a tela, pelo evento login-qr; nada é gravado nem enviado à conta.
  h('qrStart', () => { tg.qrLogin().catch(() => {}); return true; });
  h('qrStop', () => { tg.qrLoginStop(); return true; });
  h('logout', async () => { await tg.logout(); await feeds.clear().catch(() => {}); return true; }); // as notícias e fotos guardadas são da conta que saiu
  h('forgetSession', () => tg.forgetSession());
  h('me', () => tg.me());
  // Cursos = canais do Telegram com índice + pastas do Google Drive adicionadas.
  let known = new Map(); // id -> { title, kind }, para a ponte com o celular
  const listAll = async () => {
    // Sem o Telegram (sem internet ao abrir): entram os canais que têm vídeos ou edições já baixados.
    const all = [...local.listCourses(), ...drive.listCourses(), ...(tg.loggedIn ? await tg.listCourses() : [...library.offlineCourses(downloads.list(), store, tg), ...reading.offlineCourses(store), ...feeds.offlineCourses(store)])]
      .filter((c, i, arr) => arr.findIndex((x) => String(x.id) === String(c.id)) === i);
    for (const c of all) { const k = (store.data.kinds || {})[c.id]; if (k) c.picked = k.kind; } // tipo escolhido pela pessoa
    known = new Map(all.map((c) => [String(c.id), { title: c.title, kind: c.kind }]));
    return all;
  };
  h('listCourses', listAll);
  // "Montar sua biblioteca" só aparece sozinha para quem nunca escolheu tipo nem ocultou canal.
  h('hasOrganized', () => ['kinds', 'library', 'hidden'].some((k) => Object.keys(store.data[k] || {}).length > 0));
  // Aparelhos conectados à conta do Telegram
  h('tgSessions', () => tg.listSessions());
  h('tgEndSession', (hash) => tg.endOtherSession(hash));
  h('syncStatus', () => sync.status());
  h('syncSignIn', (email, password, create) => sync.signIn(email, password, !!create));
  h('syncSignOut', async () => { tvs.reset(); const r = await sync.signOut(); if (share) share.check(); return r; });
  h('syncSummary', () => sync.summary());
  h('syncSendVerification', () => sync.sendVerification());
  h('syncRefreshVerified', () => sync.refreshVerified());
  h('syncChangePassword', (p) => sync.changePassword(p));
  h('syncDeleteAccount', () => { tvs.reset(); return sync.deleteAccount(); });
  h('getPhone', () => store.getSecret('phone') || '');
  h('setPhone', (v) => { const p = String(v || '').trim(); if (p) store.setSecret('phone', p); else store.delSecret('phone'); if (sync.signedIn) sync.sync().catch(() => {}); return true; });
  h('forgetPhone', () => sync.forgetPhone());
  h('syncResetPassword', (email) => sync.resetPassword(email));
  h('syncNow', () => sync.sync());
  h('syncRetry', () => { sync.retryNow(); return true; }); // a internet voltou
  h('setHidden', (courseId, on) => store.setHidden(String(courseId), !!on));
  h('setLibrary', (courseId, on) => tg.setLibrary(String(courseId), !!on));
  // offline: a janela avisou que está sem conexão; o Telegram e o Drive ficariam esperando a rede para sempre.
  h('getLessons', (courseId, refresh, offline) => {
    const src = sourceOf(courseId);
    if (src !== local && (offline || (src === tg && !tg.loggedIn))) return library.offlineLessons(downloads.list(), store, tg, courseId);
    if (src !== tg) return src.getLessons(courseId, { refresh });
    // Canal grande: a lista vai aparecendo enquanto é lida (cada envio espera mais, porque a lista cresce).
    let next = 0;
    const onPartial = refresh ? null : (lessons) => { const now = Date.now(); if (now < next || !lessons.length) return; next = now + 1500 + lessons.length / 4; send({ type: 'lessons-partial', courseId: String(courseId), lessons }); };
    return tg.getLessons(courseId, { refresh, onPartial });
  });
  h('getContinue', () => library.continueList(store, tg));
  h('getMaterials', (courseId) => sourceOf(courseId).getMaterials(courseId));
  h('getComics', (courseId) => (isDriveId(courseId) ? drive.getComics(String(courseId)) : tg.getComics(String(courseId))));
  h('getComicsPage', async (courseId, opts = {}) => {
    if (!isDriveId(courseId) && (opts.offline || !tg.loggedIn)) {
      const q = String(opts.search || '').toLowerCase();
      return { items: reading.offlineItems(courseId).filter((c) => !q || (c.title + ' ' + c.fileName).toLowerCase().includes(q)), nextOffset: 0, done: true };
    }
    if (!isDriveId(courseId)) return tg.getComicsPage(String(courseId), opts);
    const q = String(opts.search || '').toLowerCase(), lim = opts.limit || 60, from = Number(opts.offsetId) || 0;
    const all = (await drive.getComics(String(courseId))).filter((c) => !q || (c.title + ' ' + c.fileName).toLowerCase().includes(q));
    return { items: all.slice(from, from + lim), nextOffset: from + lim, done: from + lim >= all.length };
  });
  h('getFavorites', () => Object.fromEntries(Object.entries(store.data.favorites || {}).filter(([, v]) => v.on).map(([k]) => [k, 1])));
  h('setFavorite', (key, on, title) => { (store.data.favorites ||= {})[String(key)] = { on: !!on, at: Date.now(), ...(title ? { t: String(title).slice(0, 160) } : {}) }; store.save(); return true; });
  h('getComicProgress', (courseId) => (store.data.comics || {})[String(courseId)] || {});
  h('setComicPage', (courseId, itemId, page, pos, title) => {
    const all = (store.data.comics ||= {});
    const cid = String(courseId);
    (all[cid] ||= {})[String(itemId)] = { page: Number(page) || 0, ...(pos > 0 ? { pos: Math.min(1, Number(pos)) } : {}), ...(title ? { t: String(title).slice(0, 120) } : {}), at: Date.now() };
    store.touchDay();
    store.save();
    return true;
  });
  h('getStreak', () => store.getStreak());
  // Leitura: abrir (por trechos ou do arquivo guardado), página, capa e o que está sendo lido
  const comicItem = (x) => ({ id: x && x.id, title: String((x && x.title) || ''), fileName: String((x && x.fileName) || ''), format: String((x && x.format) || ''), size: Number(x && x.size) || 0, date: Number(x && x.date) || 0 });
  h('openComic', (courseId, item, course) => reading.open(String(courseId), comicItem(item), course));
  h('comicPage', (courseId, id, i) => reading.page(String(courseId), id, i));
  h('comicItem', (courseId, id) => reading.item(String(courseId), id));
  h('comicCover', (courseId, id) => reading.cover(String(courseId), id));
  h('comicCoverSource', (courseId, item, course) => reading.coverSource(String(courseId), comicItem(item), course));
  h('setComicCover', (courseId, id, bytes) => reading.setCover(String(courseId), id, bytes));
  h('recentReads', () => library.recentReads(store));
  h('favoriteReads', () => library.favoriteReads(store));
  h('readingSpace', () => reading.space());
  h('readingClear', () => reading.clear());
  h('getFeedPage', (courseId, opts) => tg.getFeedPage(String(courseId), opts || {}));
  h('getPhotosPage', (courseId, opts) => tg.getPhotosPage(String(courseId), opts || {}));
  h('getAudioPage', (courseId, opts) => tg.getAudioPage(String(courseId), opts || {}));
  // Explorar guardado no computador: listas, espaço e limite das imagens, e salvar uma foto onde a pessoa escolher
  h('feedLoad', (name) => feeds.load(String(name)));
  h('feedSave', (name, data) => feeds.save(String(name), data));
  h('feedSpace', () => feeds.space());
  h('feedClear', () => feeds.clear());
  h('feedLimit', async (mb) => { store.setSettings({ feedLimit: Number(mb) || 0 }); await feeds.trim(); return feeds.space(); });
  h('savePhoto', async (courseId, id, title) => {
    const buf = await tg.getPhotoBytes(String(courseId), Number(id), true);
    let dir = ''; try { dir = app.getPath('pictures'); } catch {}
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(dir, photoFileName(title, buf, id)) });
    if (r.canceled || !r.filePath) return false;
    await fs.promises.writeFile(r.filePath, buf);
    return r.filePath;
  });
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
  // strict (botão "Verificar"): sem rede, avisa em vez de dizer que está em dia.
  h('checkUpdate', async (strict) => {
    try {
      const r = await fetch('https://lectern-sync-wa.web.app/version.json?t=' + Date.now(), { signal: AbortSignal.timeout(6000) });
      const d = (await r.json()).desktop;
      const u = await updater.check(d);
      return u && { ...u, url: updateUrl(d.url), notes: String(d.notes || '').slice(0, 600), state: updater.state() };
    } catch (e) { if (strict) throw e; /* sem rede: sem aviso */ }
    return null;
  });
  // Baixar, conferir e abrir o instalador (src/updater.js): cada passo depende de um clique.
  h('updateState', () => updater.state());
  h('updateDownload', () => { updater.download().catch(() => {}); return true; });
  h('updateCancel', () => updater.cancel());
  h('updateInstall', (force) => updater.install(force));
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
  // TVs com o Lectern aberto na mesma conta: lê a conta só com o seletor ou o controle na tela (src/tv-client.js).
  h('tvOpen', () => tvs.open());
  h('tvClose', () => { tvs.close(); return true; });
  h('tvWatch', (id) => tvs.watch(String(id)));
  h('tvUnwatch', () => { tvs.unwatch(); return true; });
  h('tvSend', (id, type, args) => tvs.command(String(id), String(type), args));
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
  h('dlList', (offline) => { if (!offline) downloads.resume((e) => (isDriveId(e.cid) ? drive.status().connected : tg.loggedIn)); return downloads.list(); }); // retoma o que ficou pela metade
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
