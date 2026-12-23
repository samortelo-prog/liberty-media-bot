// ==========================================
// LIBERTY MEDIA - CONEXIÓN ACTIVA
// ==========================================
// WhatsApp corta y se reconecta varias veces al día, y cada vez crea una
// conexión nueva. Todo lo que envía el bot pasa por aquí, para usar siempre la
// conexión vigente y no una vieja ("Connection Closed").

import { sleep } from './humanDelay.js';

const MAX_WAIT = 90_000;
const RETRY_EVERY = 1_000;

let live = null; // null mientras no haya conexión

export function setLiveSocket(sock) { live = sock; }
export const isConnected = () => live !== null;

export const wa = {
  async sendMessage(jid, content) {
    const deadline = Date.now() + MAX_WAIT;
    while (true) {
      const sock = live;
      try {
        if (!sock) throw new Error('Connection Closed');
        return await sock.sendMessage(jid, content);
      } catch (err) {
        // Solo se reintenta si el problema fue la conexión.
        const lostConnection = sock !== live || /connection/i.test(err.message);
        if (!lostConnection || Date.now() > deadline) throw err;
        await sleep(RETRY_EVERY);
      }
    }
  },
  async sendPresenceUpdate(...args) { return live?.sendPresenceUpdate(...args); },
  updateMediaMessage(...args) { return live?.updateMediaMessage(...args); },
};
