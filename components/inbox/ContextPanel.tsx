/**
 * Panel de contexto (T47).
 *
 * La columna derecha: lo mínimo para atender sin abrir otra pantalla.
 *
 * **Mínimo dato, a propósito.** Aquí no va el historial clínico ni las notas del equipo
 * sobre el paciente: va lo administrativo —próxima cita, gestiones abiertas, idioma— que
 * es lo que recepción necesita para responder. El plan lo pide así, y la razón es que una
 * pantalla abierta todo el día delante de una sala de espera no es sitio para datos de
 * salud.
 *
 * Tampoco se muestra «actividad de la IA» entendida como su razonamiento: el plan lo
 * prohíbe. Mostrar un prompt o una cadena de pensamiento expone instrucciones internas y
 * texto no aprobado.
 */

'use client';

import { Calendar, FileText, Globe, UserCircle2, Phone } from 'lucide-react';

export interface ContextData {
  phoneNumber: string;
  clientName: string | null;
  preferredLocale: string | null;
  nextAppointment: { id: string; startTime: string; serviceName: string } | null;
  openCases: Array<{ id: string; type: string; nextAction: string | null }>;
  assigneeName: string | null;
}

export default function ContextPanel({ data, locale = 'es' }: { data: ContextData; locale?: string }) {
  return (
    <aside className="w-full h-full overflow-y-auto border-l border-gray-200 bg-white p-4 space-y-5">
      <section>
        <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
          Contacto
        </h3>
        <p className="flex items-center gap-2 text-sm text-gray-900">
          <UserCircle2 className="w-4 h-4 text-gray-400" aria-hidden="true" />
          {data.clientName ?? <span className="italic text-gray-500">Sin nombre registrado</span>}
        </p>
        <p className="flex items-center gap-2 text-sm text-gray-600 mt-1">
          <Phone className="w-4 h-4 text-gray-400" aria-hidden="true" />
          {data.phoneNumber}
        </p>
        {data.preferredLocale && (
          <p className="flex items-center gap-2 text-sm text-gray-600 mt-1">
            <Globe className="w-4 h-4 text-gray-400" aria-hidden="true" />
            Prefiere {data.preferredLocale}
          </p>
        )}
      </section>

      <section>
        <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
          Próxima cita
        </h3>
        {data.nextAppointment ? (
          <a
            href={`/dashboard/calendar?appointment=${data.nextAppointment.id}`}
            className="flex items-start gap-2 text-sm text-gray-900 hover:text-emerald-700"
          >
            <Calendar className="w-4 h-4 text-gray-400 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              {new Date(data.nextAppointment.startTime).toLocaleString(locale, {
                weekday: 'short', day: 'numeric', month: 'short',
                hour: '2-digit', minute: '2-digit',
              })}
              <br />
              <span className="text-gray-500">{data.nextAppointment.serviceName}</span>
            </span>
          </a>
        ) : (
          <p className="text-sm text-gray-500">Sin citas próximas.</p>
        )}
      </section>

      <section>
        <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
          Gestiones abiertas
        </h3>
        {data.openCases.length === 0 ? (
          <p className="text-sm text-gray-500">Ninguna.</p>
        ) : (
          <ul className="space-y-2">
            {data.openCases.map((c) => (
              <li key={c.id} className="flex items-start gap-2 text-sm">
                <FileText className="w-4 h-4 text-gray-400 mt-0.5 shrink-0" aria-hidden="true" />
                <span className="text-gray-900">
                  {CASE_LABEL[c.type] ?? c.type}
                  {c.nextAction && (
                    <span className="block text-gray-500 text-xs">{c.nextAction}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.assigneeName && (
        <section>
          <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
            Atiende
          </h3>
          <p className="text-sm text-gray-900">{data.assigneeName}</p>
        </section>
      )}
    </aside>
  );
}

const CASE_LABEL: Record<string, string> = {
  booking_incomplete: 'Reserva sin terminar',
  reschedule_pending: 'Reprogramación pendiente',
  no_show_followup: 'Seguimiento tras ausencia',
  admin_question: 'Pregunta administrativa',
};
