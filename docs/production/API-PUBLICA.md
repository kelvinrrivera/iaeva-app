# API pública v1

La API sirve para que el proveedor del software de gestión de una clínica conecte su sistema con IAEVA. IAEVA no se integra con cada sistema: es el proveedor quien hace la integración.

- Documentación pública: `/developers`. La genera `lib/public-api/spec.ts`.
- OpenAPI: `/api/v1/openapi.json`, generado desde la misma fuente.
- La prueba `tests/unit/public-api-spec.test.ts` falla si una ruta documentada no existe.

## Piezas

| Pieza | Dónde |
|---|---|
| Rutas | `app/api/v1/*` |
| Autenticación, errores y paginación | `lib/public-api/http.ts` |
| Claves | `lib/public-api/keys.ts` |
| Representación pública (contrato) | `lib/public-api/serialize.ts` |
| Citas | `lib/public-api/appointments.ts` |
| Webhooks salientes | `lib/public-api/webhooks.ts` + cron `deliver-webhooks` |
| Panel (Ajustes → Integraciones) | `components/dashboard/settings/IntegrationsTab.tsx`, `app/api/integrations/*` |

### Autenticación
- Las claves `iaeva_sk_…` se guardan solo como SHA-256.
- Cada clave pertenece a una clínica, que se deduce de la clave.
- Permisos: `read` y `write`.
- Límite: 120 peticiones por minuto por clave.

### Avisos (webhooks)
- Los encolan triggers de Postgres sobre `Appointment` y `Client`, definidos en la migración `20261214000002_public_api`. Ninguna vía de escritura puede saltárselos.
- El origen del cambio se marca con `set_config('iaeva.source','api',true)`, desde `withApiSource`. Así el integrador puede ignorar los cambios que hizo él mismo.
- El cuerpo se construye en el momento del envío, con el estado vigente del recurso.
- La firma va en la cabecera `IAEVA-Signature: t=…,v1=HMAC-SHA256("t.cuerpo")`.
- Reintentos:
  - esperas de 1 min, 5 min, 30 min, 2 h, 6 h, 12 h y 24 h;
  - después de esos 8 intentos, la entrega queda en `failed`;
  - un endpoint con 50 fallos seguidos se desactiva.
- Seguridad de las URL:
  - solo se aceptan URL https a dominios públicos;
  - el DNS se vuelve a comprobar antes de cada envío;
  - no se siguen redirecciones.
- El cron de limpieza borra las entregas cerradas con más de 30 días.

## Operación

1. Aplicar la migración `20261214000002_public_api`.
2. Programar en Supabase el cron `iaeva-deliver-webhooks` (cada minuto; está en `supabase/cron.sql`). Sin él, los avisos se encolan pero no se envían.

## Fuera de la v1

- Preguntas frecuentes (FAQ): tienen un flujo de aprobación y no se pueden escribir por la API.
- Datos clínicos: la API no los expone ni los acepta. `assistant_notes` llega al modelo de IA, y la documentación prohíbe usarlo para datos clínicos.
