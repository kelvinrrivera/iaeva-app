/**
 * Traducción de la violación de restricción de solape a un resultado de negocio (T10).
 *
 * Contexto (DEF-001). La migración `20260920000000_appointment_no_overlap` impide el dato
 * corrupto: de 50 reservas concurrentes sobre el mismo hueco solo una se crea. Pero las
 * 49 perdedoras reciben un error de PostgreSQL que el `catch` genérico de la ruta convierte
 * en **HTTP 500 "Failed to create appointment"**.
 *
 * Eso es incorrecto por dos motivos:
 *
 *  1. Un 500 dice «el servidor se rompió» cuando en realidad el sistema funcionó de forma
 *     correcta: el hueco se ocupó primero. La respuesta correcta es 409.
 *  2. Un cliente que recibe 500 puede reintentar creyendo que fue un fallo transitorio.
 *     Con 409 sabe que debe elegir otro horario.
 *
 * La ruta ya devuelve 409 en su comprobación previa (`findFirst`), así que la traducción
 * hace que ambos caminos —el de comprobación y el de carrera— den la misma respuesta.
 *
 * Estas pruebas son puras: verifican la clasificación del error, sin base de datos. El
 * comportamiento real de la restricción está cubierto en
 * `tests/integration/booking-concurrency.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import {
  isSlotOverlapError,
  toBookingErrorResponse,
  SLOT_TAKEN,
} from '@/lib/booking/errors';

/** Forma del error que Prisma propaga para una violación de restricción de exclusión. */
function prismaExclusionError(): Error & { code?: string; meta?: unknown } {
  const err = new Error(
    'conflicting key value violates exclusion constraint "appointment_no_overlap"',
  ) as Error & { code?: string };
  // Prisma expone los errores de base de datos no mapeados como P2010 (raw query failed)
  // o P2002-like; el detalle real llega en el mensaje.
  err.code = 'P2010';
  return err;
}

describe('isSlotOverlapError', () => {
  it('reconoce la violación de la restricción de solape por nombre', () => {
    expect(isSlotOverlapError(prismaExclusionError())).toBe(true);
  });

  it('reconoce el texto genérico de restricción de exclusión de PostgreSQL', () => {
    const err = new Error('could not create exclusion constraint');
    expect(isSlotOverlapError(err)).toBe(true);
  });

  it('reconoce el código SQLSTATE 23P01 (exclusion_violation)', () => {
    const err = Object.assign(new Error('boom'), { code: '23P01' });
    expect(isSlotOverlapError(err)).toBe(true);
  });

  it('NO confunde otros errores de base de datos con un solape', () => {
    // Un fallo de conexión o una violación de unicidad distinta deben seguir siendo 500
    // o su propio código: convertirlos en 409 ocultaría un fallo real.
    expect(isSlotOverlapError(new Error('connection terminated unexpectedly'))).toBe(false);
    expect(
      isSlotOverlapError(Object.assign(new Error('dup'), { code: 'P2002' })),
    ).toBe(false);
    expect(isSlotOverlapError(new Error('Unique constraint failed on Shop_phoneNumber_key'))).toBe(
      false,
    );
  });

  it('tolera valores que no son errores sin lanzar', () => {
    expect(isSlotOverlapError(null)).toBe(false);
    expect(isSlotOverlapError(undefined)).toBe(false);
    expect(isSlotOverlapError('texto')).toBe(false);
    expect(isSlotOverlapError({})).toBe(false);
  });
});

describe('toBookingErrorResponse', () => {
  it('traduce un solape a 409 con el código SLOT_TAKEN', () => {
    const res = toBookingErrorResponse(prismaExclusionError());
    expect(res).not.toBeNull();
    expect(res!.status).toBe(409);
    expect(res!.body.code).toBe(SLOT_TAKEN);
  });

  it('devuelve un mensaje accionable para la persona, no jerga de base de datos', () => {
    const res = toBookingErrorResponse(prismaExclusionError());
    const text = JSON.stringify(res!.body).toLowerCase();

    // No debe filtrarse el nombre de la restricción ni terminología interna.
    expect(text).not.toContain('appointment_no_overlap');
    expect(text).not.toContain('exclusion constraint');
    expect(text).not.toContain('postgres');
    // Debe decir qué hacer.
    expect(res!.body.details.length).toBeGreaterThan(10);
  });

  it('devuelve null para errores que no son de solape, para que suban como 500', () => {
    // Importante: no convertir cualquier fallo en 409. Un error real debe seguir siendo
    // visible como error del servidor.
    expect(toBookingErrorResponse(new Error('connection terminated'))).toBeNull();
    expect(toBookingErrorResponse(null)).toBeNull();
  });
});
