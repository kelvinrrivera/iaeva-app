import { describe, it, expect } from 'vitest';
import { ShopType } from '@prisma/client';
import { SELECTABLE_SHOP_TYPES, SHOP_TYPE_LABELS, isSelectableShopType, shopTypeLabel } from '@/lib/constants/shop-types';
import {
  DURATION_OPTIONS, catalogPrice, getCatalogForShopType, getDefaultServices, getRolesForShopType,
  repriceForCurrency, servicesForShopTypeChange, OTHER_CATALOG,
} from '@/lib/constants/service-catalog';
import { getTerminology, getAvailableServiceTypes } from '@/lib/terminology';
import { buildDefaultTemplates, reactivationText } from '@/lib/whatsapp/template-seeder';
import { reactivationCadence } from '@/lib/clients/reactivation';
import { ShopTypeEnum } from '@/lib/validations/services';
import { getAllNicheOptions } from '@/components/onboarding/NicheSelector';
import { buildSystemPrompt } from '@/lib/whatsapp/agent/system-prompt';
import { formatServicePrice } from '@/lib/localization/money';

const NEW = ['MEDICAL_CENTER', 'OPHTHALMOLOGY_CLINIC', 'PHYSIOTHERAPY_CLINIC', 'PSYCHOLOGY_CLINIC'] as const;

describe('especialidades del alta', () => {
  it('el alta ofrece las siete y el servidor las acepta', () => {
    expect([...SELECTABLE_SHOP_TYPES].sort()).toEqual(['AESTHETIC_CENTER', 'DENTAL_CLINIC', 'THERAPY_CENTER', ...NEW].sort());
    expect(getAllNicheOptions().map((o) => o.value)).toEqual([...SELECTABLE_SHOP_TYPES]);
    expect(isSelectableShopType('PSYCHOLOGY_CLINIC')).toBe(true);
    expect(isSelectableShopType('BARBERIA')).toBe(false);
  });

  it('todos los tipos de la base de datos tienen etiqueta en español y son válidos al editar la clínica', () => {
    for (const t of Object.values(ShopType)) {
      expect(SHOP_TYPE_LABELS[t]).toBeTruthy();
      expect(shopTypeLabel(t)).not.toMatch(/_|CLINIC|CENTER/);
      expect(ShopTypeEnum.safeParse(t).success).toBe(true);
    }
    expect(shopTypeLabel(null)).toBe('Clínica');
  });

  for (const t of NEW) {
    it(`${t}: catálogo, vocabulario y equipo propios, sin nada dental`, () => {
      const catalog = getCatalogForShopType(t);
      expect(catalog).not.toBe(OTHER_CATALOG);
      expect(catalog.length).toBeGreaterThanOrEqual(8);
      expect(new Set(catalog.map((c) => c.name)).size).toBe(catalog.length);
      expect(JSON.stringify(catalog)).not.toMatch(/dental|muela|ortodoncia/i);
      // No se inventan cifras: el precio lo pone la clínica.
      for (const c of catalog) {
        expect(c.price).toBe(0);
        expect(DURATION_OPTIONS).toContain(c.duration);
        expect(getAvailableServiceTypes(t)).toContain(c.serviceType);
      }
      expect(getDefaultServices(t)).toHaveLength(4);
      expect(getTerminology(t).shopType).toBe(t);
      expect(getTerminology(t).client.client).toBe('Paciente');
      expect(getRolesForShopType(t).length).toBeGreaterThan(3);
      expect(reactivationCadence(t)).not.toEqual(reactivationCadence('OTHER'));
      expect(JSON.stringify(buildDefaultTemplates('Centro X', t))).not.toMatch(/dental|dentista/i);
    });
  }

  it('psicología: ni los servicios ni la reactivación delatan el motivo de consulta en WhatsApp', () => {
    const names = getCatalogForShopType('PSYCHOLOGY_CLINIC').map((c) => c.name).join(' ');
    expect(names).not.toMatch(/psic|terapia|ansiedad|depresi|trastorno|adicci|trauma/i);
    expect(reactivationText('Centro X', 'PSYCHOLOGY_CLINIC', 'Ana')).not.toMatch(/psic|terapia|sesi/i);
  });

  it('sin tipo conocido, las plantillas no son de dentista', () => {
    expect(JSON.stringify(buildDefaultTemplates('Centro X'))).not.toMatch(/dental|dentista/i);
  });
});

describe('precios sugeridos y moneda', () => {
  const dental = getDefaultServices('DENTAL_CLINIC');
  const inCurrency = (c: string) => dental.map((d) => ({ name: d.name, price: catalogPrice(d, c), duration: d.duration }));

  it('las cifras del catálogo son pesos dominicanos: solo se usan en esa moneda', () => {
    expect(inCurrency('DOP')[0].price).toBe(800);
    expect(inCurrency('EUR').every((s) => s.price === 0)).toBe(true);
    expect(inCurrency('MXN').every((s) => s.price === 0)).toBe(true);
  });

  it('al cambiar de moneda se quita lo sugerido y se respeta lo que escribió la clínica', () => {
    const mine = [...inCurrency('DOP').slice(0, 1), { name: dental[1].name, price: 45, duration: 30 }, { name: 'Mío', price: 800, duration: 30 }];
    expect(repriceForCurrency(mine, 'DENTAL_CLINIC', 'DOP', 'EUR').map((s) => s.price)).toEqual([0, 45, 800]);
    expect(repriceForCurrency(inCurrency('EUR'), 'DENTAL_CLINIC', 'EUR', 'DOP')[0].price).toBe(800);
    const euros = [{ name: dental[0].name, price: 800, duration: 30 }];
    expect(repriceForCurrency(euros, 'DENTAL_CLINIC', 'EUR', 'EUR')).toEqual(euros);
    expect(repriceForCurrency(euros, 'DENTAL_CLINIC', 'EUR', 'MXN')).toEqual(euros);
  });

  it('al cambiar de especialidad no se quedan los servicios de la anterior', () => {
    const next = servicesForShopTypeChange(inCurrency('EUR'), 'DENTAL_CLINIC', 'PSYCHOLOGY_CLINIC', 'EUR');
    expect(next.map((s) => s.name)).toEqual(getDefaultServices('PSYCHOLOGY_CLINIC').map((s) => s.name));
  });

  it('pero sí los que añadió la clínica, y no se toca nada si repite el mismo tipo', () => {
    const own = { name: 'Servicio de mi web', price: 60, duration: 40 };
    const next = servicesForShopTypeChange([...inCurrency('EUR'), own], 'DENTAL_CLINIC', 'MEDICAL_CENTER', 'EUR');
    expect(next).toContainEqual(own);
    expect(next.some((s) => s.name === 'Limpieza Dental')).toBe(false);
    const same = inCurrency('EUR').slice(0, 1);
    expect(servicesForShopTypeChange(same, 'DENTAL_CLINIC', 'DENTAL_CLINIC', 'EUR')).toBe(same);
  });

  it('un servicio a cero es «sin precio», nunca «0 €»', () => {
    expect(formatServicePrice(0, 'EUR')).toBe('Sin precio');
    expect(formatServicePrice(0, 'EUR', 'a confirmar')).toBe('a confirmar');
    expect(formatServicePrice(4500, 'EUR')).toMatch(/45/);
  });
});

describe('el asistente y los servicios sin precio', () => {
  const ctx = {
    shopName: 'Centro X', shopCountry: 'ES', shopTimezone: 'Europe/Madrid', shopAddress: '', currency: 'EUR',
    personality: '', jerga: '', history: [], upcomingAppointments: [], preferences: null, notes: null, clientName: null,
    clientPreferredAddress: null, clientPreferredLocale: null, isReturning: false, lastService: null, lastVisitDate: null,
    visitCount: 0, nowLabel: 'hoy', todayDate: '2026-12-25', todayHours: null, recentlySentReminder: false,
    services: [
      { id: 's1', name: 'Primera Consulta', priceMinor: 0, duration: 60 },
      { id: 's2', name: 'Revisión General', priceMinor: 4500, duration: 30 },
    ],
    hours: [], professionals: [], faqs: [],
  };

  it('no le pone delante un «0 €» que diría al paciente', () => {
    const prompt = buildSystemPrompt(ctx as never, { serviceConfirmedByClient: true, serviceName: 'Primera Consulta', servicePriceMinor: 0 } as never);
    expect(prompt).not.toMatch(/(^|[^\d.,])0([.,]00)?\s?€|€\s?0([.,]00)?\b/m);
    expect(prompt).toMatch(/Primera Consulta · precio NO publicado/);
    expect(prompt).toMatch(/Revisión General · .*45/);
  });
});
