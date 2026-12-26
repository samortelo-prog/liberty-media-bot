// Pruebas del bot sin WhatsApp ni OpenAI reales:  node test/bot.test.mjs
import http from 'http'; import assert from 'assert'; import fs from 'fs'; import os from 'os'; import path from 'path';
const root = path.resolve(import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname), '..');
process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'bot-')));
fs.symlinkSync(path.join(root, 'assets'), 'assets');

let failAI = false;
const fakeAI = (h) => {
  const all = h.filter((m) => m.role === 'user').map((m) => m.content).join('\n').toLowerCase();
  const last = h.at(-1).content.toLowerCase();
  const has = (re, v, from = all) => (re.test(from) ? v : null);
  return {
    servicio: has(/publicidad/, 'publicidad') || has(/inventario/, 'software') || has(/una app/, 'app') || has(/tienda online/, 'tienda') || has(/\bweb\b|desde 0/, 'web'),
    otro_servicio: null, tiene_web: has(/desde 0/, 'no'), rubro: has(/constructora/, 'constructora') || has(/restaurante/, 'restaurante'),
    objetivo: has(/mostrar/, 'mostrar proyectos') || has(/más ventas/, 'más ventas'), hizo_publicidad: has(/primera vez/, 'no'), proceso_actual: null, detalle: null,
    intencion: has(/^hola|informaci/, 'saludo', last) || has(/cu[aá]nto/, 'precio', last) || has(/portafolio/, 'portafolio', last) || has(/hosting|incluye|factura/, 'consulta', last)
      || has(/ll[aá]mame/, 'llamada', last) || has(/reclamo/, 'inusual', last) || has(/gracias/, 'despedida', last) || 'respuesta',
    respuesta: /qu[eé] incluye/.test(last) ? 'Incluyen diseño, panel y hosting para webs; campañas y flyers para publicidad.' : /factura/.test(last) ? 'Sí, damos boleta o factura.' : 'El hosting está incluido el primer año. ¿Te parece?',
  };
};
const server = http.createServer((q, s) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
  if (failAI) return s.writeHead(500).end('{}');
  s.setHeader('content-type', 'application/json');
  s.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(fakeAI(JSON.parse(b).messages.slice(1))) } }] }));
}); });
await new Promise((r) => server.listen(0, r));
process.env.OPENAI_API_KEY = 'x'; process.env.OPENAI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;

const log = console.log; console.log = () => {}; console.error = () => {};
const src = (f) => import(path.join(root, 'src', f));
const C = await src('config.js'), V = await src('services.js'), { TIMING } = await src('humanDelay.js');
const M = await src('messageHandler.js'), U = await src('followUps.js'), N = await src('connection.js'), { sessionManager: S } = await src('sessions.js');
const SCALE = 100; for (const k in TIMING) TIMING[k] /= SCALE;
const REPLY = 65_000 / SCALE, MIN = 60_000;

const sent = [];
const socket = () => { const s = { dead: false, sendPresenceUpdate: async () => {}, sendMessage: async (jid, c) => {
  if (s.dead) throw new Error('Connection Closed'); sent.push({ jid, t: c.text || '<PDF>' }); } }; return s; };
let sock = socket(); N.setLiveSocket(sock);
const reconnect = () => { sock.dead = true; N.setLiveSocket(null); sock = socket(); N.setLiveSocket(sock); };
const sl = (ms) => new Promise((r) => setTimeout(r, ms));
const to = (j) => sent.filter((s) => s.jid === j).map((s) => s.t);
const owner = () => to(`${C.OWNER_PHONE}@s.whatsapp.net`);
const AD = (t) => ({ extendedTextMessage: { text: t, contextInfo: { externalAdReply: { sourceType: 'ad' } } } });
const say = (j, t) => M.handleMessage(N.wa, { key: { remoteJid: j }, pushName: 'Ana', message: typeof t === 'string' ? { conversation: t } : t });
const chat = async (j, ...lines) => { for (const l of lines) { await say(j, l); await sl(REPLY); } return to(j); };
const pending = (j) => S.getDueFollowUps(Infinity).filter((r) => r.jid === j).map((r) => r.id);
let n = 0; const jid = () => `5190000${1000 + n++}@s.whatsapp.net`;
let ok = 0; const T = async (name, f) => { try { await f(jid()); ok++; log('ok  ', name); } catch (e) { process.exitCode = 1; log('FALLA', name, '\n', e.message); } };

await T('anuncio: no repite el rubro, cierra con PDF, "sí" = llamada', async (j) => {
  const m = await chat(j, AD('hola'), 'desde 0 tengo una constructora', 'mostrar proyectos', 'Sí');
  assert.deepEqual(m, [C.GREETING_MESSAGE, V.SERVICES.web.questions[2].text, V.SERVICES.web.close, '<PDF>', `${C.CALL_INTENT_MESSAGE} ${C.CALL_INTENT_BROCHURE}`]);
  assert.equal(S.getMode(j), 'call_scheduled'); assert.deepEqual(pending(j), []); assert(owner().at(-1).includes('constructora'));
});
await T('sin anuncio: saludo general y camino de publicidad sin PDF', async (j) => {
  const m = await chat(j, 'hola', 'publicidad, tengo un restaurante', 'sería la primera vez', 'más ventas');
  assert.equal(m[0], V.SERVICES_GREETING); assert.equal(m.at(-1), V.SERVICES.publicidad.close); assert(!m.includes('<PDF>'));
});
await T('precio de publicidad aclara la pauta; consulta quita la pregunta de la IA', async (j) => {
  const m = await chat(j, 'info de publicidad', 'cuánto cuesta', 'incluye hosting?');
  assert(m[1].includes('va aparte')); assert.equal(m[2].match(/\?/g).length, 1);
});
await T('caso de la captura: "como es? / que incluye" sin saber el servicio', async (j) => {
  const m = await chat(j, 'hola', 'precio? cuánto'); await say(j, 'como es?'); await say(j, 'que incluye'); await sl(REPLY);
  assert.equal(to(j).at(-1), `Depende del servicio que necesites.\n\n${V.UNKNOWN_SERVICE.questions[0].text}`); log('      →', JSON.stringify(to(j).at(-1)));
  await chat(j, 'dan factura?'); assert(to(j).at(-1).startsWith('Sí, damos boleta o factura.'));
});
await T('precio seguido de otro mensaje: contesta el precio', async (j) => {
  await chat(j, 'info de publicidad'); await say(j, 'ok, cuánto cuesta'); await say(j, 'tengo unas ideas'); await sl(REPLY); assert(to(j).at(-1).includes('va aparte'));
});
await T('anuncio en un chat que ya existía', async (j) => { await chat(j, 'hola', AD('hola de nuevo')); assert.equal(S.getOrCreate(j).lead.servicio, 'web'); });
await T('inusual y link: silencio y aviso', async (j) => { const k = jid(); await chat(j, 'reclamo'); await chat(k, 'mira miweb.com'); assert.deepEqual([...to(j), ...to(k)], []); });
await T('OpenAI caído: saluda', async (j) => { failAI = true; assert.deepEqual(await chat(j, 'hola'), [V.SERVICES_GREETING]); failAI = false; });

await T('SEGUIMIENTO tras una reconexión: 10 y 20 min', async (j) => {
  await chat(j, AD('hola')); const t0 = Date.now(); reconnect();
  await U.sendDueFollowUps(t0 + 5 * MIN); assert.equal(to(j).length, 1);
  await U.sendDueFollowUps(t0 + 11 * MIN); assert(to(j)[1].includes('Te invito'));
  reconnect(); await U.sendDueFollowUps(t0 + 21 * MIN); assert(to(j)[2].includes('tienes un momento hoy'));
  await U.sendDueFollowUps(t0 + 22 * MIN); assert.equal(to(j).length, 3);
  await chat(j, 'si'); assert.equal(S.getMode(j), 'call_scheduled');
});
await T('SEGUIMIENTO de 18 min; si se cae la conexión, sale al volver', async (j) => {
  await chat(j, AD('hola'), 'desde 0'); const t0 = Date.now(), before = to(j).length;
  N.setLiveSocket(null); await U.sendDueFollowUps(t0 + 19 * MIN); assert.equal(to(j).length, before);
  N.setLiveSocket(sock); await U.sendDueFollowUps(t0 + 25 * MIN); assert.equal(to(j).at(-1), C.NO_RESPONSE_REMINDER);
});
await T('SEGUIMIENTO atrasado: no manda dos juntos ni uno de más de 1 h', async (j) => {
  await chat(j, AD('hola')); const t0 = Date.now(); await U.sendDueFollowUps(t0 + 30 * MIN); assert.equal(to(j).length, 2);
  await U.sendDueFollowUps(t0 + 36 * MIN); assert.equal(to(j).length, 3);
  const k = jid(); await chat(k, AD('hola')); await U.sendDueFollowUps(Date.now() + 100 * MIN); assert.equal(to(k).length, 1);
});
await T('SEGUIMIENTO del día siguiente: a las 10, una vez', async (j) => {
  await chat(j, AD('hola')); const at = U.nextDayTime(Date.now());
  await U.sendDueFollowUps(at + 11 * 60 * MIN); assert.equal(to(j).length, 1);
  await U.sendDueFollowUps(at + MIN); await U.sendDueFollowUps(at + 2 * MIN); assert.deepEqual(to(j).slice(1), [C.NEXT_DAY_MESSAGE]);
});
await T('SEGUIMIENTOS se cancelan si contesta, se despide o escribe Sam', async (j) => {
  await chat(j, AD('hola')); assert.equal(pending(j).length, 3); await say(j, 'desde 0'); assert.deepEqual(pending(j), []); await sl(REPLY);
  await M.handleOwnerMessage(N.wa, { key: { remoteJid: j }, message: { conversation: 'soy Sam' } }); assert.deepEqual(pending(j), []);
  const k = jid(); await chat(k, AD('hola'), 'gracias'); assert.deepEqual(pending(k), []);
});
await T('respuesta en curso cuando se corta la conexión: igual llega', async (j) => {
  await say(j, AD('hola')); await sl(100); sock.dead = true; N.setLiveSocket(null); await sl(REPLY); assert.equal(to(j).length, 0);
  sock = socket(); N.setLiveSocket(sock); await sl(1300); assert.deepEqual(to(j), [C.GREETING_MESSAGE]);
});
log(`${ok} pruebas bien`); process.exit();
