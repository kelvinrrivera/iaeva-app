/**
 * Verifica que el esquema desplegado tiene las garantías que el código asume.
 *
 * ## Por qué existe
 *
 * `prisma migrate deploy` dice que aplicó las migraciones, no que las garantías estén
 * puestas. Una restricción `CHECK` que no se creó —porque la migración se editó a mano,
 * porque alguien la aplicó a medias, porque se restauró una copia antigua— deja el código
 * confiando en una barrera que no existe. Y las barreras que comprueba esto son justo las
 * que impiden publicar conocimiento sin fuente, cerrar incidentes sin evidencia o afirmar
 * que un mensaje se leyó cuando no consta.
 *
 * No imprime credenciales: solo el host.
 *
 * Uso:
 *   DIRECT_URL="postgresql://..." npx tsx scripts/verify-schema.ts
 */

import { Pool } from 'pg';
import { lookup } from 'node:dns/promises';

const TABLAS = [
  'KnowledgeProposal',   // T40
  'ChannelIncident',     // T43
  'OutcomeEvent',        // T42
  'InboxMessage',        // T45
  'ConversationNote',    // T45
  'InboxReadCursor',     // T45
];

/** Restricciones cuya ausencia convierte una garantía en una intención. */
const CHECKS = [
  'KnowledgeProposal_approved_has_source',
  'ChannelIncident_resolved_has_evidence',
  'OutcomeEvent_correction_has_reason',
  'OutcomeEvent_amount_not_negative',
  'InboxMessage_receipts_have_evidence',
  'InboxMessage_staff_has_actor',
  'Client_preferredAddress_valid',
];

/** Índices únicos que impiden duplicados y carreras. */
const INDICES = [
  'ChannelIncident_one_open_per_cause',
  'InboxMessage_provider_unique',
  'InboxMessage_client_unique',
  'OutcomeEvent_shopId_kind_sourceType_sourceId_key',
  'KnowledgeProposal_shopId_topic_locale_key',
];

async function resolveHost(hostname: string): Promise<string> {
  // Supabase resuelve a IPv6; `pg` no siempre lo maneja bien desde Node.
  const r = await lookup(hostname, { all: true });
  const v6 = r.find((a) => a.family === 6);
  return (v6 ?? r[0]).address;
}

async function main(): Promise<void> {
  const raw = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!raw) {
    console.error('Falta DIRECT_URL o DATABASE_URL.');
    process.exit(1);
  }

  const url = new URL(raw);
  const ip = await resolveHost(url.hostname);
  console.log(`Host ${url.hostname}\n`);

  const pool = new Pool({
    host: ip,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.slice(1).split('?')[0] || 'postgres',
    // La conexión va a la IP resuelta a mano (Supabase es IPv6 y `pg` no siempre lo
    // maneja desde Node), pero el certificado se emite para el **nombre**. `servername`
    // hace que TLS se negocie contra el nombre correcto, así que el cifrado y el SNI son
    // los de siempre.
    //
    // `rejectUnauthorized: false` es el precio de conectar por IP: sin él, Node rechaza
    // el certificado por no coincidir con el destino. Es el mismo patrón que usa
    // `apply-migrations-direct.ts`. Aceptable aquí —script de diagnóstico, de solo
    // lectura, ejecutado a mano contra una base propia— y **no** un patrón a copiar en
    // código de aplicación, donde hay que conectar por nombre y validar.
    ssl: { rejectUnauthorized: false, servername: url.hostname },
    max: 1,
    connectionTimeoutMillis: 30_000,
  });

  let fallos = 0;

  try {
    // ── Tablas ──────────────────────────────────────────────────────────────
    const t = await pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [TABLAS],
    );
    const hay = new Set(t.rows.map((r: { table_name: string }) => r.table_name));

    console.log('Tablas');
    for (const nombre of TABLAS) {
      const ok = hay.has(nombre);
      if (!ok) fallos++;
      console.log(`  ${ok ? '✓' : '✗'} ${nombre}`);
    }

    // ── Restricciones ───────────────────────────────────────────────────────
    const c = await pool.query(
      `SELECT conname FROM pg_constraint WHERE conname = ANY($1::text[])`,
      [CHECKS],
    );
    const checks = new Set(c.rows.map((r: { conname: string }) => r.conname));

    console.log('\nRestricciones CHECK');
    for (const nombre of CHECKS) {
      const ok = checks.has(nombre);
      if (!ok) fallos++;
      console.log(`  ${ok ? '✓' : '✗'} ${nombre}`);
    }

    // ── Índices ─────────────────────────────────────────────────────────────
    const i = await pool.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public' AND indexname = ANY($1::text[])`,
      [INDICES],
    );
    const indices = new Set(i.rows.map((r: { indexname: string }) => r.indexname));

    console.log('\nÍndices únicos');
    for (const nombre of INDICES) {
      const ok = indices.has(nombre);
      if (!ok) fallos++;
      console.log(`  ${ok ? '✓' : '✗'} ${nombre}`);
    }

    // ── Autorización de Realtime (T46) ──────────────────────────────────────
    //
    // No se puede crear por migración: `realtime.messages` es de otro rol. Su ausencia
    // no es un fallo del esquema, pero sí deja el tiempo real apagado.
    const p = await pool.query(
      `SELECT policyname FROM pg_policies
       WHERE schemaname = 'realtime' AND tablename = 'messages'`,
    );
    const politicas = p.rows.map((r: { policyname: string }) => r.policyname);
    const tieneInbox = politicas.includes('inbox_channel_read');

    console.log('\nAutorización de Realtime');
    if (tieneInbox) {
      console.log('  ✓ inbox_channel_read');
    } else {
      console.log('  ⚠ falta inbox_channel_read');
      console.log('    El tiempo real de la bandeja está apagado (falla cerrado).');
      console.log('    Aplícala desde el panel: docs/production/REALTIME-AUTHORIZATION.md');
      if (politicas.length > 0) {
        console.log(`    Otras políticas presentes: ${politicas.join(', ')}`);
      }
    }

    console.log(
      fallos === 0
        ? '\n✓ El esquema tiene todas las garantías que el código asume.'
        : `\n✗ Faltan ${fallos} elementos. El código asume garantías que la base no impone.`,
    );

    process.exitCode = fallos === 0 ? 0 : 1;
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error('Fallo:', e instanceof Error ? e.message : 'error desconocido');
  process.exit(1);
});
