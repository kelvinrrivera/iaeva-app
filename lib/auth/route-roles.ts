import type { Role } from '@prisma/client';

/**
 * Quién puede cambiar la configuración de la clínica (revisión de seguridad 2026-12-22, M1).
 *
 * - Dueño: conexión de WhatsApp y plantillas, lo que habla en nombre de la clínica con Meta.
 *   SUPER_ADMIN es el soporte de la plataforma.
 * - Responsable: además, horarios del asistente, recordatorios, calendario, sedes, catálogo de
 *   bonos y envíos masivos a pacientes.
 *
 * El PROFESSIONAL atiende su agenda y sus pacientes, pero no cambia cómo funciona la clínica.
 */
export const CLINIC_OWNER_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN'];
export const CLINIC_MANAGER_ROLES: Role[] = ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER'];
