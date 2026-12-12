import { describe, it, expect } from 'vitest';
import { buildDefaultTemplates } from '@/lib/whatsapp/template-seeder';

const TYPES = ['DENTAL_CLINIC', 'AESTHETIC_CENTER', 'THERAPY_CENTER', 'WELLNESS_CENTER'] as const;

describe('plantillas por defecto', () => {
  for (const type of TYPES) {
    describe(type, () => {
      const list = buildDefaultTemplates('Clínica Sonrisa', type);

      it('cumplen las reglas de forma de Meta', () => {
        for (const t of list) {
          expect(t.name).toMatch(/^[a-z0-9_]+$/);
          expect(t.bodyText.length).toBeLessThanOrEqual(1024);
          expect(t.bodyText.trim()).not.toMatch(/^\{\{\d+\}\}/);
          expect(t.bodyText.trim()).not.toMatch(/\{\{\d+\}\}[.!?]?$/);
          expect(t.bodyText).not.toMatch(/\}\}\s*\{\{/);
          const used = Array.from(t.bodyText.matchAll(/\{\{(\d+)\}\}/g)).map((m) => Number(m[1]));
          const max = used.length ? Math.max(...used) : 0;
          // Variables consecutivas 1..N y un ejemplo para cada una.
          for (let i = 1; i <= max; i++) expect(used).toContain(i);
          expect(Object.keys(t.variables)).toHaveLength(max);
        }
      });

      it('no arrastran el vocabulario de DomiCita ni textos sin tildes', () => {
        for (const t of list) {
          expect(t.bodyText).not.toMatch(/\b(local|barber|corte|hueco|manana|dia|escribenos|Cancelacion|Atencion|No-shows)\b/i);
          // Los ejemplos no pueden ser marcadores genéricos: Meta los rechaza.
          for (const v of Object.values(t.variables)) expect(v).not.toMatch(/^(Cliente|Hora|Fecha|Fecha_hora|Telefono)$/);
        }
      });
    });
  }

  it('concuerda el género: «la cita confirmada», «el tratamiento confirmado»', () => {
    const dental = buildDefaultTemplates('X', 'DENTAL_CLINIC').find((t) => t.purpose === 'appointment_confirmed')!;
    const estetica = buildDefaultTemplates('X', 'AESTHETIC_CENTER').find((t) => t.purpose === 'appointment_confirmed')!;
    expect(dental.bodyText).toContain('cita en X queda confirmada');
    expect(estetica.bodyText).toContain('tratamiento en X queda confirmado');
  });

  it('salud habla de pacientes; estética, de clientes', () => {
    const d = buildDefaultTemplates('X', 'DENTAL_CLINIC').find((t) => t.purpose === 'owner_sentiment_alert')!;
    const e = buildDefaultTemplates('X', 'AESTHETIC_CENTER').find((t) => t.purpose === 'owner_sentiment_alert')!;
    expect(d.bodyText).toContain('un paciente');
    expect(e.bodyText).toContain('un cliente');
  });
});
