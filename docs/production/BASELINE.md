# BASELINE — evidencia congelada T00

**Fecha de captura:** 2026-09-20
**Autor:** Claude Code (implementación). No sustituye revisión humana ni aprobación jurídica.

Este documento congela el estado **medido** de los repositorios antes de implementar el
paquete `2026-09-20-produccion-internacional`. Todos los códigos de salida son reales y
reproducibles con los comandos indicados. Donde no se ha medido algo, se dice
explícitamente; no se rellena con supuestos.

---

## 1. Repositorios

La raíz `IAEVA-SAAS/` **no es un repositorio Git**. Contiene dos repos independientes que
no comparten historia ni remoto. Domicita queda fuera de alcance y no se ha tocado.

| Repo | Rama | HEAD | Estado del árbol |
|---|---|---|---|
| `iaeva-app` | `main` | `6887dde971ab876c492fa545443f533ec7c0b2eb` | 31 archivos modificados + 6 sin seguimiento, **sin commitear** |
| `iaeva_landing` | `main` | `514741102caa067ba03892916bdb39d77fb172e6` | 1 archivo modificado (`bun.lockb`), **sin commitear** |

### 1.1 Cambios locales previos — preservados

Existía trabajo local sin commitear **antes** de esta sesión. Se conserva íntegro: no se
ha ejecutado `reset`, `checkout --`, `clean`, `stash` ni reescritura de historia.

Los 5 scripts sin seguimiento (`scripts/fix-plans.js`, `scripts/fix-roles.js`,
`scripts/refactor.js`, `scripts/refactor-seed.js`, `scripts/check-empty-db.ts`) parecen
utilidades puntuales de migración del fork. **No se han borrado** pese a producir los
únicos 5 errores de lint del repo (ver §2.3): son cambios locales previos y su
eliminación es decisión del propietario, no del agente.

`iaeva-app` HEAD corresponde al fork Domicita → IAEVA
(`22c6bdb feat: pivot domain from barbershop to clinics`). Esto explica el resto de
hallazgos: el pivote de nicho quedó incompleto.

---

## 2. Reproducción de tipos, lint, tests y build

Medido en Node **v25.2.1**, pnpm **10.8.0**. `package.json` **no declara `engines`** ni
existe `.node-version`/`.nvmrc`: la versión de Node no está fijada (pendiente T01).

### 2.1 Typecheck — `npx tsc --noEmit --skipLibCheck`

| Momento | Exit | Resultado |
|---|---|---|
| Baseline, heap por defecto | **134** | `FATAL ERROR: JavaScript heap out of memory` (OOM a ~2 GB) |
| Baseline, `--max-old-space-size=8192` | **2** | 2 errores `TS2304` reales |
| Tras corrección (este trabajo) | **0** | Limpio |

Errores originales:

```
app/page.tsx(139,59): error TS2304: Cannot find name 'BarberIcon'.
app/page.tsx(141,64): error TS2304: Cannot find name 'HybridIcon'.
```

> **Hallazgo nuevo, no previsto en el plan:** el typecheck **no termina** con el heap por
> defecto de Node; muere por OOM antes de emitir diagnósticos. El plan preveía los dos
> `TS2304`, pero no que hiciera falta ampliar heap para verlos. Mientras no se fije
> `NODE_OPTIONS` en el script `typecheck` y en CI, un runner con memoria ajustada
> reportará un fallo opaco (exit 134) en lugar de los errores de tipos. **Se traslada a
> T01** como requisito del script `typecheck` y del workflow de CI.

### 2.2 Build — `npx next build`

| Momento | Exit | Resultado |
|---|---|---|
| Baseline | **1** | `Failed to compile.` — mismo `TS2304` en `app/page.tsx:139` |
| Tras corrección | **0** | Compila; 37 páginas + 94 rutas API |

**El repositorio no producía artefacto de release en el estado inicial.** G0 exige build
correcto, así que ninguna puerta podía evaluarse antes de esta corrección.

Advertencias registradas (no bloqueantes, pendientes T01):
- `The "middleware" file convention is deprecated. Please use "proxy" instead.` (Next 16.1.6)
- Lockfiles múltiples detectados; `turbopack.root` sin fijar.

### 2.3 Lint — `npx eslint`

| Momento | Exit | Errores | Advertencias |
|---|---|---|---|
| Baseline | **1** | 5 | 568 |
| Tras corrección | **1** | 5 | 568 |

Los 5 errores son `@typescript-eslint/no-require-imports` y están **todos** en los
scripts sin seguimiento citados en §1.1, no en código de aplicación:

```
scripts/fix-plans.js:1:12      scripts/fix-roles.js:1:12
scripts/refactor-seed.js:1:12  scripts/refactor.js:1:12 y 2:14
```

No se han desactivado reglas ni se ha aplicado `--max-warnings` para forzar verde. Las
568 advertencias (mayoritariamente `no-explicit-any`) quedan inventariadas para T01 con
objetivo de reducción; **no** se convierten en éxito por configuración.

### 2.4 Tests unitarios — `npx vitest run`

| Momento | Exit | Ficheros | Tests |
|---|---|---|---|
| Baseline | **0** | 10 passed, 1 skipped | 82 passed, 17 skipped |
| Tras corrección | **0** | 11 passed, 1 skipped | 87 passed, 17 skipped |

La diferencia (+1 fichero, +5 tests) es la regresión añadida en este trabajo
(`tests/unit/landing-niches.test.ts`).

> **Cobertura desactivada relevante para G2:** `__tests__/lib/plan-enforcement.test.ts`
> está **saltado en bloque** mediante `const describe = _describe.skip;`. Sus 11 tests
> cubren límites de plan — justo lo que G2 exige ("ninguna API cambia plan por petición
> del cliente; trial/cuotas reales"). El propio fichero declara la causa: asume los
> planes `PROFESSIONAL/ENTERPRISE` anteriores y el producto usa `FREE/SOLO/TEAM/BUSINESS`.
> **No se reactiva aquí** porque exige rehacer fixtures contra el catálogo real (T14), y
> reactivarlo sin eso sería rebajar la prueba. Queda como dependencia explícita de G2.

**No existe suite de integración.** No hay `vitest.integration.config.ts` ni
`tests/integration/`. Toda la matriz bloqueante de 05-VALIDACION (SEC-*, BOOK-*, BILL-*,
MSG-*, PRIV-*) carece hoy de soporte de ejecución. Es la mayor deuda de verificación.

### 2.5 E2E — no ejecutado

`tests/*.spec.ts` (Playwright) **no se han ejecutado**: requieren servidor y credenciales
sandbox que no están configuradas ni autorizadas en esta sesión. No se reporta resultado.

---

## 3. Inventario de rutas API

94 rutas `route.ts` bajo `app/api/` (coincide con la cifra del análisis). Inventario
completo y por ruta en [ROUTE-INVENTORY.md](ROUTE-INVENTORY.md).

Clasificación por control de acceso **verificada** (primera pasada por `grep` produjo
falsos positivos; se corrigió tras leer `lib/admin-auth.ts` y `lib/auth-middleware.ts`,
que exponen `withAuth`, `withAuthAndRole`, `withOwnerAuth`, `requireOwnerAccess`,
`requireAuth`, `requireShopAccess`, `requireRole`):

| Control | Rutas |
|---|---|
| Sesión (`requireAuth`/`withAuth`/`requireShopAccess`/`requireRole`) | 57 |
| Admin (`withOwnerAuth`/`requireOwnerAccess`) | 7 |
| Cron (`CRON_SECRET`) | 10 |
| Interno (`INTERNAL_API_KEY`) | 2 |
| Firma de webhook | 2 |
| Público por diseño | 16 |

Las 16 públicas se han revisado una a una; ninguna resultó ser una fuga abierta:

- `auth/send-otp`, `auth/verify-otp`, `whatsapp/verify/{send,check}` — públicas por
  necesidad (pre-sesión). **Pendiente T06:** confirmar rate limit y no enumerabilidad.
- `stripe/webhook` — verifica `stripe-signature` vía `constructWebhookEvent`. Correcto.
- `whatsapp/callback`, `facebook/*` — callbacks/obligaciones de proveedor.
- `calendar/feed/[token]` — token ICS por shop, exige ≥16 caracteres y responde 404 ante
  token inválido. Correcto por diseño.
- `health`, `founders/status`, `exchange-rate`, `demo/chat`, `places/*` — públicas;
  `demo/chat` y `places/*` quedan señaladas para cuotas antiabuso en T06.

> **Importante:** esta clasificación demuestra que existe *una* llamada a un guard en el
> fichero. **No** demuestra que el guard cubra todos los métodos exportados, ni que el
> alcance de tenant sea correcto. Esa verificación es T04/T05 con pruebas negativas
> reales (A/B), y **no se declara hecha**.

---

## 4. Discrepancias y decisiones pendientes

Registradas en [DECISIONS.md](DECISIONS.md). Resumen de lo detectado en código:

| Tema | Estado medido | Efecto |
|---|---|---|
| Pricing | Código usa `FREE/SOLO/TEAM/BUSINESS`; tests saltados asumen `PROFESSIONAL/ENTERPRISE`; el plan cita `STARTER/CLINIC/CLINIC PRO` | Sin decisión del propietario. Staging mantiene los actuales; producción bloqueada |
| Nicho | `app/page.tsx` mezclaba IDs de clínica con copy de barbería (corregido) | Ver §5 |
| Entidad vendedora, países, menores, política de audio | **No determinados en código** | `external_dependency`; ningún mercado se abre |
| Node/runtime | Sin `engines` ni `.node-version` | T01 |

---

## 5. Corrección aplicada en esta entrega

Única corrección de código. Detalle y verificación en
[STATUS.md](STATUS.md#t01-parcial).

`app/page.tsx` declaraba las tres tarjetas de nicho con identificadores inexistentes
(`BarberIcon`, `HybridIcon`) y con copy de barbería heredado de Domicita, emparejado con
IDs de `ShopType` de clínica:

| ID enviado | Etiqueta mostrada (antes) | Etiqueta (ahora) |
|---|---|---|
| `DENTAL_CLINIC` | «Barbería» | «Clínica Dental» |
| `AESTHETIC_CENTER` | «Salón de belleza» | «Centro de Estética» |
| `THERAPY_CENTER` | «Salón unisex» | «Centro de Terapia» |

Además del fallo de build, era un defecto de producto: quien pulsaba «Barbería» iniciaba
el alta como clínica dental. Las etiquetas nuevas se han tomado de
`components/onboarding/NicheSelector.tsx`, que es la fuente canónica del vocabulario de
nicho usada por el onboarding; no se ha inventado terminología.

Protegido por `tests/unit/landing-niches.test.ts` (5 tests). Se verificó que la prueba
**falla** (4/5) al reintroducir el defecto y **pasa** tras la corrección.

---

## 6. Qué NO demuestra este baseline

- No se ha ejecutado ninguna migración, ni contra producción ni contra copia.
- No se ha verificado aislamiento entre tenants con pruebas negativas reales.
- No se ha contactado ningún proveedor externo, enviado mensajes ni realizado cobros.
- No se han leído ni impreso secretos; no se ha ejecutado E2E ni integración.
- Ningún mercado queda habilitado; todos siguen `research_required`.
