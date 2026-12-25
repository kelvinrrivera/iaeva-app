'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Loader2,
  CheckCircle2,
  ArrowRight,
} from 'lucide-react';
import PricingPlans from '@/components/ui/PricingPlans';
import { PLAN_CATALOG, PLAN_IDS, TRIAL_DAYS, formatLimit, planName } from '@/lib/billing/plans';
import { useToast } from '@/contexts/ToastContext';
import { hasServiceAccess } from '@/lib/billing/access';

interface UsageData {
  plan: string;
  subscriptionStatus?: string | null;
  trialEnd?: string | null;
  stripeSubscriptionId?: string | null;
}

const fmt = (n: number) => formatLimit(n).replace(/^./, (c) => c.toUpperCase());

const COMPARISON_ROWS: { feature: string; values: string[] }[] = [
  { feature: 'Profesionales', values: PLAN_IDS.map(id => fmt(PLAN_CATALOG[id].maxProfessionals)) },
  { feature: 'Mensajes de WhatsApp al mes', values: PLAN_IDS.map(id => fmt(PLAN_CATALOG[id].maxWhatsAppMessages)) },
  { feature: 'Asistente de WhatsApp 24/7', values: ['✓', '✓', '✓'] },
  { feature: 'Confirmaciones y recordatorios', values: ['✓', '✓', '✓'] },
  { feature: 'Agenda, sala de espera y pantalla de turnos', values: ['✓', '✓', '✓'] },
  { feature: 'Fichas, reactivación y finanzas', values: ['✓', '✓', '✓'] },
  { feature: 'Bonos y paquetes de sesiones', values: ['—', '✓', '✓'] },
  { feature: 'Acceso para recepción', values: ['✓', '✓', '✓'] },
  { feature: 'Equipo con roles', values: ['—', '✓', '✓'] },
  { feature: 'Varias sedes', values: ['—', '—', '✓'] },
  { feature: 'Configuración inicial por nuestro equipo', values: ['—', '—', '✓'] },
  { feature: 'Soporte por WhatsApp', values: ['✓', 'Prioritario', 'Directo'] },
];

const PLAN_HEADERS = [
  { id: 'SOLO', name: PLAN_CATALOG.SOLO.name, color: 'text-primary' },
  { id: 'TEAM', name: PLAN_CATALOG.TEAM.name, color: 'text-emerald-600' },
  { id: 'BUSINESS', name: PLAN_CATALOG.BUSINESS.name, color: 'text-accent' },
];

const FAQ = [
  {
    q: '¿Hay periodo de prueba?',
    a: `Sí: ${TRIAL_DAYS} días con todas las funciones del plan que elijas. Das la tarjeta al empezar y no se cobra nada hasta que termina la prueba; después el cobro es automático. Si cancelas antes, no pagas nada.`,
  },
  {
    q: '¿Mensual o anual?',
    a: 'Como prefieras. El plan anual son 10 cuotas: te llevas 2 meses gratis. El descuento de fundador se aplica en el pago mensual.',
  },
  {
    q: '¿Puedo cancelar en cualquier momento?',
    a: 'Sí, sin permanencia ni penalidades. Mantienes el acceso hasta el final del periodo pagado.',
  },
  {
    q: '¿Qué pasa con los mensajes de WhatsApp?',
    a: 'Meta los cobra directamente a la cuenta de WhatsApp de tu clínica: en RD, alrededor de 1 centavo de dólar por recordatorio o confirmación. El límite de cada plan es el número de mensajes que envía el asistente.',
  },
  {
    q: '¿Los precios incluyen impuestos?',
    a: 'Los precios son en USD (en euros si tu clínica está en España) y no incluyen impuestos locales. El pago se procesa con Stripe. Pagando el año completo te llevas 2 meses gratis.',
  },
  {
    q: '¿Qué pasa con mis datos si cancelo?',
    a: 'Se conservan: fichas, citas y servicios siguen ahí si vuelves. Puedes pedirnos que los borremos.',
  },
];

export default function PlansPage() {
  const searchParams = useSearchParams();
  const toast = useToast();
  const [currentPlan, setCurrentPlan] = useState<string>('TEAM');
  const [upgradeLoading, setUpgradeLoading] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/billing/usage')
      .then(r => r.json())
      .then((d: UsageData) => {
        if (!d.plan) return;
        // Sin servicio (sin tarjeta, cancelada…) no hay «plan actual»: todos se pueden elegir.
        const serviced = hasServiceAccess({
          subscriptionStatus: d.subscriptionStatus ?? null,
          trialEnd: d.trialEnd ? new Date(d.trialEnd) : null,
          stripeSubscriptionId: d.stripeSubscriptionId ?? null,
        });
        setCurrentPlan(serviced ? d.plan : 'TRIAL_EXPIRED');
      })
      .catch(() => {});

    if (searchParams.get('checkout') === 'success') {
      setSuccessMessage('Listo: tu plan está activo. Si estás en la prueba, no se cobra nada hasta que termine.');
    }
  }, [searchParams]);

  const handleUpgrade = async (plan: 'SOLO' | 'TEAM' | 'BUSINESS', billingCycle: 'monthly' | 'annual' = 'monthly') => {
    setUpgradeLoading(plan);
    try {
      const res = await fetch('/api/stripe/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, billingCycle }),
      });
      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error || 'No se pudo iniciar el pago. Inténtalo de nuevo.');
        return;
      }

      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      } else {
        toast.error('No se recibió el enlace de pago. Verifica la configuración de Stripe.');
      }
    } catch {
      toast.error('Error de conexión. Inténtalo de nuevo.');
    } finally {
      setUpgradeLoading(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-12">

      {/* Success banner */}
      {successMessage && (
        <div className="flex items-center gap-3 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
          <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
          <p className="text-sm font-semibold text-emerald-800">{successMessage}</p>
        </div>
      )}

      {/* Header */}
      <div className="text-center space-y-3">
        <h1 className="text-3xl font-black text-charcoal">
          Elige el plan de tu clínica
        </h1>
        <p className="text-gray-500 font-medium max-w-xl mx-auto">
          Sin contratos · Sin sorpresas · Cancela cuando quieras
          {currentPlan !== 'TRIAL_EXPIRED' && (
            <span className="block mt-1 text-primary font-semibold text-sm">
              Plan actual: {planName(currentPlan)}
            </span>
          )}
        </p>
      </div>

      {/* Shared pricing component */}
      <PricingPlans
        mode="upgrade"
        currentPlan={currentPlan}
        onUpgrade={handleUpgrade}
        upgradeLoading={upgradeLoading}
        showDop={true}
      />

      {/* Feature comparison table */}
      <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
        <div className="px-6 py-5 border-b border-gray-100">
          <h2 className="text-lg font-black text-charcoal">Comparativa detallada</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100">
                <th className="text-left px-6 py-4 font-semibold text-gray-500 w-1/3">Función</th>
                {PLAN_HEADERS.map(p => (
                  <th key={p.name} className={`px-4 py-4 text-center font-black text-xs uppercase tracking-wider ${p.color} ${p.id === currentPlan ? 'bg-primary/5' : ''}`}>
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {COMPARISON_ROWS.map(({ feature, values }) => (
                <tr key={feature} className="hover:bg-gray-50/50 transition-colors">
                  <td className="px-6 py-3 font-medium text-gray-700">{feature}</td>
                  {values.map((val, i) => (
                    <td key={i} className={`px-4 py-3 text-center text-xs font-semibold
                      ${PLAN_HEADERS[i].id === currentPlan ? 'bg-primary/5' : ''}
                      ${val === '✓' || val.startsWith('✓') ? 'text-emerald-600' : val === '—' ? 'text-gray-300' : 'text-charcoal'}
                    `}>
                      {val}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* FAQ */}
      <div className="space-y-4">
        <h2 className="text-xl font-black text-charcoal text-center">Preguntas frecuentes</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {FAQ.map(({ q, a }) => (
            <div key={q} className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2">
              <p className="text-sm font-bold text-charcoal">{q}</p>
              <p className="text-sm text-gray-500 leading-relaxed">{a}</p>
            </div>
          ))}
        </div>
      </div>

    </div>
  );
}
