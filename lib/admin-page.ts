import { cache } from 'react';
import { notFound, redirect } from 'next/navigation';
import { createRouteHandlerClient } from '@/lib/supabase/server';
import { isOwnerEmail } from '@/lib/admin-auth';

/**
 * Exige al propietario en una página de /admin. El layout no basta: Next puede servir solo
 * la página en una navegación parcial, sin volver a ejecutar el layout. Quien no es
 * propietario recibe 404, igual que en /api/admin.
 */
export const requireOwnerPage = cache(async (): Promise<string> => {
  const supabase = await createRouteHandlerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !user.email) redirect('/login');
  if (!isOwnerEmail(user.email)) notFound();
  return user.email;
});
