// Laços do controle remoto: a TV (host) lê comandos e publica estado; o celular (client) lista TVs e envia comandos.
// A rede fica atrás de `api.remote*` (core/sync.js no app, localStorage na página de exemplo). Regras puras: tv-remote.js.
import { BEAT_MS, takeCommands, stateSig, cleanState, nextSeq, makeCommand, pushCommand, trackPresence, seeTv, isAlive, validTvId, newTvId } from './tv-remote.js';

const TV_ID_KEY = 'lectern-tv-id';        // id fixo desta TV

export function tvIdentity() {
  let id = '';
  try { id = localStorage.getItem(TV_ID_KEY) || ''; } catch {}
  if (!validTvId(id)) {
    const bytes = new Uint8Array(22);
    try { crypto.getRandomValues(bytes); id = newTvId(bytes); } catch { id = newTvId(); }
    try { localStorage.setItem(TV_ID_KEY, id); } catch {}
  }
  return id;
}

// ---------------- TV ----------------
// `enabled()`: a TV está numa conta Lectern agora? Sem conta ela não lê nem publica nada.
// `getState()`: o que está tocando; `onCommand(cmd)`: executa um comando (pode ser assíncrono).
export function startTvHost({ api, tvId, name, enabled, getState, onCommand, now = Date.now }) {
  let beat = 0, lastSig = '', lastPub = 0, pubT = null, timer = null, stopped = false, lastCmdAt = now(), jump = 0;
  let lastN = null; // null até a primeira leitura (ver takeCommands)

  async function publish(off) {
    clearTimeout(pubT); pubT = null;
    if (!enabled()) return;
    const state = cleanState(getState());
    beat = Math.max(beat + 1, now());
    lastSig = stateSig(state, jump);
    lastPub = now();
    const doc = { name, beat, at: now(), state, ack: lastN || 0, ...(off ? { off: true } : {}) };
    await Promise.resolve(api.remoteTvPut(tvId, doc)).catch(() => {});
  }
  // Algo mudou na TV (tocou, pausou, trocou de episódio, saltou): publica logo, juntando mudanças seguidas.
  function changed(isJump) {
    if (stopped) return;
    if (isJump) jump++;
    if (stateSig(getState(), jump) === lastSig || pubT) return;
    pubT = setTimeout(() => publish().catch(() => {}), 250);
  }
  async function poll() {
    if (!enabled()) return;
    let doc = null;
    try { doc = await api.remoteCmdGet(tvId); } catch { return; }
    const r = takeCommands(doc, lastN);
    lastN = r.lastN;
    for (const cmd of r.cmds) {
      lastCmdAt = now();
      try { await onCommand(cmd); } catch (e) { console.warn('remote command failed', cmd.t, e); }
    }
    if (r.cmds.length) await publish().catch(() => {}); // confirma (ack) e mostra o efeito sem esperar o batimento
  }
  // Uma leitura por vez: duas ao mesmo tempo executariam o mesmo comando duas vezes.
  let chain = Promise.resolve();
  const pollNow = () => (chain = chain.then(poll, poll));
  async function tick() {
    if (stopped) return;
    await pollNow();
    const busy = getState().st !== 'idle';
    if (now() - lastPub >= (busy ? 5000 : BEAT_MS)) await publish().catch(() => {});
    // em uso: 1 s; parada: 2,5 s; parada há mais de meia hora: 6 s (poupa leituras do Firestore com a TV esquecida ligada)
    const idle = now() - lastCmdAt;
    timer = setTimeout(tick, busy || idle < 120000 ? 1000 : idle < 30 * 60000 ? 2500 : 6000);
  }
  const bye = () => { publish(true).catch(() => {}); };
  window.addEventListener('pagehide', bye);
  tick();
  return {
    changed,
    stop() { stopped = true; clearTimeout(timer); clearTimeout(pubT); window.removeEventListener('pagehide', bye); },
  };
}

// ---------------- celular ----------------
// `onChange(kind)`: 'list' quando entra ou sai uma TV; 'state' quando o estado de alguma muda.
export function createRemoteClient({ api, onChange, now = Date.now }) {
  let seen = {}, tvs = [], timer = null, watchT = null, started = false;
  const out = {}, lastOut = {};
  const emit = (kind) => { try { onChange && onChange(kind); } catch (e) { console.warn(e); } };
  const listSig = () => tvs.map((x) => x.id).join(',');

  async function refresh() {
    let docs = [];
    try { docs = (await api.remoteTvList()) || []; } catch {}
    const before = listSig();
    const r = trackPresence(seen, docs, now());
    seen = r.seen; tvs = r.alive;
    emit(before !== listSig() ? 'list' : 'state');
    return tvs;
  }
  async function refreshOne(id) {
    const tv = tvs.find((x) => x.id === id);
    if (!tv) return refresh();
    let d = null;
    try { d = await api.remoteTvGet(id); } catch { return tvs; }
    const e = d ? seeTv(seen[id], d, now()) : seen[id];
    if (d) seen[id] = e;
    if (!d || !isAlive(e, d, now())) { tvs = tvs.filter((x) => x.id !== id); emit('list'); return tvs; }
    Object.assign(tv, { state: cleanState(d.state), ack: Number(d.ack) || 0, beat: e.beat, seenAt: e.seenAt });
    emit('state');
    return tvs;
  }
  function schedule() {
    clearTimeout(timer);
    if (!started) return;
    timer = setTimeout(async () => { if (!document.hidden) await refresh(); schedule(); }, 20000);
  }
  const onVisible = () => { if (!document.hidden && started) refresh(); };

  return {
    tvs: () => tvs,
    get: (id) => tvs.find((x) => x.id === id) || null,
    refresh,
    start() {
      if (started) return;
      started = true;
      document.addEventListener('visibilitychange', onVisible);
      refresh().finally(schedule);
    },
    // Controle aberto: acompanha só aquela TV, de perto. Devolve como parar.
    watch(id) {
      clearInterval(watchT);
      watchT = setInterval(() => { if (!document.hidden) refreshOne(id); }, 1500);
      const mine = watchT;
      return () => { if (watchT === mine) { clearInterval(watchT); watchT = null; } };
    },
    async send(id, type, args) {
      const tv = tvs.find((x) => x.id === id);
      if (!tv) throw new Error('TV_GONE');
      const cmd = makeCommand(type, args, nextSeq(now(), tv.ack, lastOut[id]));
      if (!cmd) throw new Error('BAD_COMMAND');
      lastOut[id] = cmd.n;
      out[id] = pushCommand(out[id], cmd);
      await api.remoteCmdPut(id, { cmds: out[id] });
      return cmd;
    },
  };
}
