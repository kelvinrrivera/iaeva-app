'use client';

/**
 * Rol con el que se está usando el panel, para no ofrecer botones que el servidor va a
 * rechazar. No es seguridad: los permisos los aplican las API (lib/auth-middleware.ts).
 */
import { createContext, useContext, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { receptionMaySee } from '@/lib/auth/reception-access';

const RoleContext = createContext<string>('PROFESSIONAL');

export const useRole = () => useContext(RoleContext);
/** Quien gestiona la clínica: dueño y responsables. */
export const useIsManager = () => ['SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER'].includes(useRole());

export function RoleProvider({ role, children }: { role: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const blocked = role === 'RECEPTIONIST' && !receptionMaySee(pathname);
  useEffect(() => {
    if (blocked) router.replace('/dashboard/calendar');
  }, [blocked, router]);
  return <RoleContext.Provider value={role}>{blocked ? null : children}</RoleContext.Provider>;
}
