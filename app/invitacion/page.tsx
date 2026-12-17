import { redirect } from 'next/navigation';
import { invitationPath } from '@/lib/team/invitation-shared';

/** Enlaces antiguos con ?code=: llevan a la página de la invitación. */
export default async function InvitacionLegacyPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code } = await searchParams;
  redirect(code ? invitationPath(code) : '/login');
}
