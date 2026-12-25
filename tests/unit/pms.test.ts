/** Dentalink y Medilink: agenda en casillas, fichas de paciente y cliente HTTP. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findChair, freeRanges, offerStep, parseDays, subtract } from '@/lib/pms/grid';
import { matchPatient, splitName } from '@/lib/pms/patient';
import { PmsClient, PmsError } from '@/lib/pms/client';
import { pickStates } from '@/lib/pms/connection';

/** Recorte de la respuesta de ejemplo de la documentación. */
const DOC = {
  fechas: {
    '2018-05-03': {
      horas: {
        '08:00': { sillones: { 1: { tipo: 'Cita', id_cita: 631, nombre_paciente: 'Juan' }, 2: true, 7: true } },
        '08:15': { sillones: { 1: { tipo: 'Cita', id_cita: 631, nombre_paciente: 'Juan' }, 2: true, 7: true } },
        '08:30': { sillones: { 1: true, 2: { tipo: 'Bloqueo' }, 7: true } },
        '08:45': { sillones: { 1: false, 2: false, Sobrecupo: true } },
        '09:00': { sillones: { 1: true, Sobrecupo: true } },
      },
    },
    '2018-05-04': [],
  },
};
const day = () => parseDays(DOC)!.get('2018-05-03')!;

describe('agenda', () => {
  it('lee los sillones libres e ignora el de sobrecupo', () => {
    expect([...day()].map(([m, c]) => [m, [...c]])).toEqual([[480, [2]], [495, [2]], [510, [1]], [525, []], [540, [1]]]);
    expect(parseDays(DOC)!.get('2018-05-04')!.size).toBe(0);
  });
  it('una respuesta con otra forma no se toma por «todo cerrado»', () => {
    for (const bad of [null, {}, { fechas: 'x' }, { fechas: { hoy: { horas: {} } } }, { fechas: { '2018-05-03': { otra: 1 } } }]) {
      expect(parseDays(bad)).toBeNull();
    }
  });
  it('la cita necesita el mismo sillón de principio a fin y empezar en una casilla', () => {
    expect(findChair(day(), 480, 30, 15)).toBe(2);
    expect(findChair(day(), 495, 30, 15)).toBeNull(); // 2 a las 8:15 y 1 a las 8:30
    expect(findChair(day(), 485, 15, 15)).toBeNull();
    expect(findChair(day(), 540, 30, 15)).toBeNull(); // acaba la jornada
  });
  it('al moverla, lo que ya ocupa ella misma cuenta como libre', () => {
    expect(findChair(day(), 510, 30, 15)).toBeNull();
    expect(findChair(day(), 510, 30, 15, { chairId: 1, start: 525, end: 540 })).toBe(1);
  });
  it('fusiona lo libre y saca lo ocupado', () => {
    expect(freeRanges(day(), 15)).toEqual([{ start: 480, end: 525 }, { start: 540, end: 555 }]);
    expect(subtract({ start: 480, end: 600 }, freeRanges(day(), 15))).toEqual([{ start: 525, end: 540 }, { start: 555, end: 600 }]);
  });
  it('ofrece horas que caen en casilla', () => {
    expect([5, 10, 15, 20, 30, 45].map(offerStep)).toEqual([15, 20, 15, 20, 30, 45]);
  });
});

describe('ficha del paciente', () => {
  const p = (id: number, fullName: string) => ({ id, fullName });
  it('mismo teléfono y mismo nombre: la suya, con o sin tildes', () => {
    expect(matchPatient([p(1, 'José Vila Ríos')], 'jose vila')?.id).toBe(1);
    expect(matchPatient([p(1, 'Ana Vila')], 'Ana')?.id).toBe(1);
  });
  it('mismo teléfono y otra persona de la familia: no', () => {
    expect(matchPatient([p(1, 'Ana Vila')], 'Luis Vila')).toBeNull();
    expect(matchPatient([p(1, 'Ana Vila')], 'Ana Gil')).toBeNull();
  });
  it('si hay dos posibles, ninguna', () => {
    expect(matchPatient([p(1, 'Ana Vila'), p(2, 'Ana Gil')], 'Ana')).toBeNull();
    expect(matchPatient([p(1, 'Ana Vila'), p(2, 'Ana Gil')], 'Ana Gil')?.id).toBe(2);
  });
  it('nombre sin apellidos', () => {
    expect(splitName(' Ana ')).toEqual({ firstName: 'Ana', lastName: '(por completar)' });
    expect(splitName('Ana Vila Ríos')).toEqual({ firstName: 'Ana', lastName: 'Vila Ríos' });
  });
});

describe('estados', () => {
  it('anula con el estado de serie y confirma con el de WhatsApp', () => {
    const s = (id: number, name: string, over = {}) => ({ id, name, cancels: false, confirms: false, reserved: false, ...over });
    expect(pickStates([
      s(20, 'Anulado por paciente', { cancels: true }), s(1, 'Anulado', { cancels: true, reserved: true }),
      s(3, 'Confirmado por teléfono', { confirms: true, reserved: true }), s(12, 'Confirmado por WhatsApp', { confirms: true }),
    ])).toEqual({ cancelStateIds: [20, 1], confirmStateIds: [3, 12], cancelStateId: 1, confirmStateId: 12 });
  });
});

describe('cliente', () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

  it.each([[401, 'auth'], [403, 'auth'], [429, 'rate'], [400, 'rejected'], [404, 'rejected'], [500, 'unavailable']])('%s → %s', async (status, kind) => {
    vi.stubGlobal('fetch', reply(status, { error: 'Juan Pérez' }));
    const e = await new PmsClient('dentalink', 't').branches().catch((x) => x);
    expect(e).toBeInstanceOf(PmsError);
    expect(e.kind).toBe(kind);
    expect(e.message).not.toContain('Juan');
  });
  it('un 200 que no es JSON no es una respuesta', async () => {
    vi.stubGlobal('fetch', reply(200, '<html>mantenimiento</html>'));
    await expect(new PmsClient('medilink', 't').branches()).rejects.toMatchObject({ kind: 'unavailable' });
  });
  it('no sigue una página siguiente de otro dominio: se llevaría el token', async () => {
    const f = reply(200, { data: [{ id: 1, nombre: 'Norte' }], links: { next: 'https://malo.example/api/v1/sucursales?cursor=2' } });
    vi.stubGlobal('fetch', f);
    expect(await new PmsClient('dentalink', 't').branches()).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('sigue las páginas de la misma API', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 1 }], links: { next: 'https://api.dentalink.healthatom.com/api/v1/sucursales?cursor=2' } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 2 }], links: {} })));
    vi.stubGlobal('fetch', f);
    expect((await new PmsClient('dentalink', 't').branches()).map((b) => b.id)).toEqual([1, 2]);
    expect(String(f.mock.calls[1][0])).toBe('https://api.dentalink.healthatom.com/api/v1/sucursales?cursor=2');
  });
});
