'use strict';
// Entrar no Telegram por QR code, ao lado do telefone. O código é uma chave da conta: só existe na tela, some ao sair dela
// e nunca vai para log, arquivo ou nuvem. Quem pede e renova é core/telegram.js (qrLogin). Carregado depois de app.js.

const qrIn = { on: false, relogin: false, timer: null };
const QR_SLOW = 25000; // sem código por este tempo: avisa e oferece tentar de novo

function qrNote(key) { const el = $('#qrNote'); el.dataset.i18n = key; el.textContent = t(key); } // data-i18n: acompanha a troca de idioma
function qrClear() { clearTimeout(qrIn.timer); $('#qrBox').replaceChildren(); }
function qrWait() {
  qrClear();
  $('#qrBox').innerHTML = '<span class="spinner"></span>';
  $('#qrRetry').classList.add('hidden'); qrNote('qr.making');
  qrIn.timer = setTimeout(() => { qrNote('qr.slow'); $('#qrRetry').classList.remove('hidden'); }, QR_SLOW);
}
function qrOpen() {
  qrIn.on = true;
  $('#loginErr').textContent = '';
  paneLogin('loginQr'); qrWait();
  api.qrStart().catch((e) => qrFail(e.message));
}
// Código novo (a cada 30 s, mais ou menos). Passou da validade sem outro chegar: some, para ninguém ler um código morto.
function qrShow(ev) {
  if (!qrIn.on) return;
  qrClear();
  $('#qrBox').innerHTML = Qr.loginQr(ev.token);
  const svg = $('#qrBox svg'); if (svg) svg.setAttribute('aria-label', t('qr.alt'));
  $('#loginErr').textContent = ''; $('#qrRetry').classList.add('hidden'); qrNote('qr.renews');
  qrIn.timer = setTimeout(qrWait, Math.max(5000, Math.min(60000, Number(ev.ttl) || 30000)) + 3000);
}
function qrFail(m) {
  if (!qrIn.on) return;
  qrClear(); $('#qrNote').removeAttribute('data-i18n'); $('#qrNote').textContent = '';
  $('#qrRetry').classList.remove('hidden');
  const known = loginError(m);
  $('#loginErr').textContent = known !== String(m || '') ? known : /TIMEOUT|connect|network|socket|ENOTFOUND|ECONN|disconnected/i.test(m) ? t('qr.net') : t('qr.err', { msg: m });
}
// Saiu desta forma de entrar: para de renovar e apaga o código da tela.
function qrLeave() {
  qrClear();
  if (!qrIn.on) return;
  qrIn.on = false;
  api.qrStop().catch(() => {});
}
function qrToPhone() {
  qrLeave();
  $('#loginErr').textContent = ''; $('#password').value = '';
  paneLogin('loginPhone');
  if (qrIn.relogin) { qrIn.relogin = false; api.login(); } // o pedido de telefone tinha caído enquanto o QR estava na tela
}
$$('#loginTabs [data-via]').forEach((b) => { b.onclick = () => { if (b.dataset.via === 'qr') { if (!qrIn.on) qrOpen(); } else if (qrIn.on) qrToPhone(); }; });
$('#loginTabs').addEventListener('keydown', (e) => { if (/^Arrow(Left|Right)$/.test(e.key)) { const o = $(`#loginTabs [data-via="${qrIn.on ? 'phone' : 'qr'}"]`); o.click(); o.focus(); } });
$('#qrRetry').onclick = qrOpen;
$('#btnViaPhone').onclick = qrToPhone;
