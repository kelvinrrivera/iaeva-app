/**
 * Bandeja de recepción (T47).
 *
 * Une lista, hilo y contexto. La selección vive en la URL para poder enviar un enlace a un
 * compañero y recargar sin perder el sitio.
 *
 * Los datos se recargan cuando llega un evento de la conversación abierta, no en cada
 * evento: un mensaje en otra conversación solo actualiza la lista.
 */

'use client';

import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Inbox as InboxIcon } from 'lucide-react';
import InboxLayout from '@/components/inbox/InboxLayout';
import ConversationList from '@/components/inbox/ConversationList';
import ConversationThread from '@/components/inbox/ConversationThread';
import ContextPanel, { type ContextData } from '@/components/inbox/ContextPanel';
import Composer from '@/components/inbox/Composer';
import DraftCard from '@/components/inbox/DraftCard';
import ContactAvatar, { contactLabel } from '@/components/inbox/ContactAvatar';
import HandoffBar from '@/components/inbox/HandoffBar';
import { formatPhoneDisplay } from '@/lib/phone';
import { useConversationEvents } from '@/hooks/inbox/useConversationEvents';
import type {
  ConversationFilter,
  ConversationListItem,
  InboxMessageView,
  MessageCursor,
  ConversationNoteView,
  DraftView,
} from '@/lib/inbox/types';

export default function InboxPage() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-gray-500">Cargando bandeja…</p>}>
      <InboxContent />
    </Suspense>
  );
}

function InboxContent() {
  const router = useRouter();
  const params = useSearchParams();
  const selectedId = params.get('c');
  // Se llega así desde la ficha, la agenda o la sala de espera (lib/inbox/link.ts).
  const phoneParam = params.get('tel');
  const filterParam = params.get('f') as ConversationFilter | null;

  const professionalParam = params.get('p');

  const [professionals, setProfessionals] = useState<{ id: string; name: string }[]>([]);
  const [shopId, setShopId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [messages, setMessages] = useState<InboxMessageView[]>([]);
  const [notes, setNotes] = useState<ConversationNoteView[]>([]);
  const [draft, setDraft] = useState<DraftView | null>(null);
  const [cursor, setCursor] = useState<MessageCursor | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [context, setContext] = useState<(ContextData & { assigneeId: string | null }) | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Conversación cuyos mensajes ya se ven. Hasta entonces no se sabe si se puede escribir. */
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const { events, connection, refetch, refetchToken } = useConversationEvents(shopId);

  // ── Identidad y clínica ────────────────────────────────────────────────────
  useEffect(() => {
    fetch('/api/auth/profile')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        // La clínica activa sale de la membresía, que es donde vive el vínculo.
        const shop = d?.memberships?.[0]?.shopId ?? null;
        if (shop) setShopId(shop);
        if (d?.id) setMe(d.id);
      })
      .catch(() => { /* la bandeja se queda sin tiempo real; sigue usable */ });
  }, []);

  // Para filtrar por profesional. A un profesional la API solo le da su propio nombre: sin selector.
  useEffect(() => {
    fetch('/api/shop')
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => setProfessionals((s?.professionals ?? []).map((p: { id: string; name: string }) => ({ id: p.id, name: p.name }))))
      .catch(() => { /* sin selector; la lista sigue completa */ });
  }, []);

  // ── Lista ──────────────────────────────────────────────────────────────────
  const lastList = useRef(0);
  const loadList = useCallback(async () => {
    const turn = ++lastList.current;
    setLoadingList(true);
    try {
      const q = new URLSearchParams();
      if (filterParam) q.set('filter', filterParam);
      if (professionalParam) q.set('professional', professionalParam);
      const r = await fetch(`/api/inbox/conversations?${q}`);
      const rows = r.ok ? (await r.json()).conversations ?? [] : null;
      // Al cambiar rápido de filtro, una respuesta anterior no pisa a la última.
      if (rows && turn === lastList.current) setConversations(rows);
    } finally {
      if (turn === lastList.current) setLoadingList(false);
    }
  }, [filterParam, professionalParam]);

  useEffect(() => { loadList(); }, [loadList, refetchToken, events.length]);

  // ── Abrir por teléfono ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!phoneParam) return;
    let cancelado = false;
    setOpenError(null);
    (async () => {
      const r = await fetch('/api/inbox/conversations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: phoneParam }),
      }).catch(() => null);
      const d = await r?.json().catch(() => null);
      if (cancelado) return;
      if (!r?.ok || !d?.id) setOpenError(d?.detail ?? 'No se pudo abrir la conversación. Inténtalo otra vez.');
      // `replace`: al volver atrás se regresa a la ficha o a la agenda, no a este paso.
      router.replace(r?.ok && d?.id ? `/dashboard/inbox?c=${encodeURIComponent(d.id)}` : '/dashboard/inbox');
      loadList(); // por si se acaba de crear
    })();
    return () => { cancelado = true; };
  }, [phoneParam, router, loadList]);

  // ── Hilo ───────────────────────────────────────────────────────────────────
  // Notas internas del equipo. Se guardaban pero ninguna pantalla las leía.
  const loadNotes = useCallback(async (id: string): Promise<ConversationNoteView[]> => {
    const r = await fetch(`/api/inbox/conversations/${id}/notes`);
    if (!r.ok) return [];
    const data = await r.json().catch(() => ({}));
    return Array.isArray(data?.notes) ? data.notes : [];
  }, []);

  const loadMessages = useCallback(async (id: string, from?: MessageCursor | null) => {
    const qs = from ? `?cursor=${encodeCursorParam(from)}` : '';
    const r = await fetch(`/api/inbox/conversations/${id}/messages${qs}`);
    if (!r.ok) return null;
    return r.json();
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      setNotes([]);
      setContext(null);
      return;
    }

    let cancelado = false;

    (async () => {
      const page = await loadMessages(selectedId);
      if (cancelado || !page) return;

      // Llegan del más reciente al más antiguo; el hilo los pinta al revés.
      setMessages([...page.messages].reverse());
      setCursor(page.nextCursor);
      setHasMore(page.hasMore);
      setLoadedId(selectedId);

      // Marcar leído: es «leído por recepción», no «leído en WhatsApp».
      fetch(`/api/inbox/conversations/${selectedId}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lastReadMessageId: page.messages[0]?.id }),
      }).catch(() => {});

      const c = await fetch(`/api/inbox/conversations/${selectedId}/context`);
      if (!cancelado && c.ok) setContext(await c.json());

      const n = await loadNotes(selectedId);
      if (!cancelado) setNotes(n);
    })();

    return () => { cancelado = true; };
  }, [selectedId, loadMessages, loadNotes, refetchToken]);

  // Respuesta de la IA por aprobar. Se relee con cada evento de esta conversación.
  const loadDraft = useCallback(async (id: string): Promise<DraftView | null> => {
    const r = await fetch(`/api/inbox/conversations/${id}/draft`);
    return r.ok ? (await r.json()).draft ?? null : null;
  }, []);

  // Un evento de **esta** conversación recarga el hilo. Uno de otra, solo la lista.
  const eventosDeEsta = useMemo(
    () => events.filter((e) => e.conversationId === selectedId).length,
    [events, selectedId],
  );

  useEffect(() => {
    if (!selectedId || eventosDeEsta === 0) return;
    loadMessages(selectedId).then((page) => {
      if (page) setMessages([...page.messages].reverse());
    });
  }, [eventosDeEsta, selectedId, loadMessages]);

  // Al cambiar de conversación no queda nada de la anterior mientras llega la nueva.
  useEffect(() => {
    setDraft(null);
    setMessages([]);
    setNotes([]);
    setContext(null);
    setHasMore(false);
    setLoadedId(null);
    if (selectedId) setOpenError(null);
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelado = false;
    loadDraft(selectedId).then((d) => { if (!cancelado) setDraft(d); }).catch(() => {});
    return () => { cancelado = true; };
  }, [selectedId, eventosDeEsta, refetchToken, loadDraft]);

  const onLoadMore = useCallback(async () => {
    if (!selectedId || !cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await loadMessages(selectedId, cursor);
      if (page) {
        setMessages((prev) => [...[...page.messages].reverse(), ...prev]);
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
      }
    } finally {
      setLoadingMore(false);
    }
  }, [selectedId, cursor, loadingMore, loadMessages]);

  // ── Acciones ───────────────────────────────────────────────────────────────
  const onSend = useCallback(async (body: string, clientMessageId: string, attachment?: { file: File; voice: boolean }) => {
    if (!selectedId) return { ok: false, detail: 'Sin conversación seleccionada.' };

    let init: RequestInit = { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body, clientMessageId }) };
    if (attachment) {
      const form = new FormData();
      form.set('file', attachment.file);
      form.set('body', body);
      form.set('clientMessageId', clientMessageId);
      if (attachment.voice) form.set('voice', '1');
      init = { body: form };
    }
    const r = await fetch(`/api/inbox/conversations/${selectedId}/reply`, { method: 'POST', ...init });

    if (r.ok) {
      const page = await loadMessages(selectedId);
      if (page) setMessages([...page.messages].reverse());
      setDraft(await loadDraft(selectedId));
      return { ok: true };
    }

    const err = await r.json().catch(() => ({}));
    return { ok: false, detail: err?.detail ?? 'No se pudo enviar.' };
  }, [selectedId, loadMessages, loadDraft]);

  const onDecideDraft = useCallback(async (action: 'approve' | 'discard', body?: string) => {
    if (!selectedId || !draft) return { ok: false, detail: 'Este borrador ya no está pendiente.' };
    const r = await fetch(`/api/inbox/conversations/${selectedId}/draft`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, draftId: draft.id, body }),
    });
    const err = r.ok ? null : await r.json().catch(() => ({}));
    const [page, next] = await Promise.all([loadMessages(selectedId), loadDraft(selectedId)]);
    if (page) setMessages([...page.messages].reverse());
    setDraft(next);
    loadList();
    return r.ok ? { ok: true } : { ok: false, detail: err?.detail };
  }, [selectedId, draft, loadMessages, loadDraft, loadList]);

  const onAddNote = useCallback(async (body: string) => {
    if (!selectedId) return { ok: false, detail: 'Sin conversación seleccionada.' };

    const r = await fetch(`/api/inbox/conversations/${selectedId}/notes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body }),
    });

    if (r.ok) {
      setNotes(await loadNotes(selectedId));
      return { ok: true };
    }
    const err = await r.json().catch(() => ({}));
    return { ok: false, detail: err?.detail ?? 'No se pudo guardar la nota.' };
  }, [selectedId, loadNotes]);

  const select = useCallback((id: string) => {
    const q = new URLSearchParams(params.toString());
    q.set('c', id);
    router.push(`/dashboard/inbox?${q.toString()}`);
  }, [params, router]);

  const setFilter = useCallback((f: ConversationFilter | null) => {
    const q = new URLSearchParams(params.toString());
    if (f) q.set('f', f); else q.delete('f');
    q.delete('c');
    router.push(`/dashboard/inbox?${q.toString()}`);
  }, [params, router]);

  const setProfessional = useCallback((id: string | null) => {
    const q = new URLSearchParams(params.toString());
    if (id) q.set('p', id); else q.delete('p');
    q.delete('c');
    router.push(`/dashboard/inbox?${q.toString()}`);
  }, [params, router]);

  // La ventana se deduce del último entrante: si pasaron 24 h, Meta no admite texto libre.
  const windowOpen = useMemo(() => {
    const ultimoEntrante = [...messages].reverse().find((m) => m.direction === 'inbound');
    if (!ultimoEntrante) return false;
    return Date.now() - new Date(ultimoEntrante.createdAt).getTime() < 24 * 60 * 60 * 1000;
  }, [messages]);

  // Sin ningún mensaje suyo en todo el historial: es el primer contacto.
  const firstContact = !hasMore && !messages.some((m) => m.direction === 'inbound');

  const canSend = !context?.assigneeId || context.assigneeId === me;

  // Cabecera del hilo: con quién se habla. Sale de la lista para pintarse al instante; si no
  // está en ella (por el filtro, o porque es antigua), del contexto.
  const selectedConv = conversations.find((c) => c.id === selectedId) ?? context;

  const onHandoff = useCallback(async (a: { action: string; toUserId?: string }) => {
    if (!selectedId) return { ok: false, detail: 'Sin conversación seleccionada.' };
    const r = await fetch(`/api/inbox/conversations/${selectedId}/assignment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(a),
    });
    const c = await fetch(`/api/inbox/conversations/${selectedId}/context`);
    if (c.ok) setContext(await c.json());
    loadList();
    if (r.ok) return { ok: true };
    const err = await r.json().catch(() => ({}));
    return { ok: false, detail: err?.detail ?? 'No se pudo cambiar quién la atiende.' };
  }, [selectedId, loadList]);

  const onSendFollowup = useCallback(async () => {
    if (!selectedId) return { ok: false, detail: 'Sin conversación seleccionada.' };
    const r = await fetch(`/api/inbox/conversations/${selectedId}/reply`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: '-', purpose: 'conversation_followup', clientMessageId: crypto.randomUUID() }),
    });
    if (r.ok) {
      const page = await loadMessages(selectedId);
      if (page) setMessages([...page.messages].reverse());
      const c = await fetch(`/api/inbox/conversations/${selectedId}/context`);
      if (c.ok) setContext(await c.json());
      loadList();
      return { ok: true };
    }
    const err = await r.json().catch(() => ({}));
    return { ok: false, detail: err?.detail ?? 'No se pudo enviar.' };
  }, [selectedId, loadMessages, loadList]);

  const reloadContext = useCallback(async () => {
    if (!selectedId) return;
    const c = await fetch(`/api/inbox/conversations/${selectedId}/context`);
    if (c.ok) setContext(await c.json());
    loadList();
  }, [selectedId, loadList]);

  return (
    <div className="flex flex-col h-full">
      <header className="flex items-center gap-2 px-4 py-3 border-b border-gray-200 bg-white">
        <InboxIcon className="w-5 h-5 text-emerald-600" aria-hidden="true" />
        <h1 className="text-lg font-semibold text-gray-900">Bandeja</h1>
      </header>

      {(phoneParam || openError) && (
        <p
          role={openError ? 'alert' : 'status'}
          className={`px-4 py-2 text-sm border-b ${openError ? 'bg-red-50 border-red-200 text-red-800' : 'bg-gray-50 border-gray-200 text-gray-600'}`}
        >
          {openError ?? 'Abriendo la conversación…'}
        </p>
      )}

      <InboxLayout
        selectedId={selectedId}
        onBack={() => setFilter(filterParam)}
        connection={connection}
        onRefetch={refetch}
        list={
          <ConversationList
            conversations={conversations}
            selectedId={selectedId}
            filter={filterParam}
            onSelect={select}
            onFilterChange={setFilter}
            loading={loadingList}
            professionals={professionals}
            professional={professionalParam}
            onProfessionalChange={setProfessional}
          />
        }
        thread={
          <>
            {selectedConv && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 border-b border-gray-200 bg-white">
                <div className="flex items-center gap-3 min-w-0">
                  <ContactAvatar contact={selectedConv} size="sm" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 truncate">{contactLabel(selectedConv)}</p>
                    {(selectedConv.clientName || selectedConv.whatsappName) && (
                      <p className="text-xs text-gray-500 truncate">{formatPhoneDisplay(selectedConv.phoneNumber)}</p>
                    )}
                  </div>
                </div>
                {context && (
                  <HandoffBar
                    state={{
                      controlMode: context.controlMode,
                      assigneeId: context.assigneeId,
                      assigneeName: context.assigneeName,
                      canReassign: context.canReassign,
                      team: context.team ?? [],
                    }}
                    me={me}
                    onAction={onHandoff}
                  />
                )}
              </div>
            )}
            <ConversationThread
              messages={messages}
              loadingMore={loadingMore}
              hasMore={hasMore}
              onLoadMore={onLoadMore}
              notes={notes}
              authorNames={Object.fromEntries((context?.team ?? []).map((t) => [t.id, t.name]))}
            />
            {draft && (
              // La clave descarta lo que se estaba corrigiendo si llega una respuesta nueva.
              <DraftCard key={draft.id} draft={draft} canSend={canSend && windowOpen} onDecide={onDecideDraft} />
            )}
            {/* La clave descarta lo escrito al cambiar de paciente: no debe llegarle a otro. */}
            {loadedId === selectedId && <Composer
              key={selectedId}
              windowOpen={windowOpen}
              firstContact={firstContact}
              canSend={canSend}
              cannotSendReason={
                canSend ? null : 'Otra persona tiene aceptada esta conversación.'
              }
              onSend={onSend}
              onAddNote={onAddNote}
              followup={context?.followupTemplate ?? null}
              onSendFollowup={onSendFollowup}
            />}
          </>
        }
        context={context ? <ContextPanel data={context} onClientCreated={reloadContext} /> : null}
      />
    </div>
  );
}

function encodeCursorParam(c: MessageCursor): string {
  return btoa(`${c.createdAt}|${c.id}`).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
