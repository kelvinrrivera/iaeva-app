/** Embudo del motor por país, categoría y variante: de clínica descubierta a clínica de pago. */

export type FunnelRow = {
  clinicId: string;
  country: string;
  category: string;
  variant: string | null;
  status: string;
  /** Dirección de un mensaje de la clínica; `null` si la fila es solo la clínica. */
  direction: 'OUT' | 'IN' | null;
  whatsappConnected: boolean;
};

export type FunnelLine = {
  key: string; discovered: number; eligible: number; sent: number; replied: number;
  trials: number; whatsappConnected: number; paying: number;
};

const NOT_ELIGIBLE = new Set(['NEW', 'INELIGIBLE']);
const TRIAL = new Set(['TRIAL', 'PAYING']);

export function buildFunnel(rows: FunnelRow[]): FunnelLine[] {
  const groups = new Map<string, Record<Exclude<keyof FunnelLine, 'key'>, Set<string>>>();
  for (const r of rows) {
    const key = `${r.country} · ${r.category} · ${r.variant ?? 'sin variante'}`;
    let g = groups.get(key);
    if (!g) {
      g = { discovered: new Set(), eligible: new Set(), sent: new Set(), replied: new Set(), trials: new Set(), whatsappConnected: new Set(), paying: new Set() };
      groups.set(key, g);
    }
    const id = r.clinicId;
    g.discovered.add(id);
    if (!NOT_ELIGIBLE.has(r.status)) g.eligible.add(id);
    if (r.direction === 'OUT') g.sent.add(id);
    // Una respuesta IN cuenta aunque luego la clínica pidiera la baja.
    if (r.direction === 'IN' || r.status === 'REPLIED') g.replied.add(id);
    if (TRIAL.has(r.status)) g.trials.add(id);
    if (r.whatsappConnected) g.whatsappConnected.add(id);
    if (r.status === 'PAYING') g.paying.add(id);
  }
  return [...groups.entries()]
    .map(([key, g]) => ({
      key,
      discovered: g.discovered.size, eligible: g.eligible.size, sent: g.sent.size, replied: g.replied.size,
      trials: g.trials.size, whatsappConnected: g.whatsappConnected.size, paying: g.paying.size,
    }))
    .sort((a, b) => b.paying - a.paying || b.sent - a.sent || a.key.localeCompare(b.key));
}
