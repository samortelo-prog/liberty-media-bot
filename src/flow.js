// ==========================================
// LIBERTY MEDIA - QUÉ RESPONDER
// ==========================================
// Función pura: recibe lo que se sabe del chat y devuelve qué hacer. No envía
// nada ni toca la base de datos, así se puede probar sin WhatsApp.

import {
  GREETING_MESSAGE, HELLO, QUALIFYING_QUESTIONS, CLOSE_MESSAGE, PRICE_MESSAGE,
  PORTFOLIO_MESSAGE, CTA_MESSAGE, CALL_INTENT_MESSAGE, NO_RESPONSE_REMINDER,
  isAffirmativeReply, offersCall, containsPhone,
} from './config.js';

const MAX_TIMES_ASKED = 2;
const LEAD_FIELDS = ['tiene_web', 'rubro', 'objetivo', 'detalle'];

/** Última respuesta del bot y lo que el cliente escribió después. */
export function splitHistory(history) {
  const i = history.findLastIndex((m) => m.role === 'assistant');
  return {
    lastBotMessage: i >= 0 ? history[i].content : '',
    pendingText: history.slice(i + 1).map((m) => m.content).join('\n'),
  };
}

/** Quita de un texto de la IA lo que nunca debe salir. */
export function cleanAIText(text) {
  const sentences = (text || '').trim().match(/[^.!?\n]+(?:[.!?]+(?=\s|$)|[.!?]+(?=\S)[^.!?\s]*)*[.!?]*/g) || [];
  return sentences
    .map((s) => s.trim())
    .filter((s) => s && !/[?¿]/.test(s))
    .filter((s) => !/presupuesto|te llam(o|amos|aré|aremos)|agend/i.test(s))
    .filter((s) => (s.match(/S\/\.?\s*[\d.,]+/gi) || []).every((p) => p.replace(/\D/g, '') === '500'))
    .join(' ')
    .replace(/^[¡]?(claro|perfecto|entiendo|excelente|por supuesto|qué bueno)( que sí)?[!.,]*\s*/i, '')
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * @returns {{action:'reply'|'call'|'handoff'|'silence', messages:string[], lead:object,
 *            closing?:boolean, farewell?:boolean}}
 */
export function decide({ history, lead: saved = {}, closed = false, firstContact = false, analysis }) {
  const { lastBotMessage, pendingText } = splitHistory(history);
  const lead = { ...saved, asked: { ...saved.asked } };
  for (const field of LEAD_FIELDS) if (analysis?.[field]) lead[field] = analysis[field];

  const acceptedCall = offersCall(lastBotMessage) && isAffirmativeReply(pendingText);
  if (acceptedCall || containsPhone(pendingText) || analysis?.intencion === 'llamada') {
    return { action: 'call', messages: [CALL_INTENT_MESSAGE], lead };
  }

  if (!analysis) {
    // Sin IA: el saludo se puede enviar igual; lo demás es mejor que lo vea Sam.
    if (!firstContact) return { action: 'silence', messages: [], lead };
    lead.asked.tiene_web = 1;
    return { action: 'reply', messages: [GREETING_MESSAGE], lead };
  }

  const { intencion } = analysis;
  if (intencion === 'inusual') return { action: 'handoff', messages: [], lead };

  if (intencion === 'despedida' && !firstContact) {
    const alreadySaid = history.some((m) => m.role === 'assistant' && m.content === NO_RESPONSE_REMINDER);
    return alreadySaid
      ? { action: 'silence', messages: [], lead, farewell: true }
      : { action: 'reply', messages: [NO_RESPONSE_REMINDER], lead, farewell: true };
  }

  const hello = firstContact ? `${HELLO} ` : '';
  const alreadyQuoted = history.some((m) => m.role === 'assistant' && m.content.includes(PRICE_MESSAGE));
  const answer = cleanAIText(analysis.respuesta);

  // El precio ya termina ofreciendo la llamada: no se le suma otra pregunta.
  if (intencion === 'precio' && !alreadyQuoted) {
    return { action: 'reply', messages: [hello + PRICE_MESSAGE], lead };
  }

  const question = closed
    ? null
    : QUALIFYING_QUESTIONS.find((q) => !lead[q.field] && (lead.asked[q.field] || 0) < MAX_TIMES_ASKED);
  if (question) lead.asked[question.field] = (lead.asked[question.field] || 0) + 1;

  const wantsAnswer = ['portafolio', 'consulta', 'precio'].includes(intencion);

  // Saludo exacto cuando solo escribe para pedir información.
  if (firstContact && !wantsAnswer && question?.field === 'tiene_web') {
    return { action: 'reply', messages: [GREETING_MESSAGE], lead };
  }

  let lead_in = '';
  if (intencion === 'portafolio') lead_in = PORTFOLIO_MESSAGE;
  else if (wantsAnswer || closed) lead_in = answer || 'Ese detalle depende de cada proyecto.';
  else if (question && !firstContact) {
    const t = cleanAIText(analysis.transicion);
    lead_in = t.length <= 70 ? t : '';
  }

  if (question) {
    const separator = wantsAnswer ? '\n\n' : ' ';
    return { action: 'reply', messages: [(hello + (lead_in ? lead_in + separator : '') + question.text).trim()], lead };
  }

  if (!closed) {
    const messages = wantsAnswer ? [hello + lead_in, CLOSE_MESSAGE] : [CLOSE_MESSAGE];
    return { action: 'reply', messages, lead, closing: true };
  }

  // Ya calificado: responde y ofrece la llamada, sin repetirla dos veces seguidas.
  const text = lastBotMessage.includes(CTA_MESSAGE) ? lead_in : `${lead_in}\n\n${CTA_MESSAGE}`;
  return { action: 'reply', messages: [text], lead };
}
