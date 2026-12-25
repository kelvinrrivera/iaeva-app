/**
 * Lo que puede hacer recepción (rol RECEPTIONIST).
 *
 * Lista cerrada: lo que no está aquí responde 403 (`requireAuth`). Recepción necesita la
 * agenda de toda la clínica, la sala de espera, las conversaciones y los datos de contacto
 * del paciente. No ve notas de la ficha, historial de chat, gasto, deuda, bonos ajenos a un
 * cobro, finanzas, analíticas, equipo ni ajustes.
 */

const RULES: ReadonlyArray<readonly [methods: string, path: RegExp]> = [
  ['GET POST', /^\/api\/appointments$/],
  ['PATCH', /^\/api\/appointments\/[^/]+$/], // Cancela, pero no borra: borrar quita la cita del historial.
  ['GET POST', /^\/api\/clients$/],
  ['GET PATCH', /^\/api\/clients\/(?!reactivate$)[^/]+$/],
  ['GET POST', /^\/api\/clients\/[^/]+\/consent$/],
  ['GET', /^\/api\/waiting-room$/],
  ['GET', /^\/api\/(services|shop)$/],
  ['GET', /^\/api\/(chatbot\/slots-optimized|availability\/slots)$/],
  ['GET', /^\/api\/memberships\/assignments$/], // Cobrar una cita con el bono del paciente.
  ['GET POST', /^\/api\/inbox\/conversations(\/.*)?$/],
  ['GET POST', /^\/api\/whatsapp\/conversations\/[^/]+\/control$/],
  ['GET POST', /^\/api\/waitlist$/],
  ['POST', /^\/api\/slot-offers\/[^/]+\/accept$/],
  // Su propia sesión: perfil, cambiar de clínica, salir de «Ver como», aceptar una invitación.
  ['GET POST', /^\/api\/auth\/[^/]+$/],
  ['POST', /^\/api\/team\/invitations\/accept$/],
];

export function receptionMayCall(request: { method?: string; url?: string } | null | undefined): boolean {
  if (!request?.url) return false;
  let path: string;
  try {
    path = new URL(request.url, 'http://local').pathname.replace(/\/+$/, '');
  } catch {
    return false;
  }
  const method = (request.method ?? 'GET').toUpperCase();
  return RULES.some(([methods, re]) => methods.split(' ').includes(method) && re.test(path));
}

const DESK_SCREENS = ['calendar', 'sala-de-espera', 'inbox', 'clients', 'profile'];
const SCREENS: Record<string, string[]> = {
  RECEPTIONIST: DESK_SCREENS,
  PROFESSIONAL: [...DESK_SCREENS, 'availability'], // Su propio horario.
};

/** Pantallas del panel para recepción y para un profesional. El resto los devuelve a la agenda. */
export function maySeeScreen(role: string, pathname: string): boolean {
  const screens = SCREENS[role];
  if (!screens) return true;
  if (pathname.startsWith('/dashboard/clients/importar')) return false;
  return screens.some(
    (p) => pathname === `/dashboard/${p}` || pathname.startsWith(`/dashboard/${p}/`),
  );
}

type Row = Record<string, unknown>;

/** Ficha del paciente con lo justo para identificarlo y contactarlo. */
export function receptionClient(c: Row | null | undefined): Row | null {
  if (!c) return null;
  const { id, name, phoneNumber, email, isActive, visitCount, createdAt, preferredContact, preferredLocale, preferredAddress } = c;
  return { id, name, phoneNumber, email, isActive, visitCount, createdAt, preferredContact, preferredLocale, preferredAddress };
}

/** Cita sin la ficha completa del paciente ni los datos del profesional. */
export function receptionAppointment<T extends object>(a: T): T {
  const row = a as Row;
  const pro = row.professional as Row | null | undefined;
  return {
    ...row,
    ...('client' in row ? { client: receptionClient(row.client as Row) } : {}),
    ...(pro ? { professional: { id: pro.id, name: pro.name } } : {}),
  } as T;
}
