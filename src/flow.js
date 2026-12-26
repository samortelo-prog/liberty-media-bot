// ==========================================
// LIBERTY MEDIA - QUÉ RESPONDER
// ==========================================
// Función pura: recibe lo que se sabe del chat y devuelve qué hacer. No envía
// nada ni toca la base de datos, así se puede probar sin WhatsApp.

import {
  GREETING_MESSAGE, HELLO, CTA_MESSAGE, CALL_INTENT_MESSAGE, CALL_INTENT_BROCHURE,
  NO_RESPONSE_REMINDER, isAffirmativeReply, offersCall, containsPhone,
} from './config.js';
import { serviceInfo, crossSellText, SERVICES_GREETING, mixesServices, DEPENDS_ON_SERVICE } from './services.js';

const MAX_TIMES_ASKED = 2;
const MAX_TIMES_ASKED_SERVICE = 4; // sin saber el servicio no se le puede ayudar
const LEAD_FIELDS = [
  'servicio', 'otro_servicio', 'tiene_web', 'rubro', 'objetivo',
  'hizo_publicidad', 'proceso_actual', 'detalle',
];
// Precios publicados en la web. Si la IA dice otro monto, esa frase se quita.
const KNOWN_PRICES = ['500', '890', '990', '1490', '600', '150', '250', '220', '360'];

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
    .filter((s) => (s.match(/S\/\.?\s*[\d.,]+/gi) || []).every((p) => KNOWN_PRICES.includes(p.replace(/\D/g, ''))))
    .join(' ')
    .replace(/^[¡]?(claro|perfecto|entiendo|excelente|por supuesto|qué bueno)( que sí)?[!.,]*\s*/i, '')
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * @returns {{action:'reply'|'call'|'handoff'|'silence', messages:string[], lead:object,
 *            closing?:boolean, farewell?:boolean, brochure?:boolean}}
 */
export function decide({ history, lead: saved = {}, closed = false, firstContact = false, analysis }) {
  const { lastBotMessage, pendingText } = splitHistory(history);
  const lead = { ...saved, asked: { ...saved.asked } };
  for (const field of LEAD_FIELDS) if (analysis?.[field]) lead[field] = analysis[field];
  // Chats que empezaron cuando el bot solo ofrecía páginas web.
  if (!lead.servicio && lead.asked.tiene_web) lead.servicio = 'web';
  if (lead.otro_servicio === lead.servicio) delete lead.otro_servicio;

  const service = serviceInfo(lead.servicio);
  const brochure = !!service.brochure;

  const acceptedCall = offersCall(lastBotMessage) && isAffirmativeReply(pendingText);
  if (acceptedCall || containsPhone(pendingText) || analysis?.intencion === 'llamada') {
    const text = brochure ? `${CALL_INTENT_MESSAGE} ${CALL_INTENT_BROCHURE}` : CALL_INTENT_MESSAGE;
    return { action: 'call', messages: [text], lead, brochure };
  }

  const ask = (field) => { lead.asked[field] = (lead.asked[field] || 0) + 1; };

  if (!analysis) {
    // Sin IA: el saludo se puede enviar igual; lo demás es mejor que lo vea Sam.
    if (!firstContact) return { action: 'silence', messages: [], lead };
    ask(lead.servicio ? 'tiene_web' : 'servicio');
    return { action: 'reply', messages: [lead.servicio ? GREETING_MESSAGE : SERVICES_GREETING], lead };
  }

  const { intencion } = analysis;
  if (intencion === 'inusual') return { action: 'handoff', messages: [], lead };

  const alreadySent = (text) => history.some((m) => m.role === 'assistant' && m.content.includes(text));

  if (intencion === 'despedida' && !firstContact) {
    return alreadySent(NO_RESPONSE_REMINDER)
      ? { action: 'silence', messages: [], lead, farewell: true }
      : { action: 'reply', messages: [NO_RESPONSE_REMINDER], lead, farewell: true };
  }

  const hello = firstContact ? `${HELLO} ` : '';
  let answer = cleanAIText(analysis.respuesta);
  // Sin saber qué busca, no se le recita lo que incluye cada servicio.
  if (!lead.servicio && mixesServices(answer)) answer = DEPENDS_ON_SERVICE;

  // El precio ya termina con una pregunta o con la llamada: no se le suma otra.
  if (intencion === 'precio' && !alreadySent(service.price)) {
    if (!lead.servicio) ask('servicio');
    return { action: 'reply', messages: [hello + service.price], lead };
  }

  const question = closed
    ? null
    : service.questions.find((q) => {
      const max = q.field === 'servicio' ? MAX_TIMES_ASKED_SERVICE : MAX_TIMES_ASKED;
      return !lead[q.field] && (lead.asked[q.field] || 0) < max;
    });
  if (question) ask(question.field);

  const wantsAnswer = ['portafolio', 'consulta', 'precio'].includes(intencion);

  // Saludos exactos cuando solo escribe para pedir información.
  if (firstContact && !wantsAnswer) {
    if (question?.field === 'servicio') return { action: 'reply', messages: [SERVICES_GREETING], lead };
    if (question?.field === 'tiene_web') return { action: 'reply', messages: [GREETING_MESSAGE], lead };
  }

  let lead_in = '';
  if (intencion === 'portafolio') lead_in = service.portfolio;
  else if (wantsAnswer || closed) lead_in = answer || 'Ese detalle depende de cada proyecto.';

  if (question) {
    // Si solo contestó la pregunta anterior, se hace la siguiente sin relleno.
    return { action: 'reply', messages: [hello + (lead_in ? `${lead_in}\n\n` : '') + question.text], lead };
  }

  if (!closed) {
    const messages = wantsAnswer ? [hello + lead_in, service.close] : [service.close];
    return { action: 'reply', messages, lead, closing: true, brochure };
  }

  // Ya calificado: responde y, una sola vez, menciona otro servicio que le
  // sirva. Las demás veces ofrece la llamada, sin repetirla dos veces seguidas.
  const extra = lead.crossSold ? '' : crossSellText(lead);
  if (extra) lead.crossSold = true;
  const ending = extra || (lastBotMessage.includes(CTA_MESSAGE) ? '' : CTA_MESSAGE);
  return { action: 'reply', messages: [[lead_in, ending].filter(Boolean).join('\n\n')], lead };
}
