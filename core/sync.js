// Conta online (Firebase Auth + Firestore via REST): guarda progresso, anotações, "continuar
// assistindo", canais-biblioteca e cursos dispensados, para continuar em outro aparelho.
// Nada de vídeo ou sessão do Telegram sai do aparelho (só o API ID/Hash que você mesmo cadastrou). As regras do Firestore só deixam
// cada pessoa ler/escrever o próprio documento (users/{uid}).

const CONFIG = {
  apiKey: 'AIzaSyDiytRhi3TuNhh22Yq0eocaw0tvDxW4veY', // chave pública do app web (não é segredo)
  projectId: 'lectern-sync-wa',
};

const AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts';
const REFRESH = 'https://securetoken.googleapis.com/v1/token';
const DOC = (uid) => `https://firestore.googleapis.com/v1/projects/${CONFIG.projectId}/databases/(default)/documents/users/${uid}/sync/state`;
// Pareamento da TV: documento temporário dentro da própria conta (as regras já liberam users/{uid}/**).
const PAIR_DOC = (uid) => `https://firestore.googleapis.com/v1/projects/${CONFIG.projectId}/databases/(default)/documents/users/${uid}/tv/pair`;
const PAIR_TTL = 45 * 1000; // o token de login do Telegram vale ~30 s
const FS = `https://firestore.googleapis.com/v1/projects/${CONFIG.projectId}/databases/(default)/documents`;
const SYNC_DELAY = 20 * 1000;       // junta mudanças seguidas
const SYNC_SPACING = 90 * 1000;     // assistindo, a posição muda sem parar: no máximo uma sincronização a cada 90 s
const QUOTA_PAUSE = 10 * 60 * 1000; // o Firestore recusou por limite (429): espera, dobrando até 2 h
const RETRY_FIRST = 30 * 1000;      // falhou (rede, servidor): tenta de novo sozinho, dobrando até 15 min
const RETRY_MAX = 15 * 60 * 1000;
// Erros que tentar de novo não resolve: a sessão da conta acabou ou os dados não cabem.
const NO_RETRY = /STATE_TOO_LARGE|NOT_SIGNED_IN|INVALID_REFRESH_TOKEN|TOKEN_EXPIRED|USER_NOT_FOUND|USER_DISABLED|CREDENTIAL_TOO_OLD/;
const TV_ABANDONED = 30 * 24 * 3600 * 1000; // TV sem sinal há 30 dias: o documento dela é apagado
const MAX_JSON = 900 * 1024; // limite de 1 MB por documento do Firestore

// O que vem da conta é só dado: uma chave chamada "__proto__", "constructor" ou "prototype" mexeria nos objetos
// do próprio app (prototype pollution). Essas chaves são descartadas, em qualquer nível.
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function cleanKeys(v, depth = 0) {
  if (!v || typeof v !== 'object' || depth > 6) return v;
  if (Array.isArray(v)) return v.map((x) => cleanKeys(x, depth + 1));
  const out = {};
  for (const [k, x] of Object.entries(v)) if (!BAD_KEYS.has(k)) out[k] = cleanKeys(x, depth + 1);
  return out;
}

// Junta o estado local com o da nuvem, sem perder nada: progresso por aula vence quem
// tem `updated` maior; "último" vence o mais recente; biblioteca e dispensados são união
// (dispensado: o mais recente); anotações: a nuvem preenche o que falta e vence se for mais nova.
function mergeState(local, remote, remoteAt = 0, localAt = 0) {
  const out = { progress: {}, notes: {}, last: null, dismissed: {}, library: {}, hidden: {}, kinds: {}, comics: {}, favorites: {} };
  const L = cleanKeys(local || {}), R = cleanKeys(remote || {});
  for (const src of [L.progress || {}, R.progress || {}]) {
    for (const [cid, lessons] of Object.entries(src)) {
      const dst = (out.progress[cid] ||= {});
      for (const [lid, v] of Object.entries(lessons || {})) {
        if (!dst[lid] || (v.updated || 0) > (dst[lid].updated || 0)) dst[lid] = v;
      }
    }
  }
  const remoteWins = remoteAt > localAt;
  for (const [src, wins] of [[L.notes || {}, !remoteWins], [R.notes || {}, remoteWins]]) {
    for (const [cid, notes] of Object.entries(src)) {
      const dst = (out.notes[cid] ||= {});
      for (const [lid, text] of Object.entries(notes || {})) if (wins || !(lid in dst)) dst[lid] = text;
    }
  }
  const a = L.last, b = R.last;
  out.last = a && b ? ((b.updated || 0) > (a.updated || 0) ? b : a) : a || b || null;
  for (const src of [L.dismissed || {}, R.dismissed || {}]) {
    for (const [cid, ts] of Object.entries(src)) out.dismissed[cid] = Math.max(out.dismissed[cid] || 0, ts || 0);
  }
  Object.assign(out.library, L.library || {}, R.library || {});
  for (const src of [L.kinds || {}, R.kinds || {}]) {
    for (const [cid, k] of Object.entries(src)) {
      if (!out.kinds[cid] || (k.at || 0) > (out.kinds[cid].at || 0)) out.kinds[cid] = k;
    }
  }
  for (const src of [L.comics || {}, R.comics || {}]) { // página lida de cada quadrinho: vence a mais recente
    for (const [cid, items] of Object.entries(src)) {
      const dst = (out.comics[cid] ||= {});
      for (const [iid, v] of Object.entries(items || {})) if (!dst[iid] || (v.at || 0) > (dst[iid].at || 0)) dst[iid] = v;
    }
  }
  for (const src of [L.favorites || {}, R.favorites || {}]) { // favoritos: o toque mais recente vence (marcar e desmarcar sincronizam)
    for (const [k, v] of Object.entries(src)) if (!out.favorites[k] || (v.at || 0) > (out.favorites[k].at || 0)) out.favorites[k] = v;
  }
  for (const src of [L.hidden || {}, R.hidden || {}]) {
    for (const [cid, h] of Object.entries(src)) {
      if (!out.hidden[cid] || (h.at || 0) > (out.hidden[cid].at || 0)) out.hidden[cid] = h;
    }
  }
  return out;
}

// Mesmo conteúdo? A ordem das chaves não importa.
function sameState(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return (a ?? null) === (b ?? null);
  const ka = Object.keys(a), kb = Object.keys(b);
  return Array.isArray(a) === Array.isArray(b) && ka.length === kb.length && ka.every((k) => k in b && sameState(a[k], b[k]));
}

class SyncService {
  constructor(store) {
    this.store = store;
    this._timer = null;
    this._retryT = null; this._fails = 0;
    this.onStatus = null; // avisa a tela quando uma sincronização termina, com ou sem erro
    this._busy = false;
    this._idToken = null;
    this._expires = 0;
    this._lastRun = 0;
    this._quotaUntil = 0; this._quotaPause = QUOTA_PAUSE;
    if (store && !store.onSave) store.onSave = () => this.schedule();
  }

  // Toda chamada ao Firestore passa por aqui: limite atingido, o app para de insistir por um tempo.
  async _fs(url, opts) {
    if (Date.now() < this._quotaUntil) throw new Error('QUOTA_PAUSED');
    const r = await fetch(url, opts);
    if (r.status === 429) { this._quotaUntil = Date.now() + this._quotaPause; this._quotaPause = Math.min(this._quotaPause * 2, 2 * 3600 * 1000); }
    else if (r.ok) this._quotaPause = QUOTA_PAUSE;
    return r;
  }

  get uid() { return this.store.getSecret('syncUid'); }
  get signedIn() { return !!(this.store.getSecret('syncRefresh') && this.uid); }

  status() {
    const s = this.store.data.sync || {};
    return { signedIn: this.signedIn, email: s.email || '', lastSync: s.lastSync || 0, error: s.error || '', verified: !!s.verified };
  }

  // O que este aparelho sincroniza com a conta (só indica se existe, nunca o valor).
  summary() {
    return { progress: true, tmdb: !!this.store.getSecret('tmdb'), telegramKeys: !!(this.store.getSecret('apiId') && this.store.getSecret('apiHash')), phone: !!this.store.getSecret('phone') };
  }

  // Pede o e-mail de confirmação; refreshVerified() lê se já foi confirmado.
  async sendVerification() {
    await this._post(`${AUTH}:sendOobCode?key=${CONFIG.apiKey}`, { requestType: 'VERIFY_EMAIL', idToken: await this._token() });
  }
  async refreshVerified() {
    const j = await this._post(`${AUTH}:lookup?key=${CONFIG.apiKey}`, { idToken: await this._token() });
    const v = !!(j.users && j.users[0] && j.users[0].emailVerified);
    this.store.data.sync = { ...(this.store.data.sync || {}), verified: v };
    this.store.save();
    return v;
  }

  async changePassword(newPassword) {
    if (String(newPassword || '').length < 6) throw new Error('WEAK_PASSWORD');
    const j = await this._post(`${AUTH}:update?key=${CONFIG.apiKey}`, { idToken: await this._token(), password: newPassword, returnSecureToken: true });
    this._saveSession(j);
    return true;
  }

  // Exclui da conta o documento com todos os dados e a própria conta de login; os dados locais ficam no aparelho.
  async deleteAccount() {
    const tok = await this._token();
    for (const id of await this._remoteIds().catch(() => [])) await this._remoteDrop(id);
    for (const u of [this._remoteUrl('wake'), PAIR_DOC(this.uid)]) await this._fs(u, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tok } }).catch(() => {});
    const r = await this._fs(DOC(this.uid), { method: 'DELETE', headers: { Authorization: 'Bearer ' + tok } });
    if (!r.ok && r.status !== 404) { const j = await r.json().catch(() => ({})); throw new Error((j.error && j.error.message) || 'HTTP ' + r.status); }
    await this._post(`${AUTH}:delete?key=${CONFIG.apiKey}`, { idToken: tok });
    return this.signOut();
  }

  async _post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || 'HTTP ' + r.status);
    return j;
  }

  _saveSession(j, email) {
    // a resposta do login traz refreshToken; a da renovação traz refresh_token (sem isso o token era apagado e a conta "caía" após 1 h)
    const rt = j.refreshToken || j.refresh_token;
    if (rt) this.store.setSecret('syncRefresh', rt);
    this.store.setSecret('syncUid', j.localId || j.user_id);
    this._idToken = j.idToken || j.id_token;
    this._expires = Date.now() + (Number(j.expiresIn || j.expires_in) - 60) * 1000;
    this.store.data.sync = { ...(this.store.data.sync || {}), email: email || (this.store.data.sync || {}).email || '' };
    this.store.save();
  }

  async signIn(email, password, create = false) {
    const e = String(email || '').trim();
    if (!e || !password) throw new Error('EMAIL_OR_PASSWORD_MISSING');
    const j = await this._post(`${AUTH}:${create ? 'signUp' : 'signInWithPassword'}?key=${CONFIG.apiKey}`, { email: e, password, returnSecureToken: true });
    this._saveSession(j, e);
    await this.sync();
    return this.status();
  }

  // Envia o e-mail de redefinição de senha da conta Lectern.
  async resetPassword(email) {
    const e = String(email || '').trim();
    if (!e) throw new Error('EMAIL_OR_PASSWORD_MISSING');
    // E-mail sem conta responde igual a e-mail com conta: quem pede não descobre quem está cadastrado.
    try { await this._post(`${AUTH}:sendOobCode?key=${CONFIG.apiKey}`, { requestType: 'PASSWORD_RESET', email: e }); }
    catch (err) { if (!/EMAIL_NOT_FOUND/.test(err.message)) throw err; }
  }

  signOut() {
    clearTimeout(this._timer); clearTimeout(this._retryT); this._fails = 0;
    this.store.delSecret('syncRefresh');
    this.store.delSecret('syncUid');
    this.store.delSecret('phone'); // o telefone da conta não fica no aparelho depois de sair
    this._idToken = null;
    this.store.data.sync = {};
    this.store.save();
    return this.status();
  }

  async _token() {
    if (this._idToken && Date.now() < this._expires) return this._idToken;
    const rt = this.store.getSecret('syncRefresh');
    if (!rt) throw new Error('NOT_SIGNED_IN');
    const j = await this._post(`${REFRESH}?key=${CONFIG.apiKey}`, { grant_type: 'refresh_token', refresh_token: rt });
    this._saveSession(j);
    return this._idToken;
  }

  async _fetchRemote() {
    const r = await this._fs(DOC(this.uid), { headers: { Authorization: 'Bearer ' + (await this._token()) } });
    if (r.status === 404) return null;
    const j = await r.json();
    if (!r.ok) throw new Error((j.error && j.error.message) || 'HTTP ' + r.status);
    const f = j.fields || {};
    const tg = f.tgApiId && f.tgApiId.stringValue && f.tgApiHash && f.tgApiHash.stringValue ? { apiId: String(f.tgApiId.stringValue), apiHash: String(f.tgApiHash.stringValue) } : null;
    const tmdb = f.tmdb && f.tmdb.stringValue ? String(f.tmdb.stringValue) : '';
    const phone = f.tgPhone && f.tgPhone.stringValue ? String(f.tgPhone.stringValue) : '';
    return { state: f.json ? JSON.parse(f.json.stringValue) : {}, at: Number((f.at && f.at.integerValue) || 0), tg, tmdb, phone };
  }

  async _putRemote(state, at) {
    const json = JSON.stringify(state);
    if (json.length > MAX_JSON) throw new Error('STATE_TOO_LARGE');
    const r = await this._fs(DOC(this.uid) + '?updateMask.fieldPaths=json&updateMask.fieldPaths=at', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + (await this._token()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { json: { stringValue: json }, at: { integerValue: String(at) } } }),
    });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j.error && j.error.message) || 'HTTP ' + r.status); }
  }

  // API ID/Hash do Telegram (os do app da própria pessoa, de my.telegram.org) ficam no documento
  // privado dela, para não precisar digitar de novo em outro aparelho. A sessão do Telegram NÃO sobe.
  async _putCredentials(apiId, apiHash) {
    const r = await this._fs(DOC(this.uid) + '?updateMask.fieldPaths=tgApiId&updateMask.fieldPaths=tgApiHash', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + (await this._token()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { tgApiId: { stringValue: String(apiId) }, tgApiHash: { stringValue: String(apiHash) } } }),
    });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j.error && j.error.message) || 'HTTP ' + r.status); }
  }

  // Chave/token do TMDB (gratuito, só lê dados públicos de filmes) também vai para o documento privado da conta.
  async _putTmdb(token) {
    const r = await this._fs(DOC(this.uid) + '?updateMask.fieldPaths=tmdb', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + (await this._token()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { tmdb: { stringValue: String(token || '') } } }),
    });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j.error && j.error.message) || 'HTTP ' + r.status); }
  }

  // Telefone do login do Telegram (só o número, sem código nem sessão) no documento privado da conta,
  // para o próximo aparelho já vir preenchido. Vazio = apaga da conta.
  async _putPhone(phone) {
    if (phone && !normalizePhone(phone)) return; // nunca sobe lixo
    const r = await this._fs(DOC(this.uid) + '?updateMask.fieldPaths=tgPhone', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + (await this._token()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { tgPhone: { stringValue: String(phone || '') } } }),
    });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j.error && j.error.message) || 'HTTP ' + r.status); }
  }

  // ---- Pareamento da TV pela conta Lectern (TV e celular na mesma conta) ----
  // A TV publica o token de login do Telegram que está na tela, com um código curto; o celular, na mesma conta,
  // busca pelo código e aprova o login. O documento vale poucos segundos e é apagado quando a TV entra.
  async pairPublish(token, code) {
    if (!this.signedIn) return false;
    const r = await this._fs(PAIR_DOC(this.uid), {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + (await this._token()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { token: { stringValue: String(token || '') }, code: { stringValue: String(code || '') }, at: { integerValue: String(Date.now()) } } }),
    });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j.error && j.error.message) || 'HTTP ' + r.status); }
    return true;
  }

  // Token que a TV publicou, se o código confere e ainda está fresco; senão null.
  async pairFetch(code, now = Date.now()) {
    if (!this.signedIn) throw new Error('NOT_SIGNED_IN');
    const r = await this._fs(PAIR_DOC(this.uid), { headers: { Authorization: 'Bearer ' + (await this._token()) } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const f = (await r.json()).fields || {};
    const val = (k) => (f[k] && (f[k].stringValue ?? f[k].integerValue)) || '';
    const want = String(code || '').replace(/\D/g, '');
    if (!val('token') || !want || val('code') !== want) return null;
    if (Math.abs(now - Number(val('at'))) > PAIR_TTL) return null;
    return val('token');
  }

  async pairClear() {
    if (!this.signedIn) return false;
    try { await this._fs(PAIR_DOC(this.uid), { method: 'DELETE', headers: { Authorization: 'Bearer ' + (await this._token()) } }); } catch {}
    return true;
  }

  // ---- Celular como controle remoto da TV ----
  // Dois documentos por TV, dentro da conta Lectern (as regras de users/{uid}/** já valem): 'tv' (a TV escreve
  // presença e estado, em users/{uid}/tvs/{id}) e 'cmd' (o celular escreve os comandos, em users/{uid}/tvcmd/{id}).
  // Mais um por conta: 'wake' (users/{uid}/tvcmd/wake), que o celular regrava para as TVs saberem que há alguém olhando.
  // Sem conta Lectern nada é lido nem escrito.
  _remoteUrl(kind, tvId) {
    if (kind === 'wake') return this.signedIn ? `${FS}/users/${this.uid}/tvcmd/wake` : null;
    const id = String(tvId || '');
    if (!this.signedIn || !/^[A-Za-z0-9]{20,40}$/.test(id)) return null;
    return `${FS}/users/${this.uid}/${kind === 'cmd' ? 'tvcmd' : 'tvs'}/${id}`;
  }
  async _remoteHeaders() {
    return { Authorization: 'Bearer ' + (await this._token()), 'Content-Type': 'application/json' };
  }
  async remotePut(kind, tvId, data) {
    const url = this._remoteUrl(kind, tvId);
    if (!url) return false;
    const r = await this._fs(url, { method: 'PATCH', keepalive: true, headers: await this._remoteHeaders(), body: JSON.stringify({ fields: { json: { stringValue: JSON.stringify(data || {}) }, at: { integerValue: String(Date.now()) } } }) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return true;
  }
  async remoteGet(kind, tvId) {
    const url = this._remoteUrl(kind, tvId);
    if (!url) return null;
    const r = await this._fs(url, { headers: await this._remoteHeaders() });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const f = (await r.json()).fields || {};
    try { return f.json ? JSON.parse(f.json.stringValue) : null; } catch { return null; }
  }
  // TVs da conta (ligadas ou não: quem decide é a presença, em tv-remote.js).
  async remoteList() {
    const out = [];
    for (const d of await this._remoteDocs()) {
      let tv;
      try { tv = { ...JSON.parse(d.fields.json.stringValue), id: String(d.name).split('/').pop() }; } catch { continue; }
      // cada documento da lista conta como uma leitura: TV abandonada sai da conta
      if (Number(tv.at) > 0 && Date.now() - tv.at > TV_ABANDONED) this._remoteDrop(tv.id).catch(() => {});
      else out.push(tv);
    }
    return out;
  }
  async _remoteIds() { return (await this._remoteDocs()).map((d) => String(d.name).split('/').pop()); }
  async _remoteDrop(id) {
    for (const kind of ['tv', 'cmd']) {
      const url = this._remoteUrl(kind, id);
      if (url) await this._fs(url, { method: 'DELETE', headers: await this._remoteHeaders() }).catch(() => {});
    }
  }
  async _remoteDocs() {
    if (!this.signedIn) return [];
    const r = await this._fs(`${FS}/users/${this.uid}/tvs?pageSize=20`, { headers: await this._remoteHeaders() });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return (await r.json()).documents || [];
  }

  // Esquecer o telefone: apaga neste aparelho e na conta (se estiver logada).
  async forgetPhone() {
    this.store.delSecret('phone');
    if (this.signedIn) await this._putPhone('');
    return true;
  }

  _local() {
    const d = this.store.data;
    return { progress: d.progress, notes: d.notes, last: d.last, dismissed: d.dismissed, library: d.library, hidden: d.hidden, kinds: d.kinds, comics: d.comics || {}, favorites: d.favorites || {} };
  }

  // Baixa, junta com o local, grava local e envia o resultado.
  async sync() {
    if (!this.signedIn || this._busy) return this.status();
    this._busy = true;
    this._lastRun = Date.now();
    clearTimeout(this._timer); this._timer = null; // esta já leva o que estava esperando
    clearTimeout(this._retryT); this._retryT = null;
    try {
      const remote = await this._fetchRemote();
      const d = this.store.data;
      const merged = mergeState(this._local(), remote && remote.state, remote ? remote.at : 0, (d.sync && d.sync.lastSync) || 0);
      d.progress = merged.progress; d.notes = merged.notes; d.last = merged.last; d.dismissed = merged.dismissed; d.library = merged.library; d.hidden = merged.hidden; d.kinds = merged.kinds; d.comics = merged.comics; d.favorites = merged.favorites;
      const now = Date.now();
      if (!remote || !sameState(merged, remote.state)) await this._putRemote(merged, now); // nada mudou: não grava
      const lid = this.store.getSecret('apiId'), lh = this.store.getSecret('apiHash');
      if (remote && remote.tg && !(lid && lh)) { this.store.setSecret('apiId', remote.tg.apiId); this.store.setSecret('apiHash', remote.tg.apiHash); }
      else if (lid && lh && !(remote && remote.tg && remote.tg.apiId === String(lid) && remote.tg.apiHash === String(lh))) await this._putCredentials(lid, lh);
      const lt = this.store.getSecret('tmdb') || '';
      const rt = (remote && remote.tmdb) || '';
      if (rt && !lt) this.store.setSecret('tmdb', rt);          // outro aparelho já cadastrou: usa aqui
      else if (lt && lt !== rt) await this._putTmdb(lt);        // este aparelho tem e a conta não
      const lp = this.store.getSecret('phone') || '';
      const rp = (remote && remote.phone) || '';
      if (rp && !lp) this.store.setSecret('phone', rp);
      else if (lp && lp !== rp) await this._putPhone(lp);
      d.sync = { ...(d.sync || {}), lastSync: now, error: '' };
      this._fails = 0;
      if (this.store._write) this.store._write(this.store.file, d); else this.store.flush();
    } catch (e) {
      this.store.data.sync = { ...(this.store.data.sync || {}), error: e.message };
      if (!NO_RETRY.test(e.message)) this._retryLater();
      throw e;
    } finally { this._busy = false; if (this.onStatus) { try { this.onStatus(this.status()); } catch {} } }
    return this.status();
  }

  // Chamado a cada gravação local: 20 s depois da primeira mudança e, em uso contínuo, no máximo a cada 90 s.
  schedule() {
    if (!this.signedIn || this._timer) return;
    const now = Date.now();
    const wait = Math.max(SYNC_DELAY, this._lastRun + SYNC_SPACING - now, this._quotaUntil - now);
    this._timer = setTimeout(() => { this._timer = null; this.sync().catch(() => {}); }, wait);
  }
  // Falhou: sem isto, só uma mudança nova ou reabrir o app faria tentar de novo.
  _retryLater() {
    const wait = Math.max(Math.min(RETRY_FIRST * 2 ** this._fails, RETRY_MAX), this._quotaUntil - Date.now());
    this._fails++;
    clearTimeout(this._retryT);
    this._retryT = setTimeout(() => { this._retryT = null; this.sync().catch(() => {}); }, wait);
    if (this._retryT && this._retryT.unref) this._retryT.unref();
  }
  // A internet voltou: não espera o intervalo.
  retryNow() { if (this._retryT) this.sync().catch(() => {}); }
  // O app vai fechar ou sair da tela: envia já o que estava esperando.
  async flush() {
    if (!this._timer) return;
    clearTimeout(this._timer); this._timer = null;
    await this.sync().catch(() => {});
  }
}

// Telefone no formato internacional: + e 8 a 15 dígitos (espaços, parênteses e traços são ignorados).
function normalizePhone(p) {
  const v = String(p || '').replace(/[\s().-]/g, '');
  return /^\+\d{8,15}$/.test(v) ? v : '';
}

module.exports = { SyncService, mergeState, normalizePhone, cleanKeys };
