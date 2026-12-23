const crypto = require('crypto');

// Portas abertas para a rede local (vídeo para a TV, vídeos do computador no celular): proteções em comum.

// Compara dois segredos sem deixar o tempo da resposta contar quantos caracteres estavam certos.
function sameSecret(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Freio de tentativas: o endereço que erra `max` vezes em `windowMs` fica sem resposta por `blockMs`.
// Quem tem a chave certa nunca erra; quem está adivinhando para de ser atendido.
function attemptGuard({ max = 20, windowMs = 60000, blockMs = 5 * 60000, cap = 2000, now = Date.now } = {}) {
  const seen = new Map(); // endereço -> { n, from, until }
  return {
    blocked(ip) {
      const e = seen.get(ip);
      if (!e) return false;
      if (e.until > now()) return true;
      if (now() - e.from > windowMs) seen.delete(ip); // janela vencida: esquece
      return false;
    },
    fail(ip) {
      const t = now();
      let e = seen.get(ip);
      if (!e || t - e.from > windowMs) e = { n: 0, from: t, until: 0 };
      if (++e.n >= max) e.until = t + blockMs;
      seen.delete(ip); seen.set(ip, e);
      if (seen.size > cap) seen.delete(seen.keys().next().value); // muitos endereços: sai o mais antigo
    },
    size() { return seen.size; },
  };
}

// Limites de um servidor exposto à rede: conexão parada ou lenta demais não segura a porta.
function hardenServer(srv, { maxConnections = 64 } = {}) {
  srv.headersTimeout = 10000;   // cabeçalhos em até 10 s
  srv.requestTimeout = 30000;   // pedido inteiro (são só GET/HEAD) em até 30 s
  srv.keepAliveTimeout = 5000;
  srv.maxHeadersCount = 50;
  srv.maxConnections = maxConnections;
  return srv;
}

const remoteIp = (req) => String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');

module.exports = { sameSecret, attemptGuard, hardenServer, remoteIp };
