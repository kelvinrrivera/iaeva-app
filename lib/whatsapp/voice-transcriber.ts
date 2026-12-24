/**
 * Voice Note Transcriber
 *
 * Downloads WhatsApp voice notes and transcribes them using Deepgram.
 * Supports both Meta Cloud API and Twilio media formats.
 *
 * Voice notes arrive as OGG/Opus — Deepgram accepts this natively (no ffmpeg needed).
 */

import { createClient } from '@deepgram/sdk';
import { createOpenAI } from '@ai-sdk/openai';
import { experimental_transcribe as transcribe } from 'ai';
import { openMetaMedia } from '@/lib/whatsapp/meta-media';
import { MAX_AUDIO_BYTES, transcriptionLanguage } from '@/lib/audio/policy';
import { redactText } from '@/lib/privacy/redaction';

const DEEPGRAM_API_KEY = process.env.DEEPGRAM_API_KEY;

/** Allowed hostnames for Twilio media downloads */
const TWILIO_ALLOWED_HOSTS = [
  'media.twiliocdn.com',
  'api.twilio.com',
];

/**
 * Validate that a URL points to an allowed domain (prevents SSRF)
 */
function validateMediaUrl(url: string, allowedHosts: string[]): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    return allowedHosts.some(host => parsed.hostname === host || parsed.hostname.endsWith('.' + host));
  } catch {
    return false;
  }
}

/**
 * Descarga una nota de voz de Meta con las credenciales de la clínica.
 *
 * Antes usaba siempre el token global: las notas de voz de una clínica conectada con su
 * propia cuenta no se podían descargar.
 */
export async function downloadMetaAudio(mediaId: string, shopId: string): Promise<Buffer> {
  // El tope se comprueba antes de materializar el cuerpo y otra vez con el tamaño real: la
  // cabecera puede mentir, y un audio enorme agotaría la memoria de todas las clínicas.
  const res = await openMetaMedia(mediaId, shopId, MAX_AUDIO_BYTES);
  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_AUDIO_BYTES) {
    throw new Error(`Audio demasiado grande: ${arrayBuffer.byteLength} bytes`);
  }
  return Buffer.from(arrayBuffer);
}

/**
 * Download audio from Twilio media URL
 *
 * Twilio provides a direct URL in MediaUrl0.
 * By default no auth is needed unless the account has it enabled.
 */
export async function downloadTwilioAudio(mediaUrl: string): Promise<Buffer> {
  // Validate URL to prevent SSRF
  if (!validateMediaUrl(mediaUrl, TWILIO_ALLOWED_HOSTS)) {
    throw new Error('Untrusted Twilio media URL');
  }

  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;

  const headers: Record<string, string> = {};
  if (accountSid && authToken) {
    headers['Authorization'] = 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  }

  const res = await fetch(mediaUrl, { headers, signal: AbortSignal.timeout(30000) });

  if (!res.ok) {
    throw new Error(`Twilio audio download failed: ${res.status}`);
  }

  const arrayBuffer = await res.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Transcribe audio buffer using Deepgram's pre-recorded API
 *
 * Uses Nova-3 model with Spanish language for best Dominican Spanish accuracy.
 * Deepgram accepts OGG/Opus natively — no conversion needed.
 */
export async function transcribeAudio(
  audioBuffer: Buffer,
  mimeType: string = 'audio/ogg',
  /**
   * Idiomas que la clínica declara atender (T26).
   *
   * Antes se fijaba `language: 'es'` para todos. Una frase en criollo producía una
   * transcripción castellana **plausible y equivocada**, que es peor que un error: el
   * agente la trata como si fuera lo que la persona dijo.
   */
  clinicLocales?: string[] | null,
): Promise<string | null> {
  // Deepgram es opcional. Sin su clave, las notas de voz se quedaban sin transcribir y el
  // paciente sin respuesta; OpenAI ya es el proveedor del asistente.
  if (!DEEPGRAM_API_KEY) return transcribeWithOpenAI(audioBuffer, clinicLocales);

  try {
    const deepgram = createClient(DEEPGRAM_API_KEY);

    const { result } = await deepgram.listen.prerecorded.transcribeFile(audioBuffer, {
      model: 'nova-3',
      // `null` = detección automática. Ver `transcriptionLanguage`.
      ...(transcriptionLanguage(clinicLocales) !== null
        ? { language: transcriptionLanguage(clinicLocales)! }
        : { detect_language: true }),
      smart_format: true,
      punctuate: true,

      // DEF-031 — Retención cero en el proveedor.
      //
      // Deepgram participa por defecto en su «Model Improvement Program»: sin este
      // parámetro **retiene el audio y la transcripción para entrenar sus modelos**. Una
      // nota de voz a una clínica lleva el motivo de consulta dicho en voz alta, con tono
      // incluido; es el dato más sensible que maneja el producto.
      //
      // Con `mip_opt_out`, su documentación afirma que no almacena audio ni transcripción
      // una vez devuelta la respuesta. Los metadatos de uso sí se conservan, pero no
      // contienen contenido.
      //
      // Nota: esto es una afirmación del proveedor. Lo verificable desde aquí es que el
      // parámetro se envía; lo que hace con él es materia del DPA (D-06).
      mip_opt_out: true,
    });

    const transcript = result?.results?.channels?.[0]?.alternatives?.[0]?.transcript;

    if (!transcript || transcript.trim().length === 0) {
      console.warn('[Voice Transcriber] Empty transcription result');
      return null;
    }

    // DEF-006: antes se registraban 100 caracteres de la transcripción. Una nota de voz
    // a una clínica suele explicar el motivo de consulta, así que su contenido es un dato
    // de salud y no puede acabar en logs ni en Sentry.
    console.log('[Voice Transcriber] Transcribed:', redactText(transcript));
    return transcript;
  } catch (error) {
    console.error('[Voice Transcriber] Deepgram transcription error:', error);
    return null;
  }
}

/** Transcripción con OpenAI. */
async function transcribeWithOpenAI(audio: Buffer, clinicLocales?: string[] | null): Promise<string | null> {
  if (!process.env.OPENAI_API_KEY) {
    console.error('[Voice Transcriber] Sin proveedor de transcripción configurado');
    return null;
  }
  try {
    const language = transcriptionLanguage(clinicLocales);
    const { text } = await transcribe({
      model: createOpenAI({ apiKey: process.env.OPENAI_API_KEY }).transcription('gpt-4o-mini-transcribe'),
      audio,
      // `null` = detección automática. Solo el idioma, sin región: `es-DO` no es válido.
      ...(language ? { providerOptions: { openai: { language: language.split('-')[0] } } } : {}),
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(25_000),
    });
    const transcript = text?.trim();
    if (!transcript) return null;
    console.log('[Voice Transcriber] Transcribed:', redactText(transcript));
    return transcript;
  } catch (error: any) {
    // Solo el mensaje: el error del SDK incluye la petición.
    console.error('[Voice Transcriber] Fallo de OpenAI:', error?.message);
    return null;
  }
}

/**
 * Full pipeline: download Meta audio + transcribe
 */
export async function transcribeMetaVoiceNote(mediaId: string, shopId: string): Promise<string | null> {
  try {
    const audioBuffer = await downloadMetaAudio(mediaId, shopId);
    return await transcribeAudio(audioBuffer, 'audio/ogg');
  } catch (error) {
    console.error('[Voice Transcriber] Meta voice note pipeline error:', error);
    return null;
  }
}

/**
 * Full pipeline: download Twilio audio + transcribe
 */
export async function transcribeTwilioVoiceNote(mediaUrl: string): Promise<string | null> {
  try {
    const audioBuffer = await downloadTwilioAudio(mediaUrl);
    return await transcribeAudio(audioBuffer, 'audio/ogg');
  } catch (error) {
    console.error('[Voice Transcriber] Twilio voice note pipeline error:', error);
    return null;
  }
}
