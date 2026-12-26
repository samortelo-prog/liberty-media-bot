// ==========================================
// LIBERTY MEDIA - SERVICIOS
// ==========================================
// Todo lo que cambia según lo que busca el cliente: preguntas, precios, link
// y cierre. Para cambiar un precio o un texto, es aquí.

const CALL_OFFER = 'Si deseas, podemos agendar una llamada para que me cuentes un poco más sobre lo que tienes en mente y así poder prepararte una propuesta.';
const CLOSE_BASE = 'Si desea, podemos agendar una llamada para conocer mejor sus necesidades y, en base a ello, preparar una propuesta personalizada y enviarle una cotización formal.';
const PORTFOLIO = 'Puedes revisar algunos de nuestros trabajos en nuestro sitio web: libertymediastudio.com';

const ASK_RUBRO = { field: 'rubro', text: '¿Qué tipo de negocio tienes?' };

const web = {
  label: 'Página web',
  questions: [
    { field: 'tiene_web', text: '¿Tu negocio ya tiene página web o estarías empezando desde cero?' },
    ASK_RUBRO,
    { field: 'objetivo', text: '¿Qué te gustaría que haga tu web: mostrar tus servicios, vender en línea o conseguir más contactos?' },
  ],
  price: `Los precios parten desde S/500 y pueden variar según las necesidades y el alcance de cada proyecto. ${CALL_OFFER}`,
  portfolio: PORTFOLIO,
  close: `${CLOSE_BASE} Por ahora, le comparto lo que incluye nuestra propuesta de desarrollo:`,
  brochure: true,
};

const software = {
  label: 'Sistema o automatización',
  questions: [
    ASK_RUBRO,
    { field: 'objetivo', text: '¿Qué tarea o proceso te gustaría resolver?' },
    { field: 'proceso_actual', text: '¿Cómo lo manejan hoy: a mano, en Excel o con algún programa?' },
  ],
  price: `Los programas a medida parten desde S/600, más una mensualidad de S/150 a S/250 según el programa. ${CALL_OFFER}`,
  portfolio: PORTFOLIO,
  close: CLOSE_BASE,
};

export const SERVICES = {
  web,
  tienda: {
    ...web,
    label: 'Tienda online',
    questions: web.questions.slice(0, 2), // el objetivo ya se sabe: vender
    price: `Las tiendas online parten desde S/890 y pueden variar según la cantidad de productos y lo que necesites. ${CALL_OFFER}`,
  },
  publicidad: {
    label: 'Publicidad',
    questions: [
      ASK_RUBRO,
      { field: 'hizo_publicidad', text: '¿Ya hiciste publicidad antes o sería la primera vez?' },
      { field: 'objetivo', text: '¿Qué buscas con la publicidad: más mensajes, más ventas o que más gente te conozca?' },
    ],
    price: `Los planes de publicidad parten desde S/500 al mes. La inversión en pauta, lo que se paga a Meta, Google o TikTok, va aparte. ${CALL_OFFER}`,
    portfolio: 'Puedes ver los videos y campañas que hemos hecho aquí: libertymediastudio.com/marketing',
    close: `${CLOSE_BASE} Por ahora, puede ver nuestro trabajo en publicidad aquí: libertymediastudio.com/marketing`,
  },
  software,
  app: {
    ...software,
    label: 'Aplicación',
    questions: [ASK_RUBRO, { field: 'objetivo', text: '¿Qué te gustaría que haga la aplicación?' }],
    price: `El precio de una aplicación depende de lo que necesites que haga, por eso la cotizamos a medida. ${CALL_OFFER}`,
  },
};

// Cuando todavía no se sabe qué busca
export const UNKNOWN_SERVICE = {
  label: null,
  questions: [
    { field: 'servicio', text: '¿Buscas una página web, publicidad en redes y Google, o un sistema o app a medida?' },
    ASK_RUBRO,
  ],
  price: 'Depende del servicio: las páginas web parten desde S/500, los planes de publicidad desde S/500 al mes y los programas a medida desde S/600. ¿Cuál te interesa?',
  portfolio: PORTFOLIO,
  close: CLOSE_BASE,
};

export const SERVICES_GREETING =
  'Hola, gracias por escribir! ¿Qué necesitas para tu negocio: una página web, publicidad en redes y Google, o un sistema o app a medida?';

// Detalles que solo tienen sentido cuando ya se sabe qué servicio busca.
const SERVICE_DETAILS = /hosting|dominio|panel|diseño|secciones|campañ|flyer|video|carrito|a medida|S\/\s*\d/i;
export const DEPENDS_ON_SERVICE = 'Depende del servicio que necesites.';
export const mixesServices = (text) => SERVICE_DETAILS.test(text || '');

export const serviceInfo = (id) => SERVICES[id] || UNKNOWN_SERVICE;

const CROSS_SELL = {
  publicidad: 'También manejamos publicidad en Meta, TikTok y Google, por si luego quieres llevar más visitas a tu web.',
  web: 'También hacemos páginas web, para que quienes vean tu publicidad tengan dónde conocerte y escribirte.',
  software: 'También hacemos programas a medida, por si quieres automatizar lo que hoy hacen a mano.',
};

/** Otro servicio que le serviría a este cliente según lo que contó, o null. */
export function suggestService(lead) {
  const isWeb = lead.servicio === 'web' || lead.servicio === 'tienda';
  if (isWeb && (lead.servicio === 'tienda' || /client|contact|vent|vend|mensaj|visita|consult/i.test(lead.objetivo || ''))) return 'publicidad';
  if (lead.servicio === 'publicidad' && lead.tiene_web === 'no') return 'web';
  if ((isWeb || lead.servicio === 'publicidad') && lead.proceso_actual) return 'software';
  return null;
}

/** Frase para mencionarlo, o '' si no aplica o el cliente ya lo pidió. */
export function crossSellText(lead) {
  const other = suggestService(lead);
  return other && other !== lead.otro_servicio ? CROSS_SELL[other] : '';
}
