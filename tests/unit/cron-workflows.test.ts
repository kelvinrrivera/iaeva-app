/**
 * T17 / MSG-05 — Los cron fallan de forma visible (DEF-015).
 *
 * Los seis workflows de cron terminaban así:
 *
 *     curl -sf -X GET "$APP_URL/api/cron/reminders" ... || echo "Request failed"
 *
 * `curl -sf` sí detecta el error y devuelve un código distinto de cero, pero
 * `|| echo "Request failed"` lo **absorbe**: el último comando del `run` es un `echo`
 * que siempre acaba en 0, así que **el job de GitHub Actions sale en verde**.
 *
 * Consecuencia: si el endpoint de recordatorios devuelve 500 durante una semana, o el
 * `CRON_SECRET` caduca, o la aplicación no responde, el historial de Actions muestra
 * ejecuciones correctas y nadie se entera. Los pacientes dejan de recibir recordatorios en
 * silencio.
 *
 * La matriz lo exige en MSG-05: «Cron falla o nunca corre → Monitor detecta ausencia/error,
 * pipeline no queda verde ficticio». El plan lo nombra literalmente en T17: «Retirar
 * `|| echo` que convierte fallos en éxito».
 *
 * Esta prueba audita los ficheros de workflow. Es una prueba de forma, con la limitación
 * asumida de que comprueba el patrón corregido, no toda manera imaginable de tragarse un
 * error.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const WORKFLOWS_DIR = resolve(__dirname, '../../.github/workflows');

function cronWorkflows(): string[] {
  if (!existsSync(WORKFLOWS_DIR)) return [];
  return readdirSync(WORKFLOWS_DIR)
    .filter((f) => f.startsWith('cron-') && /\.ya?ml$/.test(f));
}

const files = cronWorkflows();

describe('workflows de cron', () => {
  it('existen workflows de cron que auditar', () => {
    // Sin esta comprobación, borrar los ficheros haría pasar la suite sin verificar nada.
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    const source = readFileSync(join(WORKFLOWS_DIR, file), 'utf8');

    describe(file, () => {
      it('no convierte un fallo en éxito con `|| echo`', () => {
        // El defecto exacto: el `echo` final devuelve 0 y el job sale verde.
        expect(source).not.toMatch(/\|\|\s*echo/);
      });

      it('no usa `|| true` ni `continue-on-error`', () => {
        expect(source).not.toMatch(/\|\|\s*true/);
        expect(source).not.toMatch(/continue-on-error:\s*true/);
      });

      it('falla el paso cuando la petición falla', () => {
        // `curl -f` devuelve código distinto de cero ante respuestas 4xx/5xx; sin él, un
        // 500 se considera una petición correcta porque hubo respuesta.
        expect(source).toMatch(/curl[^\n|]*-[a-zA-Z]*f/);
      });

      it('aborta el script ante el primer error', () => {
        // `set -euo pipefail` evita que un comando intermedio falle sin detener el paso.
        expect(source).toMatch(/set -e/);
      });

      it('tiene límite de tiempo, para que un cuelgue no pase por ejecución correcta', () => {
        expect(source).toMatch(/timeout-minutes:/);
      });

      it('no expone el secreto en la línea de comandos', () => {
        // Un secreto interpolado en el `run` puede acabar en el log del paso.
        // Debe viajar por `env:` y referenciarse como variable.
        const authInline = /-H\s+["']Authorization: Bearer \$\{\{\s*secrets\./.test(source);
        expect(authInline, 'el secreto se interpola directamente en el comando').toBe(false);
      });
    });
  }
});
