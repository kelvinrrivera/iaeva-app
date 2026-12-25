/**
 * Lista de conversaciones (T47).
 *
 * La columna izquierda. Su trabajo es que recepción vea de un vistazo **qué está
 * esperando a una persona**, que es lo único que no puede esperar.
 */

'use client';

import { Bot, UserCircle2, Clock, CheckCircle2, ClipboardCheck, Users } from 'lucide-react';
import type { ConversationFilter, ConversationListItem } from '@/lib/inbox/types';
import ContactAvatar, { contactLabel } from '@/components/inbox/ContactAvatar';

interface Props {
  conversations: ConversationListItem[];
  selectedId: string | null;
  filter: ConversationFilter | null;
  onSelect: (id: string) => void;
  onFilterChange: (f: ConversationFilter | null) => void;
  loading?: boolean;
  /** Para filtrar por profesional. Vacío: no se ofrece (uno solo, o quien mira es profesional). */
  professionals?: { id: string; name: string }[];
  professional?: string | null;
  onProfessionalChange?: (id: string | null) => void;
}

const FILTERS: Array<{ key: ConversationFilter | null; label: string; icon: typeof Bot }> = [
  { key: null, label: 'Todas', icon: Users },
  { key: 'needs_approval', label: 'Por aprobar', icon: ClipboardCheck },
  { key: 'waiting_human', label: 'Esperando', icon: Clock },
  { key: 'mine', label: 'Mías', icon: UserCircle2 },
  { key: 'ai_handling', label: 'IA', icon: Bot },
  { key: 'resolved', label: 'Resueltas', icon: CheckCircle2 },
];

export default function ConversationList({
  conversations, selectedId, filter, onSelect, onFilterChange, loading, professionals = [], professional = null, onProfessionalChange,
}: Props) {
  return (
    <div className="flex flex-col h-full border-r border-gray-200 bg-gray-50">
      <div
        className="flex gap-1 p-2 overflow-x-auto border-b border-gray-200 bg-white"
        role="tablist"
        aria-label="Filtrar conversaciones"
      >
        {FILTERS.map(({ key, label, icon: Icon }) => {
          const activo = filter === key;
          return (
            <button
              key={label}
              role="tab"
              aria-selected={activo}
              onClick={() => onFilterChange(key)}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                activo
                  ? 'bg-emerald-600 text-white'
                  : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>

      {professionals.length > 1 && (
        <label className="flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-600">
          Profesional
          <select
            value={professional ?? ''}
            onChange={(e) => onProfessionalChange?.(e.target.value || null)}
            className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white py-1.5 pl-2.5 pr-8 text-xs font-medium text-gray-900"
          >
            <option value="">Todos</option>
            {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="none">Sin cita todavía</option>
          </select>
        </label>
      )}

      <div className="flex-1 overflow-y-auto" role="list">
        {loading && conversations.length === 0 && (
          <p className="p-4 text-sm text-gray-500">Cargando conversaciones…</p>
        )}

        {!loading && conversations.length === 0 && (
          // Un vacío explicado, no una lista en blanco que parece un fallo.
          <p className="p-4 text-sm text-gray-500">
            {professional
              ? 'No hay conversaciones con estos filtros.'
              : filter === 'waiting_human'
              ? 'No hay nadie esperando. La IA está atendiendo.'
              : filter === 'needs_approval'
              ? 'No hay respuestas por aprobar.'
              : 'No hay conversaciones en este filtro.'}
          </p>
        )}

        {conversations.map((c) => (
          <button
            key={c.id}
            role="listitem"
            onClick={() => onSelect(c.id)}
            aria-current={selectedId === c.id}
            className={`w-full text-left px-3 py-2.5 border-b border-gray-100 transition ${
              selectedId === c.id ? 'bg-emerald-50' : 'hover:bg-white'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <ContactAvatar contact={c} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-sm text-gray-900 truncate">
                    {/* Nunca se inventa un nombre: ficha, nombre de WhatsApp o teléfono. */}
                    {contactLabel(c)}
                    {!c.clientName && c.whatsappName && (
                      <span className="ml-1.5 text-[11px] font-normal text-gray-400">sin ficha</span>
                    )}
                  </span>
                  {c.unreadCount > 0 && (
                    <span
                      className="shrink-0 bg-emerald-600 text-white text-[11px] rounded-full px-1.5 py-0.5"
                      aria-label={`${c.unreadCount} sin leer`}
                    >
                      {c.unreadCount}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 mt-0.5">
                  {c.controlMode === 'BOT' ? (
                    <Bot className="w-3 h-3 text-violet-500 shrink-0" aria-label="La IA atiende" />
                  ) : (
                    <UserCircle2 className="w-3 h-3 text-emerald-600 shrink-0" aria-label="Atiende una persona" />
                  )}
                  <p className="flex-1 text-xs text-gray-500 truncate">
                    {c.preview ?? 'Sin mensajes'}
                  </p>
                  {c.hasDraft && (
                    <span className="shrink-0 rounded-full bg-violet-100 px-1.5 py-0.5 text-[11px] font-medium text-violet-800">
                      Por aprobar
                    </span>
                  )}
                </div>
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
