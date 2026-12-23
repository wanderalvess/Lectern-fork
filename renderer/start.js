'use strict';
// Último script da página: só agora todas as telas existem.
// A abertura fica até a animação terminar (2 s) e sai quando a primeira tela está pronta.
const splashOff = (() => {
  const el = document.getElementById('splash'), t0 = performance.now();
  let done = false;
  return () => {
    if (done || !el) return;
    done = true;
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 600); }, Math.max(0, 2000 - (performance.now() - t0)));
  };
})();
setTimeout(splashOff, 20000); // conexão muito lenta: não deixa a abertura presa
boot().catch((e) => { applyStatic(); toast(t('err.generic', { msg: e.message }), 8000); show('screen-setup'); }).finally(splashOff);
