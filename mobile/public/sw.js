const TOTAL_SYNTH_SIZE = 10 * 1024 * 1024; // 10 MB virtual stream for Range test

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // O prefixo muda conforme onde o app está hospedado ("/" no Android, "/app/" na versão web): olha só a parte "/sw-video/...".
  const at = url.pathname.indexOf('/sw-video/');
  if (at < 0) return;
  const path = url.pathname.slice(at);
  if (path === '/sw-video/range-test.bin') {
    event.respondWith(handleRangeTest(event.request));
    return;
  }
  const tgMatch = /^\/sw-video\/(?:v|tg)\/([^/]+)\/([A-Za-z0-9]+)$/.exec(path); // vídeo do computador tem id com letras
  if (tgMatch) {
    event.respondWith(handleTelegramVideo(event.request, decodeURIComponent(tgMatch[1]), decodeURIComponent(tgMatch[1]).startsWith('pc:') ? tgMatch[2] : parseInt(tgMatch[2], 10)));
    return;
  }
  const avatarMatch = /^\/sw-video\/([Aa])\/([^/]+)$/.exec(path);
  if (avatarMatch) {
    event.respondWith(handleAvatar(avatarMatch[1] === 'A', decodeURIComponent(avatarMatch[2])));
  }
});

async function handleAvatar(big, courseId) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const client = clients[0];
  if (!client) return new Response('', { status: 404 });

  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (e) => {
      const { ok, body } = e.data;
      if (!ok || !body) return resolve(new Response('', { status: 404 }));
      resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=3600' } }));
    };
    client.postMessage({ type: 'tg-avatar-request', courseId, big }, [channel.port2]);
  });
}

async function handleTelegramVideo(request, courseId, lessonId) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const client = clients[0];
  if (!client) {
    return new Response('No active client', { status: 503 });
  }

  // A resposta é um stream contínuo: a página manda os pedaços conforme baixa do Telegram
  // (com contrapressão: cada `pull` do stream pede mais um pedaço). Assim o <video> recebe
  // uma resposta só a partir do offset pedido, sem pedir de 2 em 2 MB e abortar.
  const rangeHeader = request.headers.get('Range') || 'bytes=0-';
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const port = channel.port1;
    let controller = null;
    let wake = null;
    let finished = false;

    const stream = new ReadableStream(
      {
        start(c) { controller = c; },
        pull() {
          if (finished) return undefined;
          port.postMessage({ type: 'pull' });
          return new Promise((r) => { wake = r; });
        },
        cancel() {
          finished = true;
          try { port.postMessage({ type: 'cancel' }); } catch {}
          port.close();
        },
      },
      new CountQueuingStrategy({ highWaterMark: 16})
    );

    port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'head') {
        if (!m.ok) {
          finished = true;
          resolve(new Response(m.error || 'Stream error', { status: m.status || 500 }));
          port.close();
          return;
        }
        resolve(new Response(stream, { status: m.status, headers: m.headers }));
      } else if (m.type === 'chunk') {
        if (!finished) controller.enqueue(new Uint8Array(m.body));
        if (wake) { wake(); wake = null; }
      } else if (m.type === 'end') {
        finished = true;
        try { controller.close(); } catch {}
        if (wake) { wake(); wake = null; }
        port.close();
      } else if (m.type === 'error') {
        finished = true;
        try { controller.error(new Error(m.error || 'Stream error')); } catch {}
        if (wake) { wake(); wake = null; }
        port.close();
      }
    };

    client.postMessage(
      { type: 'tg-range-request', courseId, lessonId, range: rangeHeader },
      [channel.port2]
    );
  });
}

function handleRangeTest(request) {
  const rangeHeader = request.headers.get('Range');
  let start = 0;
  let end = TOTAL_SYNTH_SIZE - 1;

  if (rangeHeader) {
    const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
    if (match) {
      start = parseInt(match[1], 10);
      if (match[2]) {
        end = Math.min(parseInt(match[2], 10), TOTAL_SYNTH_SIZE - 1);
      } else {
        end = Math.min(start + 262144 - 1, TOTAL_SYNTH_SIZE - 1);
      }
    }
  } else {
    end = Math.min(262144 - 1, TOTAL_SYNTH_SIZE - 1);
  }

  const length = end - start + 1;
  const body = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    body[i] = (start + i) & 0xff;
  }

  return new Response(body, {
    status: rangeHeader ? 206 : 200,
    statusText: rangeHeader ? 'Partial Content' : 'OK',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(length),
      'Content-Range': `bytes ${start}-${end}/${TOTAL_SYNTH_SIZE}`,
    },
  });
}
