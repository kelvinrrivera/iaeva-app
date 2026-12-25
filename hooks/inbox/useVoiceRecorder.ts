'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { webmToOgg } from '@/lib/inbox/webm-to-ogg';

/** Tope de una nota: a la calidad de abajo cabe de sobra en el límite de subida. */
export const MAX_SECONDS = 600;
/** WhatsApp pide Ogg/Opus. Chrome y Edge graban Opus en WebM (se reenvasa) y Safari, MP4. */
const FORMATS = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4'];

export interface Recording { file: File; voice: boolean }

export const canRecord = (): boolean =>
  typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
  && FORMATS.some((f) => MediaRecorder.isTypeSupported(f));

async function toFile(blob: Blob, format: string): Promise<Recording> {
  if (format.startsWith('audio/mp4')) {
    return { file: new File([blob], 'nota-de-voz.m4a', { type: 'audio/mp4' }), voice: false };
  }
  let bytes: Uint8Array | null = new Uint8Array(await blob.arrayBuffer());
  if (format.startsWith('audio/webm')) bytes = webmToOgg(bytes);
  if (!bytes?.length) throw new Error('Grabación vacía');
  return { file: new File([new Uint8Array(bytes)], 'nota-de-voz.ogg', { type: 'audio/ogg' }), voice: true };
}

export function useVoiceRecorder(onDone: (r: Recording) => void, onError: (message: string) => void) {
  const [seconds, setSeconds] = useState<number | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const keep = useRef(false);
  const alive = useRef(true);
  const starting = useRef(false);

  const finish = useCallback((save: boolean) => {
    keep.current = save;
    if (recorder.current?.state === 'recording') recorder.current.stop();
  }, []);

  // Al salir de la conversación se suelta el micrófono y la grabación se descarta.
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; finish(false); };
  }, [finish]);

  const recording = seconds !== null;
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setSeconds((s) => (s === null ? s : s + 1)), 1000);
    return () => clearInterval(t);
  }, [recording]);
  useEffect(() => { if (seconds !== null && seconds >= MAX_SECONDS) finish(true); }, [seconds, finish]);

  const start = useCallback(async () => {
    if (starting.current || recorder.current) return;
    starting.current = true;
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      const release = () => stream?.getTracks().forEach((t) => t.stop());
      if (!alive.current) { release(); return; }
      const format = FORMATS.find((f) => MediaRecorder.isTypeSupported(f))!;
      const rec = new MediaRecorder(stream, { mimeType: format, audioBitsPerSecond: 24_000 });
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
      rec.onstop = async () => {
        release();
        recorder.current = null;
        if (!alive.current) return;
        setSeconds(null);
        if (!keep.current) return;
        try {
          const done = await toFile(new Blob(parts, { type: format }), format);
          if (alive.current) onDone(done);
        } catch {
          if (alive.current) onError('No se pudo preparar la grabación. Vuelve a grabarla.');
        }
      };
      keep.current = false;
      rec.start();
      recorder.current = rec;
      setSeconds(0);
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      const name = e instanceof Error ? e.name : '';
      onError(name === 'NotAllowedError'
        ? 'El navegador no tiene permiso para usar el micrófono. Actívalo en el icono junto a la dirección de la página.'
        : name === 'NotFoundError' ? 'No se encontró ningún micrófono en este equipo.'
        : 'No se pudo empezar a grabar. Comprueba que otra aplicación no esté usando el micrófono.');
    } finally {
      starting.current = false;
    }
  }, [onDone, onError]);

  return { seconds, start, stop: useCallback(() => finish(true), [finish]), cancel: useCallback(() => finish(false), [finish]) };
}
