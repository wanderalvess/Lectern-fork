// Leitor de EPUB: abre o pacote (um zip), segue a ordem dos capítulos (spine) e entrega cada capítulo
// como HTML limpo, para o leitor de texto aplicar fonte, tamanho e tema do próprio app.

const dirname = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');

// resolve um caminho relativo (href) a partir da pasta do arquivo que o cita
function resolvePath(baseDir, href) {
  let clean = String(href || '').split('#')[0].split('?')[0];
  try { clean = decodeURIComponent(clean); } catch {}
  const out = [];
  for (const seg of (baseDir + clean).split('/')) {
    if (seg === '..') out.pop();
    else if (seg && seg !== '.') out.push(seg);
  }
  return out.join('/');
}

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' };
const DROP = 'script,style,link,meta,title,iframe,frame,frameset,object,embed,applet,form,input,button,select,textarea,option,dialog,audio,video,source,track,picture,map,area,svg,math,template,slot,portal,marquee,xmp,noembed,noframes,plaintext,base,noscript';
// Atributos que um livro pode trazer. Todo o resto sai (eventos, estilos, classes, ids, name, xlink:href, srcset, usemap...):
// nada do livro aciona ou imita a tela do app, nem busca algo fora do próprio arquivo.
const ATTRS = new Set(['alt', 'title', 'lang', 'dir', 'colspan', 'rowspan', 'start', 'reversed', 'type', 'value', 'datetime', 'cite']);
const keepAttr = (el, name) => ATTRS.has(name) || (name === 'src' && el.localName === 'img') || (name === 'href' && el.localName === 'a');

function mathText(m) {
  m.querySelectorAll('annotation, annotation-xml').forEach((n) => n.remove());
  return (m.getAttribute('alttext') || m.textContent || '').replace(/\s+/g, ' ').trim();
}

export async function openEpub(bytes) {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(bytes);
  const file = (p) => zip.file(p) || zip.file((() => { try { return decodeURIComponent(p); } catch { return p; } })());
  const text = async (p) => { const f = file(p); return f ? f.async('string') : null; };
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');

  const container = await text('META-INF/container.xml');
  if (!container) throw new Error('EPUB inválido');
  const rootfile = xml(container).getElementsByTagName('rootfile')[0];
  const opfPath = rootfile && rootfile.getAttribute('full-path');
  const opfText = opfPath && (await text(opfPath));
  if (!opfText) throw new Error('EPUB inválido');
  const opf = xml(opfText);
  const base = dirname(opfPath);

  const manifest = {};
  for (const it of opf.getElementsByTagName('item')) {
    manifest[it.getAttribute('id')] = { href: it.getAttribute('href'), type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' };
  }
  const spine = [...opf.getElementsByTagName('itemref')]
    .filter((r) => r.getAttribute('linear') !== 'no')
    .map((r) => manifest[r.getAttribute('idref')])
    .filter((m) => m && /html|xml/.test(m.type))
    .map((m) => resolvePath(base, m.href));
  if (!spine.length) throw new Error('NO_PAGES');
  const titleEl = opf.getElementsByTagNameNS('*', 'title')[0];
  const bookTitle = titleEl ? titleEl.textContent.trim() : '';

  // sumário: nav (EPUB 3) ou ncx (EPUB 2) → título de cada capítulo
  const titles = new Array(spine.length).fill('');
  const setTitle = (path, label) => { const i = spine.indexOf(resolvePath('', path)); if (i >= 0 && !titles[i] && label) titles[i] = label.replace(/\s+/g, ' ').trim(); };
  try {
    const navItem = Object.values(manifest).find((m) => /\bnav\b/.test(m.props));
    const ncxItem = Object.values(manifest).find((m) => m.type === 'application/x-dtbncx+xml');
    if (navItem) {
      const navPath = resolvePath(base, navItem.href);
      const doc = new DOMParser().parseFromString((await text(navPath)) || '', 'text/html');
      const nav = doc.querySelector('nav[epub\\:type="toc"], nav') || doc;
      for (const a of nav.querySelectorAll('a[href]')) setTitle(resolvePath(dirname(navPath), a.getAttribute('href')), a.textContent);
    } else if (ncxItem) {
      const ncxPath = resolvePath(base, ncxItem.href);
      const doc = xml((await text(ncxPath)) || '<x/>');
      for (const np of doc.getElementsByTagName('navPoint')) {
        const label = np.getElementsByTagName('text')[0];
        const content = np.getElementsByTagName('content')[0];
        if (label && content) setTitle(resolvePath(dirname(ncxPath), content.getAttribute('src')), label.textContent);
      }
    }
  } catch { /* sem sumário: os capítulos ficam numerados */ }

  let urls = [];
  const freeUrls = () => { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; };
  const blobFor = async (path) => {
    const f = file(path);
    if (!f) return null;
    const ext = (path.split('.').pop() || '').toLowerCase();
    const u = URL.createObjectURL(new Blob([await f.async('uint8array')], { type: MIME[ext] || 'application/octet-stream' }));
    urls.push(u);
    return u;
  };

  const src = {
    count: spine.length,
    text: true,
    title: bookTitle,
    titles,
    onLink: null, // o leitor define: abre o capítulo i
    async render(i, el) {
      freeUrls();
      const chapterPath = spine[i];
      const dir = dirname(chapterPath);
      const doc = new DOMParser().parseFromString((await text(chapterPath)) || '', 'text/html');
      // capas em SVG viram <img> normais
      for (const im of [...doc.querySelectorAll('svg image')]) {
        const h = im.getAttribute('href') || im.getAttribute('xlink:href');
        const svg = im.closest('svg');
        if (h && svg) { const img = doc.createElement('img'); img.setAttribute('src', h); svg.replaceWith(img); }
      }
      // <picture> dá lugar à <img> de dentro, e a fórmula (MathML) ao texto dela: sem isto sumiriam do livro
      for (const p of [...doc.querySelectorAll('picture')]) { const img = p.querySelector('img'); if (img) p.replaceWith(img); }
      for (const m of [...doc.querySelectorAll('math')]) m.replaceWith(doc.createTextNode(mathText(m)));
      doc.querySelectorAll(DROP).forEach((n) => n.remove());
      for (const n of doc.querySelectorAll('*')) {
        for (const a of [...n.attributes]) if (!keepAttr(n, a.name.toLowerCase())) n.removeAttribute(a.name);
      }
      for (const img of [...doc.querySelectorAll('img')]) {
        const s = img.getAttribute('src');
        const u = s && !/^(data:|https?:)/i.test(s) ? await blobFor(resolvePath(dir, s)) : null;
        if (u) { img.setAttribute('src', u); img.removeAttribute('width'); img.removeAttribute('height'); img.setAttribute('decoding', 'async'); } else img.remove();
      }
      for (const a of doc.querySelectorAll('a[href]')) {
        const h = a.getAttribute('href');
        a.removeAttribute('href');
        if (!/^(https?:|mailto:)/i.test(h)) {
          const idx = spine.indexOf(resolvePath(dir, h));
          if (idx >= 0) a.setAttribute('data-spine', String(idx));
        }
      }
      const art = document.createElement('article');
      art.className = 'cr-text';
      art.innerHTML = doc.body ? doc.body.innerHTML : '';
      art.addEventListener('click', (e) => {
        const a = e.target.closest && e.target.closest('a[data-spine]');
        if (a && src.onLink) { e.preventDefault(); e.stopPropagation(); src.onLink(Number(a.dataset.spine)); }
      });
      el.replaceChildren(art);
    },
    destroy() { freeUrls(); },
  };
  return src;
}
