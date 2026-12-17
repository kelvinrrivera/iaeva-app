/** Adónde va cada cuenta tras iniciar sesión (E2E-M10). */
export function homePathAfterLogin(input: { isOwner: boolean; membershipCount: number }): string {
  if (input.isOwner) return '/admin';
  if (input.membershipCount === 0) return '/onboarding';
  return '/dashboard';
}
