// Boas-vindas: arquivos soltos de um canal, em cima, viram capas na estante, embaixo.
// Tudo é desenhado aqui (SVG e texto); os títulos são inventados. É só ilustração: fica fora do leitor de tela.
import { icons } from './icons.js';

const TITLES = {
  pt: { film: 'Maré alta', series: 'Linha 9', comic: 'Vésper', course: 'Violão do zero', lesson: 'Aula 3: acordes', books: ['O farol de sal', 'Inverno', 'Mapa das ilhas', 'Noite clara'], files: ['mare.alta.2024.1080p.mkv', 'linha9_S01E04_dub.mp4', 'aula 03 - acordes (1).mp4'], ep: 'T1 E4' },
  en: { film: 'High tide', series: 'Line 9', comic: 'Vesper', course: 'Guitar from zero', lesson: 'Lesson 3: chords', books: ['The salt lighthouse', 'Winter', 'Map of islands', 'Clear night'], files: ['high.tide.2024.1080p.mkv', 'line9_S01E04_dub.mp4', 'lesson 03 - chords (1).mp4'], ep: 'S1 E4' },
  es: { film: 'Marea alta', series: 'Línea 9', comic: 'Vésper', course: 'Guitarra desde cero', lesson: 'Clase 3: acordes', books: ['El faro de sal', 'Invierno', 'Mapa de las islas', 'Noche clara'], files: ['marea.alta.2024.1080p.mkv', 'linea9_S01E04_dob.mp4', 'clase 03 - acordes (1).mp4'], ep: 'T1 E4' },
};
const SIZES = ['2,1 GB', '640 MB', '388 MB'];

const svg = (w, h, body) => `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${body}</svg>`;
const wave = (y, fill) => `<path fill="${fill}" d="M0 ${y}q13-9 26 0t26 0 26 0 26 0V150H0z"/>`;
const ART = {
  film: svg(104, 150, `<path fill="#0E4A5C" d="M0 0h104v150H0z"/><circle cx="68" cy="80" r="27" fill="#FFD9A0"/>${wave(90, '#1C7C8C')}${wave(105, '#12606F')}${wave(120, '#0A3F4D')}<g transform="translate(-6 10)"><path fill="#F6F1E4" d="M30 84l15-28v28zM47 84V62l10 22z"/><path fill="#E2553D" d="M25 87h36l-6 8H32z"/></g>`),
  series: svg(104, 150, `<path fill="#E8482F" d="M0 0h104v150H0z"/><path fill="#B92E1E" d="M0 150L46 62h12l46 88z"/><path stroke="#FFE2C4" stroke-width="2.4" d="M20 150L49 62M84 150L55 62"/><path stroke="#FFE2C4" stroke-width="2" d="M45 74h14M41 87h22M36 103h32M29 124h46"/><defs><linearGradient id="wl-fade" x2="0" y2="1"><stop offset=".45" stop-color="#8E1F14" stop-opacity="0"/><stop offset=".72" stop-color="#8E1F14"/></linearGradient></defs><path fill="url(#wl-fade)" d="M0 0h104v150H0z"/><rect x="36" y="30" width="32" height="38" rx="8" fill="#2A1220"/><rect x="41" y="36" width="22" height="14" rx="3" fill="#FFC857"/><circle cx="43" cy="59" r="2.8" fill="#FFE2C4"/><circle cx="61" cy="59" r="2.8" fill="#FFE2C4"/>`),
  comic: svg(104, 150, `<defs><pattern id="wl-dots" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="3.5" cy="3.5" r="1.9" fill="#F2A900"/></pattern></defs><path fill="#FFD23F" d="M0 0h104v150H0z"/><path fill="url(#wl-dots)" d="M0 0h104v150H0z"/><path fill="#fff" stroke="#1A1330" stroke-width="2.5" stroke-linejoin="round" d="M52 34l9 21 21-11-9 22 24 6-23 10 13 20-23-6-3 24-14-19-17 17 1-24-24 3 17-17L4 68l25-4-7-22 21 11z"/><path fill="#D7266B" stroke="#1A1330" stroke-width="2.5" stroke-linejoin="round" d="M33 150c0-28 8-40 19-40s19 12 19 40z"/><circle cx="52" cy="88" r="17" fill="#F7C6A3" stroke="#1A1330" stroke-width="2.5"/><path fill="#1A1330" d="M34 86c-2-20 12-25 21-22 10 0 17 9 15 22-6-2-9-6-11-10-5 6-15 10-25 10z"/><path fill="#D7266B" stroke="#1A1330" stroke-width="2" d="M36 87h32v7c-5 4-11 3-16-1-5 4-11 5-16 1z"/><circle cx="45" cy="91" r="2" fill="#fff"/><circle cx="59" cy="91" r="2" fill="#fff"/>`),
  course: svg(176, 100, `<path fill="#3A2350" d="M0 0h176v100H0z"/><circle cx="132" cy="32" r="56" fill="#D98A3D"/><circle cx="132" cy="32" r="28" fill="#F3C77B"/><circle cx="132" cy="32" r="23" fill="#23122F"/><path stroke="#FFF1D6" stroke-width="1.4" d="M0 17h176M0 23h176M0 29h176M0 35h176M0 41h176M0 47h176"/>`),
};

// `play`: faz a transformação uma vez; sem isso a estante já nasce pronta (troca de idioma, volta de "Como funciona").
export function welcomeArt(lang, play) {
  const s = TITLES[lang] || TITLES.pt;
  const item = (kind, i, inner) => `<div class="wl-item ${kind}" style="--i:${i}"><div class="wl-raw">${icons.video(20)}</div><div class="wl-cover">${ART[kind]}${inner}</div></div>`;
  return `<div class="wl-art${play ? ' play' : ''}" aria-hidden="true">
      <div class="wl-feed">${s.files.map((f, i) => `<div class="wl-file"><i>${icons.video(20)}</i><span>${f}</span><small>${lang === 'en' ? SIZES[i].replace(',', '.') : SIZES[i]}</small></div>`).join('')}</div>
      <div class="wl-shelf">
        ${item('film', 0, `<b>${s.film}</b>`)}
        ${item('series', 1, `<b>${s.series}</b><small>${s.ep}</small><u><i style="width:62%"></i></u>`)}
        ${item('comic', 2, `<b>${s.comic}</b>`)}
      </div>
      <div class="wl-shelf">
        ${item('course', 3, `<b>${s.course}</b><small>${s.lesson}</small><u><i style="width:35%"></i></u>`)}
        <div class="wl-books">${s.books.map((b, i) => `<span class="b${i}" style="--i:${i + 4}">${b}</span>`).join('')}</div>
      </div>
    </div>`;
}

// A abertura (#splash) cobre a tela por uns 2,6 s: a cena espera ela sair para não acontecer escondida.
export function welcomeStart(root) {
  const art = root.querySelector('.wl-art.play');
  const splash = document.getElementById('splash');
  if (!art || !splash || splash.classList.contains('out')) return;
  art.classList.add('wait');
  const go = () => { mo.disconnect(); art.classList.remove('wait'); };
  const mo = new MutationObserver(() => { if (splash.classList.contains('out') || !splash.isConnected) go(); });
  mo.observe(splash, { attributes: true, attributeFilter: ['class'] });
  mo.observe(splash.parentNode, { childList: true });
}
