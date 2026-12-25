/**
 * Especialidades: una sola lista para el alta, la validación y las etiquetas.
 *
 * Antes cada pantalla llevaba la suya y se habían separado: la guía prometía «Centro de
 * Bienestar», que el alta no ofrecía, y el perfil enseñaba «DENTAL CLINIC» en crudo.
 */
import type { ShopType } from '@prisma/client';

/** Las que se pueden elegir en el alta, en el orden en que se muestran. */
export const SELECTABLE_SHOP_TYPES = [
  'DENTAL_CLINIC',
  'MEDICAL_CENTER',
  'AESTHETIC_CENTER',
  'PHYSIOTHERAPY_CLINIC',
  'PSYCHOLOGY_CLINIC',
  'OPHTHALMOLOGY_CLINIC',
  'THERAPY_CENTER',
] as const satisfies readonly ShopType[];

export type SelectableShopType = (typeof SELECTABLE_SHOP_TYPES)[number];

/** `Record` completo a propósito: añadir un tipo sin etiqueta no compila. */
export const SHOP_TYPE_LABELS: Record<ShopType, string> = {
  DENTAL_CLINIC: 'Clínica dental',
  MEDICAL_CENTER: 'Centro médico',
  AESTHETIC_CENTER: 'Centro de estética',
  PHYSIOTHERAPY_CLINIC: 'Fisioterapia',
  PSYCHOLOGY_CLINIC: 'Psicología',
  OPHTHALMOLOGY_CLINIC: 'Oftalmología',
  THERAPY_CENTER: 'Centro de terapias',
  WELLNESS_CENTER: 'Centro de bienestar',
  OTHER: 'Clínica',
};

export function isSelectableShopType(value: unknown): value is SelectableShopType {
  return (SELECTABLE_SHOP_TYPES as readonly unknown[]).includes(value);
}

export function shopTypeLabel(shopType: string | null | undefined): string {
  return SHOP_TYPE_LABELS[(shopType ?? 'OTHER') as ShopType] ?? SHOP_TYPE_LABELS.OTHER;
}
