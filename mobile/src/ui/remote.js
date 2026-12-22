// Laços do controle remoto: a TV (host) lê comandos e publica estado; o celular (client) lista TVs e envia comandos.
// A rede fica atrás de `api.remote*` (core/sync.js no app, localStorage na página de exemplo). Regras puras: tv-remote.js.
import { BEAT_MS, BUSY_BEAT_MS, WAKE_EVERY, STALE_READ, KEEPALIVE, Attention, takeCommands, stateSig, cleanState, nextSeq, makeCommand, pushCommand, trackPresence, seeTv, isAlive, validTvId, newTvId } from './tv-remote.js';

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
  let beat = 0, lastSig = '', lastPub = 0, pubT = null, timer = null, stopped = false, readAt = 0, jump = 0;
  let att = null; // alguém olhando? (ver Attention: dormindo, quase não gasta o Firestore)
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
    if (now() - readAt > STALE_READ) lastN = null; // dormiu ou suspendeu: o que está lá é velho, não dispara
    readAt = now();
    const r = takeCommands(doc, lastN);
    lastN = r.lastN;
    for (const cmd of r.cmds) {
      if (att) att.touch(now());
      try { await onCommand(cmd); } catch (e) { console.warn('remote command failed', cmd.t, e); }
    }
    if (r.cmds.length) await publish().catch(() => {}); // confirma (ack) e mostra o efeito sem esperar o batimento
  }
  // Uma leitura por vez: duas ao mesmo tempo executariam o mesmo comando duas vezes.
  let chain = Promise.resolve();
  const pollNow = () => (chain = chain.then(poll, poll));
  async function tick() {
    if (stopped) return;
    if (!enabled()) { att = null; timer = setTimeout(tick, 2000); return; }
    att ||= new Attention(now());
    if (api.remoteWakeGet && att.due(now())) {
      try { if (att.see(await api.remoteWakeGet(), now())) lastPub = 0; } catch { att.failed(now()); }
    }
    const awake = att.awake(now());
    if (awake || getState().st !== 'idle') await pollNow();
    const busy = getState().st !== 'idle';
    const beatEvery = awake ? (busy ? BUSY_BEAT_MS : BEAT_MS) : busy ? BEAT_MS : KEEPALIVE;
    if (!lastPub || now() - lastPub >= beatEvery) await publish().catch(() => {});
    if (stopped) return;
    timer = setTimeout(tick, awake ? (busy ? 1500 : 3000) : 5000); // dormindo e parada, os 5 s são só o relógio local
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
  let searching = false; // só a busca pedida procura de perto numa conta que nunca teve TV
  let seen = {}, tvs = [], timer = null, watchT = null, started = false, wokeAt = 0, openedAt = 0, sentAt = 0;
  const out = {}, lastOut = {};
  const emit = (kind) => { try { onChange && onChange(kind); } catch (e) { console.warn(e); } };
  const listSig = () => tvs.map((x) => x.id).join(',');

  async function refresh() {
    let docs = [];
    try { docs = (await api.remoteTvList()) || []; } catch {}
    const before = listSig();
    const r = trackPresence(seen, docs, now());
    seen = r.seen; tvs = r.alive;
    // Acorda as TVs da conta: ao abrir o app e, com alguma ligada, enquanto ele está na tela. Conta sem TV não grava nada.
    if (api.remoteWakePut && docs.some((d) => d && !d.off) && !document.hidden && now() - wokeAt >= WAKE_EVERY && (tvs.length || now() - openedAt < 60000)) {
      wokeAt = now();
      Promise.resolve(api.remoteWakePut({ at: now() })).catch(() => {});
    }
    emit(before !== listSig() ? 'list' : 'state');
    return tvs;
  }
  // Alguma TV ligada: 25 s. Acabou de abrir e há TV dormindo: 8 s, até ela responder. Conta sem TV ligada: 2 min.
  const nextIn = () => (tvs.length ? 25000 : (Object.keys(seen).length || searching) && now() - openedAt < 60000 ? 5000 : 120000);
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
    timer = setTimeout(async () => { if (!document.hidden) await refresh(); schedule(); }, nextIn());
  }
  const onVisible = () => { if (!document.hidden && started) { openedAt = now(); refresh().finally(schedule); } };

  return {
    tvs: () => tvs,
    get: (id) => tvs.find((x) => x.id === id) || null,
    refresh,
    // A pessoa está esperando uma TV: acorda as da conta e olha de perto por 1 min.
    search() { openedAt = now(); searching = true; return refresh().finally(schedule); },
    start() {
      if (started) return;
      started = true; openedAt = now();
      document.addEventListener('visibilitychange', onVisible);
      refresh().finally(schedule);
    },
    // Controle aberto: acompanha só aquela TV, de perto. Devolve como parar.
    watch(id) {
      const mine = watchT = {};
      // logo depois de um toque, de perto; no resto do tempo a posição anda sozinha na tela
      const next = () => setTimeout(async () => {
        if (watchT !== mine) return;
        if (!document.hidden) await refreshOne(id);
        next();
      }, now() - sentAt < 15000 ? 1500 : 4000);
      next();
      return () => { if (watchT === mine) watchT = null; };
    },
    async send(id, type, args) {
      const tv = tvs.find((x) => x.id === id);
      if (!tv) throw new Error('TV_GONE');
      const cmd = makeCommand(type, args, nextSeq(now(), tv.ack, lastOut[id]));
      if (!cmd) throw new Error('BAD_COMMAND');
      lastOut[id] = cmd.n;
      out[id] = pushCommand(out[id], cmd);
      sentAt = now();
      await api.remoteCmdPut(id, { cmds: out[id] });
      return cmd;
    },
  };
}
