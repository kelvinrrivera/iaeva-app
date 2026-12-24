/**
 * Comprueba que la transcripción de notas de voz funciona de verdad con el proveedor.
 *   npx tsx --env-file=.env scripts/check-voice.ts nota.ogg
 */
import { readFileSync } from 'node:fs';
import { transcribeAudio } from '@/lib/whatsapp/voice-transcriber';

async function main() {
  const started = Date.now();
  const text = await transcribeAudio(readFileSync(process.argv[2]));
  console.log(text ? `OK en ${Date.now() - started} ms: «${text}»` : 'FALLO: sin transcripción');
  process.exit(text ? 0 : 1);
}
main();
