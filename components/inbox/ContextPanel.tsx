/**
 * Panel de contexto (T47).
 *
 * La columna derecha: lo mínimo para atender sin abrir otra pantalla.
 *
 * Contacto: nombre de la ficha y, si no hay ficha, el nombre que el contacto tiene en
 * WhatsApp con un botón para crearla. Pacientes: resumen administrativo de visitas.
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

import { useState } from 'react';
import { Calendar, FileText, Globe, Phone, Mail, UserPlus, ExternalLink, Loader2 } from 'lucide-react';
import ContactAvatar from '@/components/inbox/ContactAvatar';
import { formatPhoneDisplay } from '@/lib/phone';

export interface ContextData {
  phoneNumber: string;
  clientId: string | null;
  clientName: string | null;
  whatsappName: string | null;
  email: string | null;
  clientSince: string | null;
  visits: number;
  lastVisit: string | null;
  noShows: number;
  preferredLocale: string | null;
  nextAppointment: { id: string; startTime: string; serviceName: string } | null;
  openCases: Array<{ id: string; type: string; nextAction: string | null }>;
  assigneeName: string | null;
  controlMode: string;
  canReassign: boolean;
  team: Array<{ id: string; name: string }>;
  followupTemplate: { status: string; text: string } | null;
}

export default function ContextPanel({
  data, locale = 'es', onClientCreated,
}: { data: ContextData; locale?: string; onClientCreated?: () => void }) {
  const fecha = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleDateString(locale, opts);
  return (
    <aside className="w-full h-full overflow-y-auto border-l border-gray-200 bg-white p-4 space-y-5">
      <section>
        <div className="flex items-center gap-3">
          <ContactAvatar contact={data} size="lg" />
          <div className="min-w-0">
            <p className="font-semibold text-gray-900 truncate">
              {data.clientName ?? data.whatsappName ?? formatPhoneDisplay(data.phoneNumber)}
            </p>
            {data.clientName && data.whatsappName && data.whatsappName !== data.clientName && (
              <p className="text-xs text-gray-500 truncate">En WhatsApp: {data.whatsappName}</p>
            )}
            {!data.clientName && (
              <p className="text-xs text-gray-500">
                {data.whatsappName ? 'Nombre en WhatsApp · sin ficha de paciente' : 'Sin ficha de paciente'}
              </p>
            )}
          </div>
        </div>

        <p className="flex items-center gap-2 text-sm text-gray-600 mt-3">
          <Phone className="w-4 h-4 text-gray-400" aria-hidden="true" />
          {formatPhoneDisplay(data.phoneNumber)}
        </p>
        {data.email && (
          <p className="flex items-center gap-2 text-sm text-gray-600 mt-1 min-w-0">
            <Mail className="w-4 h-4 text-gray-400 shrink-0" aria-hidden="true" />
            <span className="truncate">{data.email}</span>
          </p>
        )}
        {data.preferredLocale && (
          <p className="flex items-center gap-2 text-sm text-gray-600 mt-1">
            <Globe className="w-4 h-4 text-gray-400" aria-hidden="true" />
            Prefiere {data.preferredLocale}
          </p>
        )}

        {data.clientId ? (
          <a
            href={`/dashboard/clients/${data.clientId}`}
            className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:text-emerald-800"
          >
            Ver ficha del paciente
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        ) : (
          <CreatePatient
            phoneNumber={data.phoneNumber}
            suggestedName={data.whatsappName}
            onCreated={onClientCreated}
          />
        )}
      </section>

      {data.clientId && (
        <section>
          <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
            Paciente
          </h3>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
            <dt className="text-gray-500">Visitas</dt>
            <dd className="text-gray-900 text-right">{data.visits}</dd>
            <dt className="text-gray-500">Última visita</dt>
            <dd className="text-gray-900 text-right">
              {data.lastVisit ? fecha(data.lastVisit, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
            </dd>
            <dt className="text-gray-500">No vino</dt>
            <dd className={`text-right ${data.noShows > 0 ? 'text-amber-700 font-medium' : 'text-gray-900'}`}>
              {data.noShows === 0 ? 'Nunca' : `${data.noShows} ${data.noShows === 1 ? 'vez' : 'veces'}`}
            </dd>
            {data.clientSince && (
              <>
                <dt className="text-gray-500">Paciente desde</dt>
                <dd className="text-gray-900 text-right">{fecha(data.clientSince, { month: 'short', year: 'numeric' })}</dd>
              </>
            )}
          </dl>
        </section>
      )}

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

/** Alta rápida de un contacto como paciente, con su nombre de WhatsApp ya escrito. */
function CreatePatient({
  phoneNumber, suggestedName, onCreated,
}: { phoneNumber: string; suggestedName: string | null; onCreated?: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(suggestedName ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => { setName(suggestedName ?? ''); setOpen(true); }}
        className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-100"
      >
        <UserPlus className="w-4 h-4" aria-hidden="true" />
        Crear ficha de paciente
      </button>
    );
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const r = await fetch('/api/clients', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), phoneNumber: `+${phoneNumber}` }),
      });
      if (r.ok || r.status === 409) {
        setOpen(false);
        onCreated?.();
        return;
      }
      const d = await r.json().catch(() => null);
      setError(
        r.status === 403
          ? 'Solo la administración puede crear fichas.'
          : d?.details?.[0]?.message ?? d?.error ?? 'No se pudo crear la ficha.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="mt-3 space-y-2">
      <label htmlFor="new-patient-name" className="block text-xs font-medium text-gray-600">
        Nombre del paciente
      </label>
      <input
        id="new-patient-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
        minLength={2}
        maxLength={100}
        autoFocus
        className="w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
      />
      {suggestedName && (
        <p className="text-[11px] text-gray-500">Es el nombre que tiene en WhatsApp: corrígelo si hace falta.</p>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving || name.trim().length < 2}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
          Crear ficha
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-3 py-1.5 text-sm text-gray-600 hover:text-gray-900">
          Cancelar
        </button>
      </div>
    </form>
  );
}
