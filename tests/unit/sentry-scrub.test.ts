/**
 * D-06 — Ningún dato de paciente sale hacia Sentry.
 *
 * Sentry estaba configurado **sin `beforeSend`**: cualquier excepción viajaba entera a un
 * tercero. Es la fuga más silenciosa del sistema, porque nadie decide enviarla —se envía
 * sola cuando algo falla— y justo entonces el contexto es más rico: el cuerpo del webhook
 * con el mensaje del paciente, el teléfono de la consulta que reventó, el token de la
 * cabecera.
 *
 * Estas pruebas usan la forma real de un evento de Sentry, con los datos que de verdad
 * acabarían dentro: un webhook de WhatsApp fallido.
 */

import { describe, it, expect } from 'vitest';
import { scrubSentryEvent } from '@/lib/observability/sentry-scrub';

/** Evento como el que produciría una excepción en el webhook de WhatsApp. */
const eventoRealista = () => ({
  message: 'Error procesando mensaje de +18095551234',
  request: {
    url: 'https://iaeva.com/api/calendar/feed/a1b2c3d4e5f6?token=secreto',
    method: 'POST',
    headers: {
      'authorization': 'Bearer eyJhbGciOiJIUzI1NiJ9.token_real',
      'x-hub-signature-256': 'sha256=abc123',
      'content-type': 'application/json',
      'user-agent': 'facebookexternalua',
    },
    cookies: 'sb-access-token=eyJhbGci...',
    query_string: 'phone=%2B18095551234',
    data: {
      entry: [{
        changes: [{
          value: {
            messages: [{
              from: '18095551234',
              text: { body: 'Hola, me duele el pecho desde anoche' },
            }],
            contacts: [{ profile: { name: 'María González' } }],
          },
        }],
      }],
    },
  },
  user: {
    id: 'user_abc',
    email: 'maria@ejemplo.test',
    phone: '+18095551234',
    username: 'maria',
  },
  extra: {
    shopId: 'shop_1',
    metaAccessToken: 'EAAG_token_de_la_clinica',
    clientPhone: '+18095551234',
  },
  exception: {
    values: [{ value: 'No se pudo enviar a +18095551234: token inválido' }],
  },
  breadcrumbs: [
    { message: 'Enviando a +18095551234', data: { apiKey: 'sk-secreto' } },
  ],
});

/** Todo el evento saneado como texto, para buscar filtraciones. */
const comoTexto = (e: unknown) => JSON.stringify(e);

describe('el cuerpo de la petición no sale', () => {
  it('no filtra el contenido del mensaje del paciente', () => {
    // El caso más grave: un síntoma dicho en una conversación privada acabando en un
    // sistema de terceros.
    const limpio = scrubSentryEvent(eventoRealista());
    expect(comoTexto(limpio)).not.toContain('me duele el pecho');
  });

  it('no filtra el nombre del paciente', () => {
    const limpio = scrubSentryEvent(eventoRealista());
    expect(comoTexto(limpio)).not.toContain('María González');
  });

  it('no filtra el teléfono completo', () => {
    const limpio = scrubSentryEvent(eventoRealista());
    expect(comoTexto(limpio)).not.toContain('18095551234');
  });
});

describe('las credenciales no salen, ni parcialmente', () => {
  it('elimina la cabecera de autorización', () => {
    // Un token parcialmente visible sigue siendo un token para quien tiene el resto.
    const limpio = scrubSentryEvent(eventoRealista());
    expect(comoTexto(limpio)).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(limpio!.request!.headers!.authorization).toBe('[eliminado]');
  });

  it('elimina la firma del webhook', () => {
    const limpio = scrubSentryEvent(eventoRealista());
    expect(limpio!.request!.headers!['x-hub-signature-256']).toBe('[eliminado]');
  });

  it('elimina las cookies enteras', () => {
    // Llevan la sesión: con ellas se entra como esa persona.
    const limpio = scrubSentryEvent(eventoRealista());
    expect(limpio!.request!.cookies).toBe('[eliminado]');
    expect(comoTexto(limpio)).not.toContain('sb-access-token');
  });

  it('elimina el token del proveedor que viaja en extra', () => {
    const limpio = scrubSentryEvent(eventoRealista());
    expect(comoTexto(limpio)).not.toContain('EAAG_token_de_la_clinica');
  });

  it('elimina claves sensibles aunque estén anidadas', () => {
    const limpio = scrubSentryEvent(eventoRealista());
    expect(comoTexto(limpio)).not.toContain('sk-secreto');
  });

  it('conserva las cabeceras inofensivas', () => {
    // Redactar todo dejaría el informe inútil, y entonces alguien desactiva el saneado.
    const limpio = scrubSentryEvent(eventoRealista());
    expect(limpio!.request!.headers!['content-type']).toContain('json');
  });
});

describe('la URL no lleva secretos', () => {
  it('descarta la cadena de consulta', () => {
    // Un token de feed ICS o un código de confirmación viajan ahí.
    const limpio = scrubSentryEvent(eventoRealista());
    expect(limpio!.request!.url).not.toContain('?');
    expect(comoTexto(limpio)).not.toContain('token=secreto');
  });

  it('sanea la cadena de consulta separada', () => {
    const limpio = scrubSentryEvent(eventoRealista());
    expect(comoTexto(limpio!.request!.query_string)).not.toContain('18095551234');
  });
});

describe('el usuario se reduce al identificador', () => {
  it('conserva el id para poder correlacionar', () => {
    // Sin ningún identificador, dos incidencias distintas parecen la misma.
    const limpio = scrubSentryEvent(eventoRealista());
    expect(limpio!.user!.id).toBe('user_abc');
  });

  it('descarta correo, teléfono y nombre de usuario', () => {
    const limpio = scrubSentryEvent(eventoRealista());
    expect(limpio!.user!.email).toBeUndefined();
    expect(limpio!.user!.phone).toBeUndefined();
    expect(limpio!.user!.username).toBeUndefined();
    expect(comoTexto(limpio)).not.toContain('maria@ejemplo.test');
  });
});

describe('los textos también se sanean', () => {
  it('el mensaje del evento', () => {
    const limpio = scrubSentryEvent(eventoRealista());
    expect(limpio!.message).not.toContain('18095551234');
  });

  it('el texto de la excepción', () => {
    // Los mensajes de error interpolan datos con frecuencia.
    const limpio = scrubSentryEvent(eventoRealista());
    expect(limpio!.exception!.values![0].value).not.toContain('18095551234');
  });

  it('las migas de pan', () => {
    const limpio = scrubSentryEvent(eventoRealista());
    expect(limpio!.breadcrumbs![0].message).not.toContain('18095551234');
  });
});

describe('robustez', () => {
  it('un evento vacío no rompe', () => {
    expect(() => scrubSentryEvent({})).not.toThrow();
  });

  it('un evento sin petición no rompe', () => {
    const r = scrubSentryEvent({ message: 'algo falló' });
    expect(r).not.toBeNull();
  });

  it('no entra en bucle con referencias profundas', () => {
    // Un objeto muy anidado no debe agotar la pila justo cuando algo ya ha fallado.
    let anidado: Record<string, unknown> = { fin: '+18095551234' };
    for (let i = 0; i < 40; i++) anidado = { nivel: anidado };

    expect(() => scrubSentryEvent({ extra: anidado })).not.toThrow();
  });

  it('conserva el contexto útil para diagnosticar', () => {
    // El saneado no puede dejar el informe inservible: un informe inútil se desactiva.
    const limpio = scrubSentryEvent(eventoRealista());
    expect(limpio!.extra!.shopId).toBe('shop_1');
    expect(limpio!.request!.url).toContain('iaeva.com');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// D-06 — El teléfono no viaja en claro a Upstash
// ─────────────────────────────────────────────────────────────────────────────

describe('D-06 — claves de rate limit sin identificadores', () => {
  it('el mismo número produce la misma clave', async () => {
    // Si no fuera estable, el límite no contaría: cada intento crearía un contador nuevo
    // y el control dejaría de existir sin que nadie lo notara.
    const { hashIdentifier } = await import('@/lib/rate-limit');
    expect(hashIdentifier('18095551234')).toBe(hashIdentifier('18095551234'));
  });

  it('números distintos producen claves distintas', async () => {
    const { hashIdentifier } = await import('@/lib/rate-limit');
    expect(hashIdentifier('18095551234')).not.toBe(hashIdentifier('18095551235'));
  });

  it('la clave no contiene el número', async () => {
    // Una clave `send-otp:phone:18095551234` convierte la base de Upstash en un padrón de
    // quién usa el sistema, sin que nadie lo decidiera.
    const { hashIdentifier } = await import('@/lib/rate-limit');
    expect(hashIdentifier('18095551234')).not.toContain('18095551234');
    expect(hashIdentifier('18095551234')).not.toContain('5551234');
  });

  it('produce una clave de longitud acotada', async () => {
    const { hashIdentifier } = await import('@/lib/rate-limit');
    expect(hashIdentifier('18095551234')).toHaveLength(32);
  });
});
