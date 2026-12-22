// Platform-agnostic storage contract for desktop (fs + safeStorage) and mobile (localStorage/IndexedDB + Keystore).

const DEFAULT_SETTINGS = { includeGroups: false, autoNext: true, rate: 1, sort: 'chrono', lang: '' };

function createDefaultData(d = {}) {
  return {
    progress: d.progress || {},
    notes: d.notes || {},
    lessons: d.lessons || {},
    counts: d.counts || {},
    dismissed: d.dismissed || {},
    drive: d.drive || { folders: [] },
    local: d.local || { folders: [] }, // pastas de vídeos deste computador (não sincroniza)
    pcs: d.pcs || {}, // celular: computadores da conta que oferecem vídeos (não sincroniza)
    index: d.index || {},
    sync: d.sync || {},
    library: d.library || {},
    kinds: d.kinds || {}, // {courseId: {kind, at}} — tipo escolhido: movie | series | anime | video | course | none
    hidden: d.hidden || {}, // {courseId: {on, at}} — canais que a pessoa quer esconder da lista
    favorites: d.favorites || {}, // {chave: {on, at}} — chave: c:<canal>, l:<canal>:<aula>, m:<canal>:<edição>
    pinned: d.pinned || {}, // {canal: [id de vídeos fixados]} — escondidos nas listas de filmes/séries
    comics: d.comics || {}, // {courseId: {itemId: {page, at}}} — última página lida de cada quadrinho
    days: Array.isArray(d.days) ? d.days : [], // dias (AAAA-MM-DD) em que a pessoa estudou — alimenta "dias seguidos"
    last: d.last || null,
    settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}) },
  };
}

/**
 * Minimal storage interface expected by core services:
 * - get(key): any
 * - set(key, value): void
 * - getSecret(key): string | null
 * - setSecret(key, value): void
 * - delSecret(key): void
 */
class MemoryStorage {
  constructor(initial = {}) {
    this.data = createDefaultData(initial);
    this.secrets = {};
  }
  get(key) { return this.data[key]; }
  set(key, value) { this.data[key] = value; }
  getSecret(key) { return this.secrets[key] ?? null; }
  setSecret(key, value) { this.secrets[key] = String(value); }
  delSecret(key) { delete this.secrets[key]; }
}

module.exports = { DEFAULT_SETTINGS, createDefaultData, MemoryStorage };
