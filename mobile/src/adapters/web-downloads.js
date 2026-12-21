// Downloads para ver offline na versão web/PWA (Chrome, Edge, Android). Mesmo contrato do plugin nativo `Downloads`,
// guardando em arquivos do navegador (OPFS). Safari/iPhone e TV ficam de fora (sem gravação por pedaços / pouco espaço).
const DIR = 'lectern-dl';
const urls = new Map(); // nome -> blob URL (o arquivo é lido do disco, não da memória)

async function root() { return (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true }); }
async function handle(name, create) { return (await root()).getFileHandle(name, { create }); }
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };

export function webDownloadsSupported() {
  try {
    return !!(navigator.storage && navigator.storage.getDirectory && typeof FileSystemFileHandle !== 'undefined'
      && FileSystemFileHandle.prototype.createWritable && !/iPhone|iPad|iPod/.test(navigator.userAgent));
  } catch { return false; }
}

export function installWebDownloads() {
  window.__lecternDlBackend = {
    write: async ({ name, offset, data }) => {
      const w = await (await handle(name, true)).createWritable({ keepExistingData: true });
      await w.seek(offset); await w.write(fromB64(data)); await w.close();
      const old = urls.get(name); if (old) { URL.revokeObjectURL(old); urls.delete(name); }
    },
    read: async ({ name, offset, length }) => {
      const f = await (await handle(name, false)).getFile();
      return { data: toB64(new Uint8Array(await f.slice(offset, offset + length).arrayBuffer())) };
    },
    stat: async ({ name }) => {
      try { const f = await (await handle(name, false)).getFile(); return { exists: true, size: f.size }; } catch { return { exists: false, size: 0 }; }
    },
    remove: async ({ name }) => {
      const old = urls.get(name); if (old) { URL.revokeObjectURL(old); urls.delete(name); }
      try { await (await root()).removeEntry(name); } catch {}
    },
    list: async () => {
      const out = [];
      for await (const [name, h] of (await root()).entries()) {
        if (h.kind !== 'file') continue;
        const f = await h.getFile(); out.push({ name, size: f.size });
        if (!urls.has(name)) urls.set(name, URL.createObjectURL(f));
      }
      return { files: out };
    },
    space: async () => { const e = await navigator.storage.estimate(); return { free: Math.max(0, (e.quota || 0) - (e.usage || 0)), total: e.quota || 0 }; },
    keep: async () => {},
    // Chamado ao terminar um item: deixa o endereço pronto, porque o player pede de forma síncrona.
    prepare: async ({ name }) => {
      const f = await (await handle(name, false)).getFile();
      const old = urls.get(name); if (old) URL.revokeObjectURL(old);
      urls.set(name, URL.createObjectURL(f));
    },
    url: (name) => urls.get(name) || null,
  };
}
