/**
 * T44 — Continuidad administrativa de extremo a extremo.
 *
 * Comprueba contra un servidor real que las superficies nuevas de continuidad —resultados,
 * salud de canal, propuestas de conocimiento, seguimientos— **no se pueden tocar sin
 * sesión**, y que las que cambian datos exigen además el método correcto.
 *
 * El recorrido funcional (solicitud → abandono → seguimiento → aceptación → resultado) se
 * prueba contra base de datos real en `tests/integration/continuity-journey.test.ts`: ahí
 * se puede sembrar estado y afirmar sobre él, que es lo que hace falta para demostrar que
 * los módulos encajan.
 *
 * Ejecutar con el servidor arriba:
 *   pnpm exec playwright test tests/continuity.spec.ts --project=chromium
 */

import { test, expect } from '@playwright/test';

/** Rutas que exponen datos administrativos de pacientes o de la clínica. */
const RUTAS_PROTEGIDAS = [
  '/api/analytics/outcomes',
  '/api/whatsapp/health',
  '/api/knowledge/proposals',
  '/api/followups',
  '/api/inbox/conversations',
];

test.describe('T44 — ninguna superficie nueva responde sin sesión', () => {
  for (const ruta of RUTAS_PROTEGIDAS) {
    test(`GET ${ruta} exige sesión`, async ({ request }) => {
      const r = await request.get(ruta);
      expect([401, 403]).toContain(r.status());
    });
  }
});

test.describe('T44 — las escrituras también', () => {
  test('publicar una propuesta de conocimiento exige sesión', async ({ request }) => {
    // Publicar cambia lo que el asistente responde a todos los pacientes de una clínica.
    const r = await request.post('/api/knowledge/proposals', {
      data: { action: 'publish', proposalId: 'prop_inventada' },
    });
    expect([401, 403]).toContain(r.status());
  });

  test('forzar un chequeo de canal exige sesión', async ({ request }) => {
    // Consume cuota de la Graph API de la clínica.
    const r = await request.post('/api/whatsapp/health', { data: { force: true } });
    expect([401, 403]).toContain(r.status());
  });

  test('inscribir un seguimiento exige sesión', async ({ request }) => {
    const r = await request.post('/api/followups', {
      data: { action: 'enroll', caseId: 'case_inventado', journey: 'post_visit' },
    });
    expect([401, 403]).toContain(r.status());
  });
});

test.describe('T44 — los crons no se disparan desde fuera', () => {
  test('el cron de salud de WhatsApp exige su secreto', async ({ request }) => {
    // Sin esto, cualquiera podría forzar consultas a Meta por todas las clínicas.
    const r = await request.get('/api/cron/whatsapp-health');
    expect(r.status()).toBe(401);
  });

  test('un secreto incorrecto tampoco pasa', async ({ request }) => {
    const r = await request.get('/api/cron/whatsapp-health', {
      headers: { authorization: 'Bearer incorrecto' },
    });
    expect(r.status()).toBe(401);
  });
});

test.describe('T44 — no se ofrecen conectores de WhatsApp adicionales', () => {
  test('la configuración no menciona proveedores no oficiales', async ({ page }) => {
    // El plan lo exige: «confirmar que ninguna pantalla/configuración/documentación
    // comercial ofrece conectores WhatsApp adicionales».
    await page.goto('/');
    const contenido = (await page.content()).toLowerCase();

    for (const prohibido of ['waha', 'evolution api', 'baileys', 'whatsapp-web.js']) {
      expect(contenido).not.toContain(prohibido);
    }
  });
});
