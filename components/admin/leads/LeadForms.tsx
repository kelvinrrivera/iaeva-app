'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

type Stage = 'CONTACT' | 'BOOKED' | 'DONE' | 'TRIAL' | 'WON' | 'LOST';
const LABEL: Record<Stage, string> = { CONTACT: 'Por contactar', BOOKED: 'Demo reservada', DONE: 'Demo hecha', TRIAL: 'En prueba', WON: 'Cliente', LOST: 'Perdido' };

const input = 'mt-1 block w-full bg-white border border-gray-300 rounded-lg px-3 py-2 text-sm text-charcoal disabled:bg-gray-50 disabled:text-gray-400';
const label = 'block text-xs font-semibold text-gray-600';
const primary = 'px-4 py-2 rounded-xl bg-charcoal text-white text-sm font-semibold disabled:opacity-60';
const secondary = 'px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:border-gray-400 disabled:opacity-60';

function useLeadAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (body: Record<string, unknown>, after?: () => void) => start(async () => {
    setError(null);
    try {
      const res = await fetch('/api/admin/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError(json.error ?? 'No se pudo guardar.'); return; }
      if (after) after(); else router.refresh();
    } catch {
      setError('Sin conexión. Vuelve a probar.');
    }
  });
  return { pending, error, setError, run, router };
}
const Problem = ({ text }: { text: string | null }) => (text ? <p role="alert" className="text-sm text-red-700 mt-2">{text}</p> : null);

export function StagePicker({ id, stage, stages, lostReason }: { id: string; stage: Stage; stages: Stage[]; lostReason: string | null }) {
  const { pending, error, run, router } = useLeadAction();
  const [losing, setLosing] = useState(false);
  const [reason, setReason] = useState(lostReason ?? '');
  return (
    <div>
      <div role="group" aria-label="Etapa" className="flex flex-wrap gap-1.5">
        {stages.map((s) => (
          <button
            key={s} type="button" disabled={pending} aria-pressed={s === stage}
            onClick={() => (s === 'LOST' ? setLosing(true) : (setLosing(false), run({ action: 'setStage', id, stage: s })))}
            className={`px-3 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-60 ${s === stage ? 'bg-charcoal text-white' : 'bg-white border border-gray-200 text-gray-600 hover:border-gray-400'}`}
          >
            {LABEL[s]}
          </button>
        ))}
      </div>
      {stage === 'LOST' && !losing && lostReason && <p className="text-sm text-gray-600 mt-2">Motivo: {lostReason}</p>}
      {losing && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); run({ action: 'setStage', id, stage: 'LOST', lostReason: reason }, () => { setLosing(false); router.refresh(); }); }}>
          <label className={`${label} w-72 max-w-full`}>¿Por qué se perdió?
            <input className={input} value={reason} maxLength={300} autoFocus placeholder="Precio, ya usa otro, no responde…" onChange={(e) => setReason(e.target.value)} />
          </label>
          <button className={primary} disabled={pending}>Marcar como perdido</button>
          <button type="button" className={secondary} onClick={() => setLosing(false)}>Cancelar</button>
        </form>
      )}
      <Problem text={error} />
    </div>
  );
}

export function NextStep({ id, nextStep, date, today }: { id: string; nextStep: string | null; date: string | null; today: string }) {
  const { pending, error, run } = useLeadAction();
  const [text, setText] = useState(nextStep ?? '');
  const [day, setDay] = useState(date ?? '');
  return (
    <form onSubmit={(e) => { e.preventDefault(); run({ action: 'setNextStep', id, nextStep: text, date: day || null }); }}>
      <div className="grid sm:grid-cols-[1fr_160px] gap-3">
        <label className={label}>Qué vas a hacer
          <input className={input} value={text} maxLength={300} required placeholder="Llamar para resolver dudas" onChange={(e) => setText(e.target.value)} />
        </label>
        <label className={label}>Cuándo
          <input className={input} type="date" value={day} min={date && date < today ? date : today} required onChange={(e) => setDay(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2 mt-3">
        <button className={primary} disabled={pending}>Guardar</button>
        {nextStep && <button type="button" className={secondary} disabled={pending} onClick={() => run({ action: 'setNextStep', id, nextStep: '', date: null })}>Marcar como hecho</button>}
      </div>
      <Problem text={error} />
    </form>
  );
}

export function NoteForm({ id }: { id: string }) {
  const { pending, error, run, router } = useLeadAction();
  const [body, setBody] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (body.trim()) run({ action: 'addNote', id, body }, () => { setBody(''); router.refresh(); }); }}>
      <label className={label}>Nueva nota
        <textarea className={`${input} min-h-20`} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
      </label>
      <button className={`${primary} mt-3`} disabled={pending || !body.trim()}>Añadir nota</button>
      <Problem text={error} />
    </form>
  );
}

interface Details {
  id: string; contactName: string; clinicName: string; locations: number | null; website: string; noWebsite: boolean;
  currentSystem: string; country: string; message: string;
}

export function LeadDetails({ lead, countries }: { lead: Details; countries: { code: string; name: string }[] }) {
  const { pending, error, run } = useLeadAction();
  const [d, setD] = useState({ ...lead, locations: lead.locations ? String(lead.locations) : '' });
  const set = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setD({ ...d, [k]: e.target.value });
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run({ action: 'update', ...d, locations: d.locations ? Number(d.locations) : null }); }}>
      <label className={label}>Clínica o grupo<input className={input} value={d.clinicName} maxLength={160} onChange={set('clinicName')} /></label>
      <label className={label}>Persona de contacto<input className={input} value={d.contactName} maxLength={120} onChange={set('contactName')} /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>Sucursales<input className={input} type="number" min={1} max={1000} value={d.locations} onChange={set('locations')} /></label>
        <label className={label}>País
          <select className={input} value={d.country} onChange={set('country')}>
            <option value="">Sin indicar</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </label>
      </div>
      <div>
        <label className={label}>Web<input className={input} value={d.noWebsite ? '' : d.website} disabled={d.noWebsite} maxLength={300} placeholder="clinicasol.com" onChange={set('website')} /></label>
        <label className="flex items-center gap-2 text-sm text-gray-600 mt-2"><input type="checkbox" checked={d.noWebsite} onChange={(e) => setD({ ...d, noWebsite: e.target.checked })} />No tiene web</label>
      </div>
      <label className={label}>Sistema de gestión actual<input className={input} value={d.currentSystem} maxLength={160} onChange={set('currentSystem')} /></label>
      <label className={label}>Qué quiere ver<textarea className={`${input} min-h-20`} value={d.message} maxLength={1000} onChange={set('message')} /></label>
      <button className={primary} disabled={pending}>Guardar datos</button>
      <Problem text={error} />
    </form>
  );
}

export function DeleteLead({ id }: { id: string }) {
  const { pending, error, run, router } = useLeadAction();
  return (
    <div className="border-t border-gray-200 pt-4">
      <button
        type="button" disabled={pending}
        className="text-sm font-semibold text-red-700 hover:underline disabled:opacity-60"
        onClick={() => window.confirm('Se borran sus datos, notas e historial. La cita de la agenda no se toca. ¿Borrar este lead?') && run({ action: 'delete', id }, () => router.push('/admin/leads'))}
      >
        Borrar lead
      </button>
      <Problem text={error} />
    </div>
  );
}
