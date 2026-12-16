/** Modelo para los textos del motor, con su gasto registrado contra el tope mensual. */
import { generateText } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { recordSpend } from './spend';

const MODEL = 'gpt-4.1-mini';
// Precio público por millón de tokens (USD), para estimar el gasto.
const USD_PER_M_INPUT = 0.4;
const USD_PER_M_OUTPUT = 1.6;

export async function prospectLlm(prompt: string): Promise<string> {
  const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const { text, usage } = await generateText({ model: openai(MODEL), prompt, maxOutputTokens: 300, temperature: 0.7 });
  const usd = ((usage.inputTokens ?? 0) * USD_PER_M_INPUT + (usage.outputTokens ?? 0) * USD_PER_M_OUTPUT) / 1_000_000;
  await recordSpend('OPENAI', usd, new Date()).catch(() => {});
  return text;
}
