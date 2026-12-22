// ==========================================
// LIBERTY MEDIA - MANEJADOR DE MENSAJES
// ==========================================
// Cada mensaje del cliente se guarda al llegar. Un único proceso por chat
// espera a que termine de escribir, lee la conversación completa, decide
// (flow.js) y responde una sola vez a todo lo pendiente.

import { existsSync } from 'fs';
import { analyzeChat } from './ai.js';
import { decide } from './flow.js';
import { SERVICES, serviceInfo, suggestService } from './services.js';
import { sessionManager } from './sessions.js';
import { startFollowUps, cancelFollowUps } from './followUps.js';
import { TIMING, sleep, pickReplyTime, showTyping } from './humanDelay.js';
import { transcribeAudio, isAudioMessage } from './audioTranscriber.js';
import { OWNER_PHONE, STOP_KEYWORDS, matchesResumeKeyword, containsLink } from './config.js';

const BROCHURE_PATH = './assets/Desarrollo Web.pdf';
const OWNER_JID = `${OWNER_PHONE}@s.whatsapp.net`;

// jid → { firstAt, lastAt, version, running, sock, name }
const chats = new Map();

// Los chats que nacen de un anuncio de Facebook o Instagram traen una marca.
// Hoy todos los anuncios son de páginas web; si cambian, se cambia aquí.
const AD_SERVICE = 'web';
function comesFromAd(content) {
  return Object.values(content).some((part) => {
    const ctx = part?.contextInfo;
    return ctx?.externalAdReply?.sourceType === 'ad'
      || !!ctx?.externalAdReply?.ctwaClid
      || /ctwa|(^|_)ads?$/i.test(ctx?.entryPointConversionSource || ctx?.conversionSource || '');
  });
}

const isBotActive = (jid) => {
  const s = sessionManager.getOrCreate(jid);
  return !s.excluded && s.mode === 'bot';
};

// ── Mensaje enviado por el dueño desde su celular: pausa el bot en ese chat ──
export async function handleOwnerMessage(sock, message) {
  const jid = message.key.remoteJid;
  if (!jid || jid === OWNER_JID) return;

  const text =
    message.message?.conversation ||
    message.message?.extendedTextMessage?.text || '';

  const session = sessionManager.getOrCreate(jid);
  if (session.excluded) return;

  // Si Sam le escribe primero a alguien con quien el bot nunca habló, es un
  // cliente existente o un chat personal: el bot no lo toca nunca.
  if (!session.started) {
    sessionManager.setExcluded(jid, true);
    return;
  }

  if (matchesResumeKeyword(text)) {
    sessionManager.setMode(jid, 'bot');
    return;
  }

  if (session.mode === 'bot') {
    cancelFollowUps(jid);
    sessionManager.setMode(jid, 'paused');
    console.log(`⏸️ Dueño escribió en ${jid} → bot pausado`);
  }
}

// ── Mensaje de un cliente ──
export async function handleMessage(sock, message) {
  const arrivedAt = Date.now();
  const jid = message.key.remoteJid;
  const session = sessionManager.getOrCreate(jid);
  if (session.excluded) return;

  const content = message.message || {};
  let text = (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption || ''
  ).trim();

  // WhatsApp a veces oculta el número (chats @lid): el real viene aparte.
  const phoneJid = jid.endsWith('@s.whatsapp.net') ? jid : message.key.senderPn;
  if (phoneJid && !session.lead.phone) {
    sessionManager.updateLead(jid, { phone: phoneJid.split('@')[0].split(':')[0] });
  }

  if (!session.started && !session.lead.servicio && comesFromAd(content)) {
    sessionManager.updateLead(jid, { servicio: AD_SERVICE, desde_anuncio: true });
    console.log(`📣 [${jid}] Llegó de un anuncio`);
  }

  if (session.mode !== 'bot') {
    if (matchesResumeKeyword(text)) sessionManager.setMode(jid, 'bot');
    else console.log(`⏸️ [${jid}] Ignorado (modo: ${session.mode})`);
    return;
  }

  if (STOP_KEYWORDS.includes(text)) {
    cancelFollowUps(jid);
    sessionManager.setMode(jid, 'paused');
    return;
  }

  const name = message.pushName;

  if (isAudioMessage(message)) {
    cancelFollowUps(jid);
    text = await transcribeAudio(sock, message);
    if (!isBotActive(jid)) return;
    if (!text) {
      await handOff(sock, jid, name, '🎙️ Audio que no se pudo escuchar', '(audio)');
      return;
    }
  } else if (!text) {
    // Foto, video o documento sin texto: que lo vea Sam.
    if (content.imageMessage || content.videoMessage || content.documentMessage || content.documentWithCaptionMessage) {
      await handOff(sock, jid, name, '📎 Cliente envió un archivo', '(archivo sin texto)');
    }
    return;
  }

  console.log(`📩 [${jid}] → "${text}"`);
  cancelFollowUps(jid);
  sessionManager.addMessage(jid, 'user', text);

  if (containsLink(text)) {
    await handOff(sock, jid, name, '🔗 Cliente envió un link', text);
    return;
  }

  const chat = chats.get(jid) || { version: 0, running: false, firstAt: null };
  chats.set(jid, chat);
  chat.version++;
  chat.firstAt ??= arrivedAt;
  chat.lastAt = Date.now();
  chat.sock = sock;
  chat.name = name || chat.name;

  if (!chat.running) {
    chat.running = true;
    runChat(jid, chat)
      .catch((err) => console.error(`❌ Error con ${jid}:`, err))
      .finally(() => { chats.delete(jid); });
  }
}

async function runChat(jid, chat) {
  while (chat.firstAt !== null && isBotActive(jid)) {
    const { firstAt } = chat;
    const replyAt = pickReplyTime(firstAt);
    const canStillChange = () => Date.now() - firstAt < TIMING.lastChange;
    let version, plan;

    // Analizar; si el cliente agrega algo mientras tanto, rehacer con todo.
    do {
      while (Date.now() - chat.lastAt < TIMING.quiet && canStillChange()) await sleep(TIMING.quiet / 8);
      version = chat.version;
      plan = await makePlan(jid);
      while (Date.now() < replyAt - TIMING.typing && chat.version === version) await sleep(TIMING.quiet / 8);
    } while (chat.version !== version && canStillChange() && isBotActive(jid));

    if (!isBotActive(jid)) return;
    // Lo que llegue desde aquí se contesta en la siguiente vuelta.
    if (chat.version === version) chat.firstAt = null;
    else chat.firstAt = chat.lastAt;

    await execute(jid, chat, plan);
  }
}

async function makePlan(jid) {
  const s = sessionManager.getOrCreate(jid);
  const analysis = await analyzeChat(s.history);
  console.log(`🧠 [${jid}] ${analysis ? JSON.stringify(analysis) : 'sin respuesta de OpenAI'}`);
  return {
    analysis,
    firstContact: !s.started,
    pending: s.history.slice(s.history.findLastIndex((m) => m.role === 'assistant') + 1).map((m) => m.content).join(' / '),
    ...decide({ history: s.history, lead: s.lead, closed: s.step >= 3, firstContact: !s.started, analysis }),
  };
}

async function execute(jid, chat, plan) {
  const { sock, name } = chat;
  const { action, messages, firstContact, pending } = plan;

  // El teléfono puede haberse guardado mientras se analizaba.
  const { phone } = sessionManager.getOrCreate(jid).lead;
  const lead = sessionManager.updateLead(jid, { ...plan.lead, ...(phone && { phone }) });
  sessionManager.setStarted(jid);

  if (action === 'handoff') {
    await handOff(sock, jid, name, '⚠️ Mensaje fuera de lo común', pending);
    return;
  }

  // Los avisos van primero: Sam se entera aunque falle el envío al cliente.
  if (action === 'call') {
    await notifyOwner(sock, '📞 Quiere una llamada', { name, lead, pending, note: 'Confírmale tú el horario. El bot quedó pausado en este chat.' });
  } else if (!plan.analysis && action === 'silence') {
    await notifyOwner(sock, '⚠️ El bot no pudo responder', { name, lead, pending, note: 'OpenAI no contestó. Respóndele tú.' });
  } else if (plan.closing) {
    await notifyOwner(sock, '✅ Cliente calificado', { name, lead, pending, note: `Ya se le ofreció la llamada${plan.brochure ? ' y se le envió el PDF' : ''}.` });
  } else if (firstContact) {
    await notifyOwner(sock, '🔔 Nuevo cliente', { name, lead, pending });
  }

  for (const [i, text] of messages.entries()) {
    await showTyping(sock, jid, true);
    await sleep(i === 0 ? TIMING.typing : TIMING.betweenMessages);
    await showTyping(sock, jid, false);
    if (!isBotActive(jid)) return; // Sam intervino mientras tanto
    await chat.sock.sendMessage(jid, { text });
    sessionManager.addMessage(jid, 'assistant', text);
    if (text.includes('libertymediastudio.com')) sessionManager.markFollowUpSent(jid, 'portfolio_link');
    console.log(`📤 [${jid}] "${text.slice(0, 70)}"`);
  }

  if (plan.closing) sessionManager.setStep(jid, 3);
  if (plan.brochure) await sendBrochureOnce(chat.sock, jid);

  if (action === 'call') sessionManager.setMode(jid, 'call_scheduled');
  else if (action === 'reply' && !plan.farewell && chat.firstAt === null) {
    startFollowUps(chat.sock, jid, { isFirstMessage: firstContact });
  }
}

// ── Deja el chat en manos de Sam, sin responder nada ──
async function handOff(sock, jid, name, title, pending) {
  cancelFollowUps(jid);
  sessionManager.setStarted(jid);
  sessionManager.setMode(jid, 'paused');
  const { lead } = sessionManager.getOrCreate(jid);
  await notifyOwner(sock, title, { name, lead, pending, note: 'El bot está pausado en este chat. Escribe "bot" ahí para reactivarlo.' });
}

async function sendBrochureOnce(sock, jid) {
  if (sessionManager.hasSentFollowUp(jid, 'brochure')) return;
  if (!existsSync(BROCHURE_PATH)) {
    console.error(`⚠️ No existe ${BROCHURE_PATH}`);
    return;
  }
  try {
    await sock.sendMessage(jid, {
      document: { url: BROCHURE_PATH },
      fileName: 'Desarrollo Web - Liberty Media.pdf',
      mimetype: 'application/pdf',
    });
    sessionManager.markFollowUpSent(jid, 'brochure');
  } catch (err) {
    console.error(`⚠️ No se pudo enviar el PDF a ${jid}:`, err.message);
  }
}

// ── Aviso a Sam con la ficha del cliente ──
async function notifyOwner(sock, title, { name, lead, pending, note }) {
  const show = (value) => value || 'no lo dijo';
  const web = { si: 'Ya tiene', no: 'No tiene' }[lead.tiene_web];
  const asks = (field) => serviceInfo(lead.servicio).questions.some((q) => q.field === field);
  // Solo se muestra lo que aplica a su servicio o lo que contó por su cuenta.
  const line = (label, field, value = lead[field]) => (value || asks(field)) && `${label}: ${show(value)}`;
  const suggested = lead.otro_servicio ? null : suggestService(lead);

  const lines = [
    title, '',
    `👤 ${name || 'Sin nombre'}${lead.desde_anuncio ? ' (llegó de un anuncio)' : ''}`,
    lead.phone ? `📱 wa.me/${lead.phone}` : '📱 Número oculto por WhatsApp, búscalo por su nombre',
    `🛠️ Servicio: ${show(serviceInfo(lead.servicio).label)}`,
    lead.otro_servicio && `➕ También le interesa: ${SERVICES[lead.otro_servicio].label}`,
    line('🏢 Negocio', 'rubro'),
    line('🌐 Web', 'tiene_web', web),
    line('🎯 Busca', 'objetivo'),
    line('📣 Hizo publicidad antes', 'hizo_publicidad'),
    line('⚙️ Hoy lo maneja', 'proceso_actual'),
    lead.detalle && `📝 ${lead.detalle}`,
    `💬 "${pending}"`,
    suggested && `💡 Puedes ofrecerle: ${SERVICES[suggested].label}`,
    note && `\n${note}`,
  ].filter((l) => l || l === '');
  try {
    await sock.sendMessage(OWNER_JID, { text: lines.join('\n') });
  } catch (err) {
    console.error('⚠️ No se pudo notificar al dueño:', err.message);
  }
}
