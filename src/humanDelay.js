// ==========================================
// LIBERTY MEDIA - TIEMPO DE RESPUESTA
// ==========================================
// Todo se mide desde que llegó el primer mensaje sin contestar, así que lo que
// tarde la IA o un audio ya está incluido. Máximo: 1 minuto.

export const TIMING = {
  minReply: 25_000,    // nunca antes de 25 s
  maxReply: 45_000,    // normalmente no después de 45 s
  quiet: 4_000,        // silencio para asumir que terminó de escribir
  lastChange: 38_000,  // después de esto ya no se rehace la respuesta
  typing: 5_000,       // "escribiendo..." antes de enviar
  betweenMessages: 2_500,
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(ms, 0)));

export function pickReplyTime(firstAt) {
  const { minReply, maxReply } = TIMING;
  return firstAt + minReply + Math.random() * (maxReply - minReply);
}

export async function showTyping(sock, jid, on) {
  try { await sock.sendPresenceUpdate(on ? 'composing' : 'paused', jid); } catch (_) {}
}
