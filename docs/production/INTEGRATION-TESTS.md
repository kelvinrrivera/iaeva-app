# Suite de integración — cómo ejecutarla

Creada en T01. Antes de esto **no existía ninguna infraestructura de integración**, y sin
ella la matriz bloqueante de [05-VALIDACION](../superpowers/plans/2026-09-20-produccion-internacional/05-VALIDACION-Y-OPERACION.md)
(SEC-\*, BOOK-\*, BILL-\*, MSG-\*, PRIV-\*) no tenía forma de ejecutarse.

## Requisitos

PostgreSQL local. Verificado con **PostgreSQL 14.19 (Homebrew)**, que ya incluye
`btree_gist` (necesario para las restricciones de exclusión de BOOK-01).

```bash
pg_isready                # debe responder "accepting connections"
```

No hace falta Docker.

## Ejecución

```bash
INTEGRATION_DATABASE_URL="postgresql://$USER@localhost:5432/postgres" pnpm test:integration
```

La URL apunta a la base **de mantenimiento** (`postgres`). La suite no escribe en ella:
la usa solo para `CREATE DATABASE` / `DROP DATABASE` de su base efímera.

Incluir el usuario en la URL es necesario: sin él, Prisma falla con `P1010: User was
denied access`.

## Qué hace cada ejecución

1. Crea una base nueva `iaeva_test_<pid>_<aleatorio>`.
2. Aplica el esquema con `prisma db push --url <base efímera>`.
3. Sustituye todas las credenciales de proveedor por valores sintéticos.
4. Ejecuta las pruebas.
5. Cierra conexiones y destruye la base, **también si las pruebas fallan**.

Comprobado: tras varias corridas, incluidas fallidas,
`select count(*) from pg_database where datname like 'iaeva_test_%'` devuelve `0`.

## Protecciones (por qué no puede tocar producción)

`INTEGRATION_DATABASE_URL` es una variable **propia de la suite**. No se carga `.env` ni
`.env.local`, conforme al plan: «jamás usar `.env.local` del desarrollador
implícitamente».

`assertSafeDatabaseUrl()` aborta **antes de abrir conexión** si la URL:

- contiene marcadores de base gestionada — `supabase.co`, `neon.tech`,
  `rds.amazonaws.com`, `render.com`, `railway.app`, y otros;
- apunta a un host que no sea `localhost` / `127.0.0.1` / `::1`;
- usa un protocolo distinto de `postgres://`;
- está malformada.

Falla cerrado: lo que no se demuestre local, se rechaza. Comprobación real:

```
$ INTEGRATION_DATABASE_URL="postgresql://postgres:pw@db.fake123.supabase.co:5432/postgres" \
    pnpm test:integration
Error: Destino rechazado: la URL contiene "supabase.co", propio de una base gestionada.
```

El mensaje de rechazo **no incluye la contraseña** de la URL (fijado con un test).

Además, `neutraliseProviderCredentials()` sobrescribe Stripe, Meta, OpenAI y Supabase con
valores sintéticos, de modo que una prueba mal escrita falle con credencial inválida en
lugar de alcanzar un servicio real.

Estas protecciones están cubiertas por `tests/unit/integration-setup-guards.test.ts`
(14 tests) y se ejecutan con las unitarias, sin necesidad de base de datos.

## Cobertura actual

| ID matriz | Fichero | Estado |
|---|---|---|
| SEC-01 | `tests/integration/tenant-isolation.test.ts` | 6 pruebas, **pasan** |

Cubre el caso realista: dos clínicas con un paciente cuyo **teléfono coincide** y el
nombre es casi idéntico — donde un filtro de tenant olvidado pasa inadvertido porque los
datos «cuadran». Comprueba lectura, lectura por id ajeno, `updateMany`, `deleteMany` y
listado de citas.

### Lo que esta suite todavía NO demuestra

- **No prueba las rutas HTTP ni los guards de sesión.** Eso es T04 y exige levantar la
  aplicación. Aquí se fija el invariante de datos sobre el que se apoyan.
- **No prueba RLS.** Prisma se conecta con un rol propietario que lo evitaría; el propio
  plan advierte de ello (05-VALIDACION §7).
- **SEC-02 a SEC-06, BOOK-\*, BILL-\*, MSG-\*, PRIV-\*** siguen sin escribirse.

## Datos

Todos los fixtures son sintéticos. No se usan datos reales de pacientes, conforme a la
restricción del encargo.
