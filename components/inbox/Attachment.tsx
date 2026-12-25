/**
 * Adjunto de un mensaje, del paciente o del equipo.
 *
 * No se carga solo: la bandeja suele estar a la vista en recepción, y una foto enviada a una
 * clínica no debería aparecer en pantalla sin que alguien decida abrirla.
 */

'use client';

import { useState } from 'react';
import { FileText, ImageIcon, Mic, Video } from 'lucide-react';

interface Props { src: string; mimeType: string | null; label: string; outbound?: boolean }

export default function Attachment({ src, mimeType, label, outbound }: Props) {
  const [state, setState] = useState<'closed' | 'open' | 'gone'>('closed');
  const kind = mimeType?.split('/')[0];
  const Icon = kind === 'image' ? ImageIcon : kind === 'video' ? Video : kind === 'audio' ? Mic : FileText;
  const failed = () => setState('gone');
  const row = 'flex items-center gap-2 text-sm';

  if (state === 'gone') {
    return (
      <p className={`${row} opacity-70`}>
        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
        {label} no disponible. {outbound
          ? 'WhatsApp solo guarda los archivos 30 días.'
          : 'WhatsApp solo guarda los archivos unos días; puedes pedir que te lo envíen otra vez.'}
      </p>
    );
  }

  if (kind !== 'image' && kind !== 'audio' && kind !== 'video') {
    return (
      <a href={src} target="_blank" rel="noreferrer" className={`${row} font-medium underline underline-offset-2`}>
        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
        Descargar documento
      </a>
    );
  }

  if (state === 'closed') {
    return (
      <button type="button" onClick={() => setState('open')} className={`${row} font-medium underline underline-offset-2`}>
        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
        {kind === 'audio' ? 'Escuchar nota de voz' : kind === 'video' ? 'Ver vídeo' : 'Ver foto'}
      </button>
    );
  }

  if (kind === 'audio') return <audio src={src} controls autoPlay onError={failed} className="max-w-full" />;
  if (kind === 'video') return <video src={src} controls onError={failed} className="max-h-80 max-w-full rounded-lg" />;
  // eslint-disable-next-line @next/next/no-img-element -- privada y de paso: no debe entrar en la caché del optimizador.
  return <img src={src} alt={outbound ? 'Foto enviada al paciente' : 'Foto enviada por el paciente'} onError={failed} className="max-h-80 max-w-full rounded-lg" />;
}
