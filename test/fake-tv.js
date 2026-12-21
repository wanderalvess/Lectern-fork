// TV de mentira (MediaRenderer UPnP/DLNA) para testar a transmissão sem uma TV de verdade.
// Responde à busca SSDP, entrega o descritor, aceita os comandos SOAP (AVTransport e
// RenderingControl) e, ao tocar, busca o vídeo no endereço recebido com HEAD e Range,
// como uma TV faz.
const http = require('http');
const dgram = require('dgram');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const arg = (xml, name) => { const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(xml); return m ? unesc(m[1]) : ''; };
const clock = (s) => { s = Math.floor(s); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const RENDERER = 'urn:schemas-upnp-org:device:MediaRenderer:1';

// Pedido HTTP simples: { status, headers, body }.
function request(method, url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

// opts: ip (onde escutar), name, model, duration (s), formats (tipos aceitos),
//       ssdp: 'multicast' (porta 1900, como uma TV real) ou 'unicast' (porta livre, para testes offline).
async function startFakeTv(opts = {}) {
  const ip = opts.ip || '127.0.0.1';
  const formats = opts.formats || ['video/mp4'];
  const tv = {
    name: opts.name || 'TV Falsa', model: opts.model || 'FAKE-TV 1', udn: 'uuid:lectern-fake-tv',
    state: 'NO_MEDIA_PRESENT', uri: '', mime: '', title: '', pos: 0, duration: opts.duration || 600, volume: 12,
    since: 0, actions: [], fetches: [], searches: 0, size: 0,
  };
  const now = () => (tv.state === 'PLAYING' ? Math.min(tv.duration, tv.pos + (Date.now() - tv.since) / 1000) : tv.pos);
  const fault = (res, code, text) => { res.writeHead(500, { 'Content-Type': 'text/xml' }); res.end(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>${code}</errorCode><errorDescription>${text}</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>`); };

  // Busca um pedaço do vídeo e guarda o que o servidor respondeu.
  const pull = async (method, range) => {
    const r = await request(method, tv.uri, range ? { Range: range } : {});
    tv.fetches.push({ method, range: range || '', status: r.status, headers: r.headers, bytes: r.body.length, body: r.body });
    return r;
  };

  const actions = {
    async SetAVTransportURI(body, res) {
      const uri = arg(body, 'CurrentURI');
      const meta = arg(body, 'CurrentURIMetaData');
      const mime = (/protocolInfo="http-get:\*:([^:"]+):/.exec(meta) || [])[1] || '';
      if (!formats.includes(mime)) return fault(res, 714, 'Illegal MIME-type');
      Object.assign(tv, { uri, mime, title: arg(meta, 'dc:title'), state: 'STOPPED', pos: 0, meta });
    },
    async Play(_body, res) {
      if (!tv.uri) return fault(res, 701, 'Transition not available');
      if (tv.state === 'PAUSED_PLAYBACK') { tv.since = Date.now(); tv.state = 'PLAYING'; return; }
      tv.state = 'TRANSITIONING';
      // Como uma TV: pergunta o tamanho (HEAD), lê o começo e o fim do arquivo, e só então toca.
      (async () => {
        try {
          const head = await pull('HEAD');
          tv.size = Number(head.headers['content-length']) || 0;
          if (head.status !== 200 || !tv.size || head.headers['accept-ranges'] !== 'bytes') throw new Error('HEAD');
          const a = await pull('GET', 'bytes=0-65535');
          const b = await pull('GET', `bytes=${Math.max(0, tv.size - 4096)}-`);
          if (a.status !== 206 || b.status !== 206) throw new Error('Range');
          tv.since = Date.now(); tv.state = 'PLAYING';
        } catch (e) { tv.error = e.message; tv.state = 'STOPPED'; }
      })();
    },
    async Pause(_b, res) { if (tv.state !== 'PLAYING') return fault(res, 701, 'Transition not available'); tv.pos = now(); tv.state = 'PAUSED_PLAYBACK'; },
    async Stop() { if (tv.uri) { tv.pos = 0; tv.state = 'STOPPED'; } },
    async Seek(body, res) {
      if (tv.state !== 'PLAYING' && tv.state !== 'PAUSED_PLAYBACK') return fault(res, 701, 'Transition not available');
      if (arg(body, 'Unit') !== 'REL_TIME') return fault(res, 710, 'Seek mode not supported');
      const p = arg(body, 'Target').split(':').map(Number);
      const sec = p[0] * 3600 + p[1] * 60 + p[2];
      if (!(sec >= 0) || sec > tv.duration) return fault(res, 711, 'Illegal seek target');
      tv.pos = sec; tv.since = Date.now();
      await pull('GET', `bytes=${Math.floor((sec / tv.duration) * tv.size)}-`); // pula para o trecho novo do arquivo
    },
    async GetTransportInfo() { return `<CurrentTransportState>${tv.state}</CurrentTransportState><CurrentTransportStatus>OK</CurrentTransportStatus><CurrentSpeed>1</CurrentSpeed>`; },
    async GetPositionInfo() { return `<Track>1</Track><TrackDuration>${clock(tv.duration)}</TrackDuration><TrackURI>${esc(tv.uri)}</TrackURI><RelTime>${clock(now())}</RelTime>`; },
    async GetVolume() { return `<CurrentVolume>${tv.volume}</CurrentVolume>`; },
    async SetVolume(body) { tv.volume = Number(arg(body, 'DesiredVolume')); },
  };

  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/desc.xml') {
      res.writeHead(200, { 'Content-Type': 'text/xml' });
      return res.end(`<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device><deviceType>${RENDERER}</deviceType><friendlyName>${esc(tv.name)}</friendlyName><manufacturer>Lectern Test</manufacturer><modelName>${esc(tv.model)}</modelName><UDN>${tv.udn}</UDN><serviceList>
<service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><serviceId>urn:upnp-org:serviceId:AVTransport</serviceId><controlURL>/ctl/av</controlURL></service>
<service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><serviceId>urn:upnp-org:serviceId:RenderingControl</serviceId><controlURL>/ctl/rc</controlURL></service>
</serviceList></device></root>`);
    }
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', async () => {
      const m = /"([^"#]+)#(\w+)"/.exec(req.headers.soapaction || '');
      const svc = req.url === '/ctl/av' ? 'AVTransport' : req.url === '/ctl/rc' ? 'RenderingControl' : '';
      if (req.method !== 'POST' || !m || !svc || !m[1].includes(`:${svc}:`) || !actions[m[2]]) { res.writeHead(404); return res.end(); }
      tv.actions.push(m[2]);
      const out = await actions[m[2]](body, res);
      if (res.writableEnded) return;
      res.writeHead(200, { 'Content-Type': 'text/xml; charset="utf-8"' });
      res.end(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${m[2]}Response xmlns:u="${m[1]}">${out || ''}</u:${m[2]}Response></s:Body></s:Envelope>`);
    });
  });
  await new Promise((r) => server.listen(0, ip, r));
  tv.location = `http://${ip}:${server.address().port}/desc.xml`;

  const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  udp.on('error', (e) => { tv.ssdpError = e.message; });
  udp.on('message', (msg, from) => {
    const text = msg.toString();
    const st = (/^ST:\s*(.+)$/mi.exec(text) || [])[1];
    if (!/^M-SEARCH/.test(text) || !st) return;
    const want = st.trim();
    if (want !== RENDERER && want !== 'ssdp:all' && want !== 'upnp:rootdevice') return; // outros tipos: silêncio
    tv.searches++;
    udp.send(`HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nEXT:\r\nLOCATION: ${tv.location}\r\nSERVER: Linux/4.4 UPnP/1.0 FakeTV/1.0\r\nST: ${RENDERER}\r\nUSN: ${tv.udn}::${RENDERER}\r\n\r\n`, from.port, from.address);
  });
  const multicast = opts.ssdp === 'multicast';
  await new Promise((resolve, reject) => {
    udp.once('error', reject);
    udp.bind(multicast ? 1900 : 0, multicast ? undefined : ip, () => {
      if (multicast) udp.addMembership('239.255.255.250', ip);
      resolve();
    });
  });
  tv.ssdpPort = udp.address().port;
  tv.close = () => { try { udp.close(); } catch {} server.close(); server.closeAllConnections(); };
  return tv;
}

module.exports = { startFakeTv, request };
