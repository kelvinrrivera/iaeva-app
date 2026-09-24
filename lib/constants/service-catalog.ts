/**
 * Service Catalog for Dominican Republic health & aesthetics businesses
 *
 * Client-safe file — no server imports.
 * Used in onboarding and anywhere service presets are needed.
 */

// ─── Types ──────────────────────────────────────────────────────────

export interface CatalogService {
  name: string;
  category: string;      // UI grouping: "Consultas", "Limpieza", "Procedimientos", etc.
  serviceType: string;   // Prisma ServiceType: CONSULTATION, TREATMENT, CHECKUP, CLEANING, PROCEDURE, SESSION
  price: number;         // RD$ default
  duration: number;      // minutes
}

export interface RoleOption {
  value: string;
  label: string;
}

// ─── Duration Options ───────────────────────────────────────────────

export const DURATION_OPTIONS = [10, 15, 20, 25, 30, 45, 60, 75, 90, 120, 150, 180];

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

// ─── Role Options ───────────────────────────────────────────────────

const ALL_SHOP_TYPES = ['DENTAL_CLINIC', 'AESTHETIC_CENTER', 'THERAPY_CENTER', 'WELLNESS_CENTER', 'OTHER'];

const ALL_ROLES: Array<RoleOption & { shopTypes: string[] }> = [
  { value: 'Dentista',            label: 'Dentista',            shopTypes: ['DENTAL_CLINIC'] },
  { value: 'Higienista Dental',   label: 'Higienista Dental',   shopTypes: ['DENTAL_CLINIC'] },
  { value: 'Ortodoncista',        label: 'Ortodoncista',        shopTypes: ['DENTAL_CLINIC'] },
  { value: 'Esteticista',         label: 'Esteticista',         shopTypes: ['AESTHETIC_CENTER', 'WELLNESS_CENTER'] },
  { value: 'Cosmetóloga',         label: 'Cosmetóloga',         shopTypes: ['AESTHETIC_CENTER'] },
  { value: 'Masajista',           label: 'Masajista',           shopTypes: ['AESTHETIC_CENTER', 'WELLNESS_CENTER', 'THERAPY_CENTER'] },
  { value: 'Fisioterapeuta',      label: 'Fisioterapeuta',      shopTypes: ['THERAPY_CENTER'] },
  { value: 'Terapeuta Ocupacional', label: 'Terapeuta Ocupacional', shopTypes: ['THERAPY_CENTER'] },
  { value: 'Terapeuta del Habla', label: 'Terapeuta del Habla', shopTypes: ['THERAPY_CENTER'] },
  { value: 'Psicólogo/a',         label: 'Psicólogo/a',         shopTypes: ['THERAPY_CENTER', 'WELLNESS_CENTER'] },
  { value: 'Instructor/a',        label: 'Instructor/a',        shopTypes: ['WELLNESS_CENTER'] },
  { value: 'Nutricionista',       label: 'Nutricionista',       shopTypes: ['WELLNESS_CENTER', 'THERAPY_CENTER'] },
  { value: 'Recepcionista',       label: 'Recepcionista',       shopTypes: ALL_SHOP_TYPES },
  { value: 'Manager',             label: 'Manager',             shopTypes: ALL_SHOP_TYPES },
  { value: 'Otro',                label: 'Otro',                shopTypes: ALL_SHOP_TYPES },
];

export function getRolesForShopType(shopType: string): RoleOption[] {
  return ALL_ROLES
    .filter(r => r.shopTypes.includes(shopType))
    .map(({ value, label }) => ({ value, label }));
}

// ─── Phone Formatting ───────────────────────────────────────────────

/** Auto-format Dominican phone number as user types: (809) 123-4567 */
export function formatPhoneAsYouType(value: string): string {
  const digits = value.replace(/\D/g, '');
  // Strip leading country code '1' if present
  const local = digits.startsWith('1') && digits.length > 10
    ? digits.substring(1)
    : digits;

  if (local.length <= 3) return local;
  if (local.length <= 6) return `(${local.slice(0, 3)}) ${local.slice(3)}`;
  return `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6, 10)}`;
}

/** Clean formatted phone to E.164 for API calls: +18091234567 */
export function phoneToE164(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('1') && digits.length === 11) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  return `+${digits}`;
}

/** Validate Dominican phone: 10 digits starting with 809/829/849 */
export function isDRPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  const local = digits.startsWith('1') && digits.length === 11
    ? digits.substring(1)
    : digits;
  return local.length === 10 && ['809', '829', '849'].includes(local.substring(0, 3));
}
