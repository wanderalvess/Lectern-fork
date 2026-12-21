import { Capacitor } from '@capacitor/core';
import { onWifi } from '../ui/comic-cover.js';
import { mt } from '../ui/i18n-mobile.js';

// "Só Wi-Fi" para vídeo. No app Android quem diz se a rede é Wi-Fi é o plugin nativo (o WebView informa "unknown" até
// no Wi-Fi); no navegador só vale onde ele informa o tipo da conexão. Em outros lugares (iPhone) o ajuste não existe.
export const wifiGuardAvailable = () => Capacitor.getPlatform() === 'android'
  || !!(navigator.connection || navigator.mozConnection || navigator.webkitConnection);

async function cellular() {
  if (Capacitor.getPlatform() === 'android') return !(await onWifi());
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  return !!conn && conn.type === 'cellular';
}

export function attachCellularGuard(store) {
  document.addEventListener('play', async (e) => {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement)) return;
    if (video.dataset.cellularAck || !wifiGuardAvailable()) return;
    const L = (store.data.settings && store.data.settings.lang) || 'pt';
    const wifiOnly = !!(store.data.settings && store.data.settings.wifiOnly);
    if (!(await cellular())) return;
    video.pause();
    if (wifiOnly) { alert(mt(L, 'm.net.wifiOnly')); return; }
    if (confirm(mt(L, 'm.net.cellular'))) {
      video.dataset.cellularAck = '1';
      video.play().catch(() => {});
    }
  }, true);
}
