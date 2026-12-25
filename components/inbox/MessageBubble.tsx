/**
 * Un mensaje en el hilo (T47).
 *
 * Lo que este componente tiene que dejar claro de un vistazo es **quién habló**. En una
 * bandeja donde la IA y el equipo escriben al mismo paciente, confundir un mensaje
 * automático con uno humano lleva a repetir lo ya dicho o a contradecirlo.
 *
 * Por eso el autor no se distingue solo por el color: lleva etiqueta. El color solo no
 * funciona para quien no lo percibe igual, y esta pantalla se usa a diario.
 */

'use client';

import { Bot, User, UserCircle2, Info, Check, CheckCheck, AlertCircle, HelpCircle } from 'lucide-react';
import type { InboxMessageView } from '@/lib/inbox/types';
import { attachmentLabel } from '@/lib/whatsapp/inbound-attachment';
import Attachment from './Attachment';

interface Props {
  message: InboxMessageView;
  /** Nombre de quien escribió, si es del equipo. */
  authorName?: string | null;
  locale?: string;
}

const AUTHOR_LABEL: Record<string, string> = {
  patient: 'Paciente',
  ai: 'Asistente',
  staff: 'Recepción',
  system: 'Sistema',
};

export default function MessageBubble({ message, authorName, locale = 'es' }: Props) {
  const esSaliente = message.direction === 'outbound';
  const esSistema = message.actorKind === 'system';

  // Un aviso del sistema no es un mensaje del paciente ni nuestro: va centrado y sin
  // burbuja, para que nadie crea que se envió a nadie.
  if (esSistema) {
    return (
      <div className="flex justify-center my-2">
        <span className="inline-flex items-center gap-1.5 text-xs text-gray-500 bg-gray-100 rounded-full px-3 py-1">
          <Info className="w-3 h-3" aria-hidden="true" />
          {message.body}
        </span>
      </div>
    );
  }

  const Icono =
    message.actorKind === 'ai' ? Bot
    : message.actorKind === 'staff' ? UserCircle2
    : User;

  const etiqueta =
    message.actorKind === 'staff' && authorName
      ? authorName
      : AUTHOR_LABEL[message.actorKind] ?? 'Desconocido';

  return (
    <div className={`flex ${esSaliente ? 'justify-end' : 'justify-start'} mb-3`}>
      <div className={`max-w-[75%] ${esSaliente ? 'items-end' : 'items-start'} flex flex-col`}>
        <span className="flex items-center gap-1 text-xs text-gray-500 mb-0.5 px-1">
          <Icono className="w-3 h-3" aria-hidden="true" />
          {etiqueta}
        </span>

        <div
          className={`rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words ${
            esSaliente
              ? message.actorKind === 'ai'
                ? 'bg-violet-100 text-violet-950 rounded-br-sm'
                : 'bg-emerald-600 text-white rounded-br-sm'
              : 'bg-white border border-gray-200 text-gray-900 rounded-bl-sm'
          }`}
        >
          {message.hasMedia && (
            <Attachment
              src={`/api/inbox/conversations/${encodeURIComponent(message.conversationId)}/messages/${encodeURIComponent(message.id)}/media`}
              mimeType={message.mediaType}
              label={attachmentLabel(message.mediaType)}
              outbound={esSaliente}
            />
          )}
          {message.body ?? (!message.hasMedia && <span className="italic opacity-70">Sin contenido</span>)}
        </div>

        <span className="flex items-center gap-1 text-[11px] text-gray-400 mt-0.5 px-1">
          <time dateTime={message.createdAt}>
            {new Date(message.createdAt).toLocaleTimeString(locale, {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </time>
          {esSaliente && <DeliveryMark message={message} />}
        </span>
        {esSaliente && message.deliveryStatus === 'failed' && (
          <span className="text-xs text-red-700 px-1">No se envió. {message.failureReason}</span>
        )}
      </div>
    </div>
  );
}

/**
 * Marca de entrega.
 *
 * **No se afirma nada sin recibo.** `unknown` tiene su propio icono y su propio texto
 * porque es un estado real: cuando se pierde el ACK de Meta no sabemos si llegó.
 * Mostrarlo como fallido llevaría a reenviar algo que quizá el paciente ya recibió.
 */
function DeliveryMark({ message }: { message: InboxMessageView }) {
  switch (message.deliveryStatus) {
    case 'read':
      return (
        <span title="Leído en WhatsApp" className="text-sky-500">
          <CheckCheck className="w-3.5 h-3.5" aria-label="Leído" />
        </span>
      );
    case 'delivered':
      return (
        <span title="Entregado">
          <CheckCheck className="w-3.5 h-3.5" aria-label="Entregado" />
        </span>
      );
    case 'sent':
      return (
        <span title="Enviado">
          <Check className="w-3.5 h-3.5" aria-label="Enviado" />
        </span>
      );
    case 'failed':
      return (
        <span title={message.failureReason ?? 'No se pudo enviar'} className="text-red-500">
          <AlertCircle className="w-3.5 h-3.5" aria-label="Falló" />
        </span>
      );
    case 'unknown':
      return (
        <span
          title="No sabemos si llegó. No lo reenvíes sin comprobarlo: puede haberse entregado."
          className="text-amber-500"
        >
          <HelpCircle className="w-3.5 h-3.5" aria-label="Entrega incierta" />
        </span>
      );
    default:
      return null;
  }
}
