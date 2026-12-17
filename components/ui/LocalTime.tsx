'use client';

import { useEffect, useState } from 'react';

/**
 * Fecha formateada en la zona del navegador, solo después de montar (E2E-M5).
 *
 * Formatear durante el render daba HTML distinto en el servidor (UTC) y en el navegador
 * (zona local), y React lanzaba el error de hidratación #418. Aquí el servidor no pinta
 * nada y el navegador formatea al montar.
 */
export default function LocalTime({
  date,
  options,
  format,
  locale = 'es-ES',
  className,
}: {
  /** Sin fecha: «ahora», tomado en el navegador. */
  date?: Date | string | number;
  options?: Intl.DateTimeFormatOptions;
  format?: (d: Date) => string;
  locale?: string;
  className?: string;
}) {
  const [shown, setShown] = useState<{ text: string; iso: string } | null>(null);
  const ms = date === undefined ? null : new Date(date).getTime();

  useEffect(() => {
    const d = ms === null ? new Date() : new Date(ms);
    if (Number.isNaN(d.getTime())) return;
     
    setShown({ text: format ? format(d) : d.toLocaleString(locale, options), iso: d.toISOString() });
    // `options` y `format` suelen ser literales nuevos en cada render; la fecha manda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, locale]);

  return (
    // Nada que dependa de la zona ni del reloj en el HTML del servidor: ni texto ni atributo.
    <time dateTime={shown?.iso} className={className} suppressHydrationWarning>
      {shown?.text ?? ''}
    </time>
  );
}
