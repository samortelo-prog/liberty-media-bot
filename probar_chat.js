// Prueba el bot en la terminal, sin WhatsApp y sin esperas:
//   node probar_chat.js
import 'dotenv/config';
import readline from 'readline/promises';

const { analyzeChat } = await import('./src/ai.js');
const { decide } = await import('./src/flow.js');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const history = [];
let lead = {}, closed = false, firstContact = true;

const deAnuncio = (await rl.question('¿El cliente llega de un anuncio de web? (s/n): ')).trim().toLowerCase().startsWith('s');
if (deAnuncio) lead.servicio = 'web';
console.log('\nEscribe como si fueras el cliente (Ctrl+C para salir).\n');
while (true) {
  const text = (await rl.question('Cliente: ')).trim();
  if (!text) continue;
  history.push({ role: 'user', content: text });
  const analysis = await analyzeChat(history);
  const plan = decide({ history, lead, closed, firstContact, analysis });
  lead = plan.lead;
  firstContact = false;
  for (const m of plan.messages) {
    console.log(`\nSamuel: ${m}`);
    history.push({ role: 'assistant', content: m });
  }
  if (plan.closing) { closed = true; console.log(`[${plan.brochure ? 'envía el PDF y ' : ''}te avisa: cliente calificado]`); }
  if (plan.action === 'call') console.log(`[${plan.brochure ? 'envía el PDF, ' : ''}se pausa y te avisa: quiere una llamada]`);
  if (plan.action === 'handoff') console.log('[no responde, se pausa y te avisa]');
  if (plan.action === 'silence') console.log('[no responde]');
  const { asked, ...ficha } = lead;
  console.log(`   intención: ${analysis?.intencion ?? 'OpenAI no respondió'} | ficha: ${JSON.stringify(ficha)}\n`);
}
