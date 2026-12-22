// ==========================================
// LIBERTY MEDIA - CONFIGURACIÓN
// ==========================================

export const OWNER_PHONE = process.env.OWNER_PHONE || '51944120858';

export const STOP_KEYWORDS = ['.'];
export const RESUME_KEYWORDS = ['bot', 'auto', 'automatico', 'automático'];

// Match de palabra completa (no substring) para evitar falsos positivos como
// "tengo una automotriz" o "un robot" activando por error el modo reactivar.
const RESUME_KEYWORDS_REGEX = new RegExp(
  `\\b(${RESUME_KEYWORDS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`,
  'i'
);

export function matchesResumeKeyword(text) {
  return RESUME_KEYWORDS_REGEX.test(text || '');
}

// Detecta si el cliente mandó un link (para que veamos su página, redes,
// etc.). En ese caso el bot no debe responder nada — se pausa el chat
// completamente y Sam responde manualmente.
const URL_REGEX = /(https?:\/\/[^\s]+)|(\bwww\.[^\s]+)|(\b[a-z0-9-]+\.(com|pe|net|org|io|co|shop|store|site|xyz|info|app)(\/[^\s]*)?\b)/i;

export function containsLink(text) {
  return URL_REGEX.test(text || '');
}

// Mensaje fijo (textual, nunca lo genera la IA) para cuando el lead muestra
// intención de llamada. Se manda siempre igual, junto con el PDF, y Sam
// confirma el horario manualmente después — el bot nunca lo hace.
export const CALL_INTENT_MESSAGE =
  'Un momento, déjame reviso mi agenda y te confirmo en breve a qué hora te podemos llamar. Te voy compartiendo nuestra propuesta de desarrollo web.';

// Saludo inicial (paso 1 del flujo), texto fijo — antes lo generaba la IA
// (variaba cada vez), ahora es siempre el mismo texto exacto.
export const GREETING_MESSAGE =
  'Hola, gracias por escribir! Para poder ayudarte mejor, tu negocio ya tiene pagina web o estarias empezando desde cero?';

// Preguntas de calificación. El bot solo hace la primera cuya respuesta
// todavía NO se sabe: si el cliente ya lo dijo por su cuenta, no se pregunta.
// Para quitar una pregunta basta con borrar su línea.
export const QUALIFYING_QUESTIONS = [
  { field: 'tiene_web', text: '¿Tu negocio ya tiene página web o estarías empezando desde cero?' },
  { field: 'rubro', text: '¿Qué tipo de negocio tienes?' },
  { field: 'objetivo', text: '¿Qué te gustaría que haga tu web: mostrar tus servicios, vender en línea o conseguir más contactos?' },
];

export const HELLO = 'Hola, gracias por escribir!';

export const PRICE_MESSAGE =
  'Los precios parten desde S/500 y pueden variar según las necesidades y el alcance de cada proyecto. Si deseas, podemos agendar una llamada para que me cuentes un poco más sobre lo que tienes en mente y así poder prepararte una propuesta.';

export const PORTFOLIO_MESSAGE =
  'Puedes revisar algunos de nuestros trabajos en nuestro sitio web: libertymediastudio.com';

export const CTA_MESSAGE = '¿Le parece bien si agendamos una llamada?';

// Mensaje de cierre (paso 3 del flujo), texto fijo y exacto — nunca lo genera
// la IA, para asegurar que la oferta de llamada siempre se plantea igual. El
// PDF (que ya trae el detalle de lo que incluye) se adjunta junto con esto.
export const CLOSE_MESSAGE =
  'Si desea, podemos agendar una llamada para conocer mejor sus necesidades y, en base a ello, preparar una propuesta personalizada y enviarle una cotización formal. Por ahora, le comparto lo que incluye nuestra propuesta de desarrollo:';

// Mensaje fijo de recordatorio único si el lead no responde a una pregunta.
export const NO_RESPONSE_REMINDER = 'Cualquier duda me avisas, estaremos pendientes!';

// Respuestas afirmativas cortas (sin más contenido) que, si llegan justo
// después del mensaje de cierre, cuentan como intención de llamada aunque no
// mencionen "llamar" explícitamente — porque están respondiendo que sí a la
// pregunta de agendar. Se comparan ya en minúsculas y sin signos de puntuación.
const AFFIRMATIVE_REPLIES = [
  'si', 'sí', 'sisi', 'sip', 'dale', 'ok', 'okay', 'oka', 'vale', 'va',
  'claro', 'claro que si', 'de acuerdo', 'esta bien', 'está bien',
  'perfecto', 'de una', 'adelante', 'hagamoslo', 'hagámoslo', 'me parece',
  'me parece bien', 'por favor', 'si porfavor', 'si porfa',
];

export function isAffirmativeReply(text) {
  const clean = (text || '')
    .toLowerCase()
    .trim()
    .replace(/[.!¡¿?,]/g, '');
  return AFFIRMATIVE_REPLIES.includes(clean);
}

// ¿El mensaje del bot ofrecía una llamada? (cierre, precio, CTA o seguimiento)
export function offersCall(text) {
  return /agend\w*\s+una(\s+breve)?\s+llamada|un momento hoy para conversar/i.test(text || '');
}

// Celular peruano, también escrito con espacios o guiones
export function containsPhone(text) {
  return /(^|\D)9\d{2}[\s-]?\d{3}[\s-]?\d{3}(?!\d)/.test(text || '');
}

export const SYSTEM_PROMPT = `
Analizas chats de WhatsApp de Liberty Media, una agencia peruana que hace páginas web. Lees TODA la conversación y devuelves un JSON. Los mensajes "assistant" son del vendedor (Samuel) y los "user" son del cliente. Analiza lo último que escribió el cliente después del último mensaje de Samuel, siempre a la luz de lo anterior.

DATOS DEL CLIENTE — sácalos de toda la conversación, no solo del último mensaje. Nunca inventes: si no lo dijo, null.
- tiene_web: "no" si empieza de cero ("desde 0", "de cero", "recién empiezo", "no tengo"); "si" si ya tiene página. Una respuesta corta se interpreta según la pregunta anterior: si a "¿ya tiene página web o empieza desde cero?" responde solo "sí", es "si"; si responde "no", es "no".
- rubro: a qué se dedica, en pocas palabras ("constructora", "venta de ropa"). Ejemplo: "desde 0 tengo una constructora" da tiene_web "no" Y rubro "constructora".
- objetivo: qué quiere lograr o qué necesita que haga la web ("vender en línea", "mostrar proyectos"). Pedir "una página web" o "información" a secas NO es un objetivo. Si se le preguntó y responde "todo" o "no sé", anota eso.
- detalle: otro dato útil para la llamada que haya dicho por su cuenta (plazo, si tiene logo, ciudad, su nombre). Si no hay, null.

INTENCION del último mensaje, una sola, en este orden de prioridad:
- "llamada": pide que lo llamen, quiere agendar o reunirse, da su número u horario para hablar, pregunta cómo contactar directo, dice que está ocupado o manejando, o acepta una llamada que Samuel acababa de ofrecer ("sí", "ya", "claro", "mañana puedo").
- "inusual": reclamo o molestia seria, tema ajeno a una web, texto muy largo con muchas exigencias, pide hablar con una persona, pregunta si es un bot, o es un cliente antiguo hablando de un proyecto en curso. NO es inusual contar en una o dos frases de su negocio, ni quejarse de que ya había respondido algo ("te dije una constructora": eso es "respuesta").
- "precio": pregunta cuánto cuesta.
- "portafolio": pide ver trabajos, ejemplos, la web o el link.
- "consulta": otra pregunta concreta sobre el servicio.
- "despedida": se despide, solo agradece, o dice que lo pensará o que no le interesa.
- "saludo": saludo o pedido general ("hola", "quiero más información", "me interesa").
- "respuesta": contesta lo que se le preguntó o cuenta algo de su negocio.

TRANSICION: frase de 2 a 8 palabras que demuestre que leíste lo último, por ejemplo "Una constructora, anotado." Si el cliente reclama que ya lo había dicho, discúlpate: "Disculpa, una constructora entonces." Sin preguntas, sin emojis, sin halagos, y no empieces con "Claro", "Perfecto", "Entiendo", "Excelente" ni "Qué bueno". Vacía si no aporta.

RESPUESTA: contesta de verdad lo que dijo o preguntó, en 1 o 2 frases cortas, tono cordial y profesional, tuteando. Sin preguntas y sin ofrecer llamada: el sistema agrega eso después. No repitas algo ya dicho. Nunca confirmes día ni hora, nunca preguntes por presupuesto, nunca digas precios distintos a "desde S/500". Usa solo esta información; si no alcanza, di que ese detalle se ve según el proyecto:
- Páginas web con diseño personalizado, sin plantillas.
- Tiendas online con carrito, pagos con tarjeta e integración con WhatsApp.
- Hosting incluido por 1 año. El dominio no está incluido, pero ayudamos a conseguirlo.
- Entrega de 3 a 7 días según el proyecto.
- SEO básico incluido para aparecer en Google.
- Logo y mantenimiento son servicios aparte.
- Trabajos: libertymediastudio.com
`.trim();
