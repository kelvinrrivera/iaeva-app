/**
 * Iconos por tipo de negocio.
 *
 * Complementa `lib/terminology.ts`, que ya adapta el vocabulario a cada nicho. Si el texto
 * dice «tratamientos» en una clínica dental y «sesiones» en un centro de terapias, el icono
 * que va al lado no puede ser el mismo para todos — y desde luego no unas tijeras, que es
 * lo que quedó del código de Domicita del que viene este producto.
 *
 * ## Por qué vive aquí y no en `terminology.ts`
 *
 * Ese módulo lo importa también el servidor —el prompt del asistente lo usa— y meterle
 * componentes de React lo ataría a lucide sin necesidad. Aquí el acoplamiento es
 * deliberado: este fichero es para la interfaz.
 *
 * ## Por qué no un estetoscopio para todo
 *
 * Un estetoscopio en un centro estético es tan raro como unas tijeras en una clínica
 * dental. La regla es la misma que la del vocabulario: cada nicho ve lo suyo.
 *
 * Los iconos son **los mismos que ya usaba `app/dashboard/layout.tsx`** para la cabecera
 * del negocio (`Stethoscope`, `Sparkles`, `HeartPulse`). Se centralizan aquí para que el
 * icono de la cabecera y el de las tarjetas de servicio no puedan divergir: eran dos
 * `switch` sueltos, y el segundo ni existía — de ahí las tijeras.
 */

import {
  Stethoscope,
  Sparkles,
  HeartPulse,
  Hospital,
  Eye,
  Activity,
  Brain,
  type LucideIcon,
} from 'lucide-react';
import type { ShopType } from '@prisma/client';

export interface ShopIcons {
  /** Servicios, tratamientos o sesiones del catálogo. */
  service: LucideIcon;
  /** El negocio en sí: cabeceras, estados vacíos, identidad. */
  business: LucideIcon;
}

const DENTAL: ShopIcons = {
  // Estetoscopio y no un diente: lucide no tiene diente, y el estetoscopio se lee como
  // «esto es una consulta médica», que es lo que importa aquí.
  service: Stethoscope,
  business: Stethoscope,
};

const ESTETICO: ShopIcons = {
  service: Sparkles,
  business: Sparkles,
};

const TERAPIAS: ShopIcons = {
  service: HeartPulse,
  business: HeartPulse,
};

const BIENESTAR: ShopIcons = {
  service: HeartPulse,
  business: HeartPulse,
};

const MEDICO: ShopIcons = { service: Stethoscope, business: Hospital };
const OFTALMOLOGIA: ShopIcons = { service: Eye, business: Eye };
const FISIOTERAPIA: ShopIcons = { service: Activity, business: Activity };
const PSICOLOGIA: ShopIcons = { service: Brain, business: Brain };

const GENERICO: ShopIcons = {
  // Para `OTHER` y para cuando todavía no se sabe el tipo: neutro dentro del sector
  // salud, sin sugerir una especialidad que quizá no sea la suya.
  service: HeartPulse,
  business: HeartPulse,
};

/**
 * Iconos de un tipo de negocio.
 *
 * Acepta `null` y `undefined` porque el tipo puede no estar cargado todavía —durante el
 * alta, o mientras el panel espera datos—. Devolver el genérico es mejor que no pintar
 * nada: un hueco donde debería haber un icono parece un fallo de carga.
 */
export function getShopIcons(shopType: ShopType | null | undefined): ShopIcons {
  switch (shopType) {
    case 'DENTAL_CLINIC':
      return DENTAL;
    case 'AESTHETIC_CENTER':
      return ESTETICO;
    case 'THERAPY_CENTER':
      return TERAPIAS;
    case 'WELLNESS_CENTER':
      return BIENESTAR;
    case 'MEDICAL_CENTER':
      return MEDICO;
    case 'OPHTHALMOLOGY_CLINIC':
      return OFTALMOLOGIA;
    case 'PHYSIOTHERAPY_CLINIC':
      return FISIOTERAPIA;
    case 'PSYCHOLOGY_CLINIC':
      return PSICOLOGIA;
    default:
      return GENERICO;
  }
}

/** Atajo para el icono de servicios, que es el uso más frecuente. */
export function getServiceIcon(shopType: ShopType | null | undefined): LucideIcon {
  return getShopIcons(shopType).service;
}
