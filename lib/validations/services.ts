/**
 * Validation Schemas for Services
 *
 * These schemas ensure that all service-related data is properly
 * validated before being processed by the API.
 */

import { z } from 'zod';
import { ShopType as PrismaShopType } from '@prisma/client';
import { formatMinorUnits } from '@/lib/localization/money';

/**
 * Shop Type enum (for multi-nicho support)
 */
export const ShopTypeEnum = z.nativeEnum(PrismaShopType);

export type ShopType = z.infer<typeof ShopTypeEnum>;

/**
 * Service Type enum (for multi-nicho support)
 */
export const ServiceTypeEnum = z.enum([
  'CONSULTATION',
  'TREATMENT',
  'CHECKUP',
  'CLEANING',
  'PROCEDURE',
  'SESSION',
  'OTHER',
] as const);

export type ServiceType = z.infer<typeof ServiceTypeEnum>;

/**
 * Create Service Schema
 * Validates data when creating a new service
 */
export const createServiceSchema = z.object({
  // Service name (required)
  name: z.string()
    .min(2, 'Service name must be at least 2 characters')
    .max(100, 'Service name must be less than 100 characters')
    .transform(val => val.trim()),

  // Description (optional)
  description: z.string()
    .max(500, 'Description must be less than 500 characters')
    .optional(),

  // Precio en unidades menores (DEF-002): 180000 = RD$1.800.
  // Entero obligatorio: un decimal aquí significaría fracciones de centavo, que no
  // existen, y delataría que quien llama todavía piensa en unidades mayores.
  priceMinor: z.number()
    .int('El precio debe venir en unidades menores, sin decimales')
    .nonnegative('El precio no puede ser negativo')
    .max(10_000_000, 'Precio fuera de rango'),

  // Duration in minutes (required, must be positive)
  duration: z.number()
    .int('Duration must be a whole number')
    .positive('Duration must be greater than 0')
    .max(480, 'Duration must be less than 8 hours (480 minutes)'),

  // Buffer time in minutes (optional, default 0)
  bufferTime: z.number()
    .int('Buffer time must be a whole number')
    .min(0, 'Buffer time cannot be negative')
    .max(60, 'Buffer time must be less than 60 minutes')
    .default(0)
    .optional(),

  // Prep Instructions (optional)
  prepInstructions: z.string()
    .max(500, 'Prep instructions must be less than 500 characters')
    .optional(),

  // Revisión periódica: a los cuántos días le toca volver (null = no aplica).
  recallDays: z.number().int().min(7).max(730).nullable().optional(),

  // Service type (required for multi-nicho)
  serviceType: ServiceTypeEnum,

  // Whether service is active (optional, default true)
  isActive: z.boolean().default(true).optional(),

  // Whether service is available for online booking (optional, default true)
  isBookable: z.boolean().default(true).optional(),
});

export type CreateServiceInput = z.infer<typeof createServiceSchema>;

/**
 * Update Service Schema
 * Validates data when updating an existing service
 */
export const updateServiceSchema = z.object({
  // Service name (optional)
  name: z.string()
    .min(2, 'Service name must be at least 2 characters')
    .max(100, 'Service name must be less than 100 characters')
    .transform(val => val.trim())
    .optional(),

  // Description (optional)
  description: z.string()
    .max(500, 'Description must be less than 500 characters')
    .optional(),

  // Prep Instructions (optional)
  prepInstructions: z.string()
    .max(500, 'Prep instructions must be less than 500 characters')
    .optional(),

  // Revisión periódica: a los cuántos días le toca volver (null = no aplica).
  recallDays: z.number().int().min(7).max(730).nullable().optional(),

  // Precio en unidades menores (DEF-002).
  priceMinor: z.number()
    .int('El precio debe venir en unidades menores, sin decimales')
    .nonnegative('El precio no puede ser negativo')
    .max(10_000_000, 'Precio fuera de rango')
    .optional(),

  // Duration in minutes (optional, must be positive)
  duration: z.number()
    .int('Duration must be a whole number')
    .positive('Duration must be greater than 0')
    .max(480, 'Duration must be less than 8 hours (480 minutes)')
    .optional(),

  // Buffer time in minutes (optional)
  bufferTime: z.number()
    .int('Buffer time must be a whole number')
    .min(0, 'Buffer time cannot be negative')
    .max(60, 'Buffer time must be less than 60 minutes')
    .optional(),

  // Service type (optional)
  serviceType: ServiceTypeEnum.optional(),

  // Whether service is active (optional)
  isActive: z.boolean().optional(),

  // Whether service is available for online booking (optional)
  isBookable: z.boolean().optional(),
});

export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;

/**
 * Query params for filtering services
 */
export const serviceQuerySchema = z.object({
  // Filter by service type
  serviceType: ServiceTypeEnum.optional(),

  // Filter by active status
  isActive: z.coerce.boolean().optional(),

  // Filter by bookable status
  isBookable: z.coerce.boolean().optional(),

  // Search by name
  search: z.string().min(2).max(100).optional(),

  // Pagination
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),

  // Sort by field
  sortBy: z.enum(['name', 'priceMinor', 'duration', 'createdAt']).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
});

export type ServiceQueryInput = z.infer<typeof serviceQuerySchema>;

/**
 * Helper function to validate create service data
 */
export function validateCreateService(data: unknown) {
  return createServiceSchema.safeParse(data);
}

/**
 * Helper function to validate update service data
 */
export function validateUpdateService(data: unknown) {
  return updateServiceSchema.safeParse(data);
}

/**
 * Helper function to validate query params
 */
export function validateServiceQuery(data: unknown) {
  return serviceQuerySchema.safeParse(data);
}

/**
 * Formatea un precio guardado en unidades menores.
 *
 * Delega en `formatMinorUnits`, que conoce el exponente de cada moneda: el peso chileno no
 * tiene fracción y dividir entre 100 lo mostraría cien veces menor. La moneda dejó de estar
 * cableada a «RD$» por la misma razón.
 */
export function formatPrice(priceMinor: number, currency = 'DOP'): string {
  return formatMinorUnits(priceMinor, currency);
}

/**
 * Format duration for display
 * Converts: 90 -> "1h 30min"
 */
export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;

  if (hours === 0) {
    return `${mins}min`;
  }

  if (mins === 0) {
    return `${hours}h`;
  }

  return `${hours}h ${mins}min`;
}

/**
 * Calculate end time given start time and duration
 */
export function calculateEndTime(startTime: Date, durationMinutes: number): Date {
  return new Date(startTime.getTime() + durationMinutes * 60000);
}
