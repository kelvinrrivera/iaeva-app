/**
 * Dynamic Terminology System for Health & Aesthetics Businesses
 *
 * This module provides terminology that adapts based on the shop type (dental
 * clinic, aesthetic center, therapy center, wellness center, or other).
 * It handles gender agreement in Spanish and provides contextual vocabulary
 * for each business type.
 */

import type { ShopType } from '@prisma/client';

/**
 * Professional terminology by shop type
 */
export interface ProfessionalTerminology {
  // How to refer to a staff member (singular)
  professional: string;
  // How to refer to staff members (plural)
  professionals: string;
  // How to refer to a staff member with article (el/la)
  professionalWithArticle: string;
  // How to refer to staff members with article (los/las)
  professionalsWithArticle: string;
  // Male form of professional
  professionalMale: string;
  // Female form of professional
  professionalFemale: string;
}

/**
 * Client terminology by shop type
 */
export interface ClientTerminology {
  // How to refer to a customer (singular)
  client: string;
  // How to refer to customers (plural)
  clients: string;
  // How to refer to a customer with article (el/la)
  clientWithArticle: string;
  // How to refer to customers with article (los/las)
  clientsWithArticle: string;
  // Male form of client
  clientMale: string;
  // Female form of client
  clientFemale: string;
}

/**
 * Action terminology by shop type
 */
export interface ActionTerminology {
  // Main action verb (atender/realizar)
  mainAction: string;
  // Infinitive form
  infinitive: string;
  // Gerund form (-ando/-iendo)
  gerund: string;
  // Past participle
  pastParticiple: string;
}

/**
 * UI labels by shop type
 */
export interface UITerminology {
  // Labels for common actions
  bookAppointment: string;
  viewServices: string;
  viewStaff: string;
  viewCalendar: string;
  manageShop: string;
}

/**
 * Complete terminology set for a shop type
 */
export interface ShopTerminology {
  shopType: ShopType;
  // Professional terminology
  professional: ProfessionalTerminology;
  // Client terminology
  client: ClientTerminology;
  // Action terminology
  action: ActionTerminology;
  // UI terminology
  ui: UITerminology;
}

/**
 * Terminology for DENTAL_CLINIC
 */
const DENTAL_CLINIC_TERMINOLOGY: ShopTerminology = {
  shopType: 'DENTAL_CLINIC',

  professional: {
    professional: 'Dentista',
    professionals: 'Dentistas',
    professionalWithArticle: 'el dentista',
    professionalsWithArticle: 'los dentistas',
    professionalMale: 'dentista',
    professionalFemale: 'dentista',
  },

  client: {
    client: 'Paciente',
    clients: 'Pacientes',
    clientWithArticle: 'el paciente',
    clientsWithArticle: 'los pacientes',
    clientMale: 'paciente',
    clientFemale: 'paciente',
  },

  action: {
    mainAction: 'Atender',
    infinitive: 'atender',
    gerund: 'atendiendo',
    pastParticiple: 'atendido',
  },

  ui: {
    bookAppointment: 'Agendar Cita',
    viewServices: 'Ver Servicios',
    viewStaff: 'Ver Dentistas',
    viewCalendar: 'Ver Calendario',
    manageShop: 'Gestionar Clínica',
  },
};

/**
 * Terminology for AESTHETIC_CENTER
 */
const AESTHETIC_CENTER_TERMINOLOGY: ShopTerminology = {
  shopType: 'AESTHETIC_CENTER',

  professional: {
    professional: 'Especialista',
    professionals: 'Especialistas',
    professionalWithArticle: 'el especialista',
    professionalsWithArticle: 'los especialistas',
    professionalMale: 'especialista',
    professionalFemale: 'especialista',
  },

  client: {
    client: 'Cliente',
    clients: 'Clientes',
    clientWithArticle: 'el cliente',
    clientsWithArticle: 'los clientes',
    clientMale: 'cliente',
    clientFemale: 'clienta',
  },

  action: {
    mainAction: 'Realizar',
    infinitive: 'realizar',
    gerund: 'realizando',
    pastParticiple: 'realizado',
  },

  ui: {
    bookAppointment: 'Agendar Cita',
    viewServices: 'Ver Servicios',
    viewStaff: 'Ver Especialistas',
    viewCalendar: 'Ver Calendario',
    manageShop: 'Gestionar Centro',
  },
};

/**
 * Terminology for THERAPY_CENTER
 */
const THERAPY_CENTER_TERMINOLOGY: ShopTerminology = {
  shopType: 'THERAPY_CENTER',

  professional: {
    professional: 'Terapeuta',
    professionals: 'Terapeutas',
    professionalWithArticle: 'el terapeuta',
    professionalsWithArticle: 'los terapeutas',
    professionalMale: 'terapeuta',
    professionalFemale: 'terapeuta',
  },

  client: {
    client: 'Paciente',
    clients: 'Pacientes',
    clientWithArticle: 'el paciente',
    clientsWithArticle: 'los pacientes',
    clientMale: 'paciente',
    clientFemale: 'paciente',
  },

  action: {
    mainAction: 'Atender',
    infinitive: 'atender',
    gerund: 'atendiendo',
    pastParticiple: 'atendido',
  },

  ui: {
    bookAppointment: 'Agendar Sesión',
    viewServices: 'Ver Servicios',
    viewStaff: 'Ver Terapeutas',
    viewCalendar: 'Ver Calendario',
    manageShop: 'Gestionar Centro',
  },
};

/**
 * Terminology for MEDICAL_CENTER
 */
const MEDICAL_CENTER_TERMINOLOGY: ShopTerminology = {
  shopType: 'MEDICAL_CENTER',

  professional: {
    professional: 'Profesional',
    professionals: 'Profesionales',
    professionalWithArticle: 'el profesional',
    professionalsWithArticle: 'los profesionales',
    professionalMale: 'profesional',
    professionalFemale: 'profesional',
  },

  client: {
    client: 'Paciente',
    clients: 'Pacientes',
    clientWithArticle: 'el paciente',
    clientsWithArticle: 'los pacientes',
    clientMale: 'paciente',
    clientFemale: 'paciente',
  },

  action: {
    mainAction: 'Atender',
    infinitive: 'atender',
    gerund: 'atendiendo',
    pastParticiple: 'atendido',
  },

  ui: {
    bookAppointment: 'Agendar Cita',
    viewServices: 'Ver Servicios',
    viewStaff: 'Ver Profesionales',
    viewCalendar: 'Ver Calendario',
    manageShop: 'Gestionar Centro',
  },
};

/**
 * Terminology for OPHTHALMOLOGY_CLINIC
 */
const OPHTHALMOLOGY_CLINIC_TERMINOLOGY: ShopTerminology = {
  shopType: 'OPHTHALMOLOGY_CLINIC',

  professional: {
    professional: 'Especialista',
    professionals: 'Especialistas',
    professionalWithArticle: 'el especialista',
    professionalsWithArticle: 'los especialistas',
    professionalMale: 'especialista',
    professionalFemale: 'especialista',
  },

  client: {
    client: 'Paciente',
    clients: 'Pacientes',
    clientWithArticle: 'el paciente',
    clientsWithArticle: 'los pacientes',
    clientMale: 'paciente',
    clientFemale: 'paciente',
  },

  action: {
    mainAction: 'Atender',
    infinitive: 'atender',
    gerund: 'atendiendo',
    pastParticiple: 'atendido',
  },

  ui: {
    bookAppointment: 'Agendar Cita',
    viewServices: 'Ver Servicios',
    viewStaff: 'Ver Especialistas',
    viewCalendar: 'Ver Calendario',
    manageShop: 'Gestionar Clínica',
  },
};

/**
 * Terminology for PHYSIOTHERAPY_CLINIC
 */
const PHYSIOTHERAPY_CLINIC_TERMINOLOGY: ShopTerminology = {
  shopType: 'PHYSIOTHERAPY_CLINIC',

  professional: {
    professional: 'Fisiofisioterapeuta',
    professionals: 'Fisiofisiofisioterapeutas',
    professionalWithArticle: 'el fisioterapeuta',
    professionalsWithArticle: 'los fisiofisioterapeutas',
    professionalMale: 'fisioterapeuta',
    professionalFemale: 'fisioterapeuta',
  },

  client: {
    client: 'Paciente',
    clients: 'Pacientes',
    clientWithArticle: 'el paciente',
    clientsWithArticle: 'los pacientes',
    clientMale: 'paciente',
    clientFemale: 'paciente',
  },

  action: {
    mainAction: 'Atender',
    infinitive: 'atender',
    gerund: 'atendiendo',
    pastParticiple: 'atendido',
  },

  ui: {
    bookAppointment: 'Agendar Sesión',
    viewServices: 'Ver Servicios',
    viewStaff: 'Ver Fisiofisiofisioterapeutas',
    viewCalendar: 'Ver Calendario',
    manageShop: 'Gestionar Clínica',
  },
};

/**
 * Terminology for PSYCHOLOGY_CLINIC
 */
const PSYCHOLOGY_CLINIC_TERMINOLOGY: ShopTerminology = {
  shopType: 'PSYCHOLOGY_CLINIC',

  professional: {
    professional: 'Terapeuta',
    professionals: 'Terapeutas',
    professionalWithArticle: 'el terapeuta',
    professionalsWithArticle: 'los terapeutas',
    professionalMale: 'terapeuta',
    professionalFemale: 'terapeuta',
  },

  client: {
    client: 'Paciente',
    clients: 'Pacientes',
    clientWithArticle: 'el paciente',
    clientsWithArticle: 'los pacientes',
    clientMale: 'paciente',
    clientFemale: 'paciente',
  },

  action: {
    mainAction: 'Atender',
    infinitive: 'atender',
    gerund: 'atendiendo',
    pastParticiple: 'atendido',
  },

  ui: {
    bookAppointment: 'Agendar Sesión',
    viewServices: 'Ver Servicios',
    viewStaff: 'Ver Terapeutas',
    viewCalendar: 'Ver Calendario',
    manageShop: 'Gestionar Consulta',
  },
};

/**
 * Terminology for WELLNESS_CENTER
 */
const WELLNESS_CENTER_TERMINOLOGY: ShopTerminology = {
  shopType: 'WELLNESS_CENTER',

  professional: {
    professional: 'Profesional',
    professionals: 'Profesionales',
    professionalWithArticle: 'el profesional',
    professionalsWithArticle: 'los profesionales',
    professionalMale: 'profesional',
    professionalFemale: 'profesional',
  },

  client: {
    client: 'Cliente',
    clients: 'Clientes',
    clientWithArticle: 'el cliente',
    clientsWithArticle: 'los clientes',
    clientMale: 'cliente',
    clientFemale: 'clienta',
  },

  action: {
    mainAction: 'Atender',
    infinitive: 'atender',
    gerund: 'atendiendo',
    pastParticiple: 'atendido',
  },

  ui: {
    bookAppointment: 'Agendar Cita',
    viewServices: 'Ver Servicios',
    viewStaff: 'Ver Profesionales',
    viewCalendar: 'Ver Calendario',
    manageShop: 'Gestionar Centro',
  },
};

/**
 * Terminology for OTHER (neutral fallback)
 */
const OTHER_TERMINOLOGY: ShopTerminology = {
  shopType: 'OTHER',

  professional: {
    professional: 'Profesional',
    professionals: 'Profesionales',
    professionalWithArticle: 'el profesional',
    professionalsWithArticle: 'los profesionales',
    professionalMale: 'profesional',
    professionalFemale: 'profesional',
  },

  client: {
    client: 'Cliente',
    clients: 'Clientes',
    clientWithArticle: 'el cliente',
    clientsWithArticle: 'los clientes',
    clientMale: 'cliente',
    clientFemale: 'clienta',
  },

  action: {
    mainAction: 'Atender',
    infinitive: 'atender',
    gerund: 'atendiendo',
    pastParticiple: 'atendido',
  },

  ui: {
    bookAppointment: 'Agendar Cita',
    viewServices: 'Ver Servicios',
    viewStaff: 'Ver Profesionales',
    viewCalendar: 'Ver Calendario',
    manageShop: 'Gestionar Negocio',
  },
};

/**
 * Get terminology for a specific shop type
 *
 * @param shopType - The type of shop
 * @returns Complete terminology set for the shop type
 */
export function getTerminology(shopType: ShopType): ShopTerminology {
  switch (shopType) {
    case 'DENTAL_CLINIC':
      return DENTAL_CLINIC_TERMINOLOGY;
    case 'AESTHETIC_CENTER':
      return AESTHETIC_CENTER_TERMINOLOGY;
    case 'THERAPY_CENTER':
      return THERAPY_CENTER_TERMINOLOGY;
    case 'WELLNESS_CENTER':
      return WELLNESS_CENTER_TERMINOLOGY;
    case 'MEDICAL_CENTER':
      return MEDICAL_CENTER_TERMINOLOGY;
    case 'OPHTHALMOLOGY_CLINIC':
      return OPHTHALMOLOGY_CLINIC_TERMINOLOGY;
    case 'PHYSIOTHERAPY_CLINIC':
      return PHYSIOTHERAPY_CLINIC_TERMINOLOGY;
    case 'PSYCHOLOGY_CLINIC':
      return PSYCHOLOGY_CLINIC_TERMINOLOGY;
    default:
      return OTHER_TERMINOLOGY;
  }
}

/**
 * Get professional label with proper gender agreement
 *
 * @param shopType - The type of shop
 * @param gender - 'male' | 'female' | 'neutral'
 * @returns The appropriate professional label
 */
export function getProfessionalLabel(
  shopType: ShopType,
  gender: 'male' | 'female' | 'neutral' = 'neutral'
): string {
  const terminology = getTerminology(shopType);

  switch (gender) {
    case 'male':
      return terminology.professional.professionalMale;
    case 'female':
      return terminology.professional.professionalFemale;
    default:
      return terminology.professional.professional;
  }
}

/**
 * Get client label with proper gender agreement
 *
 * @param shopType - The type of shop
 * @param gender - 'male' | 'female' | 'neutral'
 * @returns The appropriate client label
 */
export function getClientLabel(
  shopType: ShopType,
  gender: 'male' | 'female' | 'neutral' = 'neutral'
): string {
  const terminology = getTerminology(shopType);

  switch (gender) {
    case 'male':
      return terminology.client.clientMale;
    case 'female':
      return terminology.client.clientFemale;
    default:
      return terminology.client.client;
  }
}

/**
 * Format a sentence with proper terminology
 *
 * @param template - Template string with placeholders
 * @param shopType - The type of shop
 * @param replacements - Additional replacements
 * @returns Formatted sentence
 *
 * @example
 * formatTemplate(
 *   "{professionalWithArticle} {mainAction} a {clientWithArticle}",
 *   "DENTAL_CLINIC",
 *   { clientWithArticle: "la paciente" }
 * )
 * // Returns: "el dentista Atender a la paciente"
 */
export function formatTemplate(
  template: string,
  shopType: ShopType,
  replacements: Record<string, string> = {}
): string {
  const terminology = getTerminology(shopType);

  let result = template;

  // Replace professional placeholders
  result = result.replace(/\{professional\}/g, terminology.professional.professional);
  result = result.replace(/\{professionals\}/g, terminology.professional.professionals);
  result = result.replace(/\{professionalWithArticle\}/g, terminology.professional.professionalWithArticle);
  result = result.replace(/\{professionalsWithArticle\}/g, terminology.professional.professionalsWithArticle);

  // Replace client placeholders
  result = result.replace(/\{client\}/g, terminology.client.client);
  result = result.replace(/\{clients\}/g, terminology.client.clients);
  result = result.replace(/\{clientWithArticle\}/g, terminology.client.clientWithArticle);
  result = result.replace(/\{clientsWithArticle\}/g, terminology.client.clientsWithArticle);

  // Replace action placeholders
  result = result.replace(/\{mainAction\}/g, terminology.action.mainAction);
  result = result.replace(/\{infinitive\}/g, terminology.action.infinitive);
  result = result.replace(/\{gerund\}/g, terminology.action.gerund);

  // Replace UI placeholders
  result = result.replace(/\{bookAppointment\}/g, terminology.ui.bookAppointment);
  result = result.replace(/\{viewServices\}/g, terminology.ui.viewServices);
  result = result.replace(/\{viewStaff\}/g, terminology.ui.viewStaff);
  result = result.replace(/\{viewCalendar\}/g, terminology.ui.viewCalendar);
  result = result.replace(/\{manageShop\}/g, terminology.ui.manageShop);

  // Replace custom placeholders
  Object.entries(replacements).forEach(([key, value]) => {
    result = result.replace(new RegExp(`\\{${key}\\}`, 'g'), value);
  });

  return result;
}

/**
 * Get plural form with proper gender agreement
 *
 * @param word - Singular word
 * @param shopType - The type of shop
 * @returns Plural form
 */
export function pluralize(word: string, shopType: ShopType): string {
  const terminology = getTerminology(shopType);

  // Check if it's a professional or client word
  if (word.toLowerCase() === terminology.professional.professional.toLowerCase()) {
    return terminology.professional.professionals;
  }

  if (word.toLowerCase() === terminology.client.client.toLowerCase()) {
    return terminology.client.clients;
  }

  // Default Spanish pluralization
  if (word.endsWith('á') || word.endsWith('é') || word.endsWith('í') ||
      word.endsWith('ó') || word.endsWith('ú')) {
    return word.slice(0, -1) + word.slice(-1).replace('á', 'as').replace('é', 'es')
      .replace('í', 'is').replace('ó', 'os').replace('ú', 'us');
  }

  if (word.endsWith('z')) {
    return word.slice(0, -1) + 'ces';
  }

  return word + 's';
}

/**
 * Get gender-appropriate article
 *
 * @param shopType - The type of shop
 * @param gender - 'male' | 'female' | 'neutral'
 * @returns Appropriate article (el/la)
 */
export function getArticle(
  shopType: ShopType,
  gender: 'male' | 'female' | 'neutral' = 'neutral'
): string {
  // For aesthetic centers, default to feminine (mostly female clientele)
  if (shopType === 'AESTHETIC_CENTER' && gender === 'neutral') {
    return 'la';
  }

  return gender === 'female' ? 'la' : 'el';
}

/**
 * Common phrases by shop type
 */
export const getPhrases = (shopType: ShopType) => {
  const terminology = getTerminology(shopType);

  return {
    welcome: `Bienvenido a tu plataforma de gestión`,
    newAppointment: `Nueva Cita`,
    viewAllAppointments: `Ver Todas las Citas`,
    addNew: `Añadir Nuevo`,
    edit: `Editar`,
    delete: `Eliminar`,
    save: `Guardar`,
    cancel: `Cancelar`,
    confirm: `Confirmar`,
    back: `Volver`,
    next: 'Siguiente',
    previous: 'Anterior',
    done: 'Hecho',

    // Dynamic phrases
    professionalList: `Ver ${terminology.professional.professionals}`,
    addProfessional: `Añadir ${terminology.professional.professional}`,
    clientList: `Ver ${terminology.client.clients}`,
    addClient: `Añadir ${terminology.client.client}`,
    bookForClient: `Agendar para ${terminology.client.clientWithArticle}`,
  };
};

/**
 * Service type labels in Spanish
 */
export const SERVICE_TYPE_LABELS: Record<string, string> = {
  CONSULTATION: 'Consulta',
  TREATMENT: 'Tratamiento',
  CHECKUP: 'Revisión',
  CLEANING: 'Limpieza',
  PROCEDURE: 'Procedimiento',
  SESSION: 'Sesión',
  OTHER: 'Otro',
};

/**
 * Get service types available for a shop type
 */
export function getAvailableServiceTypes(shopType: ShopType): string[] {
  switch (shopType) {
    case 'DENTAL_CLINIC':
      return ['CONSULTATION', 'CHECKUP', 'CLEANING', 'PROCEDURE', 'TREATMENT'];
    case 'AESTHETIC_CENTER':
      return ['CONSULTATION', 'TREATMENT', 'PROCEDURE', 'SESSION'];
    case 'THERAPY_CENTER':
      return ['CONSULTATION', 'SESSION', 'TREATMENT'];
    case 'WELLNESS_CENTER':
      return ['CONSULTATION', 'SESSION', 'TREATMENT'];
    case 'MEDICAL_CENTER':
    case 'OPHTHALMOLOGY_CLINIC':
      return ['CONSULTATION', 'CHECKUP', 'PROCEDURE', 'TREATMENT'];
    case 'PHYSIOTHERAPY_CLINIC':
      return ['CONSULTATION', 'SESSION', 'TREATMENT'];
    case 'PSYCHOLOGY_CLINIC':
      return ['CONSULTATION', 'SESSION'];
    default:
      return ['CONSULTATION', 'TREATMENT', 'CHECKUP', 'CLEANING', 'PROCEDURE', 'SESSION', 'OTHER'];
  }
}
