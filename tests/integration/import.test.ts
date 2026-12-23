/** Importación de pacientes y citas desde otro programa, contra una base real. */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import type { PrismaClient } from '@prisma/client';
import {
  createEphemeralDatabase, createTestPrismaClient, neutraliseProviderCredentials, type EphemeralDatabase,
} from './setup';
import { importAppointments, importPatients } from '@/lib/import/engine';

let eph: EphemeralDatabase;
let prisma: PrismaClient;
let disconnect: () => Promise<void>;
let shop: { id: string; country: string; timezone: string };
let otherShop: string;
let ana: string;
const NOW = new Date('2027-01-04T12:00:00Z');

beforeAll(async () => {
  neutraliseProviderCredentials();
  eph = createEphemeralDatabase();
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: eph.url, DIRECT_URL: eph.url }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  ({ prisma, disconnect } = createTestPrismaClient(eph.url));
  const s = await prisma.shop.create({ data: { name: 'A', country: 'ES', timezone: 'Europe/Madrid' } });
  shop = { id: s.id, country: 'ES', timezone: 'Europe/Madrid' };
  otherShop = (await prisma.shop.create({ data: { name: 'B', country: 'ES' } })).id;
  ana = (await prisma.professional.create({ data: { name: 'Dra. Ana Gómez', shopId: s.id } })).id;
  await prisma.professional.create({ data: { name: 'Luis Paz', shopId: s.id } });
  await prisma.professional.create({ data: { name: 'Ajena', shopId: otherShop } });
  await prisma.service.create({ data: { name: 'Limpieza dental', duration: 30, priceMinor: 1000, serviceType: 'CLEANING', shopId: s.id } });
});
afterAll(async () => { await disconnect?.(); eph?.drop(); });
beforeEach(async () => {
  await prisma.outcomeEvent.deleteMany();
  await prisma.appointment.deleteMany();
  await prisma.client.deleteMany();
});

describe('importPatients', () => {
  const rows = [
    { line: 2, name: 'Ana Ruiz', phone: '612 345 678', email: 'ana@x.es' },
    { line: 3, name: 'Ana otra vez', phone: '+34612345678' },
    { line: 4, name: 'Sin teléfono' },
    { line: 5, phone: '699111222' },
  ];
  it('crea las válidas y explica las demás', async () => {
    const r = await importPatients(prisma, shop, rows, false);
    expect(r.map((x) => x.status)).toEqual(['ok', 'exists', 'error', 'error']);
    const all = await prisma.client.findMany();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ phoneNumber: '34612345678', name: 'Ana Ruiz', shopId: shop.id });
  });
  it('la vista previa no escribe', async () => {
    expect((await importPatients(prisma, shop, rows, true))[0].status).toBe('ok');
    expect(await prisma.client.count()).toBe(0);
  });
  it('no pisa a quien ya está, y no da permiso de marketing', async () => {
    await prisma.client.create({ data: { shopId: shop.id, phoneNumber: '34612345678', name: 'Anita' } });
    const r = await importPatients(prisma, shop, rows.slice(0, 1), false);
    expect(r[0].status).toBe('exists');
    expect((await prisma.client.findFirst())!.name).toBe('Anita');
    expect(await prisma.consentEvent.count()).toBe(0);
  });
  it('el mismo paciente en otra clínica no cuenta como existente', async () => {
    await prisma.client.create({ data: { shopId: otherShop, phoneNumber: '34612345678', name: 'X' } });
    expect((await importPatients(prisma, shop, rows.slice(0, 1), false))[0].status).toBe('ok');
  });
});

describe('importAppointments', () => {
  const row = (over = {}) => ({
    line: 2, name: 'Ana Ruiz', phone: '612345678', date: '05/02/2027', time: '22:00',
    service: 'LIMPIEZA DENTAL', professional: 'ana gomez', ...over,
  });
  const run = (rows: object[], dryRun = false, extra = {}) =>
    importAppointments(prisma, shop, rows as never, { dryRun, now: NOW, ...extra });

  it('crea la cita aunque caiga fuera del horario, sin contarla como conseguida por IAEVA', async () => {
    expect((await run([row()]))[0]).toMatchObject({ status: 'ok', startsAt: '2027-02-05T21:00:00.000Z' });
    expect(await prisma.appointment.findFirst()).toMatchObject({ professionalId: ana, source: 'import', status: 'SCHEDULED' });
    expect(await prisma.outcomeEvent.count()).toBe(0);
  });
  it('subir dos veces el fichero no duplica', async () => {
    await run([row()]);
    expect((await run([row()]))[0].status).toBe('exists');
    expect(await prisma.appointment.count()).toBe(1);
  });
  it('la vista previa avisa de choques, también dentro del fichero, y no escribe', async () => {
    const r = await run([row(), row({ line: 3, phone: '699111222', time: '22:15' })], true);
    expect(r.map((x) => x.status)).toEqual(['ok', 'error']);
    expect(r[1].message).toContain('fila 2');
    expect(await prisma.appointment.count()).toBe(0);
  });
  it('rechaza lo pasado, lo desconocido y a profesionales de otra clínica', async () => {
    const r = await run([
      row({ date: '05/02/2026' }), row({ service: 'Implante' }), row({ professional: 'Ajena' }), row({ time: '' }),
    ]);
    expect(r.every((x) => x.status === 'error')).toBe(true);
    expect(await prisma.appointment.count()).toBe(0);
  });
  it('lo que no reconoce va al servicio y profesional elegidos, si son de la clínica', async () => {
    const service = (await prisma.service.findFirstOrThrow()).id;
    expect((await run([row({ service: 'Implante', professional: '' })], true, { defaultServiceId: service, defaultProfessionalId: ana }))[0].status).toBe('ok');
    const ajena = (await prisma.professional.findFirstOrThrow({ where: { shopId: otherShop } })).id;
    expect((await run([row({ professional: '' })], true, { defaultProfessionalId: ajena }))[0].status).toBe('error');
  });
  it('conserva el nombre que ya tenía la ficha', async () => {
    await prisma.client.create({ data: { shopId: shop.id, phoneNumber: '34612345678', name: 'Anita' } });
    await run([row()]);
    expect((await prisma.client.findFirst())!.name).toBe('Anita');
  });
});
