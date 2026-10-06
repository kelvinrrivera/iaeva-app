# Respuesta a incidentes

> **Estado:** procedimiento escrito, **sin ensayar**. El plan (T29) exige que cada alarma
> se dispare y se cierre en un simulacro; eso no se ha hecho. Un procedimiento no ensayado
> es una intención, no una capacidad — y conviene saberlo antes de necesitarlo.

## Lo primero: parar sin apagarlo todo

`lib/monitoring/kill-switch.ts` permite detener una función concreta sin dejar a los
pacientes sin servicio.

```ts
await activateKillSwitch(prisma, {
  feature: 'marketing',              // no 'whatsapp_send'
  scope:   { kind: 'shop', shopId }, // el ámbito más pequeño que resuelva
  reason:  'Plantilla con precio incorrecto',
  activatedBy: 'nombre.persona',
});
```

**Usa el ámbito más específico que resuelva el incidente.** Apagar de más tiene coste para
pacientes que no tienen nada que ver: alguien que espera confirmación de su cita de mañana
no debería perderla porque una plantilla promocional esté mal.

| Ámbito | Cuándo |
|---|---|
| `shop` | El problema es de una clínica: sus credenciales, su configuración |
| `market` | El problema es regulatorio o afecta al proveedor en ese país |
| `global` | El problema es del producto |

**Lo que nunca se detiene:** `privacy_request`, `data_export`, `incident_response`,
`support`. Está impuesto en código, no por convención: un interruptor que impidiera
ejercer una supresión convertiría una emergencia en dos.

## Secuencia

El orden importa, y el segundo paso es el que más se salta:

1. **Detectar** — alerta, aviso de una clínica, o algo raro en el panel.
2. **Contener** — kill switch del ámbito mínimo. Antes de investigar.
3. **Preservar evidencia** — capturar estado **antes** de arreglar. Un arreglo rápido borra
   la información que explica qué pasó, y sin ella el postmortem es una conjetura.
4. **Evaluar el alcance** — qué datos, de cuántas personas, en qué jurisdicción.
5. **Decidir comunicación** — ver más abajo.
6. **Recuperar** — desactivar el interruptor **con motivo**, que deja constancia de que se
   comprobó algo antes de reanudar.
7. **Postmortem** — qué falló, por qué no se detectó antes, qué lo impide en el futuro.

## Comunicación: lo que NO se hace automáticamente

El plan es explícito: **no notificar a autoridades automáticamente con datos sin revisar**.

Los plazos de notificación de brechas varían por jurisdicción y dependen de si hay riesgo
para las personas afectadas. Notificar de más, con datos preliminares equivocados, crea un
expediente sobre una evaluación que luego resulta errónea.

**Quien decide notificar es una persona, con asesoría local.** Este documento no fija
plazos porque fijarlos aquí sería presentarlos como verificados, y no lo están (D-03,
D-06 siguen abiertas).

## Incidentes de canal de WhatsApp (T43)

El sistema los abre y los cierra solo. **Se abren por causa, no por consulta**: cien
chequeos con el mismo token revocado son un incidente que lleva cien ciclos fallando, no
cien incidentes. Se ven en **Estado de WhatsApp** (`/dashboard/channel`) y llega un aviso
al abrirse, no mientras siguen abiertos — un aviso que llega cada hora deja de leerse.

| Causa | Qué significa | ¿Bloquea el envío? | Quién lo resuelve |
|---|---|---|---|
| `token_revoked` | El acceso a Meta caducó o se revocó | **Sí** | La clínica: reconectar desde Ajustes |
| `number_restricted` | Meta limitó el número | **Sí** | Soporte + Meta Business Manager |
| `not_configured` | No hay número conectado | **Sí** | La clínica: conectar WhatsApp |
| `template_rejected` | Meta rechazó o pausó una plantilla | No | Soporte: corregir y reenviar a aprobación |
| `payment_missing` | Falta método de pago en Meta | No | La clínica: añadirlo en Meta |
| `not_verified` | Negocio sin verificar | No | La clínica: verificar en Meta |
| `subscription_lost` | El webhook dejó de estar suscrito | No | Se repara solo en el siguiente ciclo |
| `transport_down` | No se pudo contactar con Meta | No | **Nada**: se reintenta solo |

### Por qué tres causas no bloquean aunque parezca que deberían

**`transport_down`.** No saber si Meta responde no es saber que el canal está restringido.
Bloquear por un corte de red dejaría a los pacientes sin recordatorios por algo que se
arregla solo; ese caso lo cubre el reintento del outbox.

**`payment_missing` y `not_verified`.** Limitan el envío **proactivo**, pero responder
dentro de la ventana de 24 h sigue funcionando. Cortarlo dejaría pacientes sin respuesta
por un problema de facturación.

### Cerrar un incidente

**Solo con evidencia.** Un chequeo posterior tiene que comprobar que esa causa concreta
desapareció; la base lo impone (`ChannelIncident_resolved_has_evidence`). Un chequeo que
**falló** no cierra nada: no se observó la ausencia de la causa, se observó la ausencia de
respuesta.

No hay forma de cerrar un incidente «porque ya han pasado horas». Si uno sigue abierto y
el problema está resuelto, fuerza una comprobación desde el panel.

### Relación con los interruptores de emergencia

Son cosas distintas y conviene no confundirlas:

- un **incidente** lo abre el sistema al detectar un fallo;
- un **interruptor** lo activa una persona para parar algo a propósito.

Un interruptor de `whatsapp_send` para también los mensajes humanos de la bandeja: si se
paró el envío por un incidente, una respuesta manual no es la excepción, es exactamente lo
que se quiso parar.

---

## Escenarios que el plan exige simular

Ninguno se ha ensayado. Se listan con lo que habría que medir:

| Escenario | Qué medir |
|---|---|
| **Fuga entre tenants** | Tiempo hasta detección. ¿Lo detecta algo o hace falta un aviso externo? |
| **Credencial comprometida** | Tiempo hasta revocar. ¿Se puede rotar sin parar el servicio? |
| **Cola atascada** | ¿Cuánto tarda en notarse? T29 vigila la ausencia de ejecución, pero no la profundidad de la cola |
| **Caída del proveedor de modelo** | ¿Degrada a una respuesta útil o deja al paciente sin nada? |
| **Token de Meta revocado** | Tiempo hasta que la clínica lo ve en el panel. El cron corre cada hora |
| **Plantilla rechazada** | ¿Se detecta por el webhook antes de que falle un envío real? |

## Contactos

**Pendiente.** Requiere decisión del propietario sobre quién responde fuera de horario.
Un teléfono de guardia sin nadie detrás es peor que no tenerlo: da por cubierto algo que
no lo está.
