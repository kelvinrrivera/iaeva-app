# Subencargados e inventario de proveedores

**Fecha:** 2026-09-22 · **Autor:** Claude Code (T20)

> **Este documento NO es un registro de subencargados válido.** Es el inventario técnico
> de qué proveedores toca el código y con qué datos, extraído de `package.json` y del
> propio código. Los campos jurídicos —contrato, DPA, mecanismo de transferencia, región
> efectiva— están **sin verificar**: dependen de D-06, que exige que el propietario aporte
> los contratos vigentes.
>
> Publicar esto como registro de actividades sería afirmar algo no comprobado.

## Qué se ha verificado y qué no

| Columna | Origen |
|---|---|
| Proveedor, función, datos que recibe | **Verificado en el código** |
| Contrato/DPA, región, retención, entrenamiento | **Sin verificar** — requiere D-06 |

## Inventario

### Tratan datos de paciente

| Proveedor | Función | Datos que recibe | Contrato | Región |
|---|---|---|---|---|
| **Meta (WhatsApp Cloud API)** | Canal de mensajería | Teléfono, contenido de mensajes, audio | Sin verificar | Sin verificar |
| **Twilio** | Canal alternativo | Teléfono, contenido de mensajes | Sin verificar | Sin verificar |
| **Deepgram** | Transcripción de notas de voz | **Audio del paciente** — puede contener el motivo de consulta | Sin verificar | Sin verificar |
| **OpenAI** | Modelo del agente | Contenido de la conversación, contexto de la clínica | Sin verificar | Sin verificar |
| **Google (Gemini)** | Modelo alternativo | Ídem | Sin verificar | Sin verificar |
| **Supabase** | Base de datos y autenticación | **Todo**: pacientes, citas, conversaciones | Sin verificar | Sin verificar |
| **Google Calendar** | Sincronización de agenda | Citas; hoy con nombre y servicio (ver DEF-016 para ICS) | Sin verificar | Sin verificar |
| **Healthatom (Dentalink, Medilink)** | Programa de gestión de la clínica, si lo conecta | Nombre, teléfono y hora de la cita. Es proveedor de la clínica, no de IAEVA: el token y el contrato son suyos | De la clínica | Sin verificar |

### No deberían tratar datos de paciente

| Proveedor | Función | Riesgo a comprobar |
|---|---|---|
| **Sentry** | Errores | Un error puede arrastrar contenido en su payload. Ver DEF-006; falta revisar replay y captura (pendiente T06) |
| **Upstash (Redis)** | Rate limit | Claves derivadas de IP/teléfono |
| **Resend** | Email transaccional | Correos del personal |
| **Vercel** | Alojamiento | Logs de petición |
| **Stripe** | Facturación del SaaS | Datos de la clínica, **no** de pacientes |

## Lo que falta para cada uno (D-06)

1. Contrato y DPA vigentes, con fecha y firmante.
2. Región de **almacenamiento** y de **procesamiento** — no son lo mismo.
3. Acceso de soporte remoto: quién, desde dónde, con qué registro.
4. Retención **por endpoint**: el plan advierte que «no equiparar "no entrenar" a "no
   almacenar"».
5. Uso para entrenamiento y cómo desactivarlo; qué endpoints lo admiten.
6. Subencargados propios de cada proveedor.
7. Mecanismo de transferencia aplicable por relación y flujo.

## Puntos que conviene mirar primero

- **Deepgram recibe audio de pacientes.** Es el flujo con dato más sensible: una nota de
  voz a una clínica suele explicar el motivo de consulta. Su retención y su uso para
  entrenamiento son la primera pregunta.
- **Supabase para PR/VI**: si HIPAA aplica, exige BAA, que Supabase condiciona a un
  add-on específico (03-CUMPLIMIENTO §5).
- **El modelo cambia el mapa de datos.** Cambiar de proveedor de LLM no es una decisión
  solo técnica: modifica a quién se envían las conversaciones. El plan lo marca como
  evaluación nueva (OPS-02).
