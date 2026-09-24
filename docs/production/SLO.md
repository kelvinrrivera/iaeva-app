# Objetivos de servicio

> **Estado:** propuestos, **no acordados ni medidos**. Son defaults de ingeniería para
> tener contra qué comparar, no compromisos con clientes. Un SLO que nadie mide es una
> cifra en un documento.

## Por qué estos y no otros

Los objetivos se eligen por **lo que le pasa al paciente cuando fallan**, no por lo que es
fácil de medir.

| Señal | Objetivo | Qué ocurre si falla |
|---|---|---|
| **Webhook de WhatsApp responde** | 99,5% | Meta reintenta y luego descarta: el mensaje del paciente se pierde sin que nadie lo sepa |
| **Latencia de respuesta del agente** | p95 < 8 s | Por encima, la gente escribe otra vez o abandona la conversación |
| **Edad del mensaje en cola** | p95 < 10 min | Un recordatorio que llega tarde es peor que no llegar: el paciente ya se organizó |
| **Ciclos de cron ejecutados** | 100% del plan | La ausencia no deja rastro. Es lo que `lib/monitoring/cron-health.ts` vigila |
| **Mensajes en estado `unknown`** | < 0,1% | Cada uno exige conciliación manual: no se sabe si el paciente recibió el mensaje |
| **Reservas duplicadas** | **0** | Dos pacientes a la misma hora. No es un porcentaje: es un absoluto |

## Lo que no se mide todavía

- **Coste por conversación** — el plan lo pide (T29, T42). Sin él no se sabe si un cliente
  es rentable.
- **Tasa de traspaso a persona** — cuántas conversaciones acaban necesitando a alguien. Es
  la medida real de si el asistente sirve.
- **No-shows evitados** — la cifra que la landing promete. **Se anuncia sin medirla**, por
  eso el texto dice «estimaciones basadas en modelos de uso».

Ese último punto conviene no perderlo de vista: hay una promesa comercial sin instrumento
que la respalde. T42 lo cubre.

## Errores que NO cuentan como fallo de servicio

Distinguirlos importa para no perseguir la cifra equivocada:

- **Rechazo por política** — un mensaje bloqueado por falta de consentimiento o por mercado
  cerrado es el sistema funcionando.
- **`SLOT_TAKEN`** — el hueco estaba ocupado. Es un resultado de negocio.
- **Interbloqueo reintentado con éxito** (DEF-034) — PostgreSQL haciendo su trabajo.
