/** URL pública de la app para los enlaces de invitación. */
export function appBaseUrl(request?: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (request) return new URL(request.url).origin;
  return 'https://app.iaeva.com';
}
