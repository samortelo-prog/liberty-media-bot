// ==========================================
// LIBERTY MEDIA - SEGUIMIENTOS AUTOMÁTICOS
// ==========================================

import { sessionManager } from './sessions.js';
import { sleep } from './humanDelay.js';
import { NO_RESPONSE_REMINDER, NEXT_DAY_MESSAGE } from './config.js';

const followUpTimers = new Map(); // jid → { timers: [], cancelled: false }

// Si no responde al PRIMER mensaje (el saludo inicial): dos intentos de
// reenganche, y si tampoco contesta al segundo, no se insiste más.
const FIRST_MESSAGE_FOLLOW_UPS = [
  {
    id: 'portfolio_link',
    delay: 10 * 60 * 1000, // 10 minutos
    message:
      'Te invito a que visites nuestra web para que veas información, testimonios y algunos trabajos que hemos concretado: libertymediastudio.com',
  },
  {
    id: 'ask_availability',
    delay: 20 * 60 * 1000, // 20 minutos
    message:
      'tienes un momento hoy para conversar un poco más sobre tu proyecto?',
  },
];

// Si no responde a cualquier OTRA pregunta más adelante (calificación o
// cierre): un único recordatorio genérico, sin avanzar de paso.
const GENERIC_FOLLOW_UPS = [
  {
    id: 'no_response_reminder',
    delay: 18 * 60 * 1000, // punto medio de 15-20 min
    message: NO_RESPONSE_REMINDER,
  },
];

/**
 * Programa los seguimientos de "sin respuesta" para un chat.
 * isFirstMessage=true → usa la secuencia de reenganche (portafolio + disponibilidad).
 * isFirstMessage=false → usa el recordatorio genérico único.
 * Cada seguimiento se envía como máximo una vez por conversación.
 */
export function startFollowUps(sock, jid, { isFirstMessage = false } = {}) {
  cancelFollowUps(jid);

  const sequence = isFirstMessage ? FIRST_MESSAGE_FOLLOW_UPS : GENERIC_FOLLOW_UPS;
  const entry = { timers: [], cancelled: false };
  followUpTimers.set(jid, entry);

  for (const fu of sequence) {
    if (sessionManager.hasSentFollowUp(jid, fu.id)) {
      console.log(`⏭️  Seguimiento "${fu.id}" omitido (ya se envió antes en esta conversación)`);
      continue;
    }

    const t = setTimeout(async () => {
      const current = followUpTimers.get(jid);
      if (!current || current.cancelled) return;
      if (sessionManager.hasSentFollowUp(jid, fu.id)) return; // seguro extra ante condiciones de carrera

      try {
        await sock.sendMessage(jid, { text: fu.message });
        sessionManager.markFollowUpSent(jid, fu.id);
        // Guardarlo en el historial: si contesta "sí", la IA debe saber a qué.
        sessionManager.addMessage(jid, 'assistant', fu.message);
        console.log(`📤 Seguimiento "${fu.id}" enviado a ${jid} (${fu.delay / 60000} min)`);
      } catch (err) {
        console.error(`❌ Error enviando seguimiento a ${jid}:`, err.message);
      }
    }, fu.delay);

    entry.timers.push(t);
  }

  if (!sessionManager.hasSentFollowUp(jid, NEXT_DAY_ID)) {
    sessionManager.setNextDayAt(jid, nextDayTime(Date.now()));
  }

  console.log(`⏱️  Seguimientos programados para ${jid} (${isFirstMessage ? 'reenganche inicial' : 'recordatorio genérico'})`);
}

/**
 * Cancela todos los seguimientos pendientes para un usuario
 * (llamar cuando el usuario responde o agenda llamada)
 */
export function cancelFollowUps(jid) {
  sessionManager.setNextDayAt(jid, null);
  const entry = followUpTimers.get(jid);
  if (!entry) return;

  entry.cancelled = true;
  entry.timers.forEach(clearTimeout);
  followUpTimers.delete(jid);
  console.log(`🛑 Seguimientos cancelados para ${jid}`);
}

// ── Seguimiento del día siguiente ──
const NEXT_DAY_ID = 'next_day';
const HOUR = 60 * 60 * 1000;
const PERU_OFFSET = -5 * HOUR; // Perú no cambia de hora
const SEND_HOUR = 10;          // 10:00 a. m.
const LAST_HOUR = 20;          // si Railway estuvo caído, no enviar de noche

/** 10 a. m. del día siguiente (o de hoy, si escribió de madrugada). */
export function nextDayTime(now) {
  const day = new Date(now + PERU_OFFSET + 18 * HOUR);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), SEND_HOUR) - PERU_OFFSET;
}

let connectedSock = null; // null mientras no haya conexión
export function setFollowUpSocket(sock) {
  connectedSock = sock;
}

let checking = false;
export async function sendDueNextDay(now = Date.now(), pause = 15_000) {
  if (checking || !connectedSock) return;
  const hour = new Date(now + PERU_OFFSET).getUTCHours();
  if (hour < SEND_HOUR || hour >= LAST_HOUR) return;

  checking = true;
  try {
    for (const { jid, next_day_at: dueAt } of sessionManager.getDueNextDay(now)) {
      const isStillDue = sessionManager.getDueNextDay(now).some((row) => row.jid === jid);
      if (!isStillDue || !connectedSock) continue; // contestó mientras tanto

      const session = sessionManager.getOrCreate(jid);
      const skip = session.excluded || session.mode !== 'bot'
        || sessionManager.hasSentFollowUp(jid, NEXT_DAY_ID) || now - dueAt > 48 * HOUR;
      if (skip) {
        sessionManager.setNextDayAt(jid, null);
        continue;
      }
      try {
        await connectedSock.sendMessage(jid, { text: NEXT_DAY_MESSAGE });
        sessionManager.setNextDayAt(jid, null);
        sessionManager.markFollowUpSent(jid, NEXT_DAY_ID);
        sessionManager.addMessage(jid, 'assistant', NEXT_DAY_MESSAGE);
        console.log(`📤 Seguimiento del día siguiente enviado a ${jid}`);
      } catch (err) {
        console.error(`❌ Seguimiento del día siguiente a ${jid}:`, err.message);
      }
      await sleep(pause); // no enviar todos de golpe
    }
  } finally {
    checking = false;
  }
}

setInterval(() => {
  sendDueNextDay().catch((err) => console.error('❌ Seguimientos del día siguiente:', err.message));
}, 60 * 1000);
