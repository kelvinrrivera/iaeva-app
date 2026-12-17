/**
 * E2E-M5 — Error de hidratación React #418 en /dashboard y /admin/prospeccion: el servidor
 * formateaba la fecha en UTC y el navegador en su zona. <LocalTime> no pinta nada en el
 * servidor y formatea en el navegador tras montar, así ambos HTML coinciden.
 */
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { render, screen } from '@testing-library/react';
import LocalTime from '@/components/ui/LocalTime';

const D = new Date('2026-12-17T23:30:00Z');

describe('LocalTime', () => {
  it('en el servidor no pinta la fecha (nada que pueda no coincidir)', () => {
    const html = renderToString(<LocalTime date={D} options={{ day: 'numeric', month: 'short' }} />);
    const text = html.replace(/<[^>]*>/g, '');
    expect(text).toBe('');
    expect(html).not.toContain('dateTime');
  });

  it('en el navegador pinta la fecha en la zona local', async () => {
    render(<LocalTime date={D} options={{ day: 'numeric', month: 'long', timeZone: 'UTC' }} />);
    expect(await screen.findByText('17 de diciembre')).toBeTruthy();
  });

  it('acepta un formateador propio', async () => {
    render(<LocalTime date={D} format={() => 'hoy'} />);
    expect(await screen.findByText('hoy')).toBeTruthy();
  });
});

describe('LocalTime sin fecha', () => {
  it('«ahora» tampoco deja nada en el HTML del servidor', () => {
    const html = renderToString(<LocalTime format={() => 'hoy'} />);
    expect(html.replace(/<[^>]*>/g, '')).toBe('');
    expect(html).not.toContain('dateTime');
  });
});
