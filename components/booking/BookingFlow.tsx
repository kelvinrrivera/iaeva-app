'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, CalendarDays, Check, ChevronLeft, ChevronRight, Download, Globe, MapPin,
  MessageCircle, Stethoscope, User, Users, Video,
} from 'lucide-react';
import {
  dateLabel, durationLabel, googleCalendarUrl, groupByDayPart, icsFile, monthGrid, monthLabel,
  onAccent, phoneDisplay, priceLabel, shiftMonth, timeLabel, weekdayInitials,
} from './format';
import { isGuidedDemo, zoneCity } from '@/lib/public-booking/online';
import { zonedDate, zonedTimeToInstant } from '@/lib/time/zoned';

export interface BookingShop {
  slug: string;
  name: string;
  description: string | null;
  address: string | null;
  logoUrl: string | null;
  locale: string;
  timeZone: string;
  timeZoneLabel: string;
  hour12: boolean;
  currency: string;
  accentColor: string | null;
  whatsapp: string | null;
  horizonDays: number;
  services: { id: string; name: string; description: string | null; durationMinutes: number; priceMinor: number; prepInstructions: string | null; recallDays?: number | null }[];
  professionals: { id: string; name: string }[];
}

interface Props {
  shop: BookingShop;
  /** Hoy en la clínica, YYYY-MM-DD. */
  today: string;
  embed: boolean;
  /** Dentro de la ventana del widget: la tarjeta ocupa todo el marco. */
  popup?: boolean;
  phoneExample: string;
  initialServiceId?: string | null;
  initialProfessionalId?: string | null;
}

type Step = 'service' | 'professional' | 'when' | 'details' | 'done';
const ANY = 'any';

interface Booked {
  start: string;
  end: string;
  serviceName: string;
  professionalName: string;
  durationMinutes: number;
  priceMinor: number;
  name: string;
}

interface LeadTools {
  phoneCountry: (raw: string, fallback: string) => string | null;
  parseClinicDetails: typeof import('@/lib/leads/demo-lead').parseClinicDetails;
  countries: { code: string; name: string }[];
}
async function loadLeadTools(): Promise<LeadTools> {
  const [{ phoneCountry }, { parseClinicDetails, countryName }, { getCountries }] = await Promise.all([
    import('@/lib/phone'), import('@/lib/leads/demo-lead'), import('libphonenumber-js/max'),
  ]);
  const countries = getCountries().map((code) => ({ code: code as string, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return { phoneCountry, parseClinicDetails, countries };
}

interface ClinicForm { name: string; locations: string; website: string; noWebsite: boolean; system: string; country: string }
const EMPTY_CLINIC: ClinicForm = { name: '', locations: '', website: '', noWebsite: false, system: '', country: '' };
/** Con los nombres que espera el servidor. `website` a secas es la trampa para bots. */
const clinicBody = (c: ClinicForm) => ({
  clinicName: c.name.trim(), clinicLocations: c.locations.trim(), clinicWebsite: c.website.trim(), clinicNoWebsite: c.noWebsite,
  clinicSystem: c.system.trim(), clinicCountry: c.country || undefined,
});
const FIELD_ID: Record<string, string> = {
  name: 'bk-name', phone: 'bk-phone', code: 'bk-code', clinicName: 'bk-clinic', clinicLocations: 'bk-locations',
  clinicWebsite: 'bk-web', clinicSystem: 'bk-system', clinicCountry: 'bk-country',
};

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '·';

function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Una hora de la clínica (HH:mm) vista en otra zona, o `null` si allí ya es otro día. */
function timeInZone(date: string, time: string, from: string, to: string): string | null {
  const [h, m] = time.split(':').map(Number);
  const at = zonedTimeToInstant(date, h * 60 + m, from);
  if (zonedDate(at, to) !== date) return null;
  return new Intl.DateTimeFormat('en-GB', { timeZone: to, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
}

/** Avisa a la página que incrusta el widget (altura y reserva hecha). */
function tellParent(message: Record<string, unknown>) {
  if (typeof window !== 'undefined' && window.parent !== window) {
    window.parent.postMessage({ source: 'iaeva-booking', ...message }, '*');
  }
}

export default function BookingFlow({ shop, today, embed, popup = false, phoneExample, initialServiceId, initialProfessionalId }: Props) {
  const singlePro = shop.professionals.length === 1;
  const startService = shop.services.find((s) => s.id === initialServiceId)?.id ?? (shop.services.length === 1 ? shop.services[0].id : null);
  const startPro = singlePro
    ? shop.professionals[0].id
    : shop.professionals.find((p) => p.id === initialProfessionalId)?.id ?? null;

  const [serviceId, setServiceId] = useState<string | null>(startService);
  const [professionalId, setProfessionalId] = useState<string | null>(startPro);
  const [step, setStep] = useState<Step>(() => (!startService ? 'service' : !startPro ? 'professional' : 'when'));

  const [month, setMonth] = useState(today.slice(0, 7));
  const [days, setDays] = useState<Record<string, string[]>>({});
  const [loadingMonth, setLoadingMonth] = useState(false);
  const [monthError, setMonthError] = useState(false);
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const autoAdvanced = useRef(false);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [clinic, setClinic] = useState<ClinicForm>(EMPTY_CLINIC);
  const [advanceOptIn, setAdvanceOptIn] = useState(false);
  const [recallOptIn, setRecallOptIn] = useState(false);
  const [trap, setTrap] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<{ field?: string; message: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Verificación por WhatsApp: el código, enviado desde el número de la clínica, confirma
  // que el teléfono es de quien reserva. El justificante vale 30 minutos.
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [verified, setVerified] = useState<{ proof: string; phone: string; expiresAt: number } | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [nowTick, setNowTick] = useState(0);
  const idemKey = useRef(newKey());
  const [booked, setBooked] = useState<Booked | null>(null);

  // Demo guiada de IAEVA: videollamada, así que cada persona ve las horas de su país. En una
  // clínica se enseña siempre la hora de la clínica, que es a la que hay que ir.
  const demo = isGuidedDemo(shop.slug);
  const [visitor, setVisitor] = useState<{ zone: string; hour12: boolean } | null>(null);
  useEffect(() => {
    if (!demo) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!zone) return;
    setVisitor({ zone, hour12: new Intl.DateTimeFormat(navigator.language, { hour: 'numeric' }).resolvedOptions().hour12 ?? false });
  }, [demo]);
  // El directorio de prefijos pesa: solo se descarga en la demo y al llegar a los datos.
  const leadTools = useRef<LeadTools | null>(null);
  const countryTouched = useRef(false);
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  useEffect(() => {
    if (!demo || step !== 'details' || leadTools.current) return;
    let live = true;
    void loadLeadTools().then((tools) => {
      if (!live) return;
      leadTools.current = tools;
      setCountries(tools.countries);
    }).catch(() => {});
    return () => { live = false; };
  }, [demo, step]);
  useEffect(() => {
    if (!demo || countryTouched.current || !leadTools.current) return;
    const found = leadTools.current.phoneCountry(phone, 'ES');
    if (found) setClinic((c) => (c.country === found ? c : { ...c, country: found }));
  }, [demo, phone, countries]);
  const local = (t: string) => (visitor && date ? timeInZone(date, t, shop.timeZone, visitor.zone) : null);
  const useLocal = !!visitor && (days[date ?? ''] ?? (time ? [time] : [])).every((t) => local(t) !== null);
  const show = (t: string) => (useLocal && local(t)) || t;
  const hour12 = useLocal ? visitor!.hour12 : shop.hour12;
  const zoneLabel = useLocal ? zoneCity(visitor!.zone) : shop.timeZoneLabel;
  const showTime = (t: string) => timeLabel(show(t), hour12);

  const service = shop.services.find((s) => s.id === serviceId) ?? null;
  const professional = shop.professionals.find((p) => p.id === professionalId) ?? null;
  const accent = shop.accentColor ?? '#0369A1';
  const lastMonth = useMemo(() => {
    const d = new Date(Date.parse(`${today}T12:00:00Z`) + shop.horizonDays * 86_400_000);
    return d.toISOString().slice(0, 7);
  }, [today, shop.horizonDays]);

  // ── Huecos del mes visible ────────────────────────────────────────────────
  const loadMonth = useCallback(async (m: string) => {
    if (!serviceId) return;
    setLoadingMonth(true);
    setMonthError(false);
    try {
      const n = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
      const qs = new URLSearchParams({ serviceId, from: `${m}-01`, days: String(n) });
      if (professionalId && professionalId !== ANY) qs.set('professionalId', professionalId);
      const res = await fetch(`/api/public/booking/${shop.slug}/availability?${qs}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { days: Record<string, string[]> };
      setDays(data.days);
      const first = Object.keys(data.days).sort().find((d) => data.days[d].length > 0);
      if (first) {
        setDate((cur) => (cur && data.days[cur]?.length ? cur : first));
      } else {
        setDate(null);
        // Mes sin huecos (p. ej. quedan dos días de diciembre): se pasa al siguiente una vez.
        if (!autoAdvanced.current && m < lastMonth) {
          autoAdvanced.current = true;
          setMonth(shiftMonth(m, 1));
        }
      }
    } catch {
      setMonthError(true);
      setDays({});
    } finally {
      setLoadingMonth(false);
    }
  }, [serviceId, professionalId, shop.slug, lastMonth]);

  useEffect(() => {
    if (step === 'when') void loadMonth(month);
  }, [step, month, loadMonth]);

  // ── Widget: fondo transparente y altura para el iframe ───────────────────
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!embed) return;
    // Sin esto se ve el fondo de la app alrededor de la tarjeta, sobre la web de la clínica.
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
  }, [embed]);
  useEffect(() => {
    if (!embed || popup || !rootRef.current) return;
    const el = rootRef.current;
    const ro = new ResizeObserver(() => tellParent({ type: 'resize', height: Math.ceil(el.getBoundingClientRect().height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [embed, popup]);

  // Al cambiar de paso, el principio del paso a la vista (en móvil el resumen va arriba).
  const mainRef = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    const heading = mainRef.current?.querySelector<HTMLElement>('[data-step-title]');
    heading?.focus({ preventScroll: true });
    if (!embed && window.matchMedia('(max-width: 860px)').matches) mainRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [step, embed]);

  function chooseService(id: string) {
    setServiceId(id);
    setTime(null);
    setDate(null);
    autoAdvanced.current = false;
    setStep(professionalId ? 'when' : 'professional');
  }

  function chooseProfessional(id: string) {
    setProfessionalId(id);
    setTime(null);
    setDate(null);
    autoAdvanced.current = false;
    setStep('when');
  }

  function goTo(s: Step) {
    setNotice(null);
    if (s === 'professional' && singlePro) return;
    setStep(s);
  }

  useEffect(() => {
    if (!codeSent || nowTick >= resendAt) return;
    const t = setTimeout(() => setNowTick(Date.now()), 1000);
    return () => clearTimeout(t);
  }, [codeSent, nowTick, resendAt]);

  function changePhone() {
    setCodeSent(false);
    setCode('');
    setVerified(null);
    setFormError(null);
  }

  /** Pide el código. Devuelve si se envió. */
  async function requestCode(): Promise<boolean> {
    const res = await fetch(`/api/public/booking/${shop.slug}/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: phone.trim(), website: trap }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const now = Date.now();
      setCodeSent(true);
      setCode('');
      setResendAt(now + 60_000);
      setNowTick(now);
      return true;
    }
    if (data.error === 'invalid_phone') setFormError({ field: 'phone', message: data.message });
    else if (res.status === 429 && !data.message) setFormError({ message: 'Demasiados intentos seguidos. Espera un minuto y vuelve a probar.' });
    else setFormError({ message: data.message ?? 'No pudimos enviarte el código. Inténtalo de nuevo.' });
    return false;
  }

  async function resend() {
    if (submitting) return;
    setFormError(null);
    setSubmitting(true);
    try {
      await requestCode();
    } catch {
      setFormError({ message: 'Sin conexión. Revisa tu internet y vuelve a probar.' });
    } finally {
      setSubmitting(false);
    }
  }

  /** Comprueba el código escrito. Devuelve el justificante o null. */
  async function checkCode(): Promise<string | null> {
    const res = await fetch(`/api/public/booking/${shop.slug}/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: phone.trim(), code: code.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && typeof data.proof === 'string') {
      setVerified({ proof: data.proof, phone: phone.trim(), expiresAt: Date.parse(data.expiresAt) });
      return data.proof;
    }
    if (data.error === 'expired' || data.error === 'too_many_attempts') setCode('');
    if (res.status === 429 && !data.message) {
      setFormError({ field: 'code', message: 'Demasiados intentos seguidos. Espera un minuto y vuelve a probar.' });
    } else {
      setFormError({ field: 'code', message: data.message ?? 'El código no es correcto.' });
    }
    return null;
  }

  /** Error de un campo, con el foco en él: el formulario de la demo no cabe en una pantalla. */
  function showError(err: { field: string; message: string }) {
    setFormError(err);
    document.getElementById(FIELD_ID[err.field] ?? '')?.focus();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!service || !date || !time || submitting) return;
    setFormError(null);
    if (name.trim().length < 2) return showError({ field: 'name', message: 'Escribe tu nombre y apellido.' });
    if (demo) {
      // Las mismas reglas que el servidor, antes de gastar un código de WhatsApp.
      const tools = leadTools.current ?? await loadLeadTools().catch(() => null);
      const checked = tools?.parseClinicDetails(clinicBody(clinic), tools.phoneCountry(phone, 'ES'));
      // Sin teléfono no hay país que deducir: ese aviso sale primero, en su campo.
      if (checked && 'field' in checked && checked.field !== 'clinicCountry') return showError(checked);
      if (phone.replace(/\D/g, '').length >= 7 && checked && 'field' in checked) return showError(checked);
    }
    if (phone.replace(/\D/g, '').length < 7) return showError({ field: 'phone', message: 'Escribe tu número de WhatsApp.' });

    setSubmitting(true);
    try {
      let proof = verified && verified.phone === phone.trim() && verified.expiresAt > Date.now() + 30_000
        ? verified.proof
        : null;
      if (!proof) {
        if (verified || !codeSent) {
          // Sin código aún, o el justificante caducó: se pide uno nuevo.
          setVerified(null);
          await requestCode();
          return;
        }
        if (!/^\d{6}$/.test(code.trim())) {
          setFormError({ field: 'code', message: 'Escribe los 6 números del código.' });
          return;
        }
        proof = await checkCode();
        if (!proof) return;
      }

      const res = await fetch(`/api/public/booking/${shop.slug}/book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId: service.id,
          professionalId: professionalId === ANY ? null : professionalId,
          date, time, name: name.trim(), phone: phone.trim(), notes: notes.trim() || undefined,
          advanceOptIn,
          recallOptIn: recallOptIn && !!service?.recallDays,
          website: trap, idempotencyKey: idemKey.current,
          verificationProof: proof,
          visitorTimeZone: useLocal ? visitor!.zone : undefined,
          ...(demo ? clinicBody(clinic) : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setBooked(data.appointment as Booked);
        setStep('done');
        tellParent({ type: 'booked', start: data.appointment.start, service: data.appointment.serviceName });
        return;
      }
      if (data.error === 'slot_unavailable') {
        // Otra persona se adelantó: de vuelta al calendario con los huecos al día.
        idemKey.current = newKey();
        setTime(null);
        setNotice(data.message ?? 'Esa hora se acaba de ocupar. Elige otra.');
        setStep('when');
        void loadMonth(month);
        return;
      }
      if (data.error === 'verification_required') {
        changePhone();
        setFormError({ message: data.message ?? 'Confirma tu número con el código que te enviamos por WhatsApp.' });
        return;
      }
      if (res.status === 429 && !data.field) {
        setFormError({ message: 'Demasiados intentos seguidos. Espera un minuto y vuelve a probar.' });
        return;
      }
      const failed = { field: data.field, message: data.message ?? 'No se pudo reservar. Inténtalo de nuevo.' };
      if (failed.field) showError(failed);
      else setFormError(failed);
    } catch {
      setFormError({ message: 'Sin conexión. Revisa tu internet y vuelve a probar.' });
    } finally {
      setSubmitting(false);
    }
  }

  function restart() {
    setBooked(null);
    setTime(null);
    setDate(null);
    setNotes('');
    setAdvanceOptIn(false);
    setRecallOptIn(false);
    idemKey.current = newKey();
    autoAdvanced.current = false;
    setServiceId(shop.services.length === 1 ? shop.services[0].id : null);
    setStep(shop.services.length === 1 ? (professionalId ? 'when' : 'professional') : 'service');
  }

  const notesField = (
    <div className="bk-field">
      <label htmlFor="bk-notes">{demo ? '¿Qué te gustaría ver?' : 'Motivo o comentario'} <span className="bk-optional">(opcional)</span></label>
      <textarea id="bk-notes" className="bk-input" value={notes} maxLength={1000} onChange={(e) => setNotes(e.target.value)} />
      {!demo && <p className="bk-hint">No incluyas datos médicos sensibles: la clínica los pedirá en consulta.</p>}
    </div>
  );

  const style = { '--bk-accent': accent, '--bk-on-accent': onAccent(accent) } as React.CSSProperties;
  const proLabel = booked?.professionalName ?? (professionalId === ANY ? 'Primer profesional libre' : professional?.name ?? null);

  return (
    <div ref={rootRef} className={`bk${embed ? ' bk--embed' : ''}${popup ? ' bk--popup' : ''}`} style={style}>
      <div className="bk-page">
        <div className="bk-card">
          {/* ── Resumen ─────────────────────────────────────────────────── */}
          <aside className="bk-rail" aria-label={demo ? 'Tu demo' : 'Tu cita'}>
            <div className="bk-clinic">
              {shop.logoUrl
                // eslint-disable-next-line @next/next/no-img-element
                ? <img className="bk-logo" src={shop.logoUrl} alt="" />
                : <span className="bk-logo" aria-hidden="true">{initials(shop.name)}</span>}
              <div>
                <h1 className="bk-clinic-name">{shop.name}</h1>
                <p className="bk-clinic-sub">{demo ? 'Reserva una demo con el equipo' : 'Reserva tu cita online'}</p>
              </div>
            </div>

            <ul className="bk-summary">
              <li>
                {demo ? <Video aria-hidden="true" /> : <Stethoscope aria-hidden="true" />}
                {service ? (
                  <span>
                    <span className="bk-sum-main">{service.name}</span>
                    <span className="bk-sum-sub"><br />{durationLabel(service.durationMinutes)}{priceLabel(service.priceMinor, shop.currency) ? `, ${priceLabel(service.priceMinor, shop.currency)}` : ''}</span>
                  </span>
                ) : <span className="bk-sum-empty">Servicio</span>}
                {service && step !== 'done' && shop.services.length > 1 && step !== 'service' && (
                  <button type="button" className="bk-change" onClick={() => goTo('service')}>Cambiar</button>
                )}
              </li>
              {!singlePro && (
                <li>
                  <User aria-hidden="true" />
                  {proLabel ? <span className="bk-sum-main">{proLabel}</span> : <span className="bk-sum-empty">Profesional</span>}
                  {proLabel && step !== 'done' && step !== 'professional' && step !== 'service' && (
                    <button type="button" className="bk-change" onClick={() => goTo('professional')}>Cambiar</button>
                  )}
                </li>
              )}
              <li>
                <CalendarDays aria-hidden="true" />
                {date && time && (step === 'details' || step === 'done') ? (
                  <span>
                    <span className="bk-sum-main" style={{ textTransform: 'none' }}>{showTime(time)}</span>
                    <span className="bk-sum-sub"><br />{dateLabel(date, shop.locale)}</span>
                  </span>
                ) : <span className="bk-sum-empty">Día y hora</span>}
                {step === 'details' && (
                  <button type="button" className="bk-change" onClick={() => goTo('when')}>Cambiar</button>
                )}
              </li>
            </ul>

            <div className="bk-rail-foot">
              <p><Globe aria-hidden="true" />Horas de {zoneLabel}</p>
              {shop.address && <p><MapPin aria-hidden="true" />{shop.address}</p>}
            </div>
          </aside>

          {/* ── Paso activo ─────────────────────────────────────────────── */}
          <main className="bk-main" ref={mainRef}>
            {step === 'service' && (
              <section className="bk-step" key="service">
                <h2 className="bk-title" tabIndex={-1} data-step-title>Elige el servicio</h2>
                <p className="bk-lead">Precio y duración orientativos. La clínica te confirma cualquier detalle.</p>
                {shop.services.length === 0 ? (
                  <p className="bk-empty-state">Esta clínica todavía no tiene servicios para reservar online. Escríbeles por WhatsApp.</p>
                ) : (
                  <div className="bk-options">
                    {shop.services.map((s) => {
                      const price = priceLabel(s.priceMinor, shop.currency);
                      return (
                        <button key={s.id} type="button" className="bk-option" onClick={() => chooseService(s.id)}>
                          <span>
                            <span className="bk-option-name">{s.name}</span>
                            {s.description && <span className="bk-option-desc">{s.description}</span>}
                          </span>
                          <span className="bk-option-meta">
                            {price && <span className="bk-option-price">{price}<br /></span>}
                            <span className="bk-option-dur">{durationLabel(s.durationMinutes)}</span>
                          </span>
                          <ChevronRight aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {step === 'professional' && (
              <section className="bk-step" key="professional">
                {shop.services.length > 1 && (
                  <button type="button" className="bk-back" onClick={() => goTo('service')}><ArrowLeft aria-hidden="true" />Servicios</button>
                )}
                <h2 className="bk-title" tabIndex={-1} data-step-title>¿Con quién quieres la cita?</h2>
                <p className="bk-lead">Si te da igual, te damos la primera hora libre de cualquiera del equipo.</p>
                <div className="bk-options">
                  <button type="button" className="bk-option" onClick={() => chooseProfessional(ANY)}>
                    <span className="bk-option-person">
                      <span className="bk-avatar" aria-hidden="true"><Users /></span>
                      <span className="bk-option-name">Primer profesional libre</span>
                    </span>
                    <span />
                    <ChevronRight aria-hidden="true" />
                  </button>
                  {shop.professionals.map((p) => (
                    <button key={p.id} type="button" className="bk-option" onClick={() => chooseProfessional(p.id)}>
                      <span className="bk-option-person">
                        <span className="bk-avatar" aria-hidden="true">{initials(p.name)}</span>
                        <span className="bk-option-name">{p.name}</span>
                      </span>
                      <span />
                      <ChevronRight aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            {step === 'when' && service && (
              <section className="bk-step" key="when">
                {!(singlePro && shop.services.length === 1) && (
                  <button type="button" className="bk-back" onClick={() => goTo(singlePro ? 'service' : 'professional')}>
                    <ArrowLeft aria-hidden="true" />{singlePro ? 'Servicios' : 'Profesional'}
                  </button>
                )}
                <h2 className="bk-title" tabIndex={-1} data-step-title>Elige día y hora</h2>
                <p className="bk-lead">{demo && service.description ? service.description : `${service.name}, ${durationLabel(service.durationMinutes)}.`}</p>
                {notice && <div className="bk-alert" role="alert">{notice}</div>}

                <div className="bk-when">
                  <MonthCalendar
                    month={month}
                    today={today}
                    lastMonth={lastMonth}
                    locale={shop.locale}
                    days={days}
                    loading={loadingMonth}
                    selected={date}
                    onMonth={(m) => { setTime(null); setMonth(m); }}
                    onSelect={(d) => { setDate(d); setTime(null); }}
                  />
                  <div>
                    <p className="bk-slots-head" aria-live="polite">{date ? dateLabel(date, shop.locale) : ''}</p>
                    {monthError ? (
                      <p className="bk-slots-none">No se pudieron cargar las horas. <button type="button" className="bk-link-btn" onClick={() => loadMonth(month)}>Reintentar</button></p>
                    ) : !loadingMonth && !Object.values(days).some((d) => d.length) ? (
                      <div className="bk-slots-none">
                        No quedan horas libres en {monthLabel(month, shop.locale).split(' ')[0]}.
                        {month < lastMonth && (
                          <> <button type="button" className="bk-link-btn" onClick={() => setMonth(shiftMonth(month, 1))}>Ver el mes siguiente</button></>
                        )}
                        {shop.whatsapp && (
                          <p style={{ marginTop: 10 }}>
                            <a className="bk-link-btn" href={`https://wa.me/${shop.whatsapp}`} target="_blank" rel="noopener noreferrer">Pregunta por WhatsApp</a>
                          </p>
                        )}
                      </div>
                    ) : date ? (
                      <SlotList
                        times={days[date] ?? []}
                        show={show}
                        hour12={hour12}
                        selected={time}
                        onSelect={setTime}
                        onContinue={() => setStep('details')}
                      />
                    ) : null}
                  </div>
                </div>
                {time && date && (
                  <div className="bk-mobile-go">
                    <button type="button" className="bk-primary" onClick={() => setStep('details')}>
                      Continuar con {showTime(time)}
                    </button>
                  </div>
                )}
              </section>
            )}

            {step === 'details' && service && date && time && (
              <section className="bk-step" key="details">
                <button type="button" className="bk-back" onClick={() => goTo('when')}><ArrowLeft aria-hidden="true" />Día y hora</button>
                <h2 className="bk-title" tabIndex={-1} data-step-title>Tus datos</h2>
                <p className="bk-lead">
                  {service.name}, el {dateLabel(date, shop.locale)} a las {showTime(time)}{demo ? ` (hora de ${zoneLabel})` : ''}
                </p>
                {formError && !formError.field && <div className="bk-alert" role="alert">{formError.message}</div>}
                <form className="bk-form" onSubmit={submit} noValidate>
                  <div className="bk-field">
                    <label htmlFor="bk-name">Nombre y apellido</label>
                    <input
                      id="bk-name" className="bk-input" autoComplete="name" value={name} maxLength={120}
                      onChange={(e) => setName(e.target.value)}
                      aria-invalid={formError?.field === 'name'} aria-describedby={formError?.field === 'name' ? 'bk-name-err' : undefined}
                    />
                    {formError?.field === 'name' && <p className="bk-error" id="bk-name-err">{formError.message}</p>}
                  </div>
                  {demo && <ClinicFields value={clinic} onChange={setClinic} error={formError} />}
                  {demo && notesField}
                  <div className="bk-field">
                    <label htmlFor="bk-phone">WhatsApp</label>
                    <input
                      id="bk-phone" className="bk-input" type="tel" inputMode="tel" autoComplete="tel" value={phone} maxLength={40}
                      placeholder={phoneExample} readOnly={codeSent}
                      onChange={(e) => setPhone(e.target.value)}
                      aria-invalid={formError?.field === 'phone'} aria-describedby="bk-phone-hint"
                    />
                    {formError?.field === 'phone'
                      ? <p className="bk-error" id="bk-phone-hint">{formError.message}</p>
                      : <p className="bk-hint" id="bk-phone-hint">Te enviaremos un código por WhatsApp para confirmar que es tu número. {demo ? 'Si no es de España, ponle el prefijo (+52, +57, +1…).' : 'Si no es de aquí, ponle el prefijo (+34, +1…).'}</p>}
                  </div>
                  {demo && (
                    <div className="bk-field">
                      <label htmlFor="bk-country">País de la clínica</label>
                      <select
                        id="bk-country" className="bk-input" autoComplete="country" value={clinic.country}
                        onChange={(e) => { countryTouched.current = true; setClinic((c) => ({ ...c, country: e.target.value })); }}
                        aria-invalid={formError?.field === 'clinicCountry'} aria-describedby="bk-country-hint"
                      >
                        <option value="">Elige el país</option>
                        {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                      </select>
                      {formError?.field === 'clinicCountry'
                        ? <p className="bk-error" id="bk-country-hint">{formError.message}</p>
                        : <p className="bk-hint" id="bk-country-hint">Sale del prefijo de tu número. Cámbialo si la clínica está en otro país.</p>}
                    </div>
                  )}
                  {codeSent && (
                    <div className="bk-field">
                      <label htmlFor="bk-code">Código de WhatsApp</label>
                      {verified && verified.phone === phone.trim() ? (
                        <p className="bk-hint" id="bk-code-hint">
                          <Check aria-hidden="true" style={{ width: 14, height: 14, verticalAlign: '-2px', marginRight: 4 }} />
                          Número confirmado.
                        </p>
                      ) : (
                        <>
                          <input
                            id="bk-code" className="bk-input" inputMode="numeric" autoComplete="one-time-code"
                            pattern="[0-9]{6}" maxLength={6} value={code} autoFocus
                            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            aria-invalid={formError?.field === 'code'} aria-describedby="bk-code-hint"
                          />
                          {formError?.field === 'code'
                            ? <p className="bk-error" id="bk-code-hint">{formError.message}</p>
                            : <p className="bk-hint" id="bk-code-hint">Te hemos enviado un código por WhatsApp desde {shop.name}.</p>}
                        </>
                      )}
                      <p className="bk-hint" style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                        {!(verified && verified.phone === phone.trim()) && (nowTick < resendAt
                          ? <span>Reenviar en {Math.ceil((resendAt - nowTick) / 1000)} s</span>
                          : <button type="button" className="bk-link-btn" style={{ fontSize: 'inherit' }} onClick={resend} disabled={submitting}>Reenviar código</button>)}
                        <button type="button" className="bk-link-btn" style={{ fontSize: 'inherit' }} onClick={changePhone}>Cambiar número</button>
                      </p>
                    </div>
                  )}
                  {!demo && notesField}
                  {!demo && (
                  <label className="bk-check">
                    <input type="checkbox" checked={advanceOptIn} onChange={(e) => setAdvanceOptIn(e.target.checked)} />
                    <span>
                      <strong>Avísame si se libera un horario antes</strong>
                      <span className="bk-hint">Si alguien cancela, te escribimos por WhatsApp para proponerte adelantar la cita. Tú decides si la cambias.</span>
                    </span>
                  </label>
                  )}
                  {service.recallDays ? (
                    <label className="bk-check">
                      <input type="checkbox" checked={recallOptIn} onChange={(e) => setRecallOptIn(e.target.checked)} />
                      <span>
                        <strong>Avísame cuando me toque la próxima revisión</strong>
                        <span className="bk-hint">{shop.name} te escribirá por WhatsApp cuando toque volver. Puedes pedir que dejen de hacerlo cuando quieras.</span>
                      </span>
                    </label>
                  ) : null}
                  <div className="bk-trap" aria-hidden="true">
                    <label htmlFor="bk-website">No rellenar</label>
                    <input id="bk-website" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
                  </div>
                  {service.prepInstructions && (
                    <p className="bk-hint"><strong>Antes de tu cita:</strong> {service.prepInstructions}</p>
                  )}
                  <p className="bk-consent">
                    Al reservar, {shop.name} te escribirá por WhatsApp sobre {demo ? 'esta demo' : 'esta cita'}. <a href="/privacidad" target="_blank" rel="noopener">Privacidad</a>
                  </p>
                  <div>
                    <button type="submit" className="bk-primary" disabled={submitting}>
                      {submitting
                        ? (codeSent ? 'Confirmando…' : 'Enviando…')
                        : (codeSent ? (demo ? 'Confirmar demo' : 'Confirmar cita') : 'Enviarme el código')}
                    </button>
                  </div>
                </form>
              </section>
            )}

            {step === 'done' && booked && date && time && (
              <Done shop={shop} booked={booked} date={date} time={time} timeText={showTime(time)} demo={demo} zoneLabel={zoneLabel} phone={phone} onAgain={restart} />
            )}
          </main>
        </div>
        <p className="bk-powered">Reservas con <a href="https://iaeva.com" target="_blank" rel="noopener">IAEVA</a></p>
      </div>
    </div>
  );
}

// ── Datos de la clínica (solo en la demo de IAEVA) ──────────────────────────

function ClinicFields({ value, onChange, error }: {
  value: ClinicForm; onChange: (c: ClinicForm) => void; error: { field?: string; message: string } | null;
}) {
  const field = (key: 'name' | 'locations' | 'website' | 'system', apiField: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => {
    const bad = error?.field === apiField;
    const id = FIELD_ID[apiField];
    return (
      <div className="bk-field">
        <label htmlFor={id}>{label}</label>
        <input
          id={id} className="bk-input" value={value[key]} onChange={(e) => onChange({ ...value, [key]: e.target.value })}
          aria-required="true" aria-invalid={bad} aria-describedby={bad ? `${id}-err` : undefined} {...props}
        />
        {bad && <p className="bk-error" id={`${id}-err`}>{error!.message}</p>}
      </div>
    );
  };
  return (
    <>
      {field('name', 'clinicName', 'Clínica o grupo', { autoComplete: 'organization', maxLength: 160 })}
      {field('locations', 'clinicLocations', '¿Cuántas sucursales tienes?', { inputMode: 'numeric', maxLength: 4, placeholder: '1' })}
      <div>
        {field('website', 'clinicWebsite', 'Web de la clínica o del grupo', { inputMode: 'url', autoComplete: 'url', autoCapitalize: 'none', maxLength: 300, placeholder: 'clinicasol.com', disabled: value.noWebsite })}
        <label className="bk-inline-check">
          <input type="checkbox" checked={value.noWebsite} onChange={(e) => onChange({ ...value, noWebsite: e.target.checked, website: e.target.checked ? '' : value.website })} />
          Todavía no tengo web
        </label>
      </div>
      {field('system', 'clinicSystem', '¿Qué sistema de gestión usas hoy?', { maxLength: 160, placeholder: 'Nombre del programa, Excel, papel…' })}
    </>
  );
}

// ── Calendario ──────────────────────────────────────────────────────────────

function MonthCalendar({ month, today, lastMonth, locale, days, loading, selected, onMonth, onSelect }: {
  month: string; today: string; lastMonth: string; locale: string; days: Record<string, string[]>;
  loading: boolean; selected: string | null; onMonth: (m: string) => void; onSelect: (d: string) => void;
}) {
  const cells = monthGrid(month);
  const wd = weekdayInitials(locale);
  return (
    <div className={loading ? 'bk-cal-loading' : undefined}>
      <div className="bk-cal-head">
        <p className="bk-cal-month" aria-live="polite">{monthLabel(month, locale)}</p>
        <div className="bk-cal-nav">
          <button type="button" className="bk-icon-btn" aria-label="Mes anterior" disabled={month <= today.slice(0, 7)} onClick={() => onMonth(shiftMonth(month, -1))}>
            <ChevronLeft aria-hidden="true" />
          </button>
          <button type="button" className="bk-icon-btn" aria-label="Mes siguiente" disabled={month >= lastMonth} onClick={() => onMonth(shiftMonth(month, 1))}>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="bk-cal-grid" role="group" aria-label={monthLabel(month, locale)}>
        {wd.map((d) => <span key={d} className="bk-cal-wd" aria-hidden="true">{d}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={`e${i}`} />;
          const open = !loading && (days[d]?.length ?? 0) > 0;
          return (
            <button
              key={d}
              type="button"
              className="bk-day"
              data-open={open}
              data-today={d === today}
              aria-pressed={selected === d}
              aria-label={`${dateLabel(d, locale)}${open ? '' : ', sin horas libres'}`}
              disabled={!open}
              onClick={() => onSelect(d)}
            >
              {Number(d.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Horas ───────────────────────────────────────────────────────────────────

function SlotList({ times, show, hour12, selected, onSelect, onContinue }: {
  times: string[]; show: (t: string) => string; hour12: boolean; selected: string | null; onSelect: (t: string) => void; onContinue: () => void;
}) {
  if (!times.length) return <p className="bk-slots-none">No quedan horas libres este día.</p>;
  // `real` es la hora de la clínica, la que se reserva; se agrupa y enseña la del visitante.
  const real = new Map(times.map((t) => [show(t), t]));
  return (
    <div className="bk-slots">
      {groupByDayPart([...real.keys()]).map((g) => (
        <div key={g.part}>
          <p className="bk-part">{g.part}</p>
          <div className="bk-part-list">
            {g.times.map((shown) => ({ shown, t: real.get(shown)! })).map(({ shown, t }) => (
              <div key={t} className="bk-slot" data-selected={selected === t}>
                <button type="button" className="bk-slot-time" aria-pressed={selected === t} onClick={() => onSelect(t)}>
                  {timeLabel(shown, hour12)}
                </button>
                <button type="button" className="bk-slot-go" tabIndex={selected === t ? 0 : -1} onClick={onContinue}>
                  Continuar
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Confirmación ────────────────────────────────────────────────────────────

function Done({ shop, booked, date, timeText, demo, zoneLabel, phone, onAgain }: {
  shop: BookingShop; booked: Booked; date: string; time: string; timeText: string; demo: boolean; zoneLabel: string; phone: string; onAgain: () => void;
}) {
  const fecha = dateLabel(date, shop.locale);
  const hora = demo ? `${timeText} (hora de ${zoneLabel})` : timeText;
  const first = booked.name.split(/\s+/)[0] || booked.name;
  const event = {
    title: demo ? booked.serviceName : `${booked.serviceName} en ${shop.name}`,
    start: booked.start,
    end: booked.end,
    location: shop.address,
    details: `Con ${booked.professionalName}. Reservada en ${typeof window !== 'undefined' ? window.location.origin : ''}/c/${shop.slug}`,
  };
  const icsHref = useMemo(
    () => `data:text/calendar;charset=utf-8,${encodeURIComponent(icsFile({ ...event, uid: `${booked.start}-${shop.slug}@iaeva.com` }))}`,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [booked.start, shop.slug],
  );

  return (
    <section className="bk-step bk-done" key="done">
      <div className="bk-done-mark" aria-hidden="true"><Check /></div>
      <h2 className="bk-title" tabIndex={-1} data-step-title>{demo ? 'Demo reservada' : 'Cita reservada'}</h2>
      <p className="bk-lead" style={{ marginBottom: 0 }}>
        {booked.serviceName} con {booked.professionalName}, el {fecha} a las {hora}
      </p>
      {demo && <p className="bk-hint">{booked.professionalName} te mandará el enlace de la videollamada por WhatsApp.</p>}

      {shop.whatsapp ? (
        <div className="bk-wa">
          <p className="bk-wa-head"><MessageCircle aria-hidden="true" />Te llega ahora por WhatsApp{phone ? ` al ${phone}` : ''}</p>
          <div className="bk-wa-bubble">
            Hola, {first}. Tu cita queda confirmada para el {fecha} a las {hora}: {booked.serviceName}. Si necesitas cambiarla, escríbenos por aquí.
            <span className="bk-wa-time">ahora</span>
          </div>
        </div>
      ) : (
        <p className="bk-hint" style={{ margin: '18px 0' }}>{shop.name} te contactará si necesita algo más.</p>
      )}

      <div className="bk-actions">
        <a className="bk-primary" href={googleCalendarUrl(event)} target="_blank" rel="noopener noreferrer">
          <CalendarDays aria-hidden="true" />Añadir a Google Calendar
        </a>
        <a className="bk-secondary" href={icsHref} download={`cita-${shop.slug}.ics`}>
          <Download aria-hidden="true" />Apple u Outlook
        </a>
      </div>
      {shop.whatsapp && (
        <p className="bk-hint" style={{ marginTop: 16 }}>
          ¿Necesitas cambiarla? <a className="bk-link-btn" style={{ fontSize: 'inherit' }} href={`https://wa.me/${shop.whatsapp}`} target="_blank" rel="noopener noreferrer">{demo ? 'Escríbenos por WhatsApp' : 'Escribe a la clínica por WhatsApp'}</a> ({phoneDisplay(shop.whatsapp)}).
        </p>
      )}
      <div className="bk-again">
        <button type="button" className="bk-link-btn" onClick={onAgain}>{demo ? 'Reservar otra demo' : 'Reservar otra cita'}</button>
      </div>
    </section>
  );
}
