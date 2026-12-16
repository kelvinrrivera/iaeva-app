/**
 * Lo único que el agente de respuestas puede afirmar sobre IAEVA. Se construye desde las
 * fuentes del producto (catálogo de planes, días de prueba, países), no se escribe a mano:
 * si cambia un precio, cambia aquí.
 */
import { FOUNDER_PROGRAM, PLAN_CATALOG, PLAN_IDS, TRIAL_DAYS } from '@/lib/billing/plans';
import { ANNUAL_FREE_MONTHS, getAnnualPrice } from '@/lib/billing/pricing';
import { COUNTRIES } from '@/lib/localization/countries';

const usd = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

const plans = PLAN_IDS.map((id) => {
  const p = PLAN_CATALOG[id];
  const pros = Number.isFinite(p.maxProfessionals) ? `hasta ${p.maxProfessionals} profesional${p.maxProfessionals > 1 ? 'es' : ''}` : 'profesionales ilimitados';
  return `- ${p.name}: ${p.usd} USD al mes o ${usd(getAnnualPrice(p.usd))} USD al año; ${pros}; hasta ${usd(p.maxWhatsAppMessages)} mensajes de WhatsApp al mes${p.multiLocation ? '; varias sedes' : ''}.`;
}).join('\n');

const countries = COUNTRIES.map((c) => c.name).join(', ');

function founderLine(slotsLeft: number): string {
  if (slotsLeft <= 0) return 'No hay descuentos: el único que existía (programa de fundadores) ya no tiene plazas.';
  return `Programa de fundadores: las primeras ${FOUNDER_PROGRAM.totalSlots} clínicas tienen un ${FOUNDER_PROGRAM.discountPct} % de descuento de por vida en el plan mensual; quedan ${slotsLeft} plazas.`;
}

/** Base de conocimiento con las plazas de fundador que quedan de verdad. */
export function buildKnowledge(founderSlotsLeft: number): string {
  return TEMPLATE.replace('{founder}', founderLine(founderSlotsLeft));
}

const TEMPLATE = `QUÉ ES IAEVA
Un asistente de WhatsApp para clínicas y consultas de salud y bienestar. Contesta a los pacientes a cualquier hora, da, cambia y cancela citas con la agenda real de la clínica, manda confirmaciones y recordatorios automáticos, ofrece a la lista de espera los horarios que quedan libres y pasa a una persona lo que necesita a una persona. Incluye agenda, sala de espera, pantalla de turnos, fichas de pacientes, reactivación y finanzas.

QUÉ NO HACE
No hace llamadas de voz ni manda SMS. No da diagnósticos ni consejos médicos. No guarda historia clínica. No escribe a pacientes que no han escrito antes a la clínica.

PRECIOS (en USD, impuestos según el país)
${plans}
El plan anual equivale a ${ANNUAL_FREE_MONTHS} meses gratis.
{founder}

PRUEBA
${TRIAL_DAYS} días de prueba. Se pide tarjeta al empezar y el cobro es automático al terminar la prueba, salvo que se cancele antes desde el panel. Se puede cancelar en cualquier momento.

PAÍSES
Disponible en ${countries}.

CUMPLIMIENTO
El asistente avisa al paciente de que habla con una IA. Los datos se guardan en servidores de la Unión Europea. IAEVA no guarda historia clínica. La clínica conecta su propio número de WhatsApp Business.

DATO CON FUENTE
En 29 estudios, los recordatorios bajaron las ausencias un 34 % de media (Hasvold y Wootton, 2011). Es la única cifra que se puede citar.`;


/** Versión con todas las plazas libres (tests y vista previa). */
export const KNOWLEDGE = buildKnowledge(FOUNDER_PROGRAM.totalSlots);
