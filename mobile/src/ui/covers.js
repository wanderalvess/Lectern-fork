// Capa desenhada para canal sem foto: um motivo por tipo (filme, série, curso…) com cores e variação tiradas do título.
// Sem texto, porque o nome já aparece ao lado ou embaixo. O mesmo título gera sempre a mesma capa.
// O desenho fica no meio (y 46 a 104), então também funciona recortado em 16:9 e em quadrado.
const PALETTES = [ // fundo, meio, claro, destaque, escuro
  ['#0E4A5C', '#1C7C8C', '#FFD9A0', '#E2553D', '#0A3340'],
  ['#D9432B', '#B02E1C', '#FFE2C4', '#FFC857', '#4A1210'],
  ['#3A2350', '#5D3A7E', '#F3C77B', '#D98A3D', '#20122E'],
  ['#1F6B4F', '#2F8C68', '#FFF3D1', '#E9A23B', '#0F3B2B'],
  ['#2B3F8F', '#4760BD', '#F3EBDD', '#F0776B', '#151F4D'],
  ['#D98E22', '#B86E12', '#FFF1D6', '#7A2230', '#4B2A08'],
  ['#8E2150', '#B53A6C', '#FFD7C9', '#FFC857', '#430C27'],
  ['#2C4757', '#48697B', '#E9E2D0', '#6FC3B2', '#152631'],
];
export function hashOf(s) { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.codePointAt(0), 16777619); return (h ^ (h >>> 13)) >>> 0; }

const ring = (r, c) => `<circle cx="52" cy="75" r="${r}" fill="${c}"/>`;
const MOTIF = {
  // paisagem: sol e três camadas (mar ou serra)
  movie: ([, mid, light, acc, dark], h) => {
    const x = 34 + (h % 5) * 9, sun = `<circle cx="${x}" cy="70" r="21" fill="${light}"/>`;
    if (h & 64) return `${sun}<path fill="${mid}" d="M0 88L24 58l18 22 22-32 40 46v56H0z"/><path fill="${dark}" d="M0 108l30-22 26 20 24-16 24 18v42H0z"/>`;
    const w = (y, c, o) => `<path fill="${c}"${o} d="M0 ${y}q13-9 26 0t26 0 26 0 26 0V150H0z"/>`;
    return `${sun}${w(80, mid, '')}${w(94, dark, ' opacity=".55"')}${w(108, dark, '')}<path fill="${acc}" d="M${100 - x} 76h22l-4 6H${103 - x}z"/><path fill="${light}" d="M${109 - x} 74V56l11 18z"/>`;
  },
  // prédio à noite: cada janela acesa sai do título
  series: ([, mid, light, acc, dark], h) => {
    let s = `<path fill="${mid}" d="M0 62h30v88H0zM76 48h28v102H76z"/><path fill="${dark}" d="M20 26h64v124H20z"/>`;
    for (let r = 0; r < 7; r++) for (let c = 0; c < 4; c++) s += `<path fill="${(h >>> ((r * 4 + c) % 29)) & 1 ? (r + c) % 3 ? light : acc : mid}" d="M${27 + c * 13.5} ${35 + r * 15}h9v9h-9z"/>`;
    return s;
  },
  // raios de velocidade e disco
  anime: ([, mid, light, acc], h) => {
    let s = '';
    for (let i = 0; i < 12; i++) { const a = (i * 30 + h % 30) * Math.PI / 180, b = a + .26, p = (t) => `${(52 + 130 * Math.cos(t)).toFixed(1)} ${(75 + 130 * Math.sin(t)).toFixed(1)}`; s += `<path fill="${mid}" d="M52 75L${p(a)}L${p(b)}z"/>`; }
    return `${s}${ring(27, light)}<path fill="${acc}" d="M52 53l6.5 14.5 15.5 1.6-11.6 10.5 3.3 15.400L52 87l-13.7 8 3.3-15.400L30 69.100l15.5-1.600z"/>`;
  },
  // ladrilhos de quartos de círculo, girados conforme o título
  course: ([bg, mid, light, acc, dark], h) => {
    let s = '';
    for (let i = 0; i < 15; i++) {
      const x = (i % 3) * 36 - 2, y = Math.floor(i / 3) * 36 - 15, v = (h >>> (i * 2)) & 3, f = [light, acc, mid, dark][(h >>> (i + 5)) & 3];
      s += `<g transform="translate(${x} ${y}) rotate(${v * 90} 18 18)"><path fill="${i % 2 ? mid : dark}" opacity=".5" d="M0 0h36v36H0z" shape-rendering="crispEdges"/><path fill="${f}" d="M-.4-.4H36A36 36 0 0 1-.4 36z"/></g>`;
    }
    return `<path fill="${dark}" d="M0 0h104v150H0z"/>${s}`;
  },
  video: ([, mid, light, acc, dark], h) => `<g transform="rotate(${-20 + (h % 5) * 10} 52 75)"><path fill="${mid}" d="M-60 40h224v18H-60zM-60 92h224v18H-60z"/><path fill="${dark}" d="M-60 66h224v18H-60z"/></g>${ring(30, light)}<path fill="${acc}" d="M43 58l28 17-28 17z"/>`,
  sports: ([, mid, light, acc], h) => `<path fill="${mid}" d="M0 0h104v75H0z" opacity=".6"/><g fill="none" stroke="${light}" stroke-width="2.5"><path d="M0 75h104M22 150v-24h60v24M22 0v24h60V0"/><circle cx="52" cy="75" r="26"/></g><circle cx="${36 + (h % 4) * 11}" cy="${64 + (h % 3) * 11}" r="8" fill="${acc}"/>`,
  // retícula e explosão
  comic: ([, mid, light, acc, dark], h) => {
    let p = '';
    for (let i = 0; i < 22; i++) { const a = i * Math.PI / 11 + (h % 7) / 10, r = i % 2 ? 25 : 41 + ((h >>> i) & 3) * 3; p += `${i ? 'L' : 'M'}${(52 + r * Math.cos(a)).toFixed(1)} ${(75 + r * Math.sin(a)).toFixed(1)}`; }
    return `<defs><pattern id="d" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="2.2" fill="${mid}"/></pattern></defs><path fill="url(#d)" d="M0 0h104v150H0z"/><path fill="${light}" stroke="${dark}" stroke-width="2.5" stroke-linejoin="round" d="${p}z"/><circle cx="52" cy="75" r="13" fill="${acc}" stroke="${dark}" stroke-width="2.5"/>`;
  },
  // capa de livro antigo: moldura e lua
  book: ([, mid, light, acc], h) => `<path fill="${mid}" d="M0 0h11v150H0z"/><path fill="none" stroke="${light}" stroke-width="1.6" d="M20 12h74v126H20zM24 16h66v118H24z"/><circle cx="57" cy="75" r="19" fill="${light}"/><circle cx="${h & 1 ? 65 : 49}" cy="71" r="16" fill="${acc}"/>`,
  // primeira página
  news: ([, mid, light, acc, dark], h) => `<path fill="${light}" d="M18 26h68v98H18z"/><path fill="${dark}" d="M25 34h54v9H25z"/><path fill="${acc}" d="M${h & 1 ? 25 : 53} 50h26v28H${h & 1 ? 25 : 53}z"/><path stroke="${mid}" stroke-width="3" d="M${h & 1 ? 56 : 25} 53h23M${h & 1 ? 56 : 25} 61h23M${h & 1 ? 56 : 25} 69h23M${h & 1 ? 56 : 25} 77h23M25 88h54M25 97h54M25 106h54M25 115h32"/>`,
  audio: ([, mid, light, acc], h) => { let s = ''; for (let i = 0; i < 9; i++) { const l = 14 + ((h >>> (i * 3)) & 7) * 6; s += `<path stroke="${i === 4 ? acc : i % 2 ? light : mid}" stroke-width="6" stroke-linecap="round" d="M${12 + i * 10} ${75 - l / 2}v${l}"/>`; } return s; },
};
MOTIF.photos = MOTIF.movie;

const cache = new Map();
// Valor de `background` para um style="…" (aspas simples por fora; o SVG vai codificado).
export function coverArt(title, kind) {
  const key = kind + '|' + title;
  let out = cache.get(key);
  if (!out) {
    const h = hashOf(title), p = PALETTES[h % PALETTES.length];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 104 150" preserveAspectRatio="xMidYMid slice"><path fill="${p[0]}" d="M0 0h104v150H0z"/>${(MOTIF[kind] || MOTIF.course)(p, h >>> 3)}</svg>`;
    out = `${p[0]} url('data:image/svg+xml,${encodeURIComponent(svg).replace(/[()']/g, (c) => '%' + c.charCodeAt(0).toString(16))}') center / cover no-repeat`;
    cache.set(key, out);
  }
  return out;
}
// Fundo dos destaques: um degradê com as mesmas cores da capa.
export function coverTint(title) { const p = PALETTES[hashOf(title) % PALETTES.length]; return `linear-gradient(120deg, ${p[4]}, ${p[0]})`; }
