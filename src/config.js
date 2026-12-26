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
  'Un momento, déjame reviso mi agenda y te confirmo en breve a qué hora te podemos llamar.';
// Se agrega solo si el cliente busca una web o tienda (el PDF es de eso).
export const CALL_INTENT_BROCHURE = 'Te voy compartiendo nuestra propuesta de desarrollo web.';

// Saludo para quien ya se sabe que busca una web (por ejemplo, llegó de un
// anuncio). El saludo general está en services.js.
export const GREETING_MESSAGE =
  'Hola, gracias por escribir! Para poder ayudarte mejor, tu negocio ya tiene pagina web o estarias empezando desde cero?';

export const HELLO = 'Hola, gracias por escribir!';

export const CTA_MESSAGE = '¿Le parece bien si agendamos una llamada?';

// Mensaje fijo de recordatorio único si el lead no responde a una pregunta.
export const NO_RESPONSE_REMINDER = 'Cualquier duda me avisas, estaremos pendientes!';

// Seguimiento del día siguiente, si nunca volvió a contestar.
export const NEXT_DAY_MESSAGE =
  'Hola, ¿pudiste revisar la información? Si deseas, podemos agendar una llamada para conversar sobre tu proyecto.';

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
Analizas chats de WhatsApp de Liberty Media, una agencia peruana de páginas web, publicidad digital y software. Lees TODA la conversación y devuelves un JSON. Los mensajes "assistant" son del vendedor (Samuel) y los "user" son del cliente. Analiza TODO lo que escribió el cliente después del último mensaje de Samuel (puede traer varias líneas: son mensajes seguidos), siempre a la luz de lo anterior.

DATOS DEL CLIENTE — sácalos de toda la conversación, no solo del último mensaje. Nunca inventes: si no lo dijo, null.
- servicio: el servicio principal que busca AHORA. Si cambia de idea, vale lo último.
  "web" = página web. "tienda" = tienda online, carrito, vender productos por la web. "publicidad" = anuncios, marketing, redes sociales, Google Ads, Meta, Facebook, Instagram, TikTok, YouTube, videos, flyers. "software" = sistema, programa, automatización, bot, CRM, inventario. "app" = aplicación móvil.
  Pedir solo "información" o "precio" NO dice qué servicio busca: null. Decir solo su rubro tampoco: null.
- otro_servicio: un segundo servicio que el propio cliente mencionó que también le interesa. Si no, null.
- tiene_web: "no" si no tiene o empieza de cero ("desde 0", "de cero", "recién empiezo"); "si" si ya tiene página. Una respuesta corta se interpreta según la pregunta anterior: si a "¿ya tiene página web o empieza desde cero?" responde solo "sí", es "si"; si responde "no", es "no".
- rubro: a qué se dedica, en pocas palabras ("constructora", "venta de ropa"). Ejemplo: "desde 0 tengo una constructora" da tiene_web "no" Y rubro "constructora".
- objetivo: qué quiere lograr con ese servicio ("vender en línea", "más mensajes", "controlar el inventario"). Nombrar el servicio a secas ("quiero una web", "quiero publicidad") NO es un objetivo. Si se le preguntó y responde "todo" o "no sé", anota eso.
- hizo_publicidad: "si" o "no", si ha hecho publicidad pagada antes.
- proceso_actual: cómo maneja hoy una tarea de su negocio, si lo dijo ("a mano", "en Excel").
- detalle: otro dato útil para la llamada que haya dicho por su cuenta (plazo, si tiene logo, ciudad, su nombre). Si no hay, null.

INTENCION de lo que quedó sin contestar, una sola. Si hay varias líneas con intenciones distintas, vale la primera de esta lista ("y el precio" + "tengo unas ideas" es "precio"):
- "llamada": pide que lo llamen, quiere agendar o reunirse, da su número u horario para hablar, pregunta cómo contactar directo, dice que está ocupado o manejando, o acepta una llamada que Samuel acababa de ofrecer ("sí", "ya", "claro", "mañana puedo").
- "inusual": reclamo o molestia seria, tema ajeno a los servicios de la agencia, quiere venderle algo a la agencia o pide trabajo, mensajes automáticos de otra empresa (confirmar una cita, "responde SÍ", ofertas, códigos), texto muy largo con muchas exigencias, pide hablar con una persona, pregunta si es un bot, o es un cliente antiguo hablando de un proyecto en curso. NO es inusual contar en una o dos frases de su negocio, ni quejarse de que ya había respondido algo ("te dije una constructora": eso es "respuesta").
- "precio": pregunta cuánto cuesta.
- "portafolio": pide ver trabajos, ejemplos, la web o el link.
- "consulta": otra pregunta concreta sobre los servicios, incluido "¿qué servicios ofrecen?".
- "despedida": se despide, solo agradece, o dice que lo pensará o que no le interesa.
- "saludo": saludo o pedido general ("hola", "quiero más información", "me interesa").
- "respuesta": contesta lo que se le preguntó, dice qué servicio busca o cuenta algo de su negocio.

RESPUESTA: contesta de verdad lo que dijo o preguntó, en 1 o 2 frases cortas (máximo 35 palabras en total), como lo escribiría una persona por WhatsApp, tono cordial y profesional, tuteando. Sin preguntas y sin ofrecer llamada: el sistema agrega eso después. Habla solo del servicio que le interesa; no enumeres los demás. Si servicio es null y la pregunta depende del servicio ("¿cómo es?", "¿qué incluye?", "¿cuánto demora?"), escribe solo "Depende del servicio que necesites." Si pregunta algo general (factura, ubicación, formas de pago), contéstalo normal. No repitas algo ya dicho. Nunca confirmes día ni hora, nunca preguntes por presupuesto, nunca prometas resultados o cantidades de clientes. Usa solo esta información, y si no alcanza di que ese detalle se ve según el proyecto:

Páginas web (desde S/500, pago único):
- Diseño personalizado sin plantillas, adaptado a celular, hasta 5 secciones, textos redactados por nosotros, SSL y SEO básico.
- Todas incluyen un panel de administración para que el cliente haga cambios y actualizaciones por su cuenta.
- Hosting incluido el primer año; después, mantenimiento de S/360 al año. El dominio no está incluido, pero ayudamos a conseguirlo.
- Entrega de 3 a 7 días hábiles.
Tiendas online (desde S/890, pago único):
- Lo mismo que la web, más hasta 20 productos, carrito, pagos con Yape, tarjeta y PayPal, y gestión de productos y pedidos desde el panel. Entrega de 3 a 7 días hábiles.
Publicidad (planes mensuales):
- Esencial S/500: Meta Ads o Google Ads, configuración de campañas, textos y 4 flyers.
- Crecimiento S/990: plan de marketing, Meta Ads, 2 videos y 6 flyers.
- 360 S/1490: estudio de mercado, Meta Ads y Google Ads, 4 videos y 8 flyers.
- Video adicional: S/220. La inversión en pauta (lo que se paga a Meta, Google o TikTok) NO está incluida en ningún plan.
- También manejamos TikTok y YouTube; el detalle se ve en la llamada.
Sistemas y automatizaciones (desde S/600, más S/150 a S/250 al mes):
- Programas a medida para ventas, inventario, clientes o reportes, con instalación y soporte.
Aplicaciones: se cotizan a medida. No des precio ni plazo.
General: se paga 50% al empezar y 50% al aprobar el diseño final en webs; aceptamos Yape, Plin, transferencia y depósito; damos boleta o factura; atendemos a todo el Perú. Logo aparte.
Trabajos: libertymediastudio.com y, de publicidad, libertymediastudio.com/marketing
`.trim();
