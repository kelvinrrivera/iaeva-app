# Recuperación ante desastre

> **Estado: NO ENSAYADO.** Este documento describe qué habría que hacer, no qué se ha
> comprobado que funciona. RPO y RTO están **sin medir**.
>
> Se escribe así a propósito: un plan de recuperación no ensayado da una falsa sensación de
> cobertura, y el momento de descubrir que no funciona no puede ser durante el desastre.

## Dónde viven los datos

| | Dónde | Copia |
|---|---|---|
| Base de datos | Supabase (PostgreSQL) | Backups automáticos de Supabase — **retención sin verificar** |
| Secretos de proveedor | Misma base, **cifrados** (DEF-007) | Requieren `SECRET_ENCRYPTION_KEYS` para leerse |
| Código del SaaS | GitHub `iaeva-app` | |
| Código de la landing | GitHub `iaeva_web`, rama de respaldo | Rescatado el 2026-09-23: **no estaba commiteado** |

## El punto que más fácil se pasa por alto

**Restaurar la base no basta.** Los secretos de proveedor están cifrados con
`SECRET_ENCRYPTION_KEYS`; si esa clave se pierde, la restauración devuelve filas ilegibles
y **ninguna clínica puede enviar mensajes**.

La clave vive hoy en `.env.local` y en el entorno de despliegue. **No hay copia en un
gestor de secretos.** Es la dependencia más frágil de todo el sistema y no depende de
código: depende de que alguien la guarde en otro sitio.

## Qué habría que comprobar en un ensayo

El plan lo dice: «no solo que PostgreSQL arranca».

1. **Permisos y membresías** — ¿puede entrar la gente correcta?
2. **Secretos** — ¿se descifran los tokens de proveedor?
3. **Outbox** — ¿hay mensajes a medias? ¿se reenvían los `unknown` por error?
4. **Citas** — ¿sigue vigente la restricción de solapamiento?
5. **Auditoría y consentimientos** — ¿está el historial que permite responder a un paciente?
6. **Tombstones de supresión** — **el más importante**: si se restaura un backup anterior a
   una supresión, los datos borrados vuelven. Sin reaplicar las supresiones, se incumple
   una solicitud ya atendida sin que nadie se entere.

Ese último punto no tiene implementación (T19 lo declara pendiente).

## Objetivos propuestos, sin medir

| | Propuesto | Real |
|---|---|---|
| **RPO** (datos que se pueden perder) | ≤ 1 hora | Sin medir |
| **RTO** (tiempo hasta restaurar) | ≤ 4 horas | Sin medir |

No se presentan como compromisos: son puntos de partida para el primer ensayo.

## Lo que sí está resuelto

- **Migraciones reproducibles**: un clon limpio aplica el esquema desde cero, verificado
  en cada ejecución de la suite de integración (crea y destruye una base por corrida).
- **Kill switches** (T29): permiten detener funciones durante la recuperación sin apagar el
  servicio entero.
