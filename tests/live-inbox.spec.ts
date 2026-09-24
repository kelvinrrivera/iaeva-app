/**
 * T49 — Prueba de extremo a extremo de la bandeja de recepción.
 *
 * ## Qué comprueba esto y qué no
 *
 * Estos tests corren contra un servidor real con `pnpm exec playwright test
 * tests/live-inbox.spec.ts`. Lo que verifican es el **contrato de seguridad de las rutas**:
 * que sin sesión no se entra, que un id conocido no basta, que las notas tienen su propio
 * camino, que la bandeja vive donde debe.
 *
 * Lo que **no** verifican es el recorrido con dos sesiones autenticadas de clínicas
 * distintas. Eso exige sembrar dos cuentas con OTP real y credenciales de Meta en sandbox,
 * que no están disponibles en este entorno. El recorrido de dominio equivalente —solicitud,
 * abandono, aceptación, nota que no sale, resolución— **sí está probado**, contra una base
 * de datos real, en `tests/integration/continuity-journey.test.ts` y
 * `tests/integration/inbox-commands.test.ts`.
 *
 * Se documenta así a propósito. Decir que el recorrido completo está verificado cuando solo
 * lo está su capa de dominio sería exactamente el tipo de afirmación que el plan prohíbe:
 * «guardar hashes, latencias y fallos, sin inventar resultados».
 *
 * ## Requisitos para ejecutarlo
 *
 *  - servidor en `http://localhost:3000` (`pnpm dev`);
 *  - base de datos accesible.
 *
 * No hace falta cuenta de Meta: ninguno de estos casos envía nada a nadie.
 */

import { test, expect } from '@playwright/test';

const CONV_INVENTADA = 'conv_que_no_existe_0000';

test.describe('T49 — la bandeja exige sesión', () => {
  test('la lista de conversaciones no responde sin sesión', async ({ request }) => {
    const r = await request.get('/api/inbox/conversations');
    expect([401, 403]).toContain(r.status());
  });

  test('los mensajes no responden sin sesión', async ({ request }) => {
    const r = await request.get(`/api/inbox/conversations/${CONV_INVENTADA}/messages`);
    expect([401, 403]).toContain(r.status());
  });

  test('las notas no responden sin sesión', async ({ request }) => {
    const r = await request.get(`/api/inbox/conversations/${CONV_INVENTADA}/notes`);
    expect([401, 403]).toContain(r.status());
  });

  test('no se puede responder a un paciente sin sesión', async ({ request }) => {
    const r = await request.post(`/api/inbox/conversations/${CONV_INVENTADA}/reply`, {
      data: { body: 'Hola', clientMessageId: 'x' },
    });
    expect([401, 403]).toContain(r.status());
  });

  test('no se puede aceptar una conversación sin sesión', async ({ request }) => {
    const r = await request.post(`/api/inbox/conversations/${CONV_INVENTADA}/assignment`, {
      data: { action: 'accept' },
    });
    expect([401, 403]).toContain(r.status());
  });

  test('el contexto administrativo tampoco', async ({ request }) => {
    // Es el que lleva la próxima cita y las gestiones abiertas: datos de un paciente.
    const r = await request.get(`/api/inbox/conversations/${CONV_INVENTADA}/context`);
    expect([401, 403]).toContain(r.status());
  });
});

test.describe('T49 — la respuesta no filtra si algo existe', () => {
  test('un id inventado no se distingue de uno ajeno', async ({ request }) => {
    // Sin sesión ambos cortan igual. Con sesión, `canAccessConversation` devuelve
    // `NOT_FOUND` con el mismo texto en los dos casos, lo que impide usar la ruta como
    // detector de conversaciones de otras clínicas. Eso está probado en
    // `tests/integration/inbox-contract.test.ts`.
    const a = await request.get(`/api/inbox/conversations/${CONV_INVENTADA}/messages`);
    const b = await request.get('/api/inbox/conversations/conv_otra_clinica_1111/messages');

    expect(a.status()).toBe(b.status());
  });
});

test.describe('T49 — la página de bandeja existe y está protegida', () => {
  test('sin sesión no se ve la bandeja', async ({ page }) => {
    await page.goto('/dashboard/inbox');

    // O redirige a identificarse, o no muestra conversaciones. Lo que no puede es
    // mostrar datos de pacientes.
    const url = page.url();
    const contenido = await page.content();

    const redirigido = !url.includes('/dashboard/inbox');
    const sinDatos = !contenido.includes('Paciente') || contenido.includes('iniciar sesión');

    expect(redirigido || sinDatos).toBe(true);
  });
});

test.describe('T49 — el webhook sigue exigiendo firma', () => {
  test('un mensaje sin firma no entra en la bandeja', async ({ request }) => {
    // Si el webhook aceptara payloads sin firmar, cualquiera podría inyectar mensajes en
    // la bandeja de cualquier clínica haciéndolos pasar por pacientes.
    const r = await request.post('/api/whatsapp/webhook', {
      data: {
        object: 'whatsapp_business_account',
        entry: [{
          changes: [{
            field: 'messages',
            value: {
              metadata: { display_phone_number: '18095550000' },
              messages: [{ from: '18095551234', type: 'text', text: { body: 'Inyectado' } }],
            },
          }],
        }],
      },
    });

    expect(r.status()).toBe(401);
  });
});
