import Image from 'next/image';
import type { Metadata } from 'next';
import { db } from '@/lib/database';
import { getCurrentUser } from '@/lib/auth-utils';
import { checkInvitation } from '@/lib/team/invitation-service';
import { roleLabel } from '@/lib/team/invitation-shared';
import InvitationAccept from '@/components/team/InvitationAccept';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Invitación al equipo · IAEVA', robots: { index: false, follow: false } };

/** Página que abre el miembro invitado: crea su acceso o entra con su cuenta. */
export default async function InvitacionPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const [check, user] = await Promise.all([checkInvitation(db as never, decodeURIComponent(code)), getCurrentUser()]);

  return (
    <main className="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white rounded-2xl border border-gray-100 p-8">
        <Image src="/logo-icon.svg" alt="IAEVA" width={36} height={36} />
        {check.ok ? (
          <>
            <h1 className="mt-4 text-xl font-bold text-charcoal">Únete al equipo de {check.invitation.shop.name}</h1>
            <p className="mt-1 text-sm text-gray-500">
              Te invitaron como {roleLabel(check.invitation.role).toLowerCase()}. Crea tu acceso para ver tu agenda y
              tus pacientes en IAEVA.
            </p>
            <InvitationAccept
              code={check.invitation.code}
              invitedName={check.invitation.name ?? ''}
              lockedEmail={check.invitation.email}
              sessionEmail={user?.email ?? null}
            />
          </>
        ) : (
          <>
            <h1 className="mt-4 text-xl font-bold text-charcoal">Esta invitación no está disponible</h1>
            <p className="mt-2 text-sm text-gray-600">{check.error}</p>
            <a href="/login" className="mt-6 inline-block text-sm font-semibold text-primary hover:underline">
              Ir a iniciar sesión
            </a>
          </>
        )}
      </div>
    </main>
  );
}
