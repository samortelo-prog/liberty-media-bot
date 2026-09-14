// ==========================================
// LIBERTY MEDIA - MANEJADOR DE MENSAJES
// ==========================================

import { getAIResponse, classifyMessage } from './ai.js';
import { sessionManager } from './sessions.js';
import { startFollowUps, cancelFollowUps } from './followUps.js';
import { registerMessage, clearBuffer } from './messageBuffer.js';
import { humanDelay } from './humanDelay.js';
import { transcribeAudio, isAudioMessage } from './audioTranscriber.js';
import { existsSync } from 'fs';
import { OWNER_PHONE, STOP_KEYWORDS, matchesResumeKeyword, CALL_INTENT_MESSAGE, CLOSE_MESSAGE, GREETING_MESSAGE, QUALIFYING_MESSAGE, isAffirmativeReply, containsLink } from './config.js';

// Brochure que se manda después de 2-3 intercambios reales (no en el primer contacto). Súbelo a esta ruta.
const BROCHURE_PATH = './assets/Desarrollo Web.pdf';

// ── Mensaje enviado por el dueño desde su celular ──
// Pausa el bot automáticamente en ese chat
export async function handleOwnerMessage(sock, message) {
  const jid = message.key.remoteJid;
  if (!jid) return;

  const text =
    message.message?.conversation ||
    message.message?.extendedTextMessage?.text || '';

  // Ignorar mensajes enviados a sí mismo o al dueño (notificaciones del bot)
  const ownerJid = `${OWNER_PHONE}@s.whatsapp.net`;
  if (jid === ownerJid) return;

  // Ignorar si el texto es una notificación automática del bot
  if (text.includes('🔔 Nuevo cliente') || text.includes('🤖 Bot reactivado')) return;

  const session = sessionManager.getOrCreate(jid);

  // Si el dueño le escribe primero a un número con el que el bot todavía no
  // había interactuado (session.started === false), es un cliente existente
  // o una conversación personal tuya, no un lead nuevo — se excluye para
  // siempre: el bot nunca la toca, ni con la palabra "bot".
  if (!session.started && !session.excluded) {
    sessionManager.setExcluded(jid, true);
    console.log(`🚫 ${jid} excluido para siempre — le escribiste tú primero, antes de que el bot interactuara`);
    return;
  }

  if (session.excluded) return;

  // Si el dueño escribe "bot" en el chat, reactiva el bot
  if (matchesResumeKeyword(text)) {
    clearBuffer(jid);
    sessionManager.setMode(jid, 'bot');
    console.log(`🤖 Bot reactivado por el dueño en ${jid}`);
    return;
  }

  // Cualquier otro mensaje del dueño en chat de cliente → pausar
  if (session.mode === 'bot') {
    clearBuffer(jid);
    cancelFollowUps(jid);
    sessionManager.setMode(jid, 'paused');
    console.log(`⏸️ Dueño escribió en ${jid} → bot pausado automáticamente`);
  }
}

// ── Mensaje de un cliente ──
export async function handleMessage(sock, message) {
  const jid = message.key.remoteJid;
  const session = sessionManager.getOrCreate(jid);
  const mode = session.mode;

  // Chat excluido para siempre (Sam le escribió primero, antes de que el bot
  // interactuara) — no se procesa nada, ni se responde, ni se notifica.
  if (session.excluded) return;

  let text = '';
  let isAudio = false;

  if (isAudioMessage(message)) {
    isAudio = true;
    const transcribed = await transcribeAudio(sock, message);
    if (!transcribed) {
      await humanDelay(sock, jid, 'corto');
      await sock.sendMessage(jid, {
        text: 'No pude escuchar bien el audio, ¿me lo escribes? :)',
      });
      return;
    }
    text = transcribed;
    console.log(`🎙️ [${jid}] Audio → "${text}"`);
  } else {
    text =
      message.message?.conversation ||
      message.message?.extendedTextMessage?.text ||
      message.message?.imageMessage?.caption || '';
    if (!text.trim()) return;
    text = text.trim();
  }

  console.log(`📩 [${jid}] [${mode}] → "${text}"`);

  // Comando manual para pausar desde el mismo WhatsApp del bot
  if (STOP_KEYWORDS.includes(text)) {
    clearBuffer(jid);
    cancelFollowUps(jid);
    sessionManager.setMode(jid, 'paused');
    console.log(`⏸️ Bot pausado manualmente en ${jid}`);
    return;
  }

  // Si está pausado o con llamada agendada, solo una palabra de reactivación
  // (palabra completa, no substring) lo vuelve a encender. Este chequeo va
  // SOLO acá adentro — si estuviera antes, cualquier mensaje normal que
  // contenga "auto" (ej. "tengo una automotriz") apagaría el flujo normal
  // sin querer, cortando la conversación sin responder nada.
  if (mode === 'paused' || mode === 'call_scheduled') {
    if (matchesResumeKeyword(text)) {
      sessionManager.setMode(jid, 'bot');
      console.log(`🤖 Bot reactivado por el cliente en ${jid}`);
    } else {
      console.log(`⏸️ Ignorado (modo: ${mode})`);
    }
    return;
  }

  // Audios: directo sin buffer
  if (isAudio) {
    await processMessage(sock, message, jid, text);
    return;
  }

  // Textos: acumular con buffer
  registerMessage(jid, text, async (accumulated) => {
    console.log(`✅ [${jid}] Buffer listo: "${accumulated}"`);
    await processMessage(sock, message, jid, accumulated);
  });
}

// Evita que dos mensajes del mismo chat (ej. un audio y un texto casi al
// mismo tiempo) se procesen en paralelo y pisen el estado de la sesión
// (dos saludos, dos respuestas, etc).
const processingJids = new Set();

// Si llega un mensaje nuevo del cliente MIENTRAS ya se está procesando el
// anterior (algo común: el bot tarda 30+ segundos en responder por el delay
// humano, y el cliente escribe algo más en ese rato), antes se descartaba en
// silencio y nunca se respondía. Ahora se encola y se procesa apenas termina
// el mensaje en curso, en vez de perderse.
const pendingWhileProcessing = new Map(); // jid → { message, text }

// El delay humano (2+ minutos) deja una ventana larga en la que Sam puede
// escribirle manualmente al cliente mientras el bot todavía está "pensando"
// su respuesta. Sin este chequeo, el bot terminaba mandando su mensaje fijo
// igual, encima de lo que Sam ya había contestado. Se revisa el estado
// FRESCO (no el que se leyó al principio) justo antes de cada envío.
function shouldAbortSend(jid) {
  const current = sessionManager.getOrCreate(jid);
  return current.excluded || current.mode !== 'bot';
}

// ── Procesa el mensaje final acumulado ──
async function processMessage(sock, message, jid, text) {
  if (processingJids.has(jid)) {
    console.log(`⏳ [${jid}] Ocupado procesando otro mensaje, se encola: "${text}"`);
    const prev = pendingWhileProcessing.get(jid);
    const mergedText = prev ? `${prev.text} ${text}` : text;
    pendingWhileProcessing.set(jid, { message, text: mergedText });
    return;
  }
  processingJids.add(jid);

  const session = sessionManager.getOrCreate(jid);
  console.log(`🔵 processMessage iniciado para ${jid}, started=${session.started}`);

  cancelFollowUps(jid);

  try {
    sessionManager.addMessage(jid, 'user', text);

    // Prioridad máxima, incluso por encima de la intención de llamada: si el
    // cliente manda un link (para que veamos su página, redes, etc.), el bot
    // NO responde nada — se pausa el chat completamente y te avisa para que
    // respondas tú directamente.
    if (containsLink(text)) {
      sessionManager.setStarted(jid);
      sessionManager.setMode(jid, 'paused');
      cancelFollowUps(jid);
      await notifyOwnerLinkReceived(sock, jid, message.pushName, text);
      console.log(`🔗 Link recibido de ${jid}, chat pausado a la espera de que respondas`);
      return;
    }

    // Si el último mensaje del bot fue el cierre fijo, o el CTA que también
    // termina ofreciendo agendar ("¿Le parece bien si agendamos una
    // llamada?"), una respuesta afirmativa corta ("sí", "dale", "ok"...) ya
    // cuenta como intención de llamada, aunque no mencione "llamar" — el
    // clasificador de IA por sí solo no tiene ese contexto porque solo evalúa
    // el mensaje suelto. Se compara por si contiene la frase clave (no exacto)
    // porque el CTA lo redacta la IA y puede variar levemente.
    const historyBeforeThis = sessionManager.getHistory(jid);
    const lastAssistantMsg = [...historyBeforeThis].reverse().find((m) => m.role === 'assistant');
    const lastAssistantOfferedCall = (lastAssistantMsg?.content || '').toLowerCase().includes('agendamos una llamada')
      || lastAssistantMsg?.content === CLOSE_MESSAGE;
    const isAffirmativeAfterClose = lastAssistantOfferedCall && isAffirmativeReply(text);

    // Prioridad absoluta, por encima de cualquier otra cosa: si el lead muestra
    // intención de llamada (en cualquier punto, incluso en su primer mensaje),
    // el bot NUNCA confirma horario ni sigue calificando — manda siempre el
    // mismo texto fijo + el PDF, y te notifica a ti para que definas la hora.
    // Esto, "mensaje inusual", y "pregunta puntual" van en la misma llamada a
    // la IA (classifyMessage) para no multiplicar latencia/costo.
    let callInUserMsg = isAffirmativeAfterClose;
    let isUnusual = false;
    let isQuestion = false;
    if (!callInUserMsg) {
      const classification = await classifyMessage(text);
      callInUserMsg = classification.callIntent;
      isUnusual = classification.unusual;
      isQuestion = classification.isQuestion;
    }

    if (callInUserMsg) {
      const sent = await sendCallIntentReply(sock, jid);
      if (!sent) return; // Sam ya intervino manualmente mientras se esperaba
      sessionManager.addMessage(jid, 'assistant', CALL_INTENT_MESSAGE);
      sessionManager.setStarted(jid);
      await notifyOwnerCallScheduled(sock, jid, message.pushName, text);
      sessionManager.setMode(jid, 'call_scheduled');
      cancelFollowUps(jid);
      console.log(`📞 Intención de llamada de ${jid}, bot pausado a la espera de que confirmes`);
      return;
    }

    // Mensaje fuera de lo común: el cliente se explaya de más, se queja, o
    // pregunta/cuenta algo que no tiene nada que ver con una respuesta
    // puntual o con agendar. El bot no responde nada — se pausa el chat y se
    // te notifica para que respondas tú.
    if (isUnusual) {
      sessionManager.setStarted(jid);
      sessionManager.setMode(jid, 'paused');
      cancelFollowUps(jid);
      await notifyOwnerUnusualMessage(sock, jid, message.pushName, text);
      console.log(`⚠️ Mensaje inusual de ${jid}, chat pausado a la espera de que respondas`);
      return;
    }

    const wasFirstMessage = !session.started;

    // Pregunta puntual (portafolio, precio, funcionalidades, etc.) en vez de
    // (o además de) contestar lo que se le preguntó — en CUALQUIER paso,
    // incluso el primer mensaje. Antes el bot ignoraba esto y mandaba el
    // texto fijo del paso igual (ej. alguien pedía el portafolio y el bot
    // respondía el saludo genérico). Ahora responde la IA con las reglas del
    // SYSTEM_PROMPT (que ya sabe compartir el link, dar el precio, etc.), y
    // el paso del flujo NO avanza — así la próxima respuesta real sigue
    // donde se quedó.
    if (isQuestion) {
      if (wasFirstMessage) sessionManager.setStarted(jid);
      console.log(`❓ Pregunta puntual de ${jid}, respondiendo con IA sin avanzar de paso`);
      const response = await getAIResponse(session.history, text);
      sessionManager.addMessage(jid, 'assistant', response);
      await humanDelay(sock, jid, response);
      if (shouldAbortSend(jid)) {
        console.log(`🚫 Envío abortado para ${jid} — interviniste manualmente mientras el bot esperaba`);
        return;
      }
      await sock.sendMessage(jid, { text: response });
      console.log(`📤 Respuesta enviada a ${jid}`);

      // Si la respuesta ya incluyó el link del portafolio, el seguimiento de
      // "no respondió al primer mensaje" que reenvía ese mismo link (a los 15
      // min) ya no tiene sentido — se marca como enviado para que el sistema
      // de seguimientos salte directo al siguiente (la pregunta de
      // disponibilidad a los 30 min).
      if (response.toLowerCase().includes('libertymediastudio.com')) {
        sessionManager.markFollowUpSent(jid, 'portfolio_link');
        console.log(`⏭️  Seguimiento "portfolio_link" saltado para ${jid} (ya se compartió el link)`);
      }

      if (wasFirstMessage) {
        await notifyOwner(sock, jid, message.pushName, text);
        startFollowUps(sock, jid, { isFirstMessage: true });
      } else {
        startFollowUps(sock, jid);
      }
      return;
    }

    // De acá en adelante, el mensaje es una respuesta directa (o un saludo
    // genérico) — avanza el flujo fijo según el paso en el que esté el chat.
    const step = sessionManager.getStep(jid);

    if (step === 0) {
      // Paso 1: saludo fijo + notificar al dueño
      sessionManager.setStarted(jid);
      sessionManager.setStep(jid, 1);

      await humanDelay(sock, jid, GREETING_MESSAGE);
      if (shouldAbortSend(jid)) {
        console.log(`🚫 Saludo abortado para ${jid} — interviniste manualmente mientras el bot esperaba`);
        return;
      }
      await sock.sendMessage(jid, { text: GREETING_MESSAGE });
      console.log(`📤 Saludo enviado a ${jid}`);

      sessionManager.addMessage(jid, 'assistant', GREETING_MESSAGE);

      await notifyOwner(sock, jid, message.pushName, text);
      startFollowUps(sock, jid, { isFirstMessage: true });
      return;
    }

    let response;
    if (step === 1) {
      response = QUALIFYING_MESSAGE;
      sessionManager.setStep(jid, 2);
      console.log(`📌 Pregunta de calificación fija para ${jid}`);
    } else if (step === 2) {
      response = CLOSE_MESSAGE;
      sessionManager.setStep(jid, 3);
      console.log(`📌 Cierre fijo para ${jid}`);
    } else {
      console.log(`🤖 Llamando a OpenAI para ${jid}...`);
      response = await getAIResponse(session.history, text);
      console.log(`✅ OpenAI respondió: "${response?.substring(0, 50)}"`);
    }
    sessionManager.addMessage(jid, 'assistant', response);

    await humanDelay(sock, jid, response);
    if (shouldAbortSend(jid)) {
      console.log(`🚫 Envío abortado para ${jid} — interviniste manualmente mientras el bot esperaba`);
      return;
    }
    await sock.sendMessage(jid, { text: response });
    console.log(`📤 Respuesta enviada a ${jid}`);

    // Brochure: se adjunta junto con el mensaje de cierre, una sola vez por
    // conversación (sendBrochureIfNeeded revisa el flag antes de mandar).
    if (step >= 2) {
      await sendBrochureIfNeeded(sock, jid);
    }

    startFollowUps(sock, jid);

  } catch (error) {
    console.error(`❌ Error con ${jid}:`, error.message);
    console.error(error.stack);
    try {
      await sock.sendMessage(jid, {
        text: 'Perdona, algo falló. ¿Me repites? :)',
      });
    } catch (_) {}
  } finally {
    processingJids.delete(jid);

    // Si llegó algo mientras estábamos ocupados, procesarlo ahora.
    const queued = pendingWhileProcessing.get(jid);
    if (queued) {
      pendingWhileProcessing.delete(jid);
      processMessage(sock, queued.message, jid, queued.text).catch((err) =>
        console.error(`❌ Error procesando mensaje en cola para ${jid}:`, err.message)
      );
    }
  }
}

// ── Envía el brochure UNA sola vez por conversación. Antes cada llamador
// (cierre, intención de llamada) lo mandaba por su cuenta sin fijarse si ya
// se había mandado antes — eso causaba que a veces se enviara el PDF dos
// veces (ej. cierre a los 3 mensajes, y de nuevo si después dicen "sí" o
// muestran intención de llamada). Ahora todo pasa por acá. ──
async function sendBrochureIfNeeded(sock, jid) {
  if (sessionManager.hasSentFollowUp(jid, 'brochure')) return;
  if (existsSync(BROCHURE_PATH)) {
    try {
      await sock.sendMessage(jid, {
        document: { url: BROCHURE_PATH },
        fileName: 'Desarrollo Web - Liberty Media.pdf',
        mimetype: 'application/pdf',
      });
      console.log(`📄 Brochure enviado a ${jid}`);
    } catch (err) {
      console.error(`⚠️ No se pudo enviar el brochure a ${jid}:`, err.message);
    }
  } else {
    console.log(`⏭️  Brochure omitido (no existe ${BROCHURE_PATH})`);
  }
  sessionManager.markFollowUpSent(jid, 'brochure');
}

// ── Respuesta fija (texto exacto, nunca generado por IA) + PDF cuando el
// lead muestra intención de llamada. Devuelve false si se abortó porque Sam
// ya había intervenido manualmente mientras se esperaba el delay. ──
async function sendCallIntentReply(sock, jid) {
  await humanDelay(sock, jid, CALL_INTENT_MESSAGE);
  if (shouldAbortSend(jid)) {
    console.log(`🚫 Mensaje de intención de llamada abortado para ${jid} — interviniste manualmente mientras el bot esperaba`);
    return false;
  }
  await sock.sendMessage(jid, { text: CALL_INTENT_MESSAGE });
  console.log(`📤 Mensaje de intención de llamada enviado a ${jid}`);
  await sendBrochureIfNeeded(sock, jid);
  return true;
}

// ── Notificar al dueño que hay que confirmar una cita/llamada ──
async function notifyOwnerCallScheduled(sock, clientJid, clientName, clientMessage) {
  if (!OWNER_PHONE) return;
  const ownerJid = `${OWNER_PHONE}@s.whatsapp.net`;
  const clientNumber = clientJid.replace('@s.whatsapp.net', '');
  const name = clientName || 'Sin nombre';
  try {
    await sock.sendMessage(ownerJid, {
      text:
        `📞 Cita por confirmar\n\n` +
        `👤 ${name}\n` +
        `📞 wa.me/${clientNumber}\n` +
        `💬 "${clientMessage}"\n\n` +
        `Confirma con el cliente el horario de la llamada.`,
    });
  } catch (err) {
    console.error('⚠️ No se pudo notificar la cita al dueño:', err.message);
  }
}

// ── Notificar al dueño que un cliente mandó un link (chat pausado) ──
async function notifyOwnerLinkReceived(sock, clientJid, clientName, clientMessage) {
  if (!OWNER_PHONE) return;
  const ownerJid = `${OWNER_PHONE}@s.whatsapp.net`;
  const clientNumber = clientJid.replace('@s.whatsapp.net', '');
  const name = clientName || 'Sin nombre';
  try {
    await sock.sendMessage(ownerJid, {
      text:
        `🔗 Cliente envió un link\n\n` +
        `👤 ${name}\n` +
        `📞 wa.me/${clientNumber}\n` +
        `💬 "${clientMessage}"\n\n` +
        `El bot está pausado en este chat — respóndele tú directamente. Escribe "bot" ahí para reactivarlo.`,
    });
  } catch (err) {
    console.error('⚠️ No se pudo notificar el link al dueño:', err.message);
  }
}

// ── Notificar al dueño que llegó un mensaje fuera de lo común (chat pausado) ──
async function notifyOwnerUnusualMessage(sock, clientJid, clientName, clientMessage) {
  if (!OWNER_PHONE) return;
  const ownerJid = `${OWNER_PHONE}@s.whatsapp.net`;
  const clientNumber = clientJid.replace('@s.whatsapp.net', '');
  const name = clientName || 'Sin nombre';
  try {
    await sock.sendMessage(ownerJid, {
      text:
        `⚠️ Mensaje fuera de lo común\n\n` +
        `👤 ${name}\n` +
        `📞 wa.me/${clientNumber}\n` +
        `💬 "${clientMessage}"\n\n` +
        `El bot está pausado en este chat — respóndele tú directamente. Escribe "bot" ahí para reactivarlo.`,
    });
  } catch (err) {
    console.error('⚠️ No se pudo notificar el mensaje inusual al dueño:', err.message);
  }
}

// ── Notificar al dueño ──
async function notifyOwner(sock, clientJid, clientName, firstMessage) {
  if (!OWNER_PHONE) return;
  const ownerJid = `${OWNER_PHONE}@s.whatsapp.net`;
  const clientNumber = clientJid.replace('@s.whatsapp.net', '');
  const name = clientName || 'Sin nombre';
  try {
    await sock.sendMessage(ownerJid, {
      text:
        `🔔 Nuevo cliente\n\n` +
        `👤 ${name}\n` +
        `📞 wa.me/${clientNumber}\n` +
        `💬 "${firstMessage}"`,
    });
  } catch (err) {
    console.error('⚠️ No se pudo notificar al dueño:', err.message);
  }
}
