# Capacidad

> **Estado:** consultas del camino crítico **medidas** contra PostgreSQL con volumen
> sintético. Lo que **no** se ha hecho: pruebas de carga de extremo a extremo, medición de
> conexiones concurrentes, ni cold starts en el entorno de despliegue real. Un `EXPLAIN`
> dice cómo se comporta una consulta, no cuántos usuarios aguanta el sistema.

## Lo medido (2026-09-24)

PostgreSQL local, datos sintéticos, sin PHI.

| Consulta | Volumen | Antes | Después |
|---|---|---|---|
| Reclamar mensaje de la outbox | 200.000 msg / 5.000 pendientes | **35 ms** | **0,016 ms** |
| Ídem, cola atascada | 50.000 pendientes | ~350 ms (proyectado) | **0,013 ms** |
| Disponibilidad de un profesional | 100.000 citas | **0,7 ms** | sin cambios |
| Seguimientos vencidos de una clínica | 50.000 inscripciones | **0,012 ms** | sin cambios |

### El hallazgo

`claimOutboxMessage` usaba un patrón que **empeora con la cola**: recuperaba las 5.000 filas
candidatas y las ordenaba en memoria para devolver **una**.

```
Bitmap Heap Scan ... rows=5000  →  Sort (top-N heapsort)  →  LIMIT 1
Execution Time: 35.047 ms
```

El índice `(status, nextAttemptAt)` servía para filtrar pero no para ordenar. Con un índice
**parcial ordenado por `createdAt`**, el planificador lee en orden y para en el primero.

Lo que importa no es el 35 ms: es que **no degradaba de forma lineal justo cuando más
rápido hay que vaciar la cola**. Con 50.000 pendientes —el escenario de incidente que T29
quiere simular— habría tardado unos 350 ms por mensaje, mientras la cola sigue creciendo.

### Lo que ya estaba bien

Disponibilidad y seguimientos usan índices compuestos correctos. No se tocaron: un índice de
más tiene coste en cada escritura.

## Lo que falta, y por qué no se puede medir todavía

| Pendiente | Requiere |
|---|---|
| Conexiones concurrentes máximas | Entorno de despliegue real (Vercel + Supabase) |
| Cold starts de funciones | Ídem |
| Comportamiento bajo backpressure | Carga sostenida contra el entorno real |
| Coste por conversación | Facturación real de OpenAI y Meta |

**Las pruebas de carga se harán con proveedores simulados**, nunca enviando miles de
WhatsApps reales: el plan lo prohíbe y el destinatario sería una persona.
