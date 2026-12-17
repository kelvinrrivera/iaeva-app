/**
 * Usuario de la sesión a partir de claims verificados (E2E-M12).
 *
 * `getUser` hace una llamada de red a Supabase Auth en cada petición; bajo carga daba 401
 * intermitentes. `getClaims` verifica el JWT en local cuando el proyecto firma con claves
 * asimétricas (y recurre a la red si no). La membresía se sigue comprobando en la base de
 * datos en cada petición, así que una revocación surte efecto al momento.
 */

export interface SessionUser {
  id: string;
  email: string;
  phone: string;
  name: string | null;
}

type Claims = { sub?: unknown; email?: unknown; phone?: unknown; user_metadata?: { name?: unknown } | null } | null | undefined;

export function sessionUserFromClaims(claims: Claims): SessionUser | null {
  if (!claims || typeof claims.sub !== 'string' || !claims.sub) return null;
  const name = claims.user_metadata?.name;
  return {
    id: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : '',
    phone: typeof claims.phone === 'string' ? claims.phone : '',
    name: typeof name === 'string' ? name : null,
  };
}

/** Lee y verifica la sesión con `getClaims`. `null` si no hay sesión válida. */
export async function verifiedSessionUser(supabase: { auth: { getClaims: () => Promise<{ data: { claims?: unknown } | null; error: unknown }> } }): Promise<SessionUser | null> {
  try {
    let { data, error } = await supabase.auth.getClaims();
    // Sin verificación local (o al descargar las claves), getClaims consulta a Supabase Auth.
    // Un fallo de red transitorio (504) no debe expulsar a alguien con sesión válida.
    if (error && (error as { name?: string }).name === 'AuthRetryableFetchError') {
      ({ data, error } = await supabase.auth.getClaims());
    }
    if (error || !data) return null;
    return sessionUserFromClaims(data.claims as Claims);
  } catch {
    // Igual que `getUser` con error: sin sesión verificable no hay acceso (401, no 500).
    return null;
  }
}
