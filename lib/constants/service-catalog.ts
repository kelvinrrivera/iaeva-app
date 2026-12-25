/**
 * Catálogo de servicios sugeridos por especialidad
 *
 * Client-safe file — no server imports.
 * Used in onboarding and anywhere service presets are needed.
 */

import { SHOP_TYPE_LABELS } from './shop-types';

// ─── Types ──────────────────────────────────────────────────────────

export interface CatalogService {
  name: string;
  category: string;      // UI grouping: "Consultas", "Limpieza", "Procedimientos", etc.
  serviceType: string;   // Prisma ServiceType: CONSULTATION, TREATMENT, CHECKUP, CLEANING, PROCEDURE, SESSION
  price: number;         // Sugerido en pesos dominicanos; 0 = lo pone la clínica. Leer con `catalogPrice`.
  duration: number;      // minutes
}

export interface RoleOption {
  value: string;
  label: string;
}

// ─── Duration Options ───────────────────────────────────────────────

export const DURATION_OPTIONS = [10, 15, 20, 25, 30, 45, 50, 60, 75, 90, 120, 150, 180];

// ─── Dental Clinic Catalog ──────────────────────────────────────────

export const DENTAL_CLINIC_CATALOG: CatalogService[] = [
  // Consultas
  { name: 'Consulta General',        category: 'Consultas',       serviceType: 'CONSULTATION', price: 800,  duration: 30 },
  { name: 'Evaluación y Diagnóstico', category: 'Consultas',      serviceType: 'CHECKUP',      price: 1000, duration: 30 },
  { name: 'Consulta de Emergencia',  category: 'Consultas',       serviceType: 'CONSULTATION', price: 1200, duration: 30 },
  // Limpieza
  { name: 'Limpieza Dental',         category: 'Limpieza',        serviceType: 'CLEANING',     price: 1500, duration: 45 },
  { name: 'Limpieza Profunda',       category: 'Limpieza',        serviceType: 'CLEANING',     price: 2500, duration: 60 },
  { name: 'Profilaxis para Niños',   category: 'Limpieza',        serviceType: 'CLEANING',     price: 1000, duration: 30 },
  { name: 'Fluorización',            category: 'Limpieza',        serviceType: 'CLEANING',     price: 800,  duration: 20 },
  // Estética Dental
  { name: 'Blanqueamiento Dental',   category: 'Estética Dental', serviceType: 'TREATMENT',    price: 5000, duration: 60 },
  { name: 'Diseño de Sonrisa',       category: 'Estética Dental', serviceType: 'TREATMENT',    price: 8000, duration: 90 },
  // Procedimientos
  { name: 'Resina (Restauración)',   category: 'Procedimientos',  serviceType: 'PROCEDURE',    price: 2000, duration: 45 },
  { name: 'Extracción Simple',       category: 'Procedimientos',  serviceType: 'PROCEDURE',    price: 2500, duration: 45 },
  { name: 'Extracción de Cordal',    category: 'Procedimientos',  serviceType: 'PROCEDURE',    price: 5000, duration: 60 },
  { name: 'Endodoncia',              category: 'Procedimientos',  serviceType: 'PROCEDURE',    price: 8000, duration: 90 },
  { name: 'Corona Dental',           category: 'Procedimientos',  serviceType: 'PROCEDURE',    price: 9000, duration: 60 },
  { name: 'Ajuste de Ortodoncia',    category: 'Procedimientos',  serviceType: 'TREATMENT',    price: 2500, duration: 30 },
];

// ─── Aesthetic Center Catalog ───────────────────────────────────────

export const AESTHETIC_CENTER_CATALOG: CatalogService[] = [
  // Evaluación
  { name: 'Consulta de Evaluación',  category: 'Evaluación',   serviceType: 'CONSULTATION', price: 500,  duration: 20 },
  // Faciales
  { name: 'Limpieza Facial Profunda', category: 'Faciales',    serviceType: 'CLEANING',     price: 1500, duration: 60 },
  { name: 'Facial Hidratante',       category: 'Faciales',     serviceType: 'TREATMENT',    price: 2000, duration: 60 },
  { name: 'Peeling Químico',         category: 'Faciales',     serviceType: 'TREATMENT',    price: 2500, duration: 45 },
  { name: 'Microdermoabrasión',      category: 'Faciales',     serviceType: 'PROCEDURE',    price: 3000, duration: 45 },
  { name: 'Tratamiento Antiedad',    category: 'Faciales',     serviceType: 'TREATMENT',    price: 4000, duration: 60 },
  // Corporales
  { name: 'Masaje Relajante',        category: 'Corporales',   serviceType: 'SESSION',      price: 1800, duration: 60 },
  { name: 'Drenaje Linfático',       category: 'Corporales',   serviceType: 'SESSION',      price: 2000, duration: 60 },
  { name: 'Tratamiento Reductor',    category: 'Corporales',   serviceType: 'TREATMENT',    price: 3500, duration: 90 },
  // Depilación
  { name: 'Depilación con Cera',     category: 'Depilación',   serviceType: 'PROCEDURE',    price: 800,  duration: 30 },
  { name: 'Depilación Láser (sesión)', category: 'Depilación', serviceType: 'SESSION',      price: 2500, duration: 30 },
  // Otros
  { name: 'Manicura y Pedicura',     category: 'Otros',        serviceType: 'PROCEDURE',    price: 900,  duration: 60 },
];

// ─── Therapy Center Catalog ─────────────────────────────────────────

export const THERAPY_CENTER_CATALOG: CatalogService[] = [
  // Evaluación
  { name: 'Evaluación Inicial',      category: 'Evaluación',   serviceType: 'CONSULTATION', price: 1000, duration: 45 },
  // Sesiones
  { name: 'Terapia Física',          category: 'Sesiones',     serviceType: 'SESSION',      price: 1500, duration: 45 },
  { name: 'Terapia Ocupacional',     category: 'Sesiones',     serviceType: 'SESSION',      price: 1500, duration: 45 },
  { name: 'Terapia del Habla',       category: 'Sesiones',     serviceType: 'SESSION',      price: 1500, duration: 45 },
  { name: 'Terapia Respiratoria',    category: 'Sesiones',     serviceType: 'SESSION',      price: 1500, duration: 45 },
  { name: 'Sesión de Psicología',    category: 'Sesiones',     serviceType: 'SESSION',      price: 2000, duration: 50 },
  // Tratamientos
  { name: 'Plan de Rehabilitación',  category: 'Tratamientos', serviceType: 'TREATMENT',    price: 1800, duration: 60 },
  { name: 'Masaje Terapéutico',      category: 'Tratamientos', serviceType: 'TREATMENT',    price: 1800, duration: 45 },
];

// ─── Wellness Center Catalog ────────────────────────────────────────

export const WELLNESS_CENTER_CATALOG: CatalogService[] = [
  // Bienestar
  { name: 'Consulta de Bienestar',   category: 'Bienestar',    serviceType: 'CONSULTATION', price: 800,  duration: 30 },
  { name: 'Masaje Terapéutico',      category: 'Bienestar',    serviceType: 'SESSION',      price: 2000, duration: 60 },
  { name: 'Clase de Yoga',           category: 'Bienestar',    serviceType: 'SESSION',      price: 700,  duration: 60 },
  { name: 'Meditación Guiada',       category: 'Bienestar',    serviceType: 'SESSION',      price: 500,  duration: 45 },
  { name: 'Acupuntura',              category: 'Bienestar',    serviceType: 'TREATMENT',    price: 2500, duration: 45 },
  { name: 'Consulta de Nutrición',   category: 'Bienestar',    serviceType: 'CONSULTATION', price: 2000, duration: 45 },
];

// Los catálogos que siguen no llevan precio: no hay una tarifa que valga en los quince
// países, y una cifra inventada acabaría en boca del asistente.

// ─── Centro médico ───
export const MEDICAL_CENTER_CATALOG: CatalogService[] = [
  { name: 'Consulta de Medicina General', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 20 },
  { name: 'Consulta con Especialista', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 30 },
  { name: 'Consulta de Seguimiento', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 20 },
  { name: 'Revisión General', category: 'Consultas', serviceType: 'CHECKUP', price: 0, duration: 30 },
  { name: 'Consulta de Pediatría', category: 'Especialidades', serviceType: 'CONSULTATION', price: 0, duration: 30 },
  { name: 'Consulta de Ginecología', category: 'Especialidades', serviceType: 'CONSULTATION', price: 0, duration: 30 },
  { name: 'Consulta de Dermatología', category: 'Especialidades', serviceType: 'CONSULTATION', price: 0, duration: 30 },
  { name: 'Consulta de Cardiología', category: 'Especialidades', serviceType: 'CONSULTATION', price: 0, duration: 30 },
  { name: 'Consulta de Nutrición', category: 'Especialidades', serviceType: 'CONSULTATION', price: 0, duration: 45 },
  { name: 'Electrocardiograma', category: 'Pruebas', serviceType: 'PROCEDURE', price: 0, duration: 15 },
  { name: 'Ecografía', category: 'Pruebas', serviceType: 'PROCEDURE', price: 0, duration: 30 },
  { name: 'Toma de Muestras', category: 'Pruebas', serviceType: 'PROCEDURE', price: 0, duration: 15 },
  { name: 'Vacunación', category: 'Enfermería', serviceType: 'PROCEDURE', price: 0, duration: 15 },
  { name: 'Cura de Heridas', category: 'Enfermería', serviceType: 'PROCEDURE', price: 0, duration: 20 },
  { name: 'Certificado Médico', category: 'Otros', serviceType: 'CONSULTATION', price: 0, duration: 15 },
];

// ─── Oftalmología ───
export const OPHTHALMOLOGY_CLINIC_CATALOG: CatalogService[] = [
  { name: 'Consulta de Oftalmología', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 30 },
  { name: 'Revisión de la Vista', category: 'Consultas', serviceType: 'CHECKUP', price: 0, duration: 30 },
  { name: 'Consulta de Seguimiento', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 20 },
  { name: 'Oftalmología Infantil', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 30 },
  { name: 'Fondo de Ojo', category: 'Pruebas', serviceType: 'PROCEDURE', price: 0, duration: 30 },
  { name: 'Medición de la Tensión Ocular', category: 'Pruebas', serviceType: 'PROCEDURE', price: 0, duration: 15 },
  { name: 'Campimetría', category: 'Pruebas', serviceType: 'PROCEDURE', price: 0, duration: 45 },
  { name: 'OCT de Retina', category: 'Pruebas', serviceType: 'PROCEDURE', price: 0, duration: 30 },
  { name: 'Valoración de Cataratas', category: 'Cirugía', serviceType: 'CONSULTATION', price: 0, duration: 45 },
  { name: 'Valoración de Cirugía Refractiva', category: 'Cirugía', serviceType: 'CONSULTATION', price: 0, duration: 60 },
  { name: 'Revisión Posoperatoria', category: 'Cirugía', serviceType: 'CHECKUP', price: 0, duration: 20 },
  { name: 'Adaptación de Lentes de Contacto', category: 'Otros', serviceType: 'PROCEDURE', price: 0, duration: 45 },
];

// ─── Fisioterapia ───
export const PHYSIOTHERAPY_CLINIC_CATALOG: CatalogService[] = [
  { name: 'Primera Valoración', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 45 },
  { name: 'Fisioterapia General', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 45 },
  { name: 'Fisioterapia Deportiva', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 45 },
  { name: 'Terapia Manual', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 45 },
  { name: 'Rehabilitación Posoperatoria', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 60 },
  { name: 'Fisioterapia de Suelo Pélvico', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 60 },
  { name: 'Fisioterapia Neurológica', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 60 },
  { name: 'Fisioterapia Respiratoria', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 45 },
  { name: 'Punción Seca', category: 'Técnicas', serviceType: 'TREATMENT', price: 0, duration: 30 },
  { name: 'Electroterapia', category: 'Técnicas', serviceType: 'TREATMENT', price: 0, duration: 30 },
  { name: 'Drenaje Linfático', category: 'Técnicas', serviceType: 'TREATMENT', price: 0, duration: 60 },
  { name: 'Ejercicio Terapéutico', category: 'Técnicas', serviceType: 'SESSION', price: 0, duration: 60 },
];

// ─── Psicología ───
// Nombres neutros a propósito: aparecen en los recordatorios de WhatsApp y en la pantalla
// bloqueada del teléfono, donde puede leerlos otra persona.
export const PSYCHOLOGY_CLINIC_CATALOG: CatalogService[] = [
  { name: 'Primera Consulta', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 60 },
  { name: 'Sesión Individual', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 50 },
  { name: 'Sesión Online', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 50 },
  { name: 'Sesión de Pareja', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 60 },
  { name: 'Sesión Familiar', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 75 },
  { name: 'Sesión con Menores', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 50 },
  { name: 'Sesión de Grupo', category: 'Sesiones', serviceType: 'SESSION', price: 0, duration: 90 },
  { name: 'Consulta de Seguimiento', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 30 },
  { name: 'Evaluación', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 90 },
  { name: 'Entrega de Informe', category: 'Consultas', serviceType: 'CONSULTATION', price: 0, duration: 30 },
];

// ─── Generic Catalog (OTHER) ────────────────────────────────────────

export const OTHER_CATALOG: CatalogService[] = [
  { name: 'Consulta',                category: 'General',      serviceType: 'CONSULTATION', price: 500,  duration: 30 },
  { name: 'Servicio General',        category: 'General',      serviceType: 'TREATMENT',    price: 1000, duration: 60 },
  { name: 'Sesión',                  category: 'General',      serviceType: 'SESSION',      price: 800,  duration: 45 },
];

// ─── Helpers ────────────────────────────────────────────────────────

export function getCatalogForShopType(shopType: string): CatalogService[] {
  switch (shopType) {
    case 'DENTAL_CLINIC':    return DENTAL_CLINIC_CATALOG;
    case 'AESTHETIC_CENTER': return AESTHETIC_CENTER_CATALOG;
    case 'THERAPY_CENTER':   return THERAPY_CENTER_CATALOG;
    case 'WELLNESS_CENTER':  return WELLNESS_CENTER_CATALOG;
    case 'MEDICAL_CENTER':       return MEDICAL_CENTER_CATALOG;
    case 'OPHTHALMOLOGY_CLINIC': return OPHTHALMOLOGY_CLINIC_CATALOG;
    case 'PHYSIOTHERAPY_CLINIC': return PHYSIOTHERAPY_CLINIC_CATALOG;
    case 'PSYCHOLOGY_CLINIC':    return PSYCHOLOGY_CLINIC_CATALOG;
    default:                 return OTHER_CATALOG;
  }
}

export function getCategoriesForShopType(shopType: string): string[] {
  const catalog = getCatalogForShopType(shopType);
  return [...new Set(catalog.map(s => s.category))];
}

/** Default services to pre-select (first 4 of the catalog) */
export function getDefaultServices(shopType: string): CatalogService[] {
  return getCatalogForShopType(shopType).slice(0, 4);
}

// ─── Precios sugeridos ──────────────────────────────────────────────

/** Moneda en la que están escritas las cifras del catálogo. */
const CATALOG_CURRENCY = 'DOP';

/**
 * Precio sugerido en la moneda de la clínica, o 0 (sin precio) si no hay ninguno que valga.
 *
 * Las cifras son pesos dominicanos. Usarlas tal cual en otra moneda proponía «Consulta
 * General, 800 €», y el asistente se lo habría dicho así al paciente.
 */
export function catalogPrice(item: CatalogService, currency: string): number {
  return currency === CATALOG_CURRENCY ? item.price : 0;
}

interface PricedService { name: string; type?: string; price: number; duration: number }

/** El catálogo convertido en servicios elegidos, con el precio de su moneda. */
export function defaultServicesFor(shopType: string, currency: string): PricedService[] {
  return getDefaultServices(shopType).map((c) => ({
    name: c.name, type: c.serviceType, price: catalogPrice(c, currency), duration: c.duration,
  }));
}

/** Al cambiar de moneda: rehace los precios que sugirió IAEVA y respeta los que escribió la clínica. */
export function repriceForCurrency<T extends PricedService>(services: T[], shopType: string, from: string, to: string): T[] {
  if (from === to) return services;
  const catalog = new Map(getCatalogForShopType(shopType).map((c) => [c.name, c]));
  return services.map((s) => {
    const item = catalog.get(s.name);
    return item && s.price === catalogPrice(item, from) ? { ...s, price: catalogPrice(item, to) } : s;
  });
}

/** Al cambiar de especialidad: fuera los servicios de la anterior; se quedan los que añadió la clínica. */
export function servicesForShopTypeChange(
  services: PricedService[] | undefined, from: string | undefined, to: string, currency: string,
): PricedService[] {
  if (services && from === to) return services;
  const previous = new Set(from ? getCatalogForShopType(from).map((c) => c.name) : []);
  const own = (services ?? []).filter((s) => !previous.has(s.name));
  const names = new Set(own.map((s) => s.name));
  return [...defaultServicesFor(to, currency).filter((s) => !names.has(s.name)), ...own];
}

// ─── Role Options ───────────────────────────────────────────────────

const ALL_SHOP_TYPES = Object.keys(SHOP_TYPE_LABELS);

const ALL_ROLES: Array<RoleOption & { shopTypes: string[] }> = [
  { value: 'Dentista',            label: 'Dentista',            shopTypes: ['DENTAL_CLINIC'] },
  { value: 'Higienista Dental',   label: 'Higienista Dental',   shopTypes: ['DENTAL_CLINIC'] },
  { value: 'Ortodoncista',        label: 'Ortodoncista',        shopTypes: ['DENTAL_CLINIC'] },
  { value: 'Esteticista',         label: 'Esteticista',         shopTypes: ['AESTHETIC_CENTER', 'WELLNESS_CENTER'] },
  { value: 'Cosmetóloga',         label: 'Cosmetóloga',         shopTypes: ['AESTHETIC_CENTER'] },
  { value: 'Masajista',           label: 'Masajista',           shopTypes: ['AESTHETIC_CENTER', 'WELLNESS_CENTER', 'THERAPY_CENTER', 'PHYSIOTHERAPY_CLINIC'] },
  { value: 'Fisioterapeuta',      label: 'Fisioterapeuta',      shopTypes: ['PHYSIOTHERAPY_CLINIC', 'THERAPY_CENTER', 'MEDICAL_CENTER'] },
  { value: 'Terapeuta Ocupacional', label: 'Terapeuta Ocupacional', shopTypes: ['THERAPY_CENTER'] },
  { value: 'Terapeuta del Habla', label: 'Terapeuta del Habla', shopTypes: ['THERAPY_CENTER'] },
  { value: 'Psicólogo/a',         label: 'Psicólogo/a',         shopTypes: ['PSYCHOLOGY_CLINIC', 'THERAPY_CENTER', 'WELLNESS_CENTER', 'MEDICAL_CENTER'] },
  { value: 'Instructor/a',        label: 'Instructor/a',        shopTypes: ['WELLNESS_CENTER'] },
  { value: 'Nutricionista',       label: 'Nutricionista',       shopTypes: ['WELLNESS_CENTER', 'THERAPY_CENTER', 'MEDICAL_CENTER'] },
  { value: 'Médico/a',            label: 'Médico/a',            shopTypes: ['MEDICAL_CENTER'] },
  { value: 'Enfermero/a',         label: 'Enfermero/a',         shopTypes: ['MEDICAL_CENTER', 'OPHTHALMOLOGY_CLINIC'] },
  { value: 'Oftalmólogo/a',       label: 'Oftalmólogo/a',       shopTypes: ['OPHTHALMOLOGY_CLINIC', 'MEDICAL_CENTER'] },
  { value: 'Optometrista',        label: 'Optometrista',        shopTypes: ['OPHTHALMOLOGY_CLINIC'] },
  { value: 'Psiquiatra',          label: 'Psiquiatra',          shopTypes: ['PSYCHOLOGY_CLINIC', 'MEDICAL_CENTER'] },
  { value: 'Recepcionista',       label: 'Recepcionista',       shopTypes: ALL_SHOP_TYPES },
  { value: 'Manager',             label: 'Manager',             shopTypes: ALL_SHOP_TYPES },
  { value: 'Otro',                label: 'Otro',                shopTypes: ALL_SHOP_TYPES },
];

export function getRolesForShopType(shopType: string): RoleOption[] {
  return ALL_ROLES
    .filter(r => r.shopTypes.includes(shopType))
    .map(({ value, label }) => ({ value, label }));
}
