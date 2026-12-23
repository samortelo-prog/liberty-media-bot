// ==========================================
// LIBERTY MEDIA - SEGUIMIENTOS AUTOMÁTICOS
// ==========================================
// Se guardan en la base de datos, así no se pierden si WhatsApp se reconecta o
// Railway se reinicia. Cada 20 segundos se envían los que ya tocan.

import { sessionManager } from './sessions.js';
import { isConnected, wa } from './connection.js';
import { NO_RESPONSE_REMINDER, NEXT_DAY_MESSAGE } from './config.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// Si no responde al PRIMER mensaje del bot
const FIRST_MESSAGE_FOLLOW_UPS = [
  { id: 'portfolio_link', delay: 10 * MINUTE },
  { id: 'ask_availability', delay: 20 * MINUTE },
];
// Si deja de responder más adelante
const GENERIC_FOLLOW_UPS = [{ id: 'no_response_reminder', delay: 18 * MINUTE }];
const NEXT_DAY_ID = 'next_day';

const MESSAGES = {
  portfolio_link:
    'Te invito a que visites nuestra web para que veas información, testimonios y algunos trabajos que hemos concretado: libertymediastudio.com',
  ask_availability: 'tienes un momento hoy para conversar un poco más sobre tu proyecto?',
  no_response_reminder: NO_RESPONSE_REMINDER,
  [NEXT_DAY_ID]: NEXT_DAY_MESSAGE,
};

const MAX_LATE = 1 * HOUR;            // si el bot estuvo caído más que esto, ya no se envía
const MAX_LATE_NEXT_DAY = 48 * HOUR;
const GAP_SAME_CLIENT = 5 * MINUTE;   // para no mandar dos juntos si se atrasaron

const PERU_OFFSET = -5 * HOUR; // Perú no cambia de hora
const SEND_HOUR = 10;          // el del día siguiente sale a las 10:00 a. m.
const LAST_HOUR = 20;          // y nunca después de las 8 p. m.

/** 10 a. m. del día siguiente (o de hoy, si escribió de madrugada). */
export function nextDayTime(now) {
  const day = new Date(now + PERU_OFFSET + 18 * HOUR);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), SEND_HOUR) - PERU_OFFSET;
}

/** Programa los seguimientos de un chat. Cada uno se envía una sola vez. */
export function startFollowUps(jid, { isFirstMessage = false, now = Date.now() } = {}) {
  cancelFollowUps(jid);
  const sequence = isFirstMessage ? FIRST_MESSAGE_FOLLOW_UPS : GENERIC_FOLLOW_UPS;
  const planned = [
    ...sequence.map(({ id, delay }) => ({ id, dueAt: now + delay })),
    { id: NEXT_DAY_ID, dueAt: nextDayTime(now) },
  ].filter(({ id }) => !sessionManager.hasSentFollowUp(jid, id));

  for (const { id, dueAt } of planned) sessionManager.addFollowUp(jid, id, dueAt);
  console.log(`⏱️ Seguimientos programados para ${jid}: ${planned.map((f) => f.id).join(', ')}`);
}

/** Cancela los pendientes: el cliente contestó, o el chat se pausó. */
export function cancelFollowUps(jid) {
  sessionManager.clearFollowUps(jid);
}

function shouldDrop({ jid, id, due_at: dueAt }, now) {
  const session = sessionManager.getOrCreate(jid);
  const maxLate = id === NEXT_DAY_ID ? MAX_LATE_NEXT_DAY : MAX_LATE;
  return session.excluded || session.mode !== 'bot'
    || session.sentFollowUps.includes(id) || now - dueAt > maxLate;
}

let checking = false;
export async function sendDueFollowUps(now = Date.now()) {
  if (checking || !isConnected()) return;
  checking = true;
  try {
    const hour = new Date(now + PERU_OFFSET).getUTCHours();
    const isDaytime = hour >= SEND_HOUR && hour < LAST_HOUR;

    for (const row of sessionManager.getDueFollowUps(now)) {
      const { jid, id } = row;
      if (id === NEXT_DAY_ID && !isDaytime) continue;
      // Pudo contestar, o aplazarse, mientras se enviaban los anteriores.
      if (!sessionManager.isFollowUpDue(jid, id, now)) continue;
      if (shouldDrop(row, now)) {
        sessionManager.removeFollowUp(jid, id);
        continue;
      }
      try {
        await wa.sendMessage(jid, { text: MESSAGES[id] });
        sessionManager.removeFollowUp(jid, id);
        sessionManager.markFollowUpSent(jid, id);
        sessionManager.postponeFollowUps(jid, now + GAP_SAME_CLIENT);
        // Al historial: si contesta "sí", la IA debe saber a qué.
        sessionManager.addMessage(jid, 'assistant', MESSAGES[id]);
        console.log(`📤 Seguimiento "${id}" enviado a ${jid}`);
      } catch (err) {
        console.error(`❌ Seguimiento "${id}" a ${jid}, se reintentará: ${err.message}`);
      }
    }
  } finally {
    checking = false;
  }
}

setInterval(() => {
  sendDueFollowUps().catch((err) => console.error('❌ Seguimientos:', err.message));
}, 20 * 1000);
