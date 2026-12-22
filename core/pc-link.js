// Celular <-> computador na rede local: como pedir e como cifrar. Usado por src/pc-share.js (computador) e
// mobile/src/adapters/pc.js (celular). Só WebCrypto, que existe nos dois.
//
// O computador publica na conta Lectern { v, ips, port, key }; daí em diante os dois conversam direto pela rede, em HTTP.
// A chave nunca passa pela rede: ela assina cada pedido (HMAC) e cifra cada resposta (AES-GCM). Quem estiver no mesmo
// Wi-Fi não consegue pedir nada, nem ler títulos e vídeos, nem se passar pelo computador.

const PIECE = 512 * 1024;      // tamanho de cada pedaço de vídeo pedido (e o máximo que o computador entrega de uma vez)
const SKEW = 5 * 60000;        // diferença aceita entre os relógios; acima disso o computador responde a hora dele
const subtle = () => globalThis.crypto.subtle;
const enc = (s) => new TextEncoder().encode(s);
const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (s) => Uint8Array.from(String(s).match(/../g) || [], (x) => parseInt(x, 16));
const validKey = (k) => /^[0-9a-f]{64}$/.test(String(k || ''));

// Só endereços de rede local (o celular não fala com nada fora dela, venha o que vier na conta).
function isLanIp(ip) {
  const p = String(ip || '').split('.').map(Number);
  if (p.length !== 4 || !/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) || p.some((x) => x > 255)) return false;
  return p[0] === 10 || p[0] === 127 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31);
}

// Uma chave para assinar e outra para cifrar, tiradas da que está na conta.
async function linkKeys(hexKey) {
  if (!validKey(hexKey)) throw new Error('BAD_KEY');
  const root = await subtle().importKey('raw', fromHex(hexKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const [s, e] = await Promise.all(['lectern-sign', 'lectern-seal'].map((x) => subtle().sign('HMAC', root, enc(x))));
  return {
    sign: await subtle().importKey('raw', s, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']),
    seal: await subtle().importKey('raw', e, 'AES-GCM', false, ['encrypt', 'decrypt']),
  };
}
const signText = async (keys, text) => toHex(await subtle().sign('HMAC', keys.sign, enc(text)));
const checkText = async (keys, text, sig) => /^[0-9a-f]{64}$/.test(String(sig || '')) && subtle().verify('HMAC', keys.sign, fromHex(sig), enc(text));

// Pedido: caminho com a hora e a assinatura. A resposta cifrada fica presa a este pedido (o `text` entra na cifra).
async function signedPath(keys, path, now) {
  const text = `${path}|${Math.floor(now)}`;
  return { text, url: `${path}?t=${Math.floor(now)}&s=${await signText(keys, text)}` };
}
async function seal(keys, text, bytes) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc(text) }, keys.seal, bytes));
  const out = new Uint8Array(12 + c.length);
  out.set(iv); out.set(c, 12);
  return out;
}
async function open(keys, text, box) {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: box.subarray(0, 12), additionalData: enc(text) }, keys.seal, box.subarray(12)));
}

module.exports = { PIECE, SKEW, validKey, isLanIp, linkKeys, checkText, signedPath, seal, open };
