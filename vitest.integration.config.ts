import { defineConfig } from 'vitest/config';
import path from 'path';

/**
 * Configuración de la suite de integración (T01).
 *
 * Diferencias deliberadas frente a `vitest.config.ts`:
 *
 *  - **environment: 'node'.** Estas pruebas hablan con PostgreSQL y con código de
 *    servidor; `jsdom` no aporta nada y enmascara errores de entorno.
 *  - **Sin `vitest.setup.ts`.** Ese setup inyecta variables de entorno pensadas para las
 *    unitarias. La integración monta su propio entorno aislado en `tests/integration/`.
 *  - **`fileParallelism: false`.** Cada fichero crea y destruye su base; ejecutarlos en
 *    paralelo multiplica conexiones sobre el mismo servidor local sin aportar señal.
 *    Las pruebas de concurrencia (BOOK-01) crean su propio paralelismo *dentro* del test.
 *  - **Timeout amplio.** Crear base y aplicar esquema cuesta segundos; un timeout corto
 *    produce fallos intermitentes que se confunden con defectos reales.
 */
// Las pruebas corren en UTC, como el servidor de producción (Vercel). En la zona de una
// máquina de desarrollo, un error de zona horaria de la clínica queda oculto.
process.env.TZ = 'UTC';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/integration/**/*.test.ts'],
    exclude: ['node_modules/', 'tests/*.spec.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
});
