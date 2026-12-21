// Conteúdo do QR de login da TV e o código curto para quando não há câmera. Sem DOM: testado em test/run.js.
//
// O QR é exatamente o link que o app do Telegram espera (`tg://login?token=<base64url>`), então tanto o Telegram
// (Ajustes > Dispositivos) quanto o Lectern do celular (Conta > Conectar uma TV) conseguem ler o mesmo QR.

export function bytesToB64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  const b64 = typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64urlToBytes(text) {
  const clean = String(text || '').trim().replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!clean || /[^A-Za-z0-9+/]/.test(clean) || clean.length % 4 === 1) return null;
  const pad = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const bin = typeof atob === 'function' ? atob(pad) : Buffer.from(pad, 'base64').toString('binary');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---- QR ----
export function buildLoginUrl(token) {
  return 'tg://login?token=' + (typeof token === 'string' ? token : bytesToB64url(token));
}
// Aceita o link inteiro (como vem do leitor de QR) e devolve o token em bytes; null se não for um QR de login.
export function parseLoginUrl(text) {
  const m = /^\s*tg:\/\/login\/?\?(?:[^#]*&)?token=([A-Za-z0-9_\-+/=%]+)/i.exec(String(text || ''));
  if (!m) return null;
  let raw = m[1];
  try { raw = decodeURIComponent(raw); } catch { return null; }
  const bytes = b64urlToBytes(raw);
  return bytes && bytes.length >= 8 ? bytes : null;
}

// ---- código curto ----
// O token do Telegram tem ~33 bytes e vence em 30 s: não dá para digitar. O código curto que a TV mostra só
// aponta para o token, que a TV publica num documento temporário da conta Lectern (`pairPublish` em core/sync.js);
// por isso ele só funciona com a TV e o celular na mesma conta Lectern.
export function newPairCode(rand = Math.random) {
  return String(Math.floor(rand() * 10000)).padStart(4, '0');
}
// O que a pessoa digitou é um código curto? Devolve só os dígitos, ou '' se não for.
export function readPairCode(text) {
  const d = String(text || '').replace(/[\s.-]/g, '');
  return /^\d{4}$/.test(d) ? d : '';
}

// Token vindo do leitor de QR ou colado: o link inteiro ou só o token em base64url.
export function readPairToken(text) {
  const viaUrl = parseLoginUrl(text);
  if (viaUrl) return viaUrl;
  const raw = String(text || '').trim();
  const bytes = /^[A-Za-z0-9_-]{20,}$/.test(raw) ? b64urlToBytes(raw) : null;
  return bytes && bytes.length >= 16 ? bytes : null;
}
