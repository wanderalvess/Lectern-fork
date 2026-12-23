const fs = require('fs');
const path = require('path');
const { DEFAULT_SETTINGS, createDefaultData } = require('../core/storage');

// Armazenamento local: progresso, anotações, cache de aulas e segredos (sessão do Telegram).
// Os segredos são criptografados com o cofre do sistema (safeStorage: DPAPI no Windows,
// Keychain no macOS) quando disponível.
const dayKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const badKey = (k) => ['__proto__', 'constructor', 'prototype'].includes(String(k));

class Store {
  constructor(dir, secretBox) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'data.json');
    this.secretFile = path.join(dir, 'secrets.json');
    this.box = secretBox || null;
    const d = this._read(this.file, {});
    this.data = createDefaultData(d);
    this.secrets = this._read(this.secretFile, {});
    this._t = null;
  }

  get(key) { return this.data[key]; }
  set(key, value) { this.data[key] = value; this.save(); }

  _read(file, def) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return def; }
  }

  _write(file, obj, mode) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj), mode ? { mode } : undefined);
    fs.renameSync(tmp, file);
  }

  save() {
    clearTimeout(this._t);
    this._t = setTimeout(() => this.flush(), 400);
    if (this.onSave) this.onSave();
  }

  flush() {
    clearTimeout(this._t);
    this._write(this.file, this.data);
  }

  // ---- segredos
  setSecret(key, value) {
    const v = String(value);
    this.secrets[key] = this.box && this.box.isEncryptionAvailable()
      ? 'e:' + this.box.encryptString(v).toString('base64')
      : 'p:' + Buffer.from(v).toString('base64');
    this._write(this.secretFile, this.secrets, 0o600);
  }

  getSecret(key) {
    const raw = this.secrets[key];
    if (!raw) return null;
    try {
      const body = Buffer.from(raw.slice(2), 'base64');
      return raw.startsWith('e:') ? this.box.decryptString(body) : body.toString();
    } catch { return null; }
  }

  delSecret(key) {
    delete this.secrets[key];
    this._write(this.secretFile, this.secrets, 0o600);
  }

  // ---- progresso
  setProgress(courseId, lessonId, patch) {
    if (badKey(courseId) || badKey(lessonId)) return; // veio de fora (celular, conta): nunca mexe nos objetos do app
    const c = (this.data.progress[courseId] ||= {});
    c[lessonId] = { ...(c[lessonId] || {}), ...patch, updated: Date.now() };
    this.data.last = { courseId, lessonId, updated: Date.now() };
    this.touchDay();
    this.save();
  }

  // Marca hoje como dia de uso (assistiu ou leu): alimenta "dias seguidos". Fica só neste computador, como no celular.
  touchDay() {
    const k = dayKey(new Date()), days = (this.data.days ||= []);
    if (days.includes(k)) return;
    days.push(k);
    if (days.length > 400) days.splice(0, days.length - 400);
  }

  // Dias seguidos até hoje (ou até ontem, se hoje ainda não usou). Conta também os dias do progresso que veio de outros aparelhos.
  getStreak(now = new Date()) {
    const set = new Set(this.data.days || []);
    const add = (ts) => { if (ts > 0) set.add(dayKey(new Date(ts))); };
    for (const c of Object.values(this.data.progress || {})) for (const p of Object.values(c || {})) add(p && p.updated);
    for (const c of Object.values(this.data.comics || {})) for (const p of Object.values(c || {})) add(p && p.at);
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12); // meio-dia: a troca de horário de verão não pula um dia
    if (!set.has(dayKey(d))) d.setDate(d.getDate() - 1);
    let n = 0;
    while (set.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
    return { n, days: [...set].sort().slice(-14) };
  }

  getProgress() { return this.data.progress; }

  // Tira o curso de "Em andamento" sem apagar o progresso; volta sozinho se a pessoa assistir de novo.
  dismissCourse(courseId) {
    this.data.dismissed[courseId] = Date.now();
    this.save();
    return this.data.dismissed[courseId];
  }

  // Esconde (ou mostra de novo) um canal da lista de cursos. `at` decide conflitos entre aparelhos.
  setHidden(courseId, on) {
    this.data.hidden[courseId] = { on: !!on, at: Date.now() };
    this.save();
    return !!on;
  }

  // ---- anotações
  setNote(courseId, lessonId, text) {
    if (badKey(courseId) || badKey(lessonId)) return;
    const c = (this.data.notes[courseId] ||= {});
    if (text) c[lessonId] = text; else delete c[lessonId];
    this.save();
  }

  getNote(courseId, lessonId) {
    return (this.data.notes[courseId] || {})[lessonId] || '';
  }

  // ---- configurações
  setSettings(patch) {
    this.data.settings = { ...this.data.settings, ...patch };
    this.save();
    return this.data.settings;
  }
}

module.exports = { Store, DEFAULT_SETTINGS };
