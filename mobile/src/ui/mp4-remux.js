// MP4 comum → MP4 fragmentado (fMP4), no navegador, para tocar por Media Source (MSE) na TV.
// Não decodifica nada: lê as tabelas do `moov` (onde está cada quadro no arquivo) e remonta os mesmos bytes em
// pedaços `moof`+`mdat`. Sem DOM e sem rede: quem busca os bytes é `tv-mse.js`. Testado em test/run.js.

const str4 = (u8, o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
const view = (u8) => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
const u64 = (v, o) => v.getUint32(o) * 4294967296 + v.getUint32(o + 4);

export class Mp4Error extends Error {
  constructor(kind, detail) { super(kind + (detail ? ': ' + detail : '')); this.kind = kind; this.detail = detail || ''; } // kind: 'container' | 'codec'
}

// ---------------- leitura de caixas ----------------
// Cabeçalho de uma caixa em `off`. Precisa de 8 bytes (16 quando o tamanho é de 64 bits). `size` 0 = vai até o fim.
export function readBoxHeader(u8, off = 0) {
  if (u8.length - off < 8) return null;
  const v = view(u8);
  let size = v.getUint32(off), head = 8;
  if (size === 1) { if (u8.length - off < 16) return null; size = u64(v, off + 8); head = 16; }
  return { type: str4(u8, off + 4), size, head };
}
export function listBoxes(u8, start = 0, end = u8.length) {
  const out = [];
  for (let o = start; o + 8 <= end;) {
    const h = readBoxHeader(u8.subarray(0, end), o);
    if (!h) break;
    const size = h.size || end - o;
    if (size < h.head || o + size > end) break;
    out.push({ type: h.type, start: o, data: o + h.head, end: o + size });
    o += size;
  }
  return out;
}
// O que é o arquivo, pelos primeiros bytes (para a mensagem de formato não suportado).
export function sniffContainer(u8) {
  if (u8.length >= 4 && u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3) return 'mkv';
  if (u8.length >= 4 && str4(u8, 0) === 'RIFF') return 'avi';
  if (u8.length >= 3 && u8[0] === 0x47 && (u8.length < 189 || u8[188] === 0x47)) return 'ts';
  if (u8.length >= 8 && ['ftyp', 'moov', 'free', 'skip', 'wide', 'mdat', 'styp'].includes(str4(u8, 4))) return 'mp4';
  return 'desconhecido';
}

// ---------------- codecs ----------------
const hex2 = (n) => n.toString(16).padStart(2, '0');
function aacObjectType(u8, start, end) { // dentro do `esds`: descritores com tamanho variável
  let o = start + 4;
  const len = () => { let n = 0; for (let i = 0; i < 4; i++) { const b = u8[o++]; n = (n << 7) | (b & 0x7f); if (!(b & 0x80)) break; } return n; };
  if (u8[o++] !== 0x03) return null;
  len();
  const flags = u8[o + 2];
  o += 3;
  if (flags & 0x80) o += 2;
  if (flags & 0x40) o += 1 + u8[o];
  if (flags & 0x20) o += 2;
  if (u8[o++] !== 0x04) return null;
  len();
  const oti = u8[o];
  o += 13;
  if (oti !== 0x40) return { oti, aot: 0 };
  if (o >= end || u8[o++] !== 0x05) return { oti, aot: 2 };
  len();
  let aot = u8[o] >> 3;
  if (aot === 31) aot = 32 + (((u8[o] & 7) << 3) | (u8[o + 1] >> 5));
  return { oti, aot };
}
function hevcCodec(fourcc, u8, o) { // hvcC → "hvc1.1.6.L93.B0"
  const space = ['', 'A', 'B', 'C'][u8[o + 1] >> 6], tier = (u8[o + 1] >> 5) & 1, profile = u8[o + 1] & 31;
  let compat = view(u8).getUint32(o + 2), rev = 0;
  for (let i = 0; i < 32; i++) { rev = (rev << 1) | (compat & 1); compat >>>= 1; }
  const cons = [...u8.subarray(o + 6, o + 12)];
  while (cons.length && cons[cons.length - 1] === 0) cons.pop();
  return `${fourcc}.${space}${profile}.${(rev >>> 0).toString(16)}.${tier ? 'H' : 'L'}${u8[o + 12]}${cons.map((b) => '.' + b.toString(16)).join('')}`;
}
// Texto do codec para o MSE a partir da entrada do `stsd` (ex.: "avc1.64001f", "mp4a.40.2").
function codecOf(u8, entry, isVideo) {
  const fourcc = str4(u8, entry.start + 4);
  let kidsAt = entry.data + (isVideo ? 78 : 28);
  if (!isVideo) { const ver = view(u8).getUint16(entry.data + 8); kidsAt += ver === 1 ? 16 : ver === 2 ? 36 : 0; }
  const kids = listBoxes(u8, kidsAt, entry.end);
  const kid = (t) => kids.find((b) => b.type === t);
  if (fourcc === 'avc1' || fourcc === 'avc3') { const c = kid('avcC'); return c ? `${fourcc}.${hex2(u8[c.data + 1])}${hex2(u8[c.data + 2])}${hex2(u8[c.data + 3])}` : fourcc; }
  if (fourcc === 'hvc1' || fourcc === 'hev1') { const c = kid('hvcC'); return c ? hevcCodec(fourcc, u8, c.data) : fourcc; }
  if (fourcc === 'mp4a') {
    const e = kid('esds');
    const a = e && aacObjectType(u8, e.data, e.end);
    return a ? (a.oti === 0x40 ? `mp4a.40.${a.aot || 2}` : `mp4a.${a.oti.toString(16)}`) : 'mp4a.40.2';
  }
  return { 'Opus': 'opus', 'fLaC': 'flac', 'ac-3': 'ac-3', 'ec-3': 'ec-3', 'vp09': 'vp09.00.10.08', 'av01': 'av01.0.04M.08' }[fourcc] || fourcc.trim();
}

// ---------------- moov → faixas com a tabela de quadros ----------------
function sampleTable(u8, stbl) {
  const v = view(u8);
  const b = Object.fromEntries(listBoxes(u8, stbl.data, stbl.end).map((x) => [x.type, x]));
  if (!b.stsz || !b.stts || !b.stsc || !(b.stco || b.co64)) throw new Mp4Error('container', 'tabelas');
  const fixed = v.getUint32(b.stsz.data + 4), n = v.getUint32(b.stsz.data + 8);
  const size = new Uint32Array(n);
  for (let i = 0; i < n; i++) size[i] = fixed || v.getUint32(b.stsz.data + 12 + i * 4);
  // onde começa cada quadro: os quadros ficam em blocos (chunks); `stsc` diz quantos por bloco
  const co = b.stco || b.co64, wide = !b.stco, nChunks = v.getUint32(co.data + 4);
  const runs = [];
  for (let i = 0, c = v.getUint32(b.stsc.data + 4); i < c; i++) runs.push([v.getUint32(b.stsc.data + 8 + i * 12), v.getUint32(b.stsc.data + 12 + i * 12)]);
  const offset = new Float64Array(n);
  for (let c = 0, s = 0, r = 0; c < nChunks && s < n; c++) {
    while (r + 1 < runs.length && runs[r + 1][0] <= c + 1) r++;
    let o = wide ? u64(v, co.data + 8 + c * 8) : v.getUint32(co.data + 8 + c * 4);
    for (let k = 0; k < (runs[r] ? runs[r][1] : 0) && s < n; k++) { offset[s] = o; o += size[s]; s++; }
  }
  const dts = new Float64Array(n), dur = new Uint32Array(n);
  for (let i = 0, s = 0, t = 0, c = v.getUint32(b.stts.data + 4); i < c; i++) {
    const count = v.getUint32(b.stts.data + 8 + i * 8), delta = v.getUint32(b.stts.data + 12 + i * 8);
    for (let k = 0; k < count && s < n; k++) { dts[s] = t; dur[s] = delta; t += delta; s++; }
  }
  const cts = new Int32Array(n);
  if (b.ctts) for (let i = 0, s = 0, c = v.getUint32(b.ctts.data + 4); i < c; i++) {
    const count = v.getUint32(b.ctts.data + 8 + i * 8), off = v.getInt32(b.ctts.data + 12 + i * 8);
    for (let k = 0; k < count && s < n; k++) cts[s++] = off;
  }
  let sync = null; // null = todo quadro é ponto de entrada (áudio, ou vídeo só com quadros-chave)
  if (b.stss) { sync = new Uint8Array(n); for (let i = 0, c = v.getUint32(b.stss.data + 4); i < c; i++) { const k = v.getUint32(b.stss.data + 8 + i * 4) - 1; if (k < n) sync[k] = 1; } }
  return { stsd: b.stsd, count: n, size, offset, dts, dur, cts, hasCts: !!b.ctts, sync };
}

function parseTrak(u8, trak) {
  const v = view(u8);
  const kids = (p) => Object.fromEntries(listBoxes(u8, p.data, p.end).map((x) => [x.type, x]));
  const t = kids(trak);
  if (!t.tkhd || !t.mdia) return null;
  const m = kids(t.mdia);
  if (!m.mdhd || !m.hdlr || !m.minf) return null;
  const handler = str4(u8, m.hdlr.data + 8);
  if (handler !== 'vide' && handler !== 'soun') return null; // legendas, capítulos etc. ficam de fora
  const mi = kids(m.minf);
  if (!mi.stbl) return null;
  const st = sampleTable(u8, mi.stbl);
  if (!st.stsd || v.getUint32(st.stsd.data + 4) !== 1) throw new Mp4Error('container', 'stsd');
  const entry = listBoxes(u8, st.stsd.data + 8, st.stsd.end)[0];
  if (!entry) throw new Mp4Error('container', 'stsd');
  const mver = u8[m.mdhd.data], timescale = v.getUint32(m.mdhd.data + (mver ? 20 : 12));
  const ticks = mver ? u64(v, m.mdhd.data + 24) : v.getUint32(m.mdhd.data + 16);
  // Lista de edição: o caso comum é uma só, que diz em que instante da faixa o vídeo começa. Sem ela, começa no 1º quadro.
  let shift = st.count ? st.cts[0] : 0;
  const elst = t.edts && kids(t.edts).elst;
  if (elst) {
    const ver = u8[elst.data], step = ver ? 20 : 12;
    for (let i = 0, c = v.getUint32(elst.data + 4); i < c; i++) {
      const o = elst.data + 8 + i * step;
      const mt = ver ? (v.getInt32(o + 8) < 0 ? -1 : u64(v, o + 8)) : v.getInt32(o + 4);
      if (mt >= 0) { shift = mt; break; }
    }
  }
  const raw = (x) => (x ? u8.slice(x.start, x.end) : null);
  const tver = u8[t.tkhd.data];
  return {
    id: v.getUint32(t.tkhd.data + (tver ? 20 : 12)), type: handler === 'vide' ? 'video' : 'audio', timescale, duration: timescale ? ticks / timescale : 0,
    fourcc: str4(u8, entry.start + 4), codec: codecOf(u8, entry, handler === 'vide'), shift,
    raw: { tkhd: raw(t.tkhd), mdhd: raw(m.mdhd), hdlr: raw(m.hdlr), xmhd: raw(mi.vmhd || mi.smhd), dinf: raw(mi.dinf), stsd: raw(st.stsd) },
    count: st.count, size: st.size, offset: st.offset, dts: st.dts, dur: st.dur, cts: st.cts, hasCts: st.hasCts, sync: st.sync,
  };
}

// `u8`: a caixa `moov` inteira. Devolve a 1ª faixa de vídeo e a 1ª de áudio, prontas para fragmentar.
export function parseMoov(u8) {
  const moov = listBoxes(u8)[0];
  if (!moov || moov.type !== 'moov') throw new Mp4Error('container', 'moov');
  const kids = listBoxes(u8, moov.data, moov.end);
  const mvhd = kids.find((b) => b.type === 'mvhd');
  if (!mvhd) throw new Mp4Error('container', 'mvhd');
  const v = view(u8), ver = u8[mvhd.data];
  const timescale = v.getUint32(mvhd.data + (ver ? 20 : 12));
  const ticks = ver ? u64(v, mvhd.data + 24) : v.getUint32(mvhd.data + 16);
  const tracks = kids.filter((b) => b.type === 'trak').map((b) => parseTrak(u8, b)).filter(Boolean);
  const video = tracks.find((t) => t.type === 'video' && t.count) || null;
  const audio = tracks.find((t) => t.type === 'audio' && t.count) || null;
  if (!video && !audio) throw new Mp4Error('container', kids.some((b) => b.type === 'mvex') ? 'já fragmentado' : 'sem faixas');
  const duration = Math.max(timescale ? ticks / timescale : 0, video ? video.duration : 0, audio ? audio.duration : 0);
  return { timescale, duration, mvhd: u8.slice(mvhd.start, mvhd.end), video, audio };
}

export function mimeOf(info) {
  return `${info.video ? 'video' : 'audio'}/mp4; codecs="${[info.video, info.audio].filter(Boolean).map((t) => t.codec).join(', ')}"`;
}

// ---------------- escrita de caixas ----------------
export function box(type, ...parts) {
  const size = 8 + parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(size);
  view(out).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let o = 8;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export function u32s(...nums) {
  const out = new Uint8Array(nums.length * 4), v = view(out);
  nums.forEach((n, i) => v.setUint32(i * 4, n >>> 0));
  return out;
}
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

// Segmento inicial: o mesmo cabeçalho das faixas, com as tabelas vazias e o aviso (`mvex`) de que os quadros vêm depois.
export function buildInit(info) {
  const tracks = [info.video, info.audio].filter(Boolean);
  const trak = (t) => box('trak', t.raw.tkhd, box('mdia', t.raw.mdhd, t.raw.hdlr, box('minf',
    ...[t.raw.xmhd, t.raw.dinf].filter(Boolean),
    box('stbl', t.raw.stsd, box('stts', u32s(0, 0)), box('stsc', u32s(0, 0)), box('stsz', u32s(0, 0, 0)), box('stco', u32s(0, 0))))));
  const ftyp = box('ftyp', ascii('isom'), u32s(0x200), ascii('isomiso5iso6mp41'));
  return concat([ftyp, box('moov', info.mvhd, ...tracks.map(trak), box('mvex', ...tracks.map((t) => box('trex', u32s(0, t.id, 1, 0, 0, 0)))))]);
}
function concat(list) {
  const out = new Uint8Array(list.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of list) { out.set(p, o); o += p.length; }
  return out;
}

// ---------------- plano dos pedaços ----------------
// Cada pedaço começa num quadro-chave do vídeo e junta grupos de quadros até dar ~`target` segundos; o áudio do
// mesmo trecho vai junto. `spans` são os trechos do arquivo a buscar (um só quando áudio e vídeo estão intercalados).
export function planFragments(info, target = 3, slack = 262144) {
  const main = info.video || info.audio, other = info.video ? info.audio : null;
  const n = main.count, isSync = (i) => !main.sync || main.sync[i] === 1;
  const frags = [];
  let i0 = 0;
  while (i0 < n && !isSync(i0)) i0++; // quadros antes do 1º quadro-chave não tocam sozinhos
  let j0 = 0;
  while (i0 < n) {
    let i1 = i0 + 1;
    while (i1 < n && !(isSync(i1) && (main.dts[i1] - main.dts[i0]) / main.timescale >= target)) i1++;
    const tEnd = i1 < n ? main.dts[i1] / main.timescale : Infinity;
    let j1 = j0;
    if (other) while (j1 < other.count && other.dts[j1] / other.timescale < tEnd) j1++;
    const start = Math.max(0, (main.dts[i0] + main.cts[i0] - main.shift) / main.timescale);
    const f = { start, end: 0, main: [i0, i1], other: [j0, j1], spans: [], bytes: 0 };
    const span = (t, a, b) => { let lo = Infinity, hi = 0, sum = 0; for (let i = a; i < b; i++) { lo = Math.min(lo, t.offset[i]); hi = Math.max(hi, t.offset[i] + t.size[i]); sum += t.size[i]; } return { lo, hi, sum }; };
    const m = span(main, i0, i1), o = other && j1 > j0 ? span(other, j0, j1) : null;
    f.bytes = m.sum + (o ? o.sum : 0);
    if (!o) f.spans = [[m.lo, m.hi]];
    else if (Math.max(m.hi, o.hi) - Math.min(m.lo, o.lo) <= f.bytes * 1.5 + slack) f.spans = [[Math.min(m.lo, o.lo), Math.max(m.hi, o.hi)]];
    else f.spans = [[m.lo, m.hi], [o.lo, o.hi]]; // arquivo mal intercalado: busca o vídeo e o áudio separados
    frags.push(f);
    i0 = i1; j0 = j1;
  }
  frags.forEach((f, i) => { f.end = i + 1 < frags.length ? frags[i + 1].start : Math.max(info.duration, f.start); });
  return frags;
}
// Pedaço que contém o instante `time` (o último que começa antes dele): é de onde o vídeo retoma depois de um salto.
export function fragmentAt(frags, time) {
  let lo = 0, hi = frags.length - 1, ans = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (frags[mid].start <= time + 0.001) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

// Monta `moof`+`mdat` de um pedaço. `chunks`: [{ start, data }] com os bytes dos `spans` do pedaço.
export function buildFragment(info, frag, seq, chunks) {
  const pick = (off, size) => {
    for (const c of chunks) if (off >= c.start && off + size <= c.start + c.data.length) return c.data.subarray(off - c.start, off - c.start + size);
    throw new Mp4Error('container', 'faltam bytes');
  };
  const main = info.video || info.audio, other = info.video ? info.audio : null;
  const parts = [[main, frag.main]].concat(other && frag.other[1] > frag.other[0] ? [[other, frag.other]] : []);
  const trafSize = (t, n) => 8 + 16 + 20 + (20 + n * (t.hasCts ? 16 : 12));
  const moofSize = 8 + 16 + parts.reduce((s, [t, [a, b]]) => s + trafSize(t, b - a), 0);
  const out = new Uint8Array(moofSize + 8 + frag.bytes), v = view(out);
  let o = 0;
  const head = (size, type) => { v.setUint32(o, size); for (let i = 0; i < 4; i++) out[o + 4 + i] = type.charCodeAt(i); o += 8; };
  const put = (n) => { v.setUint32(o, n >>> 0); o += 4; };
  head(moofSize, 'moof');
  head(16, 'mfhd'); put(0); put(seq);
  let dataAt = moofSize + 8;
  for (const [t, [a, b]] of parts) {
    const n = b - a;
    head(trafSize(t, n), 'traf');
    head(16, 'tfhd'); put(0x020000); put(t.id); // posições contadas a partir do início do `moof`
    head(20, 'tfdt'); put(0x01000000);
    const base = Math.max(0, t.dts[a] - (t.hasCts ? 0 : t.shift)); // vídeo: o ajuste vai no deslocamento de cada quadro
    put(Math.floor(base / 4294967296)); put(base % 4294967296);
    head(20 + n * (t.hasCts ? 16 : 12), 'trun');
    put(0x01000000 | 0x1 | 0x100 | 0x200 | 0x400 | (t.hasCts ? 0x800 : 0)); put(n); put(dataAt);
    for (let i = a; i < b; i++) {
      put(t.dur[i]); put(t.size[i]);
      put(!t.sync || t.sync[i] ? 0x02000000 : 0x01010000); // quadro-chave ou dependente
      if (t.hasCts) { v.setInt32(o, t.cts[i] - t.shift); o += 4; }
      dataAt += t.size[i];
    }
  }
  head(8 + frag.bytes, 'mdat');
  for (const [t, [a, b]] of parts) for (let i = a; i < b; i++) { out.set(pick(t.offset[i], t.size[i]), o); o += t.size[i]; }
  return out;
}

// ---------------- política de buffer ----------------
// `ranges`: trechos já no buffer, em segundos. Mantém ~`ahead` s à frente (para de baixar quando enche) e joga fora
// o que ficou mais de `behind` s para trás (a TV tem pouca memória). `slack` evita remover a toda hora.
export function bufferPlan({ now, ranges, ahead = 40, behind = 12, slack = 6 }) {
  let end = now;
  for (const [s, e] of ranges) if (s <= end + 0.3 && e > end) end = e;
  const first = ranges.length ? ranges[0][0] : now;
  return {
    ahead: end - now,
    want: end - now < ahead,
    remove: first < now - behind - slack ? [0, now - behind] : null,
  };
}
