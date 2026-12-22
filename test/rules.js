// Regras do Firestore no emulador, usando o cliente de verdade (core/sync.js). Rodar com:
//   firebase emulators:exec --only firestore --project demo-lectern "node test/rules.js"
const assert = require('assert');
const { SyncService } = require('../core/sync');

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
if (!HOST) { console.error('Só roda dentro do emulador do Firestore (veja o topo do arquivo).'); process.exit(1); }
const REAL = 'https://firestore.googleapis.com/v1/projects/lectern-sync-wa', LOCAL = `http://${HOST}/v1/projects/demo-lectern`;
const realFetch = global.fetch;
global.fetch = (url, o) => { assert.ok(String(url).startsWith(REAL), 'nada sai do emulador: ' + url); return realFetch(String(url).replace(REAL, LOCAL), o); };

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const jwt = (uid) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: uid, user_id: uid, iss: 'https://securetoken.google.com/demo-lectern', aud: 'demo-lectern', auth_time: now, iat: now, exp: now + 3600, firebase: { sign_in_provider: 'password', identities: {} } })}.`;
const account = (uid) => {
  const secrets = { syncRefresh: 'r', syncUid: uid, apiId: '123', apiHash: 'a'.repeat(32), tmdb: 't'.repeat(250), phone: '+5511999999999' };
  const data = { progress: { 1: { 2: { pos: 5, updated: 1 } } }, notes: {}, last: null, dismissed: {}, library: {}, hidden: {}, kinds: {}, comics: {}, favorites: {}, sync: {} };
  const s = new SyncService({ data, getSecret: (k) => secrets[k] || null, setSecret: (k, v) => { secrets[k] = v; }, delSecret: (k) => { delete secrets[k]; }, save() {}, flush() {} });
  s._idToken = jwt(uid); s._expires = Date.now() + 1e6;
  return s;
};
const raw = async (as, method, path, fields) => (await realFetch(`${LOCAL}/databases/(default)/documents/${path}`, { method, headers: { 'Content-Type': 'application/json', ...(as ? { Authorization: 'Bearer ' + jwt(as) } : {}) }, body: fields ? JSON.stringify({ fields }) : undefined })).status;
const S = (v) => ({ stringValue: v }), N = (v) => ({ integerValue: String(v) });

(async () => {
  const a = account('ana'), id = 'T'.repeat(22);
  // tudo o que o app faz continua passando
  await a.sync(); await a.sync();
  a.store.data.progress[1][2] = { pos: 9, updated: 2 };
  await a.sync();
  assert.strictEqual((await a._fetchRemote()).state.progress[1][2].pos, 9);
  await a.forgetPhone();
  await a.pairPublish('token', '1234'); assert.strictEqual(await a.pairFetch('1234'), 'token'); await a.pairClear();
  await a.remotePut('tv', id, { name: 'TV', at: Date.now() }); await a.remotePut('cmd', id, { cmds: [] }); await a.remotePut('wake', '', { at: 1 });
  assert.strictEqual((await a.remoteList()).length, 1);
  assert.deepStrictEqual(await a.remoteGet('wake', ''), { at: 1 });
  assert.strictEqual(await a.remoteGet('cmd', 'N'.repeat(22)), null, 'documento que não existe é 404, não recusa');
  console.log('✓ regras: o app inteiro funciona');
  // documento antigo com um campo a mais (gravado antes destas regras) continua podendo ser atualizado
  assert.strictEqual((await realFetch(`${LOCAL}/databases/(default)/documents/users/velho/sync/state`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { antigo: S('x') } }) })).status, 200);
  await account('velho').sync();
  console.log('✓ regras: conta antiga não trava');
  const deny = async (what, ...args) => assert.strictEqual(await raw(...args), 403, what);
  for (const p of ['users/ana/sync/state', `users/ana/tvs/${id}`, `users/ana/tvcmd/${id}`, 'users/ana/tvcmd/wake', 'users/ana/tvs']) {
    await deny('outra conta lê ' + p, 'bia', 'GET', p); await deny('sem login lê ' + p, null, 'GET', p);
  }
  await deny('outra conta grava', 'bia', 'PATCH', 'users/ana/tvcmd/wake', { json: S('{}'), at: N(1) });
  await deny('outra conta apaga', 'bia', 'DELETE', 'users/ana/sync/state');
  await deny('caminho inventado', 'ana', 'PATCH', 'users/ana/lixo/x', { json: S('x') });
  await deny('documento da conta', 'ana', 'PATCH', 'users/ana', { json: S('x') });
  await deny('coleção na raiz', 'ana', 'PATCH', 'lixo/x', { json: S('x') });
  await deny('id de TV inválido', 'ana', 'PATCH', 'users/ana/tvs/curto', { json: S('x'), at: N(1) });
  await deny('campo inventado', 'ana', 'PATCH', `users/ana/tvs/${id}`, { json: S('x'), at: N(1), extra: S('x') });
  await deny('campo inventado no estado', 'ana', 'PATCH', 'users/ana/sync/state?updateMask.fieldPaths=extra', { extra: S('x') });
  await deny('tipo errado', 'ana', 'PATCH', `users/ana/tvs/${id}`, { json: N(1), at: N(1) });
  await deny('TV grande demais', 'ana', 'PATCH', `users/ana/tvs/${id}`, { json: S('x'.repeat(8001)), at: N(1) });
  await deny('estado grande demais', 'ana', 'PATCH', 'users/ana/sync/state', { json: S('x'.repeat(921601)), at: N(1) });
  await deny('listar comandos', 'ana', 'GET', 'users/ana/tvcmd');
  console.log('✓ regras: o resto é recusado');
  // excluir a conta não deixa documento para trás
  a._post = async () => ({});
  await a.deleteAccount();
  for (const p of ['sync/state', `tvs/${id}`, `tvcmd/${id}`, 'tvcmd/wake', 'tv/pair']) assert.strictEqual(await raw('ana', 'GET', 'users/ana/' + p), 404, 'sobrou ' + p);
  console.log('✓ regras: excluir a conta apaga tudo');
})().catch((e) => { console.error('✗', e); process.exitCode = 1; });
