# Autorización del canal de bandeja (T46)

**Estado:** ✅ **aplicada** en producción el 2026-09-24. Verificada con
`npx tsx scripts/verify-schema.ts`.

Este documento se conserva porque hay que volver a aplicarla en cualquier proyecto nuevo de
Supabase (entorno de pruebas, réplica, migración de proyecto), y porque el apartado sobre
`ALTER TABLE` explica un error que cuesta horas.

## Por qué no está en una migración

`realtime.messages` pertenece al rol `supabase_realtime_admin`. Crear la política **sí** se
puede como `postgres`; lo que no se puede es ejecutar `ALTER TABLE` sobre ella (ver el aviso
más abajo).

Aun así no va en una migración, por dos motivos: vive en el esquema `realtime`, que es de
Supabase y no de la aplicación, y un `CREATE POLICY` ahí dentro convertiría cada despliegue
en algo que depende de permisos sobre un esquema ajeno.

Por eso la migración `20260924000008` solo **verifica y avisa**, y
`lib/inbox/realtime-guard.ts` mantiene el tiempo real apagado mientras la política no
exista: falla cerrado.

## Por qué hace falta

El plan lo dice literalmente: *«nombre de canal aleatorio o filtro shopId no sustituyen
autorización»*.

El canal se llama `private-inbox:<shopId>`. Ese nombre viaja en cada suscripción, así que
no es un secreto. La clave anónima de Supabase es pública por definición — está en el
JavaScript del navegador. Sin política, **cualquiera que conozca el id de una clínica puede
escuchar sus eventos de conversación**.

Los eventos no llevan el texto de los mensajes (ver `lib/inbox/events.ts`), así que la
filtración sería de metadatos: quién escribe, cuándo, con qué frecuencia. En una clínica de
salud eso ya es un dato sensible — revela que una persona concreta está en contacto con un
centro médico concreto.

## SQL a aplicar

Panel de Supabase → **SQL Editor** → pegar y ejecutar:

```sql
DROP POLICY IF EXISTS "inbox_channel_read" ON realtime.messages;

CREATE POLICY "inbox_channel_read"
ON realtime.messages
FOR SELECT
TO authenticated
USING (
  (SELECT realtime.topic()) LIKE 'private-inbox:%'
  AND EXISTS (
    SELECT 1
    FROM "Membership" m
    WHERE m."userId" = auth.uid()::text
      AND m."shopId" = substring((SELECT realtime.topic()) from 'private-inbox:(.*)')
      AND m."status" = 'ACTIVE'
      AND m."role"::text IN ('SUPER_ADMIN', 'ORG_ADMIN', 'TEAM_LEADER', 'PROFESSIONAL', 'RECEPTIONIST')
  )
);
```

### ⚠️ No añadas `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`

**RLS ya viene activado** en `realtime.messages`; Supabase lo documenta expresamente. Esa
línea no hace falta, y como la tabla pertenece a `supabase_realtime_admin`, **falla con
`42501: must be owner of table messages` y aborta la transacción entera** — arrastrando el
`CREATE POLICY`, que sí tienes permiso para ejecutar.

Es lo que hizo creer que la política no se podía aplicar desde aquí. Sí se puede: el
bloqueo lo causaba una línea defensiva que sobraba. Falla igual en el SQL Editor del panel
y por conexión directa, porque ambos corren como `postgres`.

**`realtime.topic()` va envuelto en un subquery** (`(SELECT realtime.topic())`). Es la forma
que documenta Supabase: PostgreSQL la evalúa una vez por consulta en lugar de una vez por
fila, y en una política que se evalúa en cada mensaje eso se nota.

**No se crea política de INSERT para `authenticated`.** Publicar lo hace el servidor con su
propia credencial. Sin política de escritura, un cliente no puede inyectar eventos falsos
en el canal de su propia clínica — por ejemplo, un «mensaje nuevo» que no existe.

## Cómo verificar que quedó aplicada

```sql
SELECT policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'realtime' AND tablename = 'messages';
```

Debe aparecer `inbox_channel_read` con `cmd = SELECT`.

La aplicación lo comprueba sola: `checkRealtimeAuthorization()` consulta `pg_policies` en
cada arranque. No se fía de una variable de entorno, porque una variable que diga «ya está
puesta» solo prueba que alguien la escribió.

## Qué comprobar después de aplicarla

1. Dos navegadores con sesiones de **clínicas distintas**. Un mensaje en la clínica A no
   debe producir ningún evento en la sesión de B.
2. Revocar la membresía de una sesión abierta. Los eventos deben dejar de llegarle sin
   necesidad de que cierre sesión.
3. Una sesión sin membresía activa no debe poder suscribirse.

El punto 2 es el que suele fallar: si la política cacheara la membresía, revocar un acceso
no surtiría efecto hasta que caducara el token. Por eso el `EXISTS` se evalúa en cada
mensaje.
