const fs = require('fs');
const path = require('path');
const coreTelegram = require('../core/telegram');
const { TelegramService: CoreTelegramService } = coreTelegram;

const DAY = 86400000;
const PHOTO_MAX = 40 * 1024 * 1024; // imagem maior que isso abre, mas não fica guardada

function createFsThumbCache(dataDir) {
  const thumbDir = path.join(dataDir, 'thumbs');
  fs.mkdirSync(thumbDir, { recursive: true });
  // Fotos do Explorar ("ph…") têm limite de espaço (src/feeds.js): a data do arquivo marca o último uso.
  const isPhoto = (key) => /^ph[LM]_/.test(key);
  return {
    dir: thumbDir,
    onPhoto: null,
    has(key) {
      const file = path.join(thumbDir, key);
      if (!isPhoto(key)) return fs.existsSync(file) ? file : null;
      try {
        if (Date.now() - fs.statSync(file).mtimeMs > DAY) { const now = new Date(); fs.utimes(file, now, now, () => {}); }
        return file;
      } catch { return null; }
    },
    set(key, buf) {
      const file = path.join(thumbDir, key);
      if (isPhoto(key) && buf.length > PHOTO_MAX) return null;
      fs.writeFileSync(file, buf);
      if (isPhoto(key) && this.onPhoto) this.onPhoto();
      return file;
    },
  };
}

class TelegramService extends CoreTelegramService {
  constructor({ store, dataDir }) {
    super({ store, thumbCache: createFsThumbCache(dataDir) });
  }

  // ---- Entrar por QR com a tela do telefone já aberta: os dois usam a mesma conexão, então o QR espera ela ficar pronta
  // (duas ligações ao mesmo tempo se atrapalham). O token não é gravado em lugar nenhum: só vai para a tela.
  login() {
    let done; this._phoneReady = new Promise((r) => { done = r; }); this._phoneOpen = done;
    return super.login().finally(done);
  }
  _ask(kind, extra) {
    if (kind === 'phone' && this._phoneOpen) this._phoneOpen();
    return super._ask(kind, extra);
  }
  async qrLogin() {
    const want = (this._qrWant = {});
    if (this._phoneReady) await Promise.race([this._phoneReady, new Promise((r) => setTimeout(r, 15000).unref())]);
    if (this._qrWant !== want) return false; // desistiu enquanto esperava
    return super.qrLogin();
  }
  qrLoginStop() { this._qrWant = null; super.qrLoginStop(); }

  // Encerra a sessão de outro aparelho. A deste computador nunca: para isso existe "Sair do Telegram".
  async endOtherSession(hash) {
    const s = (await this.listSessions()).find((x) => x.hash === String(hash));
    if (!s) throw new Error('SESSION_GONE');
    if (s.current || !/^-?[1-9]\d*$/.test(s.hash)) throw new Error('SESSION_CURRENT');
    await this.endSession(s.hash);
    return true;
  }
}

module.exports = { ...coreTelegram, TelegramService };
