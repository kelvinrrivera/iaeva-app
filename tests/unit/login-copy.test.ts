/**
 * E2E-M4 — La página de inicio de sesión mostraba un testimonio inventado («Carlos
 * Rodriguez, Clínica Dental Sonrisas») y «$0 para empezar», cuando no hay plan gratuito:
 * la prueba de 14 días empieza al dar la tarjeta. Regla del producto: nada de testimonios
 * inventados ni cifras sin fuente.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const src = readFileSync(path.join(__dirname, '../../app/login/page.tsx'), 'utf8');

describe('copy de /login', () => {
  it('no incluye testimonios inventados', () => {
    expect(src).not.toMatch(/Carlos Rodriguez|Clínica Dental Sonrisas|<blockquote/);
  });
  it('no promete un plan gratuito ni tiempos sin fuente', () => {
    expect(src).not.toContain('>$0<');
    expect(src).not.toContain('&lt;5 min');
  });
  it('escribe con tildes', () => {
    expect(src).not.toMatch(/Configuracion|contrasena|Iniciar sesion|Inicia sesion/i);
  });
});
