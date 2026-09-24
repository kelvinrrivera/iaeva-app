/**
 * DEF-007 — Cifrado de secretos de proveedor en reposo.
 *
 * Los tokens de cada clínica se guardaban en claro: quien obtuviera un volcado de la base
 * podía enviar WhatsApp en nombre de cualquier clínica y leer sus calendarios, sin tocar
 * la aplicación.
 *
 * Estas pruebas no comprueban «que cifra» —eso lo hace cualquier cosa—, sino las tres
 * propiedades por las que se eligió este diseño:
 *
 *  1. **detecta manipulación** (por eso GCM y no CBC);
 *  2. **un secreto no vale en otra fila** (por eso los datos asociados);
 *  3. **se puede rotar la clave sin dejar ilegible lo ya guardado** (por eso va versionada).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  encryptSecret,
  decryptSecret,
  decryptIfNeeded,
  isEncrypted,
  isEncryptionConfigured,
  secretsMatch,
  generateKey,
  SecretBoxError,
} from '@/lib/security/secret-box';

const CLAVE_A = Buffer.alloc(32, 1).toString('base64');
const CLAVE_B = Buffer.alloc(32, 2).toString('base64');

const ctx = { shopId: 'shop_1', field: 'metaAccessToken' };
const SECRETO = 'EAAG...token-de-proveedor-falso';

const entornoOriginal = { ...process.env };

beforeEach(() => {
  process.env.SECRET_ENCRYPTION_KEYS = JSON.stringify({ k1: CLAVE_A });
  process.env.SECRET_ENCRYPTION_ACTIVE_KEY = 'k1';
});

afterEach(() => {
  process.env = { ...entornoOriginal };
  vi.restoreAllMocks();
});

describe('ida y vuelta', () => {
  it('descifra lo que cifró', () => {
    const cifrado = encryptSecret(SECRETO, ctx);
    expect(decryptSecret(cifrado, ctx)).toBe(SECRETO);
  });

  it('el texto cifrado no contiene el secreto', () => {
    const cifrado = encryptSecret(SECRETO, ctx);
    expect(cifrado).not.toContain(SECRETO);
    expect(cifrado).not.toContain('token-de-proveedor');
  });

  it('dos cifrados del mismo secreto son distintos', () => {
    // Nonce aleatorio por operación. Si coincidieran, dos clínicas con el mismo token
    // serían identificables comparando la columna, y repetir nonce rompe GCM.
    const a = encryptSecret(SECRETO, ctx);
    const b = encryptSecret(SECRETO, ctx);
    expect(a).not.toBe(b);
    expect(decryptSecret(a, ctx)).toBe(decryptSecret(b, ctx));
  });

  it('soporta unicode y cadenas largas', () => {
    const raro = '🔐 token con acentos áéíóú y ' + 'x'.repeat(5000);
    expect(decryptSecret(encryptSecret(raro, ctx), ctx)).toBe(raro);
  });

  it('el formato es reconocible', () => {
    const cifrado = encryptSecret(SECRETO, ctx);
    expect(cifrado.startsWith('encv1.')).toBe(true);
    expect(isEncrypted(cifrado)).toBe(true);
    expect(isEncrypted(SECRETO)).toBe(false);
  });
});

describe('detecta manipulación — la razón de usar GCM', () => {
  it('un byte alterado en el texto cifrado hace fallar el descifrado', () => {
    // Con AES-CBC esto devolvería basura sin avisar.
    const cifrado = encryptSecret(SECRETO, ctx);
    const partes = cifrado.split('.');
    const datos = Buffer.from(partes[4], 'base64url');
    datos[0] ^= 0xff;
    partes[4] = datos.toString('base64url');

    expect(() => decryptSecret(partes.join('.'), ctx)).toThrow(SecretBoxError);
  });

  it('una etiqueta alterada hace fallar el descifrado', () => {
    const cifrado = encryptSecret(SECRETO, ctx);
    const partes = cifrado.split('.');
    const tag = Buffer.from(partes[3], 'base64url');
    tag[0] ^= 0xff;
    partes[3] = tag.toString('base64url');

    expect(() => decryptSecret(partes.join('.'), ctx)).toThrow(SecretBoxError);
  });

  it('un nonce alterado hace fallar el descifrado', () => {
    const cifrado = encryptSecret(SECRETO, ctx);
    const partes = cifrado.split('.');
    const nonce = Buffer.from(partes[2], 'base64url');
    nonce[0] ^= 0xff;
    partes[2] = nonce.toString('base64url');

    expect(() => decryptSecret(partes.join('.'), ctx)).toThrow(SecretBoxError);
  });

  it('un formato incompleto se rechaza', () => {
    expect(() => decryptSecret('encv1.k1.solo-tres-partes', ctx)).toThrow(SecretBoxError);
    expect(() => decryptSecret('no-es-cifrado', ctx)).toThrow(SecretBoxError);
  });

  it('el mensaje de error no distingue la causa', () => {
    // Decir «clave incorrecta» vs «contenido alterado» ayudaría a quien prueba
    // combinaciones.
    const cifrado = encryptSecret(SECRETO, ctx);
    const partes = cifrado.split('.');
    const datos = Buffer.from(partes[4], 'base64url');
    datos[0] ^= 0xff;
    partes[4] = datos.toString('base64url');

    try {
      decryptSecret(partes.join('.'), ctx);
      expect.unreachable('debería haber lanzado');
    } catch (e) {
      expect((e as Error).message).toBe('El secreto no se pudo descifrar o fue manipulado.');
    }
  });
});

describe('un secreto no vale en otra fila — datos asociados', () => {
  it('un token copiado a otra clínica no descifra', () => {
    // Éste es el ataque que el cifrado por sí solo NO impide: quien puede escribir en la
    // base copia el token de una clínica a la fila de otra.
    const cifrado = encryptSecret(SECRETO, { shopId: 'shop_1', field: 'metaAccessToken' });

    expect(() =>
      decryptSecret(cifrado, { shopId: 'shop_2', field: 'metaAccessToken' }),
    ).toThrow(SecretBoxError);
  });

  it('un token copiado a otro campo no descifra', () => {
    const cifrado = encryptSecret(SECRETO, { shopId: 'shop_1', field: 'metaAccessToken' });

    expect(() =>
      decryptSecret(cifrado, { shopId: 'shop_1', field: 'twilioAuthToken' }),
    ).toThrow(SecretBoxError);
  });

  it('el mismo contexto sí descifra', () => {
    const cifrado = encryptSecret(SECRETO, { shopId: 'shop_1', field: 'metaAccessToken' });
    expect(decryptSecret(cifrado, { shopId: 'shop_1', field: 'metaAccessToken' }))
      .toBe(SECRETO);
  });
});

describe('rotación de claves', () => {
  it('lo cifrado con la clave vieja se sigue leyendo', () => {
    const viejo = encryptSecret(SECRETO, ctx);

    // Se rota: k2 pasa a ser la activa, k1 sigue disponible para leer.
    process.env.SECRET_ENCRYPTION_KEYS = JSON.stringify({ k1: CLAVE_A, k2: CLAVE_B });
    process.env.SECRET_ENCRYPTION_ACTIVE_KEY = 'k2';

    expect(decryptSecret(viejo, ctx)).toBe(SECRETO);

    // Y lo nuevo usa ya la clave nueva.
    const nuevo = encryptSecret(SECRETO, ctx);
    expect(nuevo.split('.')[1]).toBe('k2');
    expect(decryptSecret(nuevo, ctx)).toBe(SECRETO);
  });

  it('retirar una clave todavía en uso da un error diagnosticable', () => {
    const viejo = encryptSecret(SECRETO, ctx);

    process.env.SECRET_ENCRYPTION_KEYS = JSON.stringify({ k2: CLAVE_B });
    process.env.SECRET_ENCRYPTION_ACTIVE_KEY = 'k2';

    // El identificador de clave no es sensible: decirlo permite arreglarlo.
    expect(() => decryptSecret(viejo, ctx)).toThrow(/"k1"/);
  });

  it('la clave activa debe existir entre las configuradas', () => {
    process.env.SECRET_ENCRYPTION_ACTIVE_KEY = 'inexistente';
    expect(() => encryptSecret(SECRETO, ctx)).toThrow(SecretBoxError);
  });
});

describe('configuración', () => {
  it('sin claves configuradas, cifrar falla en vez de guardar en claro', () => {
    delete process.env.SECRET_ENCRYPTION_KEYS;
    // Falla cerrado: el peor resultado sería seguir escribiendo texto plano en silencio.
    expect(() => encryptSecret(SECRETO, ctx)).toThrow(SecretBoxError);
    expect(isEncryptionConfigured()).toBe(false);
  });

  it('una clave de longitud incorrecta se rechaza', () => {
    // Rellenarla o derivarla daría un cifrado más débil del que el nombre promete.
    process.env.SECRET_ENCRYPTION_KEYS = JSON.stringify({
      k1: Buffer.alloc(16, 1).toString('base64'),
    });
    expect(() => encryptSecret(SECRETO, ctx)).toThrow(/32/);
  });

  it('un JSON inválido se rechaza', () => {
    process.env.SECRET_ENCRYPTION_KEYS = '{roto';
    expect(() => encryptSecret(SECRETO, ctx)).toThrow(SecretBoxError);
  });

  it('no se cifra una cadena vacía', () => {
    expect(() => encryptSecret('', ctx)).toThrow(SecretBoxError);
  });

  it('generateKey produce claves de 32 bytes', () => {
    expect(Buffer.from(generateKey(), 'base64')).toHaveLength(32);
    expect(generateKey()).not.toBe(generateKey());
  });
});

describe('convivencia con valores heredados en claro', () => {
  it('devuelve el valor tal cual si aún no está cifrado', () => {
    // Durante el backfill, leer una fila sin cifrar no debe romper el servicio.
    expect(decryptIfNeeded('token-en-claro', ctx)).toBe('token-en-claro');
  });

  it('avisa de cada valor heredado que encuentra', () => {
    // Para que «todavía quedan secretos en claro» sea observable, no una suposición.
    const aviso = vi.fn();
    decryptIfNeeded('token-en-claro', ctx, aviso);
    expect(aviso).toHaveBeenCalledWith(ctx);
  });

  it('no avisa cuando el valor ya está cifrado', () => {
    const aviso = vi.fn();
    decryptIfNeeded(encryptSecret(SECRETO, ctx), ctx, aviso);
    expect(aviso).not.toHaveBeenCalled();
  });

  it('null y vacío devuelven null', () => {
    expect(decryptIfNeeded(null, ctx)).toBeNull();
    expect(decryptIfNeeded(undefined, ctx)).toBeNull();
    expect(decryptIfNeeded('', ctx)).toBeNull();
  });

  it('un valor cifrado manipulado sí lanza, no se degrada a claro', () => {
    // El riesgo del puente: que un fallo de integridad se convierta en «sin credenciales».
    const cifrado = encryptSecret(SECRETO, ctx);
    const partes = cifrado.split('.');
    const datos = Buffer.from(partes[4], 'base64url');
    datos[0] ^= 0xff;
    partes[4] = datos.toString('base64url');

    expect(() => decryptIfNeeded(partes.join('.'), ctx)).toThrow(SecretBoxError);
  });
});

describe('comparación en tiempo constante', () => {
  it('reconoce secretos iguales', () => {
    expect(secretsMatch('abc123', 'abc123')).toBe(true);
  });

  it('distingue secretos diferentes', () => {
    expect(secretsMatch('abc123', 'abc124')).toBe(false);
  });

  it('longitudes distintas no coinciden', () => {
    expect(secretsMatch('abc', 'abcdef')).toBe(false);
  });
});
