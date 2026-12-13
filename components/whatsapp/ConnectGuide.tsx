'use client';

/**
 * Guía paso a paso de la conexión con Meta (Embedded Signup), justo antes del botón.
 *
 * La ventana de Meta es el punto donde más clínicas se pierden: aparece un «portfolio de
 * negocio», una «cuenta de WhatsApp Business», permisos en inglés a veces... Esta guía
 * enseña antes qué van a ver y qué elegir en cada pantalla.
 *
 * Las ilustraciones son esquemas, no capturas: la ventana de Meta solo se abre con una
 * cuenta de Facebook. Para usar capturas reales, guárdalas en
 * `public/images/whatsapp-guide/<id>.png` y añade el id a `SCREENSHOTS`.
 */
import { useState } from 'react';
import { ChevronDown, ExternalLink } from 'lucide-react';
import type { FeatureType } from './EmbeddedSignupLauncher';

/** Ids de paso con captura real disponible en public/images/whatsapp-guide/. */
const SCREENSHOTS = new Set<string>([]);

type Mock =
  | { kind: 'login' }
  | { kind: 'intro' }
  | { kind: 'portfolio' }
  | { kind: 'waba' }
  | { kind: 'phone' }
  | { kind: 'coexPhone' }
  | { kind: 'code' }
  | { kind: 'coex' }
  | { kind: 'confirm' };

interface Step {
  id: string;
  title: string;
  body: React.ReactNode;
  tip?: string;
  mock: Mock;
}

function stepsFor(mode: FeatureType): Step[] {
  const common: Step[] = [
    {
      id: 'login',
      title: 'Entra con tu Facebook',
      body: 'Se abre una ventana de Meta. Entra con la cuenta de Facebook de quien administra la clínica (la tuya, normalmente).',
      tip: 'Si no se abre nada, tu navegador bloqueó la ventana emergente: permítela para app.iaeva.com y vuelve a pulsar el botón.',
      mock: { kind: 'login' },
    },
    {
      id: 'intro',
      title: 'Acepta conectar con IAEVA',
      body: 'Meta te explica que IAEVA podrá enviar y recibir mensajes en tu nombre. Pulsa «Empezar» o «Continuar».',
      mock: { kind: 'intro' },
    },
    {
      id: 'portfolio',
      title: 'Elige o crea tu negocio',
      body: 'Si ya tienes un portfolio de negocio en Meta (por ejemplo, de tu página de Facebook o Instagram), elígelo. Si no, crea uno con el nombre legal de la clínica, su web (si tienes) y el país.',
      tip: 'El nombre del negocio no lo ven tus pacientes; el que ven se pone en el paso siguiente.',
      mock: { kind: 'portfolio' },
    },
    {
      id: 'waba',
      title: 'Crea la cuenta de WhatsApp',
      body: 'Elige «Crear una cuenta de WhatsApp Business». Como nombre visible pon el nombre con el que te conocen tus pacientes, y como categoría, «Medicina y salud».',
      tip: 'Meta revisa el nombre visible en uno o dos días. Mientras tanto el número funciona igual.',
      mock: { kind: 'waba' },
    },
  ];

  const number: Step[] =
    mode === 'coexistence'
      ? [
          {
            id: 'coex-phone',
            title: 'Escribe el número de tu WhatsApp Business',
            body: 'Pon el número que ya usas en la app WhatsApp Business del móvil de la clínica, con el código de país (+1 en RD).',
            tip: 'Ten ese móvil a mano y con la app actualizada: la necesitas en el paso siguiente.',
            mock: { kind: 'coexPhone' },
          },
          {
            id: 'coex-app',
            title: 'Confírmalo desde el móvil',
            body: 'Abre WhatsApp Business en el móvil: te aparecerá un aviso para conectar con IAEVA. Acéptalo y escanea el código QR que muestra la ventana de Meta. Puedes compartir el historial de chats para que el asistente tenga contexto.',
            tip: 'Seguirás usando la app con normalidad. Cuando respondas tú desde el móvil, el asistente se calla en esa conversación.',
            mock: { kind: 'coex' },
          },
        ]
      : [
          {
            id: 'phone',
            title: 'Añade el número',
            body: 'Escribe el número que usará el asistente, con el código de país (+1 en RD), y elige recibir el código por SMS o llamada.',
            tip: 'Ese número no puede estar activo en WhatsApp ni en WhatsApp Business. Si lo está, borra antes esa cuenta desde la app (Ajustes › Cuenta › Eliminar cuenta).',
            mock: { kind: 'phone' },
          },
          {
            id: 'code',
            title: 'Escribe el código',
            body: 'Introduce los 6 dígitos que te llegan por SMS o llamada.',
            mock: { kind: 'code' },
          },
        ];

  return [
    ...common,
    ...number,
    {
      id: 'confirm',
      title: 'Revisa y termina',
      body: 'Meta te enseña los permisos que das a IAEVA. Pulsa «Confirmar» y después «Finalizar». La ventana se cierra y IAEVA hace el resto: registra el número, crea tus mensajes automáticos y los envía a aprobación.',
      mock: { kind: 'confirm' },
    },
  ];
}

// ── Ilustraciones ────────────────────────────────────────────────────────────

function Bar({ w, tone = 'gray' }: { w: string; tone?: 'gray' | 'dark' }) {
  return <div className={`h-1.5 rounded-full ${tone === 'dark' ? 'bg-gray-400' : 'bg-gray-200'}`} style={{ width: w }} />;
}

function Field({ label, value }: { label: string; value?: string }) {
  return (
    <div className="space-y-1">
      <p className="text-[9px] font-semibold text-gray-500">{label}</p>
      <div className="h-6 rounded border border-gray-300 bg-white px-1.5 flex items-center text-[9px] text-gray-700">{value}</div>
    </div>
  );
}

function MetaButton({ children, pulse = true }: { children: React.ReactNode; pulse?: boolean }) {
  return (
    <div className="relative inline-flex">
      {pulse && <span className="absolute -inset-1 rounded-md ring-2 ring-amber-400" aria-hidden />}
      <span className="relative rounded-md bg-[#1877F2] px-3 py-1 text-[10px] font-semibold text-white">{children}</span>
    </div>
  );
}

function MockScreen({ mock }: { mock: Mock }) {
  let content: React.ReactNode;
  switch (mock.kind) {
    case 'login':
      content = (
        <div className="space-y-2 pt-1">
          <p className="text-[11px] font-bold text-[#1877F2]">facebook</p>
          <Field label="Correo o teléfono" value="tu@correo.com" />
          <Field label="Contraseña" value="••••••••" />
          <MetaButton>Iniciar sesión</MetaButton>
        </div>
      );
      break;
    case 'intro':
      content = (
        <div className="space-y-2">
          <p className="text-[11px] font-bold text-charcoal">Conecta tu cuenta con IAEVA</p>
          <Bar w="90%" />
          <Bar w="75%" />
          <Bar w="82%" />
          <div className="pt-1"><MetaButton>Empezar</MetaButton></div>
        </div>
      );
      break;
    case 'portfolio':
      content = (
        <div className="space-y-2">
          <p className="text-[11px] font-bold text-charcoal">Portfolio de negocio</p>
          <div className="h-6 rounded border-2 border-amber-400 bg-white px-1.5 flex items-center justify-between text-[9px] text-gray-700">
            Clínica Dental Ejemplo <ChevronDown className="h-3 w-3" />
          </div>
          <p className="text-[9px] text-[#1877F2] font-semibold">+ Crear un portfolio de negocio</p>
          <Field label="País" value="República Dominicana" />
          <MetaButton pulse={false}>Siguiente</MetaButton>
        </div>
      );
      break;
    case 'waba':
      content = (
        <div className="space-y-2">
          <p className="text-[11px] font-bold text-charcoal">Cuenta de WhatsApp Business</p>
          <div className="rounded border-2 border-amber-400 px-1.5 py-1 text-[9px] text-gray-700">◉ Crear una cuenta de WhatsApp Business</div>
          <Field label="Nombre visible" value="Clínica Dental Ejemplo" />
          <Field label="Categoría" value="Medicina y salud" />
        </div>
      );
      break;
    case 'phone':
      content = (
        <div className="space-y-2">
          <p className="text-[11px] font-bold text-charcoal">Añade un número de teléfono</p>
          <div className="flex gap-1">
            <div className="h-6 w-12 rounded border border-gray-300 bg-white text-[9px] flex items-center justify-center">DO +1</div>
            <div className="h-6 flex-1 rounded border-2 border-amber-400 bg-white px-1.5 flex items-center text-[9px]">809 555 0123</div>
          </div>
          <div className="text-[9px] text-gray-700 space-y-0.5">
            <p>◉ Mensaje de texto</p>
            <p>○ Llamada de teléfono</p>
          </div>
          <MetaButton pulse={false}>Siguiente</MetaButton>
        </div>
      );
      break;
    case 'coexPhone':
      content = (
        <div className="space-y-2">
          <p className="text-[11px] font-bold text-charcoal">Conecta tu WhatsApp Business</p>
          <div className="flex gap-1">
            <div className="h-6 w-12 rounded border border-gray-300 bg-white text-[9px] flex items-center justify-center">DO +1</div>
            <div className="h-6 flex-1 rounded border-2 border-amber-400 bg-white px-1.5 flex items-center text-[9px]">809 555 0123</div>
          </div>
          <Bar w="80%" />
          <MetaButton pulse={false}>Siguiente</MetaButton>
        </div>
      );
      break;
    case 'code':
      content = (
        <div className="space-y-2">
          <p className="text-[11px] font-bold text-charcoal">Verifica tu número</p>
          <div className="flex gap-1">
            {['4', '8', '1', '0', '7', '2'].map((d, i) => (
              <div key={i} className="h-7 w-6 rounded border-2 border-amber-400 bg-white text-[11px] font-bold flex items-center justify-center">{d}</div>
            ))}
          </div>
          <MetaButton pulse={false}>Siguiente</MetaButton>
        </div>
      );
      break;
    case 'coex':
      content = (
        <div className="flex items-center gap-3">
          <div className="grid grid-cols-5 gap-px p-1 border-2 border-amber-400 rounded bg-white" aria-hidden>
            {Array.from({ length: 25 }).map((_, i) => (
              <div key={i} className={`h-2 w-2 ${[0, 1, 3, 5, 6, 8, 12, 14, 16, 18, 19, 20, 22, 24].includes(i) ? 'bg-charcoal' : 'bg-white'}`} />
            ))}
          </div>
          <div className="space-y-1.5 flex-1">
            <p className="text-[10px] font-bold text-charcoal">Escanea con WhatsApp Business</p>
            <Bar w="90%" />
            <Bar w="70%" />
          </div>
        </div>
      );
      break;
    case 'confirm':
      content = (
        <div className="space-y-2">
          <p className="text-[11px] font-bold text-charcoal">IAEVA podrá:</p>
          <p className="text-[9px] text-gray-700">✓ Gestionar tu cuenta de WhatsApp Business</p>
          <p className="text-[9px] text-gray-700">✓ Enviar y recibir mensajes</p>
          <div className="pt-1"><MetaButton>Confirmar</MetaButton></div>
        </div>
      );
      break;
  }
  return (
    <div className="ml-9 sm:ml-0 w-full max-w-[230px] shrink-0 rounded-lg border border-gray-200 bg-gray-50 shadow-sm overflow-hidden" aria-hidden>
      <div className="flex items-center gap-1 px-2 py-1 bg-gray-100 border-b border-gray-200">
        <span className="h-1.5 w-1.5 rounded-full bg-gray-300" />
        <span className="h-1.5 w-1.5 rounded-full bg-gray-300" />
        <span className="h-1.5 w-1.5 rounded-full bg-gray-300" />
        <span className="ml-1 text-[8px] text-gray-400">facebook.com</span>
      </div>
      <div className="p-3 bg-white min-h-[118px]">{content}</div>
    </div>
  );
}

// ── Guía ─────────────────────────────────────────────────────────────────────

export function ConnectGuide({ mode }: { mode: FeatureType }) {
  const [open, setOpen] = useState(true);
  const steps = stepsFor(mode);

  return (
    <div className="rounded-2xl border border-gray-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-2xl"
      >
        <div>
          <p className="text-sm font-bold text-charcoal">Qué vas a ver en la ventana de Meta</p>
          <p className="text-xs text-gray-500 mt-0.5">{steps.length} pantallas · unos 5 minutos</p>
        </div>
        <ChevronDown className={`h-4 w-4 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="px-5 pb-5 space-y-5">
          <div className="rounded-xl bg-gray-50 border border-gray-100 p-4">
            <p className="text-xs font-bold text-charcoal mb-2">Antes de empezar, ten a mano:</p>
            <ul className="text-xs text-gray-600 space-y-1 list-disc pl-4">
              <li>Tu usuario y contraseña de Facebook.</li>
              {mode === 'coexistence' ? (
                <li>El móvil con la app WhatsApp Business de la clínica, actualizada.</li>
              ) : (
                <li>Un número que pueda recibir un SMS o una llamada y que no esté activo en WhatsApp.</li>
              )}
              <li>Una tarjeta para Meta: no se pide ahora, pero la necesitarás al terminar (ver abajo).</li>
            </ul>
          </div>

          <ol className="space-y-5">
            {steps.map((s, i) => (
              <li key={s.id} className="flex flex-col sm:flex-row gap-4">
                <div className="flex gap-3 flex-1 min-w-0">
                  <span className="h-6 w-6 shrink-0 rounded-full bg-charcoal text-white text-xs font-bold flex items-center justify-center">
                    {i + 1}
                  </span>
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-charcoal">{s.title}</p>
                    <p className="text-sm text-gray-600 leading-relaxed">{s.body}</p>
                    {s.tip && <p className="text-xs text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5">{s.tip}</p>}
                  </div>
                </div>
                {SCREENSHOTS.has(s.id) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/images/whatsapp-guide/${s.id}.png`}
                    alt={`Pantalla de Meta: ${s.title}`}
                    className="ml-9 sm:ml-0 w-full max-w-[230px] rounded-lg border border-gray-200 shadow-sm"
                  />
                ) : (
                  <MockScreen mock={s.mock} />
                )}
              </li>
            ))}
          </ol>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-1.5">
            <p className="text-sm font-bold text-emerald-900">Al terminar: añade una tarjeta en Meta</p>
            <p className="text-xs text-emerald-900/80 leading-relaxed">
              Meta cobra directamente a tu clínica los mensajes que inicias tú (recordatorios y confirmaciones: unos
              0,01 USD cada uno en RD). Responder a quien te escribe es gratis. Sin tarjeta, Meta bloquea los
              recordatorios.
            </p>
            <a
              href="https://business.facebook.com/billing_hub/payment_settings"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-bold text-emerald-800 hover:underline"
            >
              Abrir la facturación de Meta <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <p className="text-xs text-gray-500">
            ¿Te atascas?{' '}
            <a href="https://wa.me/18298737273" target="_blank" rel="noopener noreferrer" className="font-semibold text-primary hover:underline">
              Escríbenos por WhatsApp
            </a>{' '}
            y lo hacemos contigo compartiendo pantalla.
          </p>
        </div>
      )}
    </div>
  );
}
