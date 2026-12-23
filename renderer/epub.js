'use strict';
// EPUB: abre o pacote (um zip), segue a ordem dos capítulos (spine) e entrega cada um como HTML limpo,
// para o leitor aplicar fonte, tamanho e tema do app. Mesma lógica do celular (mobile/src/ui/book.js),
// com as imagens em data: porque a página não aceita blob:.

const IMG_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml' };
const mimeOf = (name) => IMG_MIME[(String(name).split('.').pop() || '').toLowerCase()] || 'image/jpeg';

function bytesToDataUrl(u8, mime) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(s)}`;
}

const EPUB_DROP = 'script,style,link,meta,title,iframe,frame,frameset,object,embed,applet,form,input,button,select,textarea,option,dialog,audio,video,source,track,picture,map,area,svg,math,template,slot,portal,marquee,base,noscript';
// Atributos que um livro pode trazer. Todo o resto sai (eventos, estilos, classes, ids, name, background, srcset, usemap...).
const EPUB_ATTRS = new Set(['alt', 'title', 'lang', 'dir', 'colspan', 'rowspan', 'start', 'reversed', 'type', 'value', 'datetime', 'cite']);
const epubKeep = (el, name) => EPUB_ATTRS.has(name) || (name === 'src' && el.localName === 'img') || (name === 'href' && el.localName === 'a');
const epubDir = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
// caminho relativo (href) a partir da pasta do arquivo que o cita
function epubPath(baseDir, href) {
  let h = String(href || '').split('#')[0].split('?')[0];
  try { h = decodeURIComponent(h); } catch {}
  const out = [];
  for (const seg of (baseDir + h).split('/')) { if (seg === '..') out.pop(); else if (seg && seg !== '.') out.push(seg); }
  return out.join('/');
}

// Fórmula (MathML) vira o texto dela.
function mathText(m) {
  m.querySelectorAll('annotation, annotation-xml').forEach((n) => n.remove());
  return (m.getAttribute('alttext') || m.textContent || '').replace(/\s+/g, ' ').trim();
}

async function openEpub(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const file = (p) => zip.file(p) || zip.file((() => { try { return decodeURIComponent(p); } catch { return p; } })());
  const text = async (p) => { const f = file(p); return f ? f.async('string') : null; };
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const container = await text('META-INF/container.xml');
  const root = container && xml(container).getElementsByTagName('rootfile')[0];
  const opfPath = root && root.getAttribute('full-path');
  const opfText = opfPath && (await text(opfPath));
  if (!opfText) throw new Error('NO_PAGES');
  const opf = xml(opfText), base = epubDir(opfPath), manifest = {};
  for (const it of opf.getElementsByTagName('item')) manifest[it.getAttribute('id')] = { href: it.getAttribute('href'), type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' };
  const spine = [...opf.getElementsByTagName('itemref')].filter((r) => r.getAttribute('linear') !== 'no')
    .map((r) => manifest[r.getAttribute('idref')]).filter((m) => m && /html|xml/.test(m.type)).map((m) => epubPath(base, m.href));
  if (!spine.length) throw new Error('NO_PAGES');

  // sumário: nav (EPUB 3) ou ncx (EPUB 2) dá o título de cada capítulo
  const titles = new Array(spine.length).fill('');
  const setTitle = (path, label) => { const i = spine.indexOf(path); if (i >= 0 && !titles[i] && label) titles[i] = label.replace(/\s+/g, ' ').trim(); };
  try {
    const items = Object.values(manifest), navItem = items.find((m) => /\bnav\b/.test(m.props)), ncxItem = items.find((m) => m.type === 'application/x-dtbncx+xml');
    if (navItem) {
      const p = epubPath(base, navItem.href), doc = new DOMParser().parseFromString((await text(p)) || '', 'text/html');
      for (const a of (doc.querySelector('nav[epub\\:type="toc"], nav') || doc).querySelectorAll('a[href]')) setTitle(epubPath(epubDir(p), a.getAttribute('href')), a.textContent);
    } else if (ncxItem) {
      const p = epubPath(base, ncxItem.href), doc = xml((await text(p)) || '<x/>');
      for (const np of doc.getElementsByTagName('navPoint')) {
        const label = np.getElementsByTagName('text')[0], content = np.getElementsByTagName('content')[0];
        if (label && content) setTitle(epubPath(epubDir(p), content.getAttribute('src')), label.textContent);
      }
    }
  } catch { /* sem sumário: os capítulos ficam numerados */ }

  // Capa: a marcada no pacote, senão a primeira imagem do primeiro capítulo.
  async function cover() {
    const meta = [...opf.getElementsByTagName('meta')].find((m) => m.getAttribute('name') === 'cover');
    const it = Object.values(manifest).find((m) => /\bcover-image\b/.test(m.props)) || (meta && manifest[meta.getAttribute('content')]);
    let path = it && /^image\//.test(it.type) ? epubPath(base, it.href) : '';
    for (let i = 0; !path && i < Math.min(2, spine.length); i++) {
      const doc = new DOMParser().parseFromString((await text(spine[i])) || '', 'text/html');
      const im = doc.querySelector('img[src], svg image');
      if (im) path = epubPath(epubDir(spine[i]), im.getAttribute('src') || im.getAttribute('href') || im.getAttribute('xlink:href'));
    }
    const f = path && file(path);
    return f ? { bytes: await f.async('uint8array'), name: path } : null;
  }

  async function chapter(i) {
    const dir = epubDir(spine[i]);
    const doc = new DOMParser().parseFromString((await text(spine[i])) || '', 'text/html');
    for (const im of [...doc.querySelectorAll('svg image')]) { // capa em SVG vira <img> normal
      const h = im.getAttribute('href') || im.getAttribute('xlink:href'), svg = im.closest('svg');
      if (h && svg) { const img = doc.createElement('img'); img.setAttribute('src', h); svg.replaceWith(img); }
    }
    // <picture> dá lugar à <img> de dentro, e a fórmula ao texto dela: sem isto sumiriam do livro
    for (const p of [...doc.querySelectorAll('picture')]) { const img = p.querySelector('img'); if (img) p.replaceWith(img); }
    for (const m of [...doc.querySelectorAll('math')]) m.replaceWith(doc.createTextNode(mathText(m)));
    doc.querySelectorAll(EPUB_DROP).forEach((n) => n.remove());
    // Nada do livro pode acionar ou imitar a tela do app, nem buscar nada fora do próprio arquivo:
    // só ficam os atributos da lista (EPUB_ATTRS), a imagem de dentro do livro e o link entre capítulos.
    for (const n of doc.querySelectorAll('*')) for (const a of [...n.attributes]) if (!epubKeep(n, a.name.toLowerCase())) n.removeAttribute(a.name);
    for (const img of [...doc.querySelectorAll('img')]) {
      const s = img.getAttribute('src'), f = s && !/^(data:|https?:)/i.test(s) ? file(epubPath(dir, s)) : null;
      if (!f) { img.remove(); continue; }
      img.setAttribute('src', bytesToDataUrl(await f.async('uint8array'), mimeOf(s)));
    }
    for (const a of doc.querySelectorAll('a[href]')) {
      const h = a.getAttribute('href'); a.removeAttribute('href');
      if (!/^(https?:|mailto:)/i.test(h)) { const idx = spine.indexOf(epubPath(dir, h)); if (idx >= 0) a.setAttribute('data-spine', String(idx)); }
    }
    return doc.body ? doc.body.innerHTML : '';
  }
  return { count: spine.length, titles, chapter, cover };
}
