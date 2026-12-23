/** Lectura de los listados que exportan otros programas: separadores, tildes, fechas. */
import { describe, it, expect } from 'vitest';
import { decodeCsv, parseCsv, guessMapping, parseImportDateTime, toRows } from '@/lib/import/csv';

describe('parseCsv', () => {
  it('detecta «;», «,» y tabulador', () => {
    for (const d of [';', ',', '\t']) {
      expect(parseCsv(`Nombre${d}Teléfono\nAna${d}612345678\n`)).toEqual([['Nombre', 'Teléfono'], ['Ana', '612345678']]);
    }
  });
  it('respeta comillas, separadores y saltos dentro de un campo', () => {
    expect(parseCsv('a,b\r\n"Pérez, Ana","di ""hola""\nadiós"')).toEqual([['a', 'b'], ['Pérez, Ana', 'di "hola"\nadiós']]);
  });
  it('salta filas vacías, el BOM y la línea «sep=» de Excel', () => {
    expect(parseCsv('\uFEFFsep=;\na;b\n;\n1;2\n\n')).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('lee el Windows-1252 que guarda Excel', () => {
    expect(decodeCsv(new Uint8Array([0x4d, 0x75, 0xf1, 0x6f, 0x7a]))).toBe('Muñoz');
    expect(decodeCsv(new TextEncoder().encode('Muñoz'))).toBe('Muñoz');
  });
});

describe('guessMapping', () => {
  it('reconoce los nombres habituales de columna', () => {
    expect(guessMapping(['Paciente', 'Móvil', 'Correo electrónico'], 'patients')).toEqual({ name: 0, phone: 1, email: 2 });
    expect(guessMapping(['Fecha', 'Hora', 'Nombre', 'Apellidos', 'Celular', 'Tratamiento', 'Doctor'], 'appointments'))
      .toEqual({ date: 0, time: 1, name: 2, lastName: 3, phone: 4, service: 5, professional: 6 });
  });
  it('no confunde la fecha de nacimiento con la de la cita', () => {
    expect(guessMapping(['Fecha de nacimiento', 'Fecha cita'], 'appointments')).toEqual({ date: 1 });
  });
  it('junta nombre y apellidos', () => {
    expect(toRows([['Nombre', 'Apellidos', 'Tel'], ['Ana', 'Ruiz', '1']], { name: 0, lastName: 1, phone: 2 }))
      .toEqual([{ line: 2, name: 'Ana Ruiz', phone: '1' }]);
  });
});

describe('parseImportDateTime', () => {
  const p = (d: string, t = '') => parseImportDateTime(d, t, 'Europe/Madrid')?.toISOString() ?? null;
  it('día/mes/año, con hora aparte o junta', () => {
    expect(p('05/02/2027', '10:30')).toBe('2027-02-05T09:30:00.000Z');
    expect(p('5-2-27', '9:00')).toBe('2027-02-05T08:00:00.000Z');
    expect(p('2027-02-05 16:15:00')).toBe('2027-02-05T15:15:00.000Z');
    expect(p('05/02/2027', '4:15 p. m.')).toBe('2027-02-05T15:15:00.000Z');
    expect(p('05/02/2027', '12:00 AM')).toBe('2027-02-04T23:00:00.000Z');
  });
  it('no adivina: sin hora, o con una fecha imposible, no es válida', () => {
    expect(p('05/02/2027')).toBeNull();
    expect(p('02/25/2027', '10:00')).toBeNull();
    expect(p('31/02/2027', '10:00')).toBeNull();
    expect(p('05/02/2027', '25:00')).toBeNull();
  });
});
