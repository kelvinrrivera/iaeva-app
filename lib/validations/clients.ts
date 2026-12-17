/**
 * Validation Schemas for Clients
 *
 * These schemas ensure that all client-related data is properly
 * validated before being processed by the API.
 */

import { z } from 'zod';

/**
 * El teléfono solo se comprueba aquí por longitud: si es válido depende del país de la
 * clínica, y eso lo resuelve la ruta con `normalizePhone` (lib/phone.ts).
 */

/**
 * Create Client Schema
 * Validates data when creating a new client
 */
export const createClientSchema = z.object({
  // Client name (required)
  name: z.string()
    .min(2, 'Client name must be at least 2 characters')
    .max(100, 'Client name must be less than 100 characters')
    .transform(val => val.trim()),

  phoneNumber: z.string().min(6, 'Teléfono demasiado corto').max(30, 'Teléfono demasiado largo'),

  // Email (optional)
  email: z.string()
    .email('Invalid email format')
    .toLowerCase()
    .optional()
    .or(z.literal('')),

  // Notes (optional)
  notes: z.string()
    .max(500, 'Notes must be less than 500 characters')
    .optional(),

  // Preferred contact method (optional)
  preferredContact: z.enum(['WHATSAPP', 'EMAIL', 'PHONE', 'SMS']).optional(),
});

export type CreateClientInput = z.infer<typeof createClientSchema>;

/**
 * Update Client Schema
 * Validates data when updating an existing client
 */
export const updateClientSchema = z.object({
  // Client name (optional)
  name: z.string()
    .min(2, 'Client name must be at least 2 characters')
    .max(100, 'Client name must be less than 100 characters')
    .transform(val => val.trim())
    .optional(),

  phoneNumber: z.string().min(6).max(30).optional(),

  // Email (optional)
  email: z.string()
    .email('Invalid email format')
    .toLowerCase()
    .optional()
    .or(z.literal(''))
    .or(z.undefined()),

  // Notes (optional)
  notes: z.string()
    .max(500, 'Notes must be less than 500 characters')
    .optional(),

  // Preferred contact method (optional)
  preferredContact: z.enum(['WHATSAPP', 'EMAIL', 'PHONE', 'SMS']).optional(),

  // Active status (optional)
  isActive: z.boolean().optional(),
});

export type UpdateClientInput = z.infer<typeof updateClientSchema>;

/**
 * Query params for filtering clients
 */
export const clientQuerySchema = z.object({
  // Search by name or phone
  search: z.string().min(2).max(100).optional(),

  // Filter by active status
  isActive: z.coerce.boolean().optional(),

  // Pagination
  page: z.coerce.number().int().positive().optional(),
  // Hasta 500: la pantalla de pacientes carga la lista entera por páginas (E2E-M2).
  limit: z.coerce.number().int().positive().max(500).optional(),

  // Sort by field
  sortBy: z.enum(['name', 'createdAt', 'lastVisit']).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
});

export type ClientQueryInput = z.infer<typeof clientQuerySchema>;

/**
 * Helper function to validate create client data
 */
export function validateCreateClient(data: unknown) {
  return createClientSchema.safeParse(data);
}

/**
 * Helper function to validate update client data
 */
export function validateUpdateClient(data: unknown) {
  return updateClientSchema.safeParse(data);
}

/**
 * Helper function to validate query params
 */
export function validateClientQuery(data: unknown) {
  return clientQuerySchema.safeParse(data);
}
