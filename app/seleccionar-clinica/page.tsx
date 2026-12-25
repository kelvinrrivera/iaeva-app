import { redirect } from 'next/navigation';
import Image from 'next/image';
import { prisma } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth-utils';
import { listActiveMemberships } from '@/lib/tenancy/context';
import ShopPicker from '@/components/tenancy/ShopPicker';

export const dynamic = 'force-dynamic';

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'Superadministrador',
  ORG_ADMIN: 'Administrador',
  TEAM_LEADER: 'Responsable de equipo',
  PROFESSIONAL: 'Profesional',
  RECEPTIONIST: 'Recepción',
};

/** Elegir clínica (E2E-H5): para quien trabaja en más de una. */
export default async function SeleccionarClinicaPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  const memberships = await listActiveMemberships(prisma as never, user.id);
  if (memberships.length === 0) redirect('/onboarding');

  return (
    <main className="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white rounded-2xl border border-gray-100 p-8">
        <Image src="/logo-icon.svg" alt="IAEVA" width={36} height={36} />
        <h1 className="mt-4 text-xl font-bold text-charcoal">¿En qué clínica vas a trabajar?</h1>
        <p className="mt-1 text-sm text-gray-500">Puedes cambiar de clínica cuando quieras desde el menú lateral.</p>
        <ShopPicker
          options={memberships.map((m) => ({ shopId: m.shopId, name: m.shopName || 'Clínica sin nombre', role: ROLE_LABEL[m.role] ?? m.role }))}
        />
      </div>
    </main>
  );
}
