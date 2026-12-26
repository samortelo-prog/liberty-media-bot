// ==========================================
// LIBERTY MEDIA - INTEGRACIÓN CON OPENAI
// ==========================================
// Una sola llamada por respuesta: lee toda la conversación y devuelve qué
// quiere el cliente y qué se sabe de él. Qué se envía lo decide flow.js.

import OpenAI from 'openai';
import { SYSTEM_PROMPT } from './config.js';
import { SERVICES } from './services.js';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 8000, maxRetries: 0 });

// Si el primero falla (o la cuenta no lo tiene), se usa el segundo.
const MODELS = [process.env.OPENAI_MODEL || 'gpt-4.1-mini', 'gpt-4o-mini'];

const nullableText = { type: ['string', 'null'] };
const yesNo = { type: ['string', 'null'], enum: ['si', 'no', null] };
const service = { type: ['string', 'null'], enum: [...Object.keys(SERVICES), null] };
const properties = {
  servicio: service,
  otro_servicio: service,
  tiene_web: yesNo,
  rubro: nullableText,
  objetivo: nullableText,
  hizo_publicidad: yesNo,
  proceso_actual: nullableText,
  detalle: nullableText,
  intencion: {
    type: 'string',
    enum: ['llamada', 'inusual', 'precio', 'portafolio', 'consulta', 'despedida', 'saludo', 'respuesta'],
  },
  respuesta: { type: 'string' },
};

const RESPONSE_FORMAT = {
  type: 'json_schema',
  json_schema: {
    name: 'analisis_chat',
    strict: true,
    schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
  },
};

// Une los mensajes seguidos de una misma persona. Sueltos, la IA se fijaba solo
// en el último y pasaba por alto una pregunta hecha justo antes.
export function mergeConsecutive(history) {
  const merged = [];
  for (const { role, content } of history) {
    const last = merged.at(-1);
    if (last?.role === role) last.content += `\n${content}`;
    else merged.push({ role, content });
  }
  return merged;
}

/** Devuelve el análisis, o null si OpenAI no respondió con ningún modelo. */
export async function analyzeChat(history) {
  for (const model of MODELS) {
    try {
      const completion = await openai.chat.completions.create({
        model,
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...mergeConsecutive(history)],
        response_format: RESPONSE_FORMAT,
        max_tokens: 400,
        temperature: 0.2,
      });
      return JSON.parse(completion.choices[0].message.content);
    } catch (error) {
      console.error(`❌ OpenAI (${model}):`, error.message);
    }
  }
  return null;
}
