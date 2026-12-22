import '../../design/tokens.css';
import '../../design/base.css';
import './ui/styles.css';
import { createMobileApi } from './api.js';
import { attachMediaBridge } from './adapters/media.js';
import { attachCellularGuard } from './adapters/network.js';
import { installWebDownloads, webDownloadsSupported } from './adapters/web-downloads.js';
import { Capacitor } from '@capacitor/core';
import { detectTv } from './ui/tv-focus.js';

async function boot() {
  const { tg, store, pc } = createMobileApi();
  attachCellularGuard(store);
  // Versão web em computador/Android: downloads offline guardados no navegador (iPhone e TV não têm como).
  if (Capacitor.getPlatform() === 'web' && !detectTv() && !window.__lecternDlBackend && webDownloadsSupported()) installWebDownloads();
  await store.ready;
  // Na versão web (iPhone/navegador) pede para o sistema não apagar os dados do app (sessão do Telegram, progresso).
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch {}

  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js');
      await navigator.serviceWorker.ready;
      attachMediaBridge(tg, pc);
    } catch (err) {
      console.warn('SW registration failed:', err);
    }
  }

  await import('./ui/app.js');
}

boot();

// Abertura: fica pelo menos 2,6 s (a animação inteira) e some assim que o app pronto desenha a primeira tela.
(() => {
  const el = document.getElementById('splash');
  if (!el) return;
  const t0 = performance.now();
  let done = false;
  const hide = () => {
    if (done) return;
    done = true;
    const min = document.documentElement.classList.contains('tvlite') ? 1900 : 2600; // na TV a abertura é mais curta
    const wait = Math.max(0, min - (performance.now() - t0));
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 600); }, wait);
  };
  window.addEventListener('lectern:ready', hide, { once: true });
  setTimeout(hide, 45000); // rede muito lenta: não deixa a abertura presa para sempre
})();
