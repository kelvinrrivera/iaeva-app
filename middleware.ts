import { createServerClient } from '@supabase/ssr';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { verifiedSessionUser } from '@/lib/auth/session-user';

export async function middleware(req: NextRequest) {
    const { pathname } = req.nextUrl;

    // Skip middleware entirely for webhooks, cron, and stripe webhook
    if (
        pathname.startsWith('/api/whatsapp/webhook') ||
        pathname.startsWith('/api/twilio/webhook') ||
        pathname.startsWith('/api/stripe/webhook') ||
        pathname.startsWith('/api/cron/') ||
        // API pública: se autentica con clave, no con sesión.
        pathname.startsWith('/api/v1/') ||
        // Reservas online: públicas, sin sesión.
        pathname.startsWith('/api/public/') ||
        // Conector MCP de reservas para asistentes de IA: público, mismas reglas que la página.
        pathname.startsWith('/api/mcp/')
    ) {
        return NextResponse.next();
    }

    let res = NextResponse.next({
        request: {
            headers: req.headers,
        },
    });

    // 🔐 SUPABASE AUTH — refresh session for dashboard, API, onboarding, and pages that read it themselves
    if (isProtectedPage(pathname) || readsSession(pathname) || pathname.startsWith('/api/')) {
        const supabase = createServerClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
            {
                cookies: {
                    getAll() {
                        return req.cookies.getAll().map(({ name, value }) => ({ name, value }));
                    },
                    setAll(cookiesToSet) {
                        cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
                        res = NextResponse.next({
                            request: {
                                headers: req.headers,
                            },
                        });
                        cookiesToSet.forEach(({ name, value, options }) =>
                            res.cookies.set(name, value, options)
                        );
                    },
                },
            }
        );

        // E2E-M12: `getClaims` verifica el JWT en local (y refresca la sesión si caducó);
        // `getUser` hacía una llamada de red a Supabase Auth en cada petición.
        // Mismo criterio que las rutas (lib/auth/session-user): un fallo de red reintentable
        // se reintenta una vez antes de mandar al login a alguien con sesión válida.
        const hasSession = Boolean(await verifiedSessionUser(supabase as never));

        // Redirect to login if no session for protected pages
        if (!hasSession && isProtectedPage(pathname)) {
            return NextResponse.redirect(new URL('/login', req.url));
        }
    }

    // Las cabeceras se aplican al final: refrescar la sesión crea una respuesta nueva y
    // antes se perdían en ella.
    return withSecurityHeaders(res, pathname);
}

const isProtectedPage = (p: string) =>
    p.startsWith('/dashboard') || p.startsWith('/onboarding') || p.startsWith('/seleccionar-clinica');

// Comprueban la sesión por su cuenta, pero una página no puede guardar las cookies renovadas:
// si no se renueva aquí, al caducar la sesión responden 500.
const readsSession = (p: string) => p === '/' || p === '/admin' || p.startsWith('/admin/');

function withSecurityHeaders(res: NextResponse, pathname: string): NextResponse {
    // 🔒 SECURITY HEADERS
    res.headers.set('X-DNS-Prefetch-Control', 'on');
    res.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
    res.headers.set('X-Frame-Options', 'SAMEORIGIN');
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('X-XSS-Protection', '1; mode=block');
    res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    // El micrófono es para las notas de voz de la bandeja. Se permite en toda la aplicación y no
    // solo en el panel porque vale la política de la primera página cargada: quien entra por
    // /login llega a la bandeja sin recargar. El navegador pide permiso igualmente.
    const embeddable = pathname.startsWith('/c/');
    res.headers.set('Permissions-Policy', `camera=(), microphone=(${embeddable ? '' : 'self'}), geolocation=(), payment=(self)`);
    res.headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.headers.set('X-Permitted-Cross-Domain-Policies', 'none');

    const csp = [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://js.stripe.com https://connect.facebook.net",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://*.supabase.co https://*.facebook.com https://*.fbcdn.net",
        "font-src 'self' data:",
        // Escuchar una nota de voz antes de enviarla.
        "media-src 'self' blob:",
        "connect-src 'self' https://*.supabase.co https://api.stripe.com https://*.googleapis.com https://graph.facebook.com https://*.facebook.com https://*.facebook.net",
        "frame-src 'self' https://js.stripe.com https://www.facebook.com https://web.facebook.com",
    ].join('; ');

    // Página pública de reservas: la clínica la incrusta en su web (widget), así que puede
    // ir dentro de un iframe de cualquier dominio. Es una página sin sesión ni datos de
    // nadie: no hay nada que un iframe ajeno pueda robar o pulsar en nombre de otro.
    if (embeddable) res.headers.delete('X-Frame-Options');
    res.headers.set('Content-Security-Policy', embeddable ? `${csp}; frame-ancestors *` : csp);

    return res;
}

export const config = {
    matcher: [
        '/dashboard/:path*',
        '/api/:path*',
        '/((?!_next/static|_next/image|favicon.ico).*)',
    ],
};
