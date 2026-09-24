/**
 * Cifrado de secretos en reposo (DEF-007).
 *
 * El defecto: los tokens de proveedor de cada clínica —`metaAccessToken`,
 * `twilioAuthToken`, `googleCalendarRefreshToken`, `icsToken`— se guardaban **en claro**.
 * Quien obtuviera una copia de la base —un volcado, una réplica mal configurada, una
 * credencial de sólo lectura filtrada— podía enviar WhatsApp en nombre de cualquier
 * clínica y leer sus calendarios. No hace falta acceso a la aplicación: basta la tabla.
 *
 * ## Qué se eligió y por qué
 *
 * **AES-256-GCM**, no AES-CBC ni AES-CTR. GCM es cifrado *autenticado*: además de ocultar
 * el contenido produce una etiqueta que detecta cualquier manipulación. Con CBC, alguien
 * con acceso de escritura a la base puede alterar el texto cifrado y alguien descifrará
 * basura sin enterarse; con GCM, el descifrado falla. En una tabla que otro proceso puede
 * tocar, esa diferencia importa.
 *
 * **Nonce aleatorio de 96 bits por operación.** Repetir un nonce con la misma clave rompe
 * GCM por completo —permite recuperar la clave de autenticación—, así que nunca se deriva
 * de datos de la fila ni de un contador.
 *
 * **Envelope encryption con clave versionada.** El formato lleva el identificador de la
 * clave con la que se cifró, de modo que rotar no exige reescribir toda la tabla de golpe:
 * lo viejo se sigue leyendo con la clave vieja y lo que se guarda usa la nueva. Sin
 * versión, una rotación convierte todos los secretos en ilegibles a la vez.
 *
 * **Datos asociados (AAD) con el tenant y el campo.** Se autentica `shopId:campo` junto al
 * texto cifrado. Así un token copiado de la fila de una clínica a otra no descifra: el AAD
 * no coincide. Sin esto, el cifrado protege frente a quien lee la base pero no frente a
 * quien puede escribir en ella y mover valores entre filas.
 *
 * ## Lo que esto NO es
 *
 * No es un KMS. La clave maestra vive en una variable de entorno, así que quien acceda al
 * entorno del proceso puede descifrar. Eso **sigue siendo mucho mejor** que texto plano
 * —separa el compromiso de la base del compromiso del servidor, que son dos superficies
 * distintas—, pero conviene decirlo: la mejora es real y acotada. Migrar a KMS gestionado
 * (AWS KMS, GCP KMS, Vault) sustituye `resolveKey()` y nada más; el formato ya lo admite.
 */

import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

/** Prefijo del formato. Permite reconocer un valor cifrado de uno heredado en claro. */
const PREFIX = 'encv1';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;   // AES-256
const NONCE_BYTES = 12; // 96 bits, el tamaño recomendado para GCM
const TAG_BYTES = 16;

export class SecretBoxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretBoxError';
  }
}

/**
 * Claves disponibles, leídas del entorno.
 *
 * `SECRET_ENCRYPTION_KEYS` es un JSON `{"<id>": "<base64 de 32 bytes>"}` y
 * `SECRET_ENCRYPTION_ACTIVE_KEY` dice con cuál se cifra lo nuevo. Varias claves a la vez
 * es lo que hace posible rotar sin parar el servicio.
 */
function loadKeys(): { keys: Map<string, Buffer>; activeId: string } {
  const raw = process.env.SECRET_ENCRYPTION_KEYS;
  const activeId = process.env.SECRET_ENCRYPTION_ACTIVE_KEY;

  if (!raw || !activeId) {
    throw new SecretBoxError(
      'Cifrado de secretos no configurado: faltan SECRET_ENCRYPTION_KEYS o ' +
      'SECRET_ENCRYPTION_ACTIVE_KEY. No se guardan secretos en claro.',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SecretBoxError('SECRET_ENCRYPTION_KEYS no es un JSON válido.');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SecretBoxError('SECRET_ENCRYPTION_KEYS debe ser un objeto {id: claveBase64}.');
  }

  const keys = new Map<string, Buffer>();
  for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      throw new SecretBoxError(`La clave "${id}" no es una cadena base64.`);
    }
    const buf = Buffer.from(value, 'base64');
    // Una clave corta no se rellena ni se deriva: se rechaza. Aceptarla daría un cifrado
    // más débil del que el nombre del algoritmo promete.
    if (buf.length !== KEY_BYTES) {
      throw new SecretBoxError(
        `La clave "${id}" mide ${buf.length} bytes; se requieren ${KEY_BYTES}.`,
      );
    }
    keys.set(id, buf);
  }

  if (!keys.has(activeId)) {
    throw new SecretBoxError(
      `SECRET_ENCRYPTION_ACTIVE_KEY apunta a "${activeId}", que no está en SECRET_ENCRYPTION_KEYS.`,
    );
  }

  return { keys, activeId };
}

/** ¿Está configurado el cifrado? Para que el arranque pueda comprobarlo sin lanzar. */
export function isEncryptionConfigured(): boolean {
  try {
    loadKeys();
    return true;
  } catch {
    return false;
  }
}

/**
 * Contexto del secreto: se autentica junto al texto cifrado.
 *
 * Es lo que impide mover un token cifrado de una clínica a otra.
 */
export interface SecretContext {
  shopId: string;
  /** Nombre del campo, p. ej. `metaAccessToken`. */
  field: string;
}

function buildAad(ctx: SecretContext): Buffer {
  return Buffer.from(`${ctx.shopId}:${ctx.field}`, 'utf8');
}

/**
 * Cifra un secreto.
 *
 * Formato: `encv1.<keyId>.<nonce b64url>.<tag b64url>.<cifrado b64url>`. En texto para que
 * quepa en las columnas `String` existentes sin migrar tipos, y legible de un vistazo para
 * distinguir lo cifrado de lo heredado.
 */
export function encryptSecret(plaintext: string, ctx: SecretContext): string {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new SecretBoxError('No se cifra un secreto vacío.');
  }

  const { keys, activeId } = loadKeys();
  const key = keys.get(activeId)!;

  // Nonce aleatorio por operación: reutilizarlo rompería GCM por completo.
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(buildAad(ctx));

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [
    PREFIX,
    activeId,
    nonce.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

/** ¿Este valor está cifrado con este módulo? */
export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(`${PREFIX}.`);
}

/**
 * Descifra un secreto.
 *
 * Lanza si el valor fue manipulado, si viene de otro tenant o campo, o si la clave que lo
 * cifró ya no está disponible. **No devuelve null en esos casos**: un fallo de integridad
 * debe interrumpir la operación, no convertirse en un "sin credenciales" que el resto del
 * código interpretaría como una clínica sin configurar.
 */
export function decryptSecret(value: string, ctx: SecretContext): string {
  if (!isEncrypted(value)) {
    throw new SecretBoxError('El valor no tiene el formato de un secreto cifrado.');
  }

  const parts = value.split('.');
  if (parts.length !== 5) {
    throw new SecretBoxError('Formato de secreto cifrado inválido.');
  }

  const [, keyId, nonceB64, tagB64, dataB64] = parts;
  const { keys } = loadKeys();
  const key = keys.get(keyId);

  if (!key) {
    // Una clave retirada antes de tiempo deja secretos ilegibles. Se dice cuál falta —el
    // identificador no es sensible— para que la operación sea diagnosticable.
    throw new SecretBoxError(
      `El secreto se cifró con la clave "${keyId}", que ya no está configurada.`,
    );
  }

  const nonce = Buffer.from(nonceB64, 'base64url');
  const tag = Buffer.from(tagB64, 'base64url');
  const data = Buffer.from(dataB64, 'base64url');

  if (nonce.length !== NONCE_BYTES || tag.length !== TAG_BYTES) {
    throw new SecretBoxError('Secreto cifrado con longitudes inválidas.');
  }

  const decipher = createDecipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(buildAad(ctx));
  decipher.setAuthTag(tag);

  try {
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    // `final()` falla si la etiqueta no cuadra: contenido alterado, AAD distinto —otro
    // tenant o campo— o clave equivocada. No se distingue cuál en el mensaje: decirlo
    // ayudaría a quien esté probando combinaciones.
    throw new SecretBoxError('El secreto no se pudo descifrar o fue manipulado.');
  }
}

/**
 * Descifra si hace falta, devolviendo el valor tal cual si aún está en claro.
 *
 * Es el puente durante la migración: mientras queden filas sin cifrar, leerlas no debe
 * romper el servicio. Cuando el backfill termine, este camino deja de usarse — y lo
 * registra, para que «todavía hay secretos en claro» sea un hecho observable y no una
 * suposición.
 */
export function decryptIfNeeded(
  value: string | null | undefined,
  ctx: SecretContext,
  onLegacy?: (ctx: SecretContext) => void,
): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (!isEncrypted(value)) {
    onLegacy?.(ctx);
    return value;
  }
  return decryptSecret(value, ctx);
}

/**
 * Compara dos secretos en tiempo constante.
 *
 * Para tokens que se validan contra un valor recibido —`icsToken`—, donde una comparación
 * con `===` filtra por el tiempo de respuesta cuántos caracteres coinciden.
 */
export function secretsMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  // `timingSafeEqual` exige la misma longitud; comparar longitudes antes ya filtra ese
  // dato, pero la longitud de un token no es el secreto.
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Genera una clave nueva, para configurar el entorno o rotar. */
export function generateKey(): string {
  return randomBytes(KEY_BYTES).toString('base64');
}
