import * as Sentry from "@sentry/nextjs";
import { scrubSentryEvent } from "@/lib/observability/sentry-scrub";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NODE_ENV,
  tracesSampleRate: 1.0,

  // D-06: ningún dato de paciente sale hacia Sentry.
  //
  // Sin esto, una excepción viaja con su contexto entero: el cuerpo del webhook con el
  // mensaje del paciente, el teléfono de la consulta que falló, el token de la cabecera.
  // Es la fuga más silenciosa que hay, porque nadie decide enviarla — se envía sola
  // cuando algo falla, que es justo cuando el contexto es más rico.
  beforeSend: scrubSentryEvent,

  // Las trazas de rendimiento llevan URLs con tokens y parámetros.
  beforeSendTransaction: scrubSentryEvent,

  // Sentry adjunta cabeceras y cuerpos por su cuenta si se le deja.
  sendDefaultPii: false,
});
