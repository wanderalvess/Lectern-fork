const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const { isDriveId } = require('./drive');
const { isLocalId } = require('./local');
const { DLNA_FEATURES } = require('./cast');
const { sameSecret, attemptGuard, hardenServer, remoteIp } = require('./guard');

const OPEN_RANGE_CAP = 16 * 1024 * 1024;

const inTime = (p, ms) => { let to; return Promise.race([p, new Promise((_, rej) => { to = setTimeout(() => rej(new Error('timeout')), ms); })]).finally(() => clearTimeout(to)); };

// Fonte "arquivo no disco" com a mesma interface de Telegram/Drive (getMediaInfo + streamRange).
function localSource({ file, size, mime }) {
  return {
    async getMediaInfo() { return { size, mime }; },
    async *streamRange(_c, _id, start, end) {
      const rs = fs.createReadStream(file, { start, end, highWaterMark: 256 * 1024 });
      try { for await (const chunk of rs) yield chunk; } finally { rs.destroy(); }
    },
  };
}

// Servidor HTTP local (127.0.0.1) que serve os vídeos (Telegram e Google Drive) com suporte a Range,
// permitindo usar <video> normalmente (buscar/seek, retomar) sem baixar o arquivo inteiro.
function createMediaServer(tg, drive, downloads, pc) {
  const token = crypto.randomBytes(16).toString('hex');
  let port = 0;

  // Transmissão para a TV: um segundo servidor, só enquanto se transmite, preso ao IP da rede local,
  // com token próprio e servindo apenas vídeo (o servidor principal continua só em 127.0.0.1).
  let lan = null; // { server, ip, port, token }
  // Na rede: quem erra o endereço secreto várias vezes para de ser atendido (o servidor local só ouve este computador).
  const guard = attemptGuard();

  // lanInfo: null no servidor local; { ip, port, token } no da rede.
  const handle = (lanInfo) => async (req, res) => {
    try {
      // Anti DNS-rebinding: só aceita o Host esperado (local, ou o IP:porta da rede ao transmitir).
      const host = req.headers.host || '';
      if (lanInfo ? host !== `${lanInfo.ip}:${lanInfo.port}` : !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) { res.writeHead(403); return res.end(); }
      const from = lanInfo ? remoteIp(req) : '';
      if (lanInfo && guard.blocked(from)) { res.writeHead(429, { Connection: 'close' }); return res.end(); }
      const u = new URL(req.url, 'http://127.0.0.1');
      const parts = u.pathname.split('/').filter(Boolean);
      if (!sameSecret(parts[0], lanInfo ? lanInfo.token : token)) { if (lanInfo) guard.fail(from); res.writeHead(404); return res.end(); }
      const kind = parts[1];
      if (lanInfo && kind !== 'v') { res.writeHead(404); return res.end(); }
      if (lanInfo) {
        // Na rede: só leitura (a TV pergunta com HEAD e busca com GET).
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
        lanInfo.hits++; // prova de que a TV alcançou este computador (firewall liberado)
      }
      req.lan = !!lanInfo;
      const courseId = decodeURIComponent(parts[2] || '');

      // Aula já baixada: toca o arquivo do disco (com Range), sem precisar do Telegram/Drive nem da internet.
      if (kind === 'v' && downloads) {
        const local = downloads.local(courseId, decodeURIComponent(parts[3] || ''));
        if (local) return await serveVideo(localSource(local), req, res, courseId, 0);
      }
      if (isLocalId(courseId)) { // vídeo de uma pasta deste computador (sem miniatura nem avatar)
        if (pc && kind === 'v') return await serveVideo(pc, req, res, courseId, decodeURIComponent(parts[3] || ''));
        res.writeHead(404); return res.end();
      }
      if (drive && isDriveId(courseId)) {
        const fileId = decodeURIComponent(parts[3] || '');
        if (kind === 'v') return await serveVideo(drive, req, res, courseId, fileId);
        if (kind === 't') {
          const file = await drive.getThumbPath(courseId, fileId);
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
          return fs.createReadStream(file).pipe(res);
        }
        res.writeHead(404); return res.end(); // pasta do Drive não tem avatar
      }
      if (kind === 'v') return await serveVideo(tg, req, res, courseId, Number(parts[3]));
      if (kind === 'p' || kind === 'P') { // foto do Explorar: p = miniatura, P = tamanho grande
        // Sem conexão responde logo (a guardada abre na hora): um pedido pendurado seguraria a fila da janela.
        const buf = await inTime(tg.getPhotoBytes(courseId, Number(parts[3]), kind === 'P'), tg.loggedIn === false ? 300 : kind === 'P' ? 90000 : 20000);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=86400' });
        return res.end(buf);
      }
      if (kind === 't' || kind === 'a' || kind === 'A') {
        // Sem conexão o pedido não pode ficar pendurado: a janela só abre 6 por vez e o vídeo baixado ficaria na fila.
        const file = await inTime(kind === 't' ? tg.getThumbPath(courseId, Number(parts[3])) : tg.getAvatarPath(courseId, kind === 'A'), tg.loggedIn === false ? 300 : 20000);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
        return fs.createReadStream(file).pipe(res);
      }
      res.writeHead(404); res.end();
    } catch (e) {
      if (!res.headersSent) res.writeHead(e && e.status === 403 ? 403 : 404); // 403: dono bloqueou o download
      res.end();
    }
  };
  const server = http.createServer(handle(null));

  // src: Telegram, Drive ou pasta do computador — todos expõem getMediaInfo() e streamRange() (pedaços com cache).
  async function serveVideo(src, req, res, courseId, msgId) {
    const { size, mime } = await src.getMediaInfo(courseId, msgId);
    let start = 0;
    let end = size - 1;
    // Cabeçalhos que as TVs DLNA exigem para aceitar o vídeo e permitir avançar/voltar.
    const dlna = req.lan ? { 'transferMode.dlna.org': 'Streaming', 'contentFeatures.dlna.org': DLNA_FEATURES } : {};
    const range = req.headers.range;
    const m = range && /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      if (m[1] === '' && m[2] !== '') start = Math.max(0, size - Number(m[2]));
      else {
        start = Number(m[1]);
        // A TV espera o arquivo até o fim num pedido aberto; o <video> do app aceita receber em partes.
        end = m[2] !== '' ? Math.min(Number(m[2]), size - 1) : req.lan ? size - 1 : Math.min(size - 1, start + OPEN_RANGE_CAP - 1);
      }
      if (!(start >= 0) || start >= size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        return res.end();
      }
      res.writeHead(206, {
        'Content-Type': mime,
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': end - start + 1,
        ...dlna,
      });
    } else {
      res.writeHead(200, { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Content-Length': size, ...dlna });
    }
    if (req.method === 'HEAD') return res.end();

    let closed = false;
    res.on('close', () => { closed = true; });
    try {
      for await (const chunk of src.streamRange(courseId, msgId, start, end)) {
        if (closed) break;
        if (!res.write(chunk)) {
          await new Promise((r) => {
            const done = () => { res.off('drain', done); res.off('close', done); r(); };
            res.on('drain', done).on('close', done);
          });
        }
      }
    } catch (e) {
      res.destroy();
      return;
    }
    res.end();
  }

  return {
    start() {
      return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
          port = server.address().port;
          resolve(`http://127.0.0.1:${port}/${token}`);
        });
      });
    },
    // Abre o vídeo para a rede local no IP dado (o da placa que enxerga a TV); devolve a base da URL.
    startLan(ip) {
      if (lan && lan.ip === ip) return Promise.resolve(`http://${ip}:${lan.port}/${lan.token}`);
      this.stopLan();
      return new Promise((resolve, reject) => {
        const info = { ip, port: 0, token: crypto.randomBytes(16).toString('hex'), hits: 0 };
        const srv = hardenServer(http.createServer(handle(info)), { maxConnections: 32 });
        srv.once('error', reject);
        srv.listen(0, ip, () => {
          info.port = srv.address().port;
          info.server = srv;
          lan = info;
          resolve(`http://${ip}:${info.port}/${info.token}`);
        });
      });
    },
    stopLan() {
      if (!lan) return;
      try { lan.server.close(); lan.server.closeAllConnections(); } catch {}
      lan = null;
    },
    // Quantos pedidos de vídeo válidos chegaram pela rede desde que a transmissão abriu.
    lanHits() { return lan ? lan.hits : 0; },
    stop() { this.stopLan(); server.close(); },
    server,
  };
}

module.exports = { createMediaServer };
