/**
 * Hora de pared de la clínica en la agenda del panel.
 *
 * La agenda dibuja con `Date` locales del navegador (date-fns, getHours…). Si el
 * navegador está en otra zona que la clínica —el dueño de viaje, o un administrador en
 * España mirando una clínica de RD—, las citas salían movidas y las nuevas se guardaban a
 * otra hora. Solución: la agenda trabaja con «horas de pared» de la clínica, `Date` cuyas
 * cifras locales son las de la clínica, y se convierte a instante real solo al hablar con
 * el servidor.
 */

import { zonedTimeToInstant } from '@/lib/time/zoned';

/** Instante real → Date local con la fecha y hora que marca el reloj de la clínica. */
export function toWall(instant: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  return new Date(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'), n('second'), instant.getMilliseconds());
}

/** Date de pared de la clínica → instante real. */
export function wallToInstant(wall: Date, timeZone: string): Date {
  const y = wall.getFullYear();
  const m = String(wall.getMonth() + 1).padStart(2, '0');
  const d = String(wall.getDate()).padStart(2, '0');
  const minutes = wall.getHours() * 60 + wall.getMinutes() + wall.getSeconds() / 60;
  return zonedTimeToInstant(`${y}-${m}-${d}`, minutes, timeZone);
}
