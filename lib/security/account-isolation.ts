/**
 * Aislamiento de cuentas de proveedor por identificador (T02, punto 2).
 *
 * Por qué existe este módulo
 * --------------------------
 * `scripts/check-isolation.sh` compara **nombres**: remoto Git, dominio, perfil de Stripe
 * CLI. Es útil, pero insuficiente. El caso real que lo demostró en este repositorio:
 *
 *   - `.env` tenía la clave de test de la cuenta IAEVA (`acct_1UHmfx…`).
 *   - `.env.local` la sombreaba con la clave de **otra** cuenta (`acct_1TaTL3…`,
 *     "Viridian Beam"), que además tenía `charges_enabled: true`.
 *   - Ningún nombre contenía «domicita» ni «barbershop», así que la puerta por nombre
 *     daba verde mientras la aplicación apuntaba a la cuenta equivocada.
 *
 * El control que sí lo detecta compara el **identificador de cuenta** devuelto por el
 * proveedor contra una allowlist explícita. El plan lo pide así: «Comparar identificadores
 * explícitos por entorno […] Un ID desconocido bloquea mutaciones».
 *
 * Principios de diseño
 * --------------------
 *  - **Falla cerrado.** Si no se puede resolver la cuenta, o la allowlist está vacía, el
 *    veredicto es «bloqueado». Una allowlist vacía no significa «todo vale».
 *  - **Sin secretos en la salida.** Los veredictos llevan IDs de cuenta y nombres de
 *    variable; nunca credenciales ni valores de entorno.
 *  - **Puro.** No hace red. Quien llama resuelve el ID de cuenta y se lo pasa. Así la
 *    política es testeable sin tocar ningún proveedor.
 */

export type ProviderName = 'stripe' | 'supabase' | 'meta' | 'twilio' | 'google';

export type IsolationReasonCode =
  | 'ALLOWED'
  | 'ACCOUNT_NOT_ALLOWLISTED'
  | 'ACCOUNT_UNRESOLVED'
  | 'ALLOWLIST_EMPTY';

export interface IsolationVerdict {
  allowed: boolean;
  reasonCode: IsolationReasonCode;
  provider: ProviderName;
  /** ID observado, o null si no se pudo resolver. Nunca una credencial. */
  observedAccountId: string | null;
  message: string;
}

export interface AssertAllowedAccountInput {
  provider: ProviderName;
  /** ID resuelto consultando al proveedor (read-only), o null si falló. */
  accountId: string | null;
  /** IDs autorizados para este entorno. Vacío = error de configuración. */
  allowlist: readonly string[];
  /** Nombre legible, solo para el mensaje. Opcional. */
  accountName?: string;
}

/**
 * Decide si una cuenta de proveedor puede usarse en este entorno.
 *
 * No lanza: devuelve un veredicto para que quien llama decida si aborta, avisa o
 * bloquea solo las mutaciones.
 */
export function assertAllowedAccount(input: AssertAllowedAccountInput): IsolationVerdict {
  const { provider, accountId, allowlist, accountName } = input;

  if (allowlist.length === 0) {
    return {
      allowed: false,
      reasonCode: 'ALLOWLIST_EMPTY',
      provider,
      observedAccountId: accountId,
      message:
        `Allowlist de ${provider} vacía. Es un error de configuración, no una autorización: ` +
        'defina los IDs de cuenta permitidos para este entorno antes de continuar.',
    };
  }

  if (!accountId) {
    return {
      allowed: false,
      reasonCode: 'ACCOUNT_UNRESOLVED',
      provider,
      observedAccountId: null,
      message:
        `No se pudo determinar la cuenta de ${provider}. Se bloquea por defecto: ` +
        'una cuenta no verificada no se trata como autorizada.',
    };
  }

  if (!allowlist.includes(accountId)) {
    const label = accountName ? ` ("${accountName}")` : '';
    return {
      allowed: false,
      reasonCode: 'ACCOUNT_NOT_ALLOWLISTED',
      provider,
      observedAccountId: accountId,
      message:
        `La cuenta de ${provider} ${accountId}${label} no está en la allowlist de este ` +
        'entorno. Compruebe qué credencial está cargada antes de reintentar.',
    };
  }

  return {
    allowed: true,
    reasonCode: 'ALLOWED',
    provider,
    observedAccountId: accountId,
    message: `Cuenta de ${provider} ${accountId} autorizada para este entorno.`,
  };
}

/** Modo de una clave Stripe, deducido de su prefijo. */
export type StripeKeyMode = 'test' | 'live' | 'unknown';

/**
 * Clasifica una clave Stripe por prefijo. No valida la clave ni hace red.
 *
 * `unknown` es deliberado: ante un prefijo no reconocido no se adivina, y quien llama
 * debe tratarlo como no autorizado.
 */
export function classifyStripeKeyMode(key: string | undefined | null): StripeKeyMode {
  if (!key) return 'unknown';
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return 'test';
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live';
  return 'unknown';
}

/** Una variable definida en más de un sitio con valores distintos. */
export interface ShadowedVar {
  name: string;
  /** Fichero cuyo valor prevalece según la precedencia recibida. */
  winner: string;
  /** Ficheros cuyo valor queda anulado. */
  shadowed: string[];
  /** true si el duplicado está dentro de un mismo fichero (gana la última línea). */
  sameFileDuplicate: boolean;
  /**
   * Ficheros que definen la variable más de una vez con valores distintos.
   *
   * Se reporta aparte de `winner`: el fichero que contiene el duplicado no tiene por qué
   * ser el que prevalece, y confundirlos produce un diagnóstico que señala al fichero
   * equivocado.
   */
  duplicatedIn: string[];
}

/**
 * Mapa de ficheros de entorno. Un valor puede ser una cadena, o un array cuando la misma
 * clave aparece varias veces en el fichero (en dotenv gana la última).
 *
 * Los ficheros deben pasarse en orden de **precedencia creciente**: el último gana. Para
 * Next.js: `.env` → `.env.local`.
 */
export type EnvFileMap = Record<string, Record<string, string | string[]>>;

/**
 * Detecta variables definidas en varios sitios con valores distintos.
 *
 * Motivación concreta: `.env` definía las claves Stripe de IAEVA y `.env.local` las
 * pisaba con las de otra cuenta, de modo que la aplicación usaba una cuenta distinta de
 * la que el operador creía haber configurado. Además, `.env` repetía las claves dentro
 * del propio fichero (live y luego test), donde solo el orden de las líneas decide.
 *
 * Nunca devuelve valores: solo nombres de variable y de fichero.
 */
export function detectShadowedVars(files: EnvFileMap): ShadowedVar[] {
  const order = Object.keys(files);
  const byName = new Map<string, Array<{ file: string; values: string[] }>>();

  for (const file of order) {
    for (const [name, raw] of Object.entries(files[file])) {
      const values = Array.isArray(raw) ? raw : [raw];
      const entry = byName.get(name) ?? [];
      entry.push({ file, values });
      byName.set(name, entry);
    }
  }

  const result: ShadowedVar[] = [];

  for (const [name, entries] of byName) {
    const duplicatedIn = entries
      .filter((e) => e.values.length > 1 && new Set(e.values).size > 1)
      .map((e) => e.file);
    const sameFileDuplicate = duplicatedIn.length > 0;

    // Valor efectivo de cada fichero: la última aparición dentro de él.
    const effective = entries.map((e) => ({
      file: e.file,
      value: e.values[e.values.length - 1],
    }));
    const distinct = new Set(effective.map((e) => e.value));

    const conflictsAcrossFiles = effective.length > 1 && distinct.size > 1;
    if (!conflictsAcrossFiles && !sameFileDuplicate) continue;

    const winner = effective[effective.length - 1].file;
    const shadowed = effective.slice(0, -1).map((e) => e.file);

    result.push({ name, winner, shadowed, sameFileDuplicate, duplicatedIn });
  }

  return result;
}
