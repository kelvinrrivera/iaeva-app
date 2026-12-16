/** Interruptores del motor (spec «Seguridad y control»). Por defecto, apagado. */
export function prospectingEnabled(): boolean {
  return process.env.PROSPECTING_ENABLED === 'true';
}

export function enabledCountries(): string[] {
  return (process.env.PROSPECTING_COUNTRIES ?? 'MX,CO,CL,AR,PE')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter((c) => c && c !== 'ES');
}
