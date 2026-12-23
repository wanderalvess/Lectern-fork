// Atalhos de teclado do app, numa lista só: quem trata a tecla (`actionOf`) e o painel de atalhos (`rowsOf`) leem daqui,
// então o que o painel mostra é sempre o que a tecla faz. Sem tela; testado em test/run.js.
(function (root) {
  // keys: tecla (e.key em minúsculas) -> ação da tela; also: outras teclas para a mesma ação, que não precisam aparecer.
  // mouse: só informação (o gesto é tratado na própria tela). ctrl: exige Ctrl. label: chave de renderer/i18n.js.
  const seek10 = [{ keys: { arrowleft: 'back', arrowright: 'fwd' }, label: 'k.seek10' }, { keys: { j: 'back', l: 'fwd' }, label: 'k.seek10' }];
  const skip = { keys: { p: 'prev', n: 'next' }, label: 'k.prevNext' };
  const esc = (label) => ({ keys: { escape: 'close' }, label });
  const zoom = [{ keys: { '+': 'in', '-': 'out', 0: 'reset' }, also: { '=': 'in' }, label: 'k.zoom' }, { mouse: 'k.wheelCtrl', label: 'k.zoom' }];
  const read = [
    { keys: { ' ': 'on', pagedown: 'on', pageup: 'back' }, label: 'k.scroll' },
    { keys: { arrowup: 'up', arrowdown: 'down' }, label: 'k.updown' },
  ];
  const KEYS = {
    player: [
      { keys: { ' ': 'toggle' }, label: 'k.toggle' },
      { keys: { arrowleft: 'back5', arrowright: 'fwd5' }, label: 'k.seek5' },
      { keys: { j: 'back10', l: 'fwd10' }, label: 'k.seek10' },
      skip,
      { keys: { '[': 'slower', ']': 'faster' }, label: 'k.speed' },
      { keys: { f: 'full' }, label: 'k.full' },
    ],
    cast: [{ keys: { ' ': 'toggle' }, label: 'k.toggle' }, ...seek10, skip, { keys: { arrowup: 'louder', arrowdown: 'quieter' }, label: 'k.volume' }],
    tv: [{ keys: { ' ': 'toggle' }, label: 'k.toggle' }, ...seek10, skip, esc('k.tvClose')],
    pages: [
      { keys: { arrowleft: 'prev', arrowright: 'next' }, label: 'k.page' }, ...read,
      { keys: { home: 'first', end: 'last' }, label: 'k.ends' }, ...zoom,
      { keys: { w: 'width', p: 'page' }, label: 'k.fit' }, { keys: { i: 'invert' }, label: 'k.invert' },
      { keys: { f: 'full' }, label: 'k.full' }, esc('k.closeBook'),
    ],
    text: [
      { keys: { arrowleft: 'prev', arrowright: 'next' }, label: 'k.chapter' }, ...read,
      { keys: { home: 'first', end: 'last' }, label: 'k.endsCh' },
      { keys: { '+': 'larger', '-': 'smaller' }, also: { '=': 'larger' }, label: 'k.font' }, { mouse: 'k.wheelCtrl', label: 'k.font' },
      { keys: { t: 'theme' }, label: 'k.theme' }, { keys: { f: 'full' }, label: 'k.full' }, esc('k.closeBook'),
    ],
    photo: [
      { keys: { arrowleft: 'prev', arrowright: 'next' }, label: 'k.photo' },
      { keys: { '+': 'in', '-': 'out', 0: 'reset' }, also: { '=': 'in' }, label: 'k.zoom' }, { mouse: 'k.wheel', label: 'k.zoom' },
      { ctrl: true, keys: { s: 'save' }, label: 'k.save' }, esc('k.closePhoto'),
    ],
    app: [{ keys: { '?': 'keys' }, label: 'k.open' }, { keys: { escape: 'close' }, label: 'k.closeWin' }, { keys: { enter: 'open' }, label: 'k.enter' }],
  };
  const NAMES = { ' ': 'k.space', arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', pagedown: 'Page Down', pageup: 'Page Up', home: 'Home', end: 'End', escape: 'Esc', enter: 'Enter', '-': '−' };

  // Ação da tecla nesta tela, ou ''. Com Ctrl só valem as linhas marcadas e o zoom (Ctrl e +, −, 0); com Alt ou Windows, nada.
  function actionOf(ctx, e) {
    if (e.altKey || e.metaKey) return '';
    const k = String(e.key || '').toLowerCase();
    for (const r of KEYS[ctx] || []) {
      if (!r.keys || !!r.ctrl !== !!e.ctrlKey && !(e.ctrlKey && /^(k\.zoom|k\.font)$/.test(r.label))) continue;
      const act = Object.hasOwn(r.keys, k) ? r.keys[k] : r.also && Object.hasOwn(r.also, k) ? r.also[k] : '';
      if (act) return k === ' ' && e.shiftKey && act === 'on' ? 'back' : act; // no leitor, Shift + Espaço volta
    }
    return '';
  }
  // Linhas para o painel: [{ groups: [['←', '→'], ['J', 'L']], label }], juntando as que fazem o mesmo; `t` traduz os nomes.
  function rowsOf(ctx, t) {
    const out = [];
    for (const r of KEYS[ctx] || []) {
      const keys = r.mouse ? [t(r.mouse)] : Object.keys(r.keys).sort((a, b) => order(r, a) - order(r, b)).map((k) => (r.ctrl ? 'Ctrl + ' : '') + (NAMES[k] ? (NAMES[k].startsWith('k.') ? t(NAMES[k]) : NAMES[k]) : k.toUpperCase()));
      const last = out[out.length - 1];
      if (last && last.id === r.label) last.groups.push(keys); else out.push({ id: r.label, label: t(r.label), groups: [keys] });
    }
    return out;
  }
  // Objeto com chave numérica ('0') muda de ordem sozinho: o zero do zoom fica sempre por último.
  const order = (r, k) => (k === '0' ? 9 : Object.keys(r.keys).indexOf(k) / 100);

  const api = { KEYS, actionOf, rowsOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KeysLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
