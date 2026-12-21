// Build só da página de teste da interface (dados de exemplo): npm run dev:ui
import base from './vite.config.js';
import { mergeConfig } from 'vite';
import path from 'path';
import fs from 'fs';
import { spawnSync } from 'child_process';

// Vídeo de exemplo para a página de teste: qualquer /sw-video/v/<canal>/<aula> devolve dev/sample.mp4, com Range
// (o player comum e o de Media Source do modo TV pedem pedaços). O arquivo não vai para o repositório: é gerado
// com ffmpeg na primeira vez (5 min, ~5 MB). Sem ffmpeg, o player mostra o erro de sempre.
function sampleVideo() {
  const file = path.resolve(__dirname, 'dev/sample.mp4');
  const handler = (req, res, next) => {
    if (!req.url.startsWith('/sw-video/v/')) return next();
    if (!fs.existsSync(file)) {
      spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=426x240:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100',
        '-t', '300', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '48', '-b:v', '110k', '-af', 'volume=0.05', '-c:a', 'aac', '-b:a', '32k', '-ac', '2', '-y', file], { stdio: 'ignore' });
    }
    if (!fs.existsSync(file)) { res.statusCode = 404; res.end(); return; }
    const size = fs.statSync(file).size;
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    let start = 0, end = size - 1;
    if (m && m[1] === '') start = Math.max(0, size - Number(m[2]));
    else if (m) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return; }
    res.writeHead(m ? 206 : 200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...(m ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
    fs.createReadStream(file, { start, end }).pipe(res);
  };
  return { name: 'lectern-sample-video', configureServer(s) { s.middlewares.use(handler); }, configurePreviewServer(s) { s.middlewares.use(handler); } };
}

// vite.config.js pode exportar um objeto ou uma função ({ mode }) => objeto.
export default (env) => mergeConfig(typeof base === 'function' ? base(env) : base, {
  plugins: [sampleVideo()],
  build: { outDir: 'dist-dev', emptyOutDir: true, minify: false, rollupOptions: { input: 'dev/index.html' } },
});
