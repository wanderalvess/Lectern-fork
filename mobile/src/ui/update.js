import { Capacitor, registerPlugin } from '@capacitor/core';
// Aviso de atualização: o APK é distribuído fora da loja, então o app consulta um version.json
// publicado na hospedagem do projeto e avisa quando há uma versão mais nova.
const BASE = 'https://lectern-sync-wa.web.app';
const DOWNLOAD = 'https://github.com/wanderalvess/Lectern-fork/releases/latest';
const APK = 'https://github.com/wanderalvess/Lectern-fork/releases/latest/download/Lectern.apk';
const EVERY = 6 * 3600 * 1000;

// Endereços de atualização: só a página de versões do projeto no GitHub, venha o que vier no version.json.
const RELEASES = 'https://github.com/wanderalvess/Lectern-fork/releases';
const pinned = (u, def) => { const v = String(u || ''); return v === RELEASES || v.startsWith(RELEASES + '/') ? v : def; };

export const currentVersion = () => ({ code: typeof __APP_VERSION_CODE__ === 'number' ? __APP_VERSION_CODE__ : 0, name: typeof __APP_VERSION_NAME__ === 'string' ? __APP_VERSION_NAME__ : '' });

// Devolve {code, name, url, notes} se houver versão mais nova; senão null. `force` ignora o intervalo.
// O aviso guardado só vale se ainda for mais novo que a versão instalada (depois de atualizar, some na hora).
function cached() {
  try { const u = JSON.parse(localStorage.getItem('lectern-upd') || 'null'); return u && Number(u.code) > currentVersion().code ? u : null; } catch { return null; }
}
export async function checkUpdate(force = false) {
  if (Capacitor.getPlatform() === 'web') return null; // versão web (PWA): atualiza sozinha ao abrir; o APK é só do Android
  const last = Number(localStorage.getItem('lectern-upd-at') || 0);
  if (!force && Date.now() - last < EVERY) return cached();
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(BASE + '/version.json?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal });
    clearTimeout(to);
    if (!r.ok) throw new Error('http ' + r.status);
    const j = await r.json();
    const upd = Number(j.versionCode) > currentVersion().code ? { code: Number(j.versionCode), name: String(j.versionName || ''), url: pinned(j.url, DOWNLOAD), apk: pinned(j.apk, APK), sha256: /^[0-9a-f]{64}$/i.test(String(j.sha256 || '')) ? String(j.sha256) : '', notes: String(j.notes || '').slice(0, 600) } : null;
    localStorage.setItem('lectern-upd-at', String(Date.now()));
    localStorage.setItem('lectern-upd', JSON.stringify(upd));
    return upd;
  } catch (e) {
    if (force) throw e; // o botão "Verificar atualização" mostra o erro em vez de dizer que está em dia
    return cached();
  }
}

// ---------- Lectern para computador (Windows): instalador da versão publicada mais recente ----------
export const DESKTOP_PAGE = 'https://github.com/wanderalvess/Lectern-fork/releases';
// Do endereço da release sai o do instalador; se o formato mudar, fica a página da release.
export function desktopFrom(d) {
  if (!d || !/^\d+(\.\d+)+$/.test(d.version || '') || !String(d.url || '').startsWith(DESKTOP_PAGE + '/')) return null;
  const tag = DESKTOP_PAGE + '/tag/desktop-v' + d.version;
  return { version: d.version, url: d.url === tag ? `${DESKTOP_PAGE}/download/desktop-v${d.version}/Lectern-Setup-${d.version}.exe` : d.url };
}
export async function desktopInfo() {
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(BASE + '/version.json?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal });
    clearTimeout(to);
    return r.ok ? desktopFrom((await r.json()).desktop) : null;
  } catch { return null; }
}

// ---------- instalar dentro do app (só no Android; fora dele abre o link da release) ----------
const native = Capacitor.getPlatform() === 'android';
const Updater = native ? registerPlugin('Updater') : null;
export const canUpdateInApp = () => native;

// Baixa o APK e abre o instalador. `onState` recebe { phase: 'downloading'|'need-permission'|'installing'|'error', pct?, message? }.
export async function installUpdate(upd, onState) {
  if (!native) { window.open(upd.url, '_blank', 'noopener'); return; }
  const emit = (st) => { try { onState && onState(st); } catch {} };
  try {
    emit({ phase: 'downloading', pct: 0 });
    const sub = await Updater.addListener('progress', (e) => emit({ phase: 'downloading', pct: e.total > 0 ? Math.min(100, Math.floor((e.received / e.total) * 100)) : 0 }));
    try { await Updater.download({ url: upd.apk, sha256: upd.sha256 || '' }); } finally { try { await sub.remove(); } catch {} }
    const { can } = await Updater.canInstall();
    if (!can) { emit({ phase: 'need-permission' }); return; }
    emit({ phase: 'installing' });
    await Updater.install();
  } catch (e) {
    emit({ phase: 'error', message: String((e && e.message) || e) });
  }
}

// Depois de o usuário liberar "instalar apps deste app", continua direto para o instalador (o APK já está baixado).
export async function continueInstall(onState) {
  try {
    const { can } = await Updater.canInstall();
    if (!can) { await Updater.openSettings(); onState && onState({ phase: 'need-permission' }); return; }
    onState && onState({ phase: 'installing' });
    await Updater.install();
  } catch (e) {
    onState && onState({ phase: 'error', message: String((e && e.message) || e) });
  }
}

export async function openInstallSettings() { try { await Updater.openSettings(); } catch {} }
