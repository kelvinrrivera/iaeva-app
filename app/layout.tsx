import { TRIAL_DAYS } from '@/lib/billing/plans';
import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: 'swap',
  // Sin lista de pesos: Inter es variable. Con pesos sueltos Google Fonts responde con
  // URLs «/l/font?kit=…» que el cargador de Next no sabe resolver y el build falla.
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: "IAEVA - El asistente de WhatsApp para clínicas",
    template: "%s | IAEVA"
  },
  description: `El asistente de WhatsApp que responde, agenda y confirma citas para clínicas dentales, centros de estética, fisioterapia y bienestar. Funciona 24/7 y se configura en minutos. ${TRIAL_DAYS} días gratis.`,
  keywords: [
    "chatbot whatsapp republica dominicana",
    "bot para clinicas dentales",
    "bot para centros de estetica",
    "citas automaticas por whatsapp",
    "recepcionista virtual clinica dental",
    "recepcionista virtual centro de estetica",
    "agenda citas whatsapp santo domingo",
    "chatbot clinicas rd",
    "chatbot clinica dental republica dominicana",
    "software clinica dental republica dominicana",
    "software centro de estetica republica dominicana",
    "whatsapp bot citas",
    "automatizar clinica dental",
    "automatizar centro de estetica",
    "sistema de reservas whatsapp",
    "bot citas medicas",
    "chatbot whatsapp clinicas",
    "agendar citas whatsapp",
    "agenda online clinica"
  ],
  authors: [{ name: "IAEVA", url: "https://iaeva.com" }],
  creator: "IAEVA",
  publisher: "IAEVA",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    type: "website",
    locale: "es_DO",
    url: "https://app.iaeva.com",
    title: "IAEVA - Tu WhatsApp se convierte en tu recepcionista 24/7",
    description: `El asistente de WhatsApp que responde, agenda y confirma citas para tu clínica, 24/7. ${TRIAL_DAYS} días gratis.`,
    siteName: "IAEVA",
    images: [
      {
        url: "/og-image.jpg",
        width: 1200,
        height: 630,
        alt: "IAEVA - Asistente de WhatsApp para clínicas"
      }
    ]
  },
  twitter: {
    card: "summary_large_image",
    title: "IAEVA - Tu WhatsApp se convierte en tu recepcionista 24/7",
    description: `El asistente de WhatsApp que responde, agenda y confirma citas para tu clínica. ${TRIAL_DAYS} días gratis.`,
    images: ["/twitter-image.jpg"],
    creator: "@iaevard",
  },
  // Sin canonical global: uno en el layout raíz haría que todas las páginas declararan
  // la portada como su versión canónica. Cada página pública declara el suyo.
  metadataBase: new URL("https://app.iaeva.com"),
  icons: {
    // SVG primero: escala en cualquier tamaño. Los PNG son para quien no lo soporta,
    // y el apple-touch-icon porque iOS ignora el SVG al añadir a pantalla de inicio.
    icon: [
      { url: '/logo-icon.svg', type: 'image/svg+xml' },
      { url: '/brand/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/brand/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: [
      { url: '/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
  verification: {
    google: "your-google-verification-code",
  },
};

/**
 * Color de la barra del navegador en móvil.
 *
 * Se usa el azul de interfaz (#0369A1) y no el cian de marca: en Android tiñe la barra
 * de estado, y el texto blanco del sistema encima del cian no se lee (2.77:1).
 */
export const viewport: Viewport = {
  themeColor: '#0369A1',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className="light" style={{ colorScheme: 'light' }} suppressHydrationWarning>
      <body
        className={`${inter.variable} ${jetbrainsMono.variable} font-sans antialiased bg-white text-charcoal`}
      >
        {children}
      </body>
    </html>
  );
}
