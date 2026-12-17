/** Adónde va cada cuenta tras iniciar sesión (E2E-M10). */
export function homePathAfterLogin(input: { isOwner: boolean; membershipCount: number; roles?: string[] }): string {
  if (input.isOwner) return '/admin';
  if (input.membershipCount === 0) return '/onboarding';
  // El profesional no tiene la portada (sus cifras son de la clínica): entra en su Agenda
  // sin pasar por /dashboard, que lo redirigía en el navegador después de cargar.
  if (input.roles?.length && input.roles.every((r) => r === 'PROFESSIONAL')) return '/dashboard/calendar';
  return '/dashboard';
}
