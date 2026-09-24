# Registro de transferencias

**Estado: ninguna transferencia está autorizada.** Este documento inventaría **a dónde
viajan los datos en el código actual**, no qué está permitido. La autorización la da
`approvedProviders` del mercado correspondiente, y hoy está vacío en los 53 mercados.

> **Qué verifica este documento y qué no.**
> Las columnas «Proveedor», «Qué sale» y «Desde dónde» están **verificadas en el código**:
> salen de leer las llamadas reales. Las columnas «Región» y «Base de la transferencia»
> están **sin verificar** y requieren D-06 más asesoría local. No se rellenan con una
> suposición razonable: un dato inventado aquí es peor que un hueco, porque un hueco se ve.

---

## 1. Transferencias que ocurren hoy en el código

| Proveedor | Qué sale | Desde dónde | Región | Base |
|---|---|---|---|---|
| **Meta** (WhatsApp Cloud API) | Teléfono, texto del mensaje, audio | `lib/whatsapp/sender.ts`, webhook | Sin verificar | Sin verificar |
| **Deepgram** | **Audio del paciente** | `lib/whatsapp/voice-transcriber.ts` | Sin verificar | Sin verificar |
| **OpenAI / Gemini** | Contenido de la conversación, contexto de la clínica | `lib/whatsapp/agent/*` | Sin verificar | Sin verificar |
| **Supabase** | **Todo** (es el almacén principal) | `lib/db.ts` | Sin verificar | Sin verificar |
| **Google Calendar** | Horas de cita, sin nombre ni tratamiento (DEF-016) | `lib/integrations/google-calendar.ts` | Sin verificar | Sin verificar |
| **Stripe** | Contacto de facturación de la **clínica** | `lib/stripe/*` | Sin verificar | No aplica: no recibe datos de pacientes |

## 2. La de mayor riesgo

**Deepgram recibe audio sin procesar.** Una nota de voz puede contener el motivo de
consulta dicho en voz alta, que es un dato de salud en su forma más directa. Tres cosas
pendientes, ninguna resuelta:

- región de procesamiento — sin verificar;
- opción contractual de no entrenamiento — sin verificar;
- retención en el proveedor — sin verificar. La política **propia** es borrar el audio tras
  transcribir o a las 24 h (`config/retention.json`), pero eso no gobierna la copia que
  tenga el proveedor.

## 3. Lo que impide que ocurran sin autorización

`lib/privacy/providers.ts` → `selectProvider(scope, capability)`.

Devuelve un proveedor **o un rechazo**, sin camino de fallback. Un mercado desconocido, una
capacidad no declarada o un proveedor fuera de `approvedProviders` producen rechazo con
motivo.

Hoy **rechaza siempre**, porque ningún mercado tiene proveedores aprobados. Verificado en
`tests/integration/retention.test.ts` (28 pruebas), incluido que pedir explícitamente un
proveedor concreto tampoco lo autoriza: el fallback explícito es tan peligroso como el
implícito.

**Límite honesto:** `selectProvider` existe y está probado, pero **los caminos de envío
actuales todavía no lo consultan**. Conectarlo exige revisar cada llamada saliente, y
mientras no se haga, el control es una garantía disponible y no una garantía aplicada.

## 3b. Medidas aplicadas que reducen el alcance (2026-09-23)

Tres proveedores han dejado de recibir datos personales **por medida técnica**, no por
contrato. Es el trabajo que no dependía de D-06:

| Proveedor | Antes | Ahora |
|---|---|---|
| **Sentry** | Sin `beforeSend`: cada excepción viajaba entera —cuerpo del webhook con el mensaje del paciente, teléfono, token de cabecera— | `scrubSentryEvent` en los tres entornos. Verificado con un evento realista de webhook fallido: no sale contenido, ni nombre, ni teléfono, ni credenciales |
| **Upstash** | Teléfono en claro como clave: `send-otp:phone:18095551234`. Su base sería un padrón de quién usa el sistema | Hash con sal. Mismo número → misma clave, así que el límite sigue contando |
| **Resend** | Sin inventariar | Inventariado. Solo correo al equipo de la clínica; no se escribe a pacientes |

**Matiz importante:** `receivesPatientData: false` en estos tres significa «el código impide
que los reciba», no «no podrían recibirlos». Si alguien quita el saneado, vuelven a la
categoría anterior — por eso hay 24 pruebas que fallarían.

**LLM:** el agente usa **solo OpenAI** (`lib/whatsapp/agent/run.ts`). Gemini figura en el
inventario porque el SDK está instalado, pero el agente no lo invoca. Reducir a un solo
proveedor de modelo es una decisión que simplifica D-06 y conviene mantener.

## 4. Lo que falta, y de quién depende

| Pendiente | Responsable |
|---|---|
| **DPA con Supabase y Meta** (los dos imprescindibles) | Propietario (D-06) |
| DPA con Deepgram — **solo si se activa transcripción de voz** | Propietario (D-06) |
| Región de procesamiento de Supabase, Meta y OpenAI | Propietario (D-06) |
| Retención cero / no entrenamiento en OpenAI, por endpoint | Propietario (cuenta empresarial) |
| Base jurídica de cada transferencia | Asesor local por mercado |
| Opciones de no entrenamiento y retención cero, por endpoint | Propietario + Claude (verificar en documentación del proveedor) |
| Conectar `selectProvider` a los caminos de envío | Claude |

Ninguna de estas casillas se marca por haber escrito este documento.
