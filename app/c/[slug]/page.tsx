import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { db } from '@/lib/database';
import { loadPublicShop } from '@/lib/public-booking/shop';
import { isGuidedDemo } from '@/lib/public-booking/online';
import { zonedDate } from '@/lib/time/zoned';
import { phoneExample } from '@/lib/phone';
import { fromMinorUnits } from '@/lib/localization/money';
import BookingFlow from '@/components/booking/BookingFlow';
import BookingPaused from '@/components/booking/BookingPaused';
import '@/components/booking/booking.css';

export const dynamic = 'force-dynamic';

const APP_URL = 'https://app.iaeva.com';

type Params = Promise<{ slug: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

export async function generateMetadata({ params, searchParams }: { params: Params; searchParams: Search }): Promise<Metadata> {
  const { slug } = await params;
  const sp = await searchParams;
  const shop = await loadPublicShop(db, slug);
  if (!shop) return { title: 'Reservas no disponibles', robots: { index: false, follow: false } };
  const embed = one(sp.embed) === '1';
  if (isGuidedDemo(shop.slug)) {
    // La página que se busca es la de iaeva.com, que incrusta ésta.
    return {
      title: { absolute: 'Reserva una demo de IAEVA' },
      description: 'Elige día y hora para una videollamada con el equipo de IAEVA.',
      robots: { index: false, follow: false },
    };
  }
  const url = `${APP_URL}/c/${shop.slug}`;
  const services = shop.services.slice(0, 4).map((s) => s.name).join(', ');
  const description = `Reserva tu cita en ${shop.name}${shop.address ? ` (${shop.address})` : ''} y recibe la confirmación por WhatsApp.${services ? ` ${services}.` : ''}`.slice(0, 300);
  return {
    title: { absolute: `Reservar cita en ${shop.name}` },
    description,
    alternates: { canonical: url },
    robots: embed ? { index: false, follow: false } : { index: true, follow: true },
    openGraph: {
      type: 'website',
      url,
      title: `Reservar cita en ${shop.name}`,
      description,
      siteName: shop.name,
      ...(shop.logoUrl ? { images: [{ url: shop.logoUrl }] } : {}),
    },
    twitter: { card: 'summary', title: `Reservar cita en ${shop.name}`, description },
  };
}

export default async function PublicBookingPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { slug } = await params;
  const sp = await searchParams;
  const shop = await loadPublicShop(db, slug);
  if (!shop) notFound();

  const embed = one(sp.embed) === '1';
  const url = `${APP_URL}/c/${shop.slug}`;

  // Datos estructurados: qué es la clínica, qué ofrece y dónde se reserva. Es lo que leen
  // buscadores y agentes de IA para saber que aquí se puede pedir cita.
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'MedicalClinic',
    name: shop.name,
    url,
    ...(shop.description ? { description: shop.description } : {}),
    ...(shop.address ? { address: shop.address } : {}),
    ...(shop.logoUrl ? { logo: shop.logoUrl, image: shop.logoUrl } : {}),
    ...(shop.website ? { sameAs: [shop.website] } : {}),
    ...(shop.whatsapp ? { telephone: `+${shop.whatsapp}` } : {}),
    makesOffer: shop.services.map((s) => ({
      '@type': 'Offer',
      itemOffered: { '@type': 'MedicalProcedure', name: s.name, ...(s.description ? { description: s.description } : {}) },
      ...(s.priceMinor ? { price: fromMinorUnits(s.priceMinor, shop.currency), priceCurrency: shop.currency } : {}),
    })),
    potentialAction: {
      '@type': 'ReserveAction',
      target: { '@type': 'EntryPoint', urlTemplate: url, inLanguage: 'es', actionPlatform: ['https://schema.org/DesktopWebPlatform', 'https://schema.org/MobileWebPlatform'] },
      result: { '@type': 'Reservation', name: `Cita en ${shop.name}` },
    },
  };

  return (
    <>
      {!embed && !isGuidedDemo(shop.slug) && (
        <script
          type="application/ld+json"
          // JSON.stringify no escapa «<»: se escapa para que un nombre con «</script>» no rompa la página.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
        />
      )}
      {!shop.verificationEnabled ? (
        <BookingPaused
          shop={{
            name: shop.name,
            address: shop.address,
            website: shop.website,
            logoUrl: shop.logoUrl,
            whatsapp: shop.whatsapp,
            accentColor: shop.accentColor,
          }}
          embed={embed}
          popup={embed && one(sp.popup) === '1'}
        />
      ) : (
      <BookingFlow
        shop={{
          slug: shop.slug,
          name: shop.name,
          description: shop.description,
          address: shop.address,
          logoUrl: shop.logoUrl,
          locale: shop.locale,
          timeZone: shop.timeZone,
          timeZoneLabel: shop.timeZoneLabel,
          hour12: shop.hour12,
          currency: shop.currency,
          accentColor: shop.accentColor,
          whatsapp: shop.whatsapp,
          horizonDays: shop.horizonDays,
          services: shop.services,
          professionals: shop.professionals,
        }}
        today={zonedDate(new Date(), shop.timeZone)}
        embed={embed}
        popup={embed && one(sp.popup) === '1'}
        phoneExample={phoneExample(shop.country)}
        initialServiceId={one(sp.servicio) ?? one(sp.service)}
        initialProfessionalId={one(sp.profesional) ?? one(sp.professional)}
      />
      )}
    </>
  );
}
