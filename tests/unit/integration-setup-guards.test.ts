/**
 * Pruebas de las protecciones del arranque de integración (T01).
 *
 * El plan exige que el setup de integración «rechace hosts/productos de producción» y que
 * «jamás use `.env.local` del desarrollador implícitamente». Estas pruebas comprueban esa
 * política, que es precisamente la que impide que una suite de pruebas escriba en una base
 * real.
 *
 * Se prueba `assertSafeDatabaseUrl` de forma pura: no abre conexiones ni crea bases.
 */

import { describe, it, expect } from 'vitest';
import { assertSafeDatabaseUrl } from '../integration/setup';

describe('assertSafeDatabaseUrl', () => {
  describe('acepta destinos locales y desechables', () => {
    const allowed = [
      'postgresql://localhost:5432/postgres',
      'postgresql://127.0.0.1:5432/postgres',
      'postgres://kelvin@localhost:5432/postgres',
      'postgresql://localhost:5432/iaeva_test_123',
    ];

    for (const url of allowed) {
      it(`acepta ${url}`, () => {
        expect(() => assertSafeDatabaseUrl(url)).not.toThrow();
      });
    }
  });

  describe('rechaza bases gestionadas (el caso peligroso)', () => {
    // Formas realistas de URL de producción. Ninguna debe pasar.
    const managed = [
      'postgresql://postgres:pw@db.abcdefgh.supabase.co:5432/postgres',
      'postgresql://user:pw@ep-cool-name.eu-central-1.aws.neon.tech/neondb',
      'postgresql://admin:pw@mydb.c9xyz.eu-west-1.rds.amazonaws.com:5432/prod',
      'postgresql://user:pw@dpg-abc.render.com/mydb',
      'postgresql://user:pw@containers.railway.app:6543/railway',
    ];

    for (const url of managed) {
      it(`rechaza ${new URL(url).hostname}`, () => {
        expect(() => assertSafeDatabaseUrl(url)).toThrow();
      });
    }
  });

  it('rechaza cualquier host remoto aunque no sea un proveedor conocido', () => {
    // Falla cerrado: lo que no se demuestra local, se rechaza.
    expect(() => assertSafeDatabaseUrl('postgresql://db.miempresa.com:5432/prod')).toThrow(
      /no es local/i,
    );
  });

  it('rechaza una IP privada remota', () => {
    expect(() => assertSafeDatabaseUrl('postgresql://10.0.0.5:5432/prod')).toThrow(/no es local/i);
  });

  it('rechaza protocolos que no sean postgres', () => {
    expect(() => assertSafeDatabaseUrl('mysql://localhost:3306/test')).toThrow(/Protocolo/i);
    expect(() => assertSafeDatabaseUrl('https://localhost/test')).toThrow(/Protocolo/i);
  });

  it('rechaza una URL malformada en lugar de continuar', () => {
    expect(() => assertSafeDatabaseUrl('no-es-una-url')).toThrow(/no es una URL válida/i);
    expect(() => assertSafeDatabaseUrl('')).toThrow();
  });

  it('el mensaje de rechazo no incluye la contraseña de la URL', () => {
    const secret = 'SUPERSECRETPASSWORD';
    try {
      assertSafeDatabaseUrl(`postgresql://postgres:${secret}@db.abc.supabase.co:5432/postgres`);
      throw new Error('debería haber lanzado');
    } catch (err) {
      expect((err as Error).message).not.toContain(secret);
    }
  });
});
