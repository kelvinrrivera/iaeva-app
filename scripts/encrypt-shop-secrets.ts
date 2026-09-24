/**
 * Cifra los secretos de proveedor que siguen en claro (DEF-007).
 *
 * Idempotente: los valores ya cifrados se reconocen por su prefijo y se saltan, así que
 * ejecutarlo dos veces no produce una doble capa.
 *
 * Por defecto **no escribe**: informa de qué haría. Escribir exige `--apply`, porque un
 * cifrado mal configurado que se aplique sobre la tabla deja los tokens ilegibles y no hay
 * vuelta atrás sin la clave.
 *
 *   npx tsx scripts/encrypt-shop-secrets.ts            # informe
 *   npx tsx scripts/encrypt-shop-secrets.ts --apply    # aplica
 *   npx tsx scripts/encrypt-shop-secrets.ts --genkey   # genera una clave nueva
 *
 * Nunca imprime un secreto, ni cifrado ni en claro: solo cuenta.
 */

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { loadEnvConfig } from '@next/env';
import pg from 'pg';
import {
  encryptSecret,
  decryptSecret,
  isEncrypted,
  isEncryptionConfigured,
  generateKey,
} from '../lib/security/secret-box';
import { ENCRYPTED_SHOP_FIELDS } from '../lib/security/shop-secrets';

loadEnvConfig(process.cwd());

const APPLY = process.argv.includes('--apply');

async function main(): Promise<void> {
  if (process.argv.includes('--genkey')) {
    // La clave se imprime una vez, para copiarla al gestor de secretos. No se guarda.
    console.log('\nClave nueva (guárdala en el gestor de secretos, no en el repositorio):\n');
    console.log(`  ${generateKey()}\n`);
    console.log('Configúrala así:');
    console.log('  SECRET_ENCRYPTION_KEYS=\'{"k1":"<la clave de arriba>"}\'');
    console.log('  SECRET_ENCRYPTION_ACTIVE_KEY=k1\n');
    return;
  }

  if (!isEncryptionConfigured()) {
    console.error(
      '\n✗ Cifrado no configurado. Faltan SECRET_ENCRYPTION_KEYS o ' +
      'SECRET_ENCRYPTION_ACTIVE_KEY.\n  Genera una clave con --genkey.\n',
    );
    process.exit(1);
  }

  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) {
    console.error('✗ Sin DATABASE_URL.');
    process.exit(1);
  }

  const pool = new pg.Pool({ connectionString: url });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    const shops = await prisma.shop.findMany({
      select: {
        id: true,
        metaAccessToken: true,
        twilioAuthToken: true,
        googleCalendarRefreshToken: true,
      },
    });

    let enClaro = 0;
    let yaCifrados = 0;
    let cifradosAhora = 0;
    const fallos: string[] = [];

    for (const shop of shops) {
      const updates: Record<string, string> = {};

      for (const field of ENCRYPTED_SHOP_FIELDS) {
        const value = (shop as Record<string, unknown>)[field];
        if (typeof value !== 'string' || value === '') continue;

        if (isEncrypted(value)) {
          yaCifrados += 1;
          continue;
        }

        enClaro += 1;
        if (!APPLY) continue;

        const cifrado = encryptSecret(value, { shopId: shop.id, field });

        // Se verifica la ida y vuelta ANTES de escribir. Guardar algo que no se puede
        // descifrar deja a la clínica sin poder enviar y sin forma de recuperarlo.
        if (decryptSecret(cifrado, { shopId: shop.id, field }) !== value) {
          fallos.push(`${shop.id}:${field}`);
          continue;
        }

        updates[field] = cifrado;
      }

      if (APPLY && Object.keys(updates).length > 0) {
        await prisma.shop.update({ where: { id: shop.id }, data: updates as never });
        cifradosAhora += Object.keys(updates).length;
      }
    }

    console.log(`\nClínicas revisadas:      ${shops.length}`);
    console.log(`Secretos ya cifrados:    ${yaCifrados}`);
    console.log(`Secretos en claro:       ${enClaro}`);

    if (APPLY) {
      console.log(`Cifrados en esta pasada: ${cifradosAhora}`);
      if (fallos.length > 0) {
        console.error(`\n✗ ${fallos.length} fallaron la verificación y NO se escribieron:`);
        for (const f of fallos) console.error(`   ${f}`);
        process.exit(1);
      }
      console.log('\n✓ Backfill completado.\n');
    } else if (enClaro > 0) {
      console.log('\nSimulación: no se escribió nada. Añade --apply para aplicar.\n');
    } else {
      console.log('\n✓ No queda ningún secreto en claro.\n');
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((error) => {
  // El mensaje puede contener rutas, nunca secretos: el módulo de cifrado no los incluye.
  console.error('✗', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
