const dgram = require('dgram');
const os = require('os');
const { isLanIp } = require('../core/pc-link');

// Transmissão para TVs por DLNA/UPnP (Samsung, LG, Roku...): acha as TVs na rede local (SSDP)
// e manda a elas o endereço do vídeo (AVTransport). A TV busca o arquivo direto do servidor do app,
// sem recompressão.

const SSDP_ADDR = '239.255.255.250';
const SSDP_PORT = 1900;
const RENDERER = 'urn:schemas-upnp-org:device:MediaRenderer:1';
const AVTRANSPORT = 'urn:schemas-upnp-org:service:AVTransport:1';
// OP=01: aceita Range em bytes; FLAGS: streaming em segundo plano, DLNA 1.5.
const DLNA_FEATURES = 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000';

const xmlEsc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const xmlUnesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tag = (xml, name) => { const m = new RegExp(`<(?:\\w+:)?${name}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i').exec(xml || ''); return m ? xmlUnesc(m[1].trim()) : ''; };

// "1:02:03" <-> segundos
const toClock = (sec) => { const s = Math.max(0, Math.floor(sec || 0)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const fromClock = (t) => { const p = String(t || '').split(':').map(Number); return p.length === 3 && p.every((x) => x >= 0) ? p[0] * 3600 + p[1] * 60 + p[2] : 0; };

// A resposta SSDP chega por UDP de qualquer aparelho da rede e diz um endereço para o app buscar. Só vale endereço
// da própria rede local (a TV); nunca um site de fora nem um serviço deste computador.
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
const isLoopback = (ip) => /^127\./.test(String(ip));
function lanDevice(url, localIp) {
  const h = hostOf(url);
  if (!isLanIp(h) && !/^169\.254\.\d{1,3}\.\d{1,3}$/.test(h)) return false;
  return !isLoopback(h) || isLoopback(localIp); // 127.x só quando a busca foi feita em 127.x (testes)
}
// Resposta de um aparelho da rede, com teto de tamanho.
async function textCapped(r, max = 512 * 1024) {
  if (Number(r.headers.get('content-length')) > max) throw new Error('TV_REPLY_TOO_BIG');
  if (!r.body) return '';
  const chunks = [];
  let n = 0;
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { reader.cancel().catch(() => {}); throw new Error('TV_REPLY_TOO_BIG'); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
}

// Pergunta SSDP: "quem é do tipo `st`?"
function buildSearch(st = RENDERER, mx = 2) {
  return `M-SEARCH * HTTP/1.1\r\nHOST: ${SSDP_ADDR}:${SSDP_PORT}\r\nMAN: "ssdp:discover"\r\nMX: ${mx}\r\nST: ${st}\r\n\r\n`;
}

// Resposta SSDP (ou anúncio NOTIFY) -> { location, st, usn, server }; null se não serve.
function parseSsdp(msg) {
  const lines = String(msg || '').split(/\r?\n/);
  const first = lines.shift() || '';
  const notify = /^NOTIFY\s/i.test(first);
  if (!notify && !/^HTTP\/1\.[01]\s+200\b/i.test(first)) return null;
  const h = {};
  for (const line of lines) { const i = line.indexOf(':'); if (i > 0) h[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim(); }
  if (notify && /byebye/i.test(h.nts || '')) return null;
  if (!/^https?:\/\//i.test(h.location || '')) return null;
  return { location: h.location, st: h.st || h.nt || '', usn: h.usn || '', server: h.server || '' };
}

// Lê a descrição do aparelho e tira o nome, o modelo e os endereços de controle.
function parseDevice(xml, location) {
  const base = tag(xml, 'URLBase') || location;
  const service = (kind) => {
    for (const m of xml.matchAll(/<service>([\s\S]*?)<\/service>/gi)) {
      const type = tag(m[1], 'serviceType');
      if (type.includes(`:service:${kind}:`)) return { type, url: new URL(tag(m[1], 'controlURL'), base).href };
    }
    return null;
  };
  const av = service('AVTransport');
  if (!av) return null;
  return {
    name: tag(xml, 'friendlyName') || new URL(location).hostname,
    udn: tag(xml, 'UDN'),
    model: tag(xml, 'modelName'),
    manufacturer: tag(xml, 'manufacturer'),
    av,
    rc: service('RenderingControl'), // volume; nem todo aparelho tem
  };
}

// Metadados do vídeo (DIDL-Lite): várias TVs recusam o endereço sem isto.
function buildDidl(url, { title = 'Video', mime = 'video/mp4' } = {}) {
  return `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1"><dc:title>${xmlEsc(title)}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:${xmlEsc(mime)}:${DLNA_FEATURES}">${xmlEsc(url)}</res></item></DIDL-Lite>`;
}

// Pedido SOAP de uma ação UPnP: { headers, body }.
function buildSoap(serviceType, action, args = {}) {
  return {
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${serviceType}#${action}"`, Connection: 'close' },
    body: `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${serviceType}"><InstanceID>0</InstanceID>${Object.entries(args).map(([k, v]) => `<${k}>${xmlEsc(v)}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`,
  };
}

// Erro UPnP dentro de uma resposta SOAP: { code, description }.
function parseFault(xml) {
  return { code: Number(tag(xml, 'errorCode')) || 0, description: tag(xml, 'errorDescription') };
}

// Códigos do AVTransport: 714 = tipo de arquivo não aceito; 716 = a TV não conseguiu abrir o endereço.
const failKind = (code) => (code === 714 ? 'format' : code === 716 ? 'fetch' : '');

class DlnaCast {
  constructor() {
    this.devices = new Map(); // id -> { id, name, model, av, rc, localIp }
  }

  // Procura TVs por `ms` milissegundos em todas as placas de rede. Devolve [{ id, name, model }].
  // opts (testes): { addresses: IPs locais a usar, target: { addr, port } para onde perguntar }.
  async discover(ms = 3000, opts = {}) {
    const locations = new Map(); // LOCATION -> IP local da placa que recebeu a resposta
    const sockets = [];
    const target = opts.target || { addr: SSDP_ADDR, port: SSDP_PORT };
    const queries = [RENDERER, AVTRANSPORT].map((st) => Buffer.from(buildSearch(st)));
    for (const ip of opts.addresses || lanAddresses()) {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sockets.push(s);
      s.on('error', () => {});
      s.on('message', (msg) => {
        const r = parseSsdp(msg.toString());
        if (r && lanDevice(r.location, ip) && !locations.has(r.location) && locations.size < 64) locations.set(r.location, ip);
      });
      s.bind(0, ip, () => {
        const shout = () => { for (const q of queries) { try { s.send(q, target.port, target.addr); } catch {} } };
        shout(); setTimeout(shout, 600); setTimeout(shout, 1500); // UDP perde pacote: repete
      });
    }
    await new Promise((r) => setTimeout(r, ms));
    for (const s of sockets) { try { s.close(); } catch {} }

    const found = new Map();
    await Promise.all([...locations].map(async ([location, localIp]) => {
      try {
        const r = await fetch(location, { redirect: 'error', signal: AbortSignal.timeout(4000) });
        const dev = parseDevice(await textCapped(r), location);
        if (!dev) return;
        // Os endereços de controle têm de ser do mesmo aparelho que respondeu.
        const host = hostOf(location);
        if (hostOf(dev.av.url) !== host) return;
        if (dev.rc && hostOf(dev.rc.url) !== host) dev.rc = null;
        const id = dev.udn || location;
        found.set(id, { id, name: dev.name, model: [dev.manufacturer, dev.model].filter(Boolean).join(' '), av: dev.av, rc: dev.rc, localIp });
      } catch { /* aparelho não respondeu: fica de fora */ }
    }));
    for (const [id, d] of found) this.devices.set(id, d); // não esquece quem não respondeu desta vez: pode estar tocando
    return [...found.values()].map((d) => ({ id: d.id, name: d.name, model: d.model })).sort((a, b) => a.name.localeCompare(b.name));
  }

  device(id) {
    const d = this.devices.get(id);
    if (!d) throw new Error('TV not found');
    return d;
  }

  // svc: 'av' (AVTransport) ou 'rc' (RenderingControl).
  async _soap(id, action, args = {}, svc = 'av') {
    const s = this.device(id)[svc];
    if (!s) throw new Error(`TV has no ${svc} service`);
    const { headers, body } = buildSoap(s.type, action, args);
    // Consultas respondem na hora; trocar de estado demora (a LG leva de 4 a 9 s para abrir o reprodutor).
    const r = await fetch(s.url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(/^Get/.test(action) ? 6000 : 25000) });
    const text = await textCapped(r);
    if (!r.ok) {
      const f = parseFault(text);
      const e = new Error(f.description || `TV error ${r.status} (${action})`);
      e.upnp = f.code; e.kind = failKind(f.code);
      throw e;
    }
    return text;
  }

  // Manda a TV tocar `url`, começando em `start` segundos.
  async load(id, url, { title = 'Video', mime = 'video/mp4', start = 0 } = {}) {
    try { await this._soap(id, 'Stop'); } catch { /* nada tocando */ }
    await this._soap(id, 'SetAVTransportURI', { CurrentURI: url, CurrentURIMetaData: buildDidl(url, { title, mime }) });
    await this._soap(id, 'Play', { Speed: 1 });
    if (start > 3) this._seekWhenPlaying(id, start);
    return true;
  }

  // Muitas TVs só aceitam avançar depois que o vídeo começou: espera tocar e então pula.
  async _seekWhenPlaying(id, start) {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 750));
      try {
        if ((await this.status(id)).state === 'playing') { await this.seek(id, start); return; }
      } catch { return; }
    }
  }

  pause(id) { return this._soap(id, 'Pause').then(() => true); }
  resume(id) { return this._soap(id, 'Play', { Speed: 1 }).then(() => true); }
  stop(id) { return this._soap(id, 'Stop').then(() => true); }
  seek(id, sec) { return this._soap(id, 'Seek', { Unit: 'REL_TIME', Target: toClock(sec) }).then(() => true); }

  // Volume de 0 a 100; null quando o aparelho não informa.
  async volume(id) {
    if (!this.device(id).rc) return null;
    try {
      const v = tag(await this._soap(id, 'GetVolume', { Channel: 'Master' }, 'rc'), 'CurrentVolume');
      return v === '' || isNaN(Number(v)) ? null : Number(v);
    } catch { return null; }
  }
  setVolume(id, v) {
    const n = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    return this._soap(id, 'SetVolume', { Channel: 'Master', DesiredVolume: n }, 'rc').then(() => n);
  }

  // { state: 'playing' | 'paused' | 'stopped' | 'loading', pos, dur } (segundos)
  async status(id) {
    const [info, posXml] = await Promise.all([this._soap(id, 'GetTransportInfo'), this._soap(id, 'GetPositionInfo')]);
    const raw = tag(info, 'CurrentTransportState');
    const state = raw === 'PLAYING' ? 'playing' : raw === 'PAUSED_PLAYBACK' ? 'paused' : raw === 'TRANSITIONING' ? 'loading' : 'stopped';
    return { state, pos: fromClock(tag(posXml, 'RelTime')), dur: fromClock(tag(posXml, 'TrackDuration')) };
  }
}

module.exports = { DlnaCast, lanDevice, parseDevice, parseSsdp, buildSearch, buildDidl, buildSoap, parseFault, toClock, fromClock, DLNA_FEATURES, RENDERER, SSDP_ADDR, SSDP_PORT };
