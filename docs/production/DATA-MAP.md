# Mapa de datos

**Fecha:** 2026-09-22 · **Autor:** Claude Code (T20) · **Base:** esquema y código verificados

Qué datos guarda IAEVA, dónde y con qué categoría de retención. Complementa
[SUBPROCESSORS.md](SUBPROCESSORS.md), que cubre a quién se envían.

## Datos de paciente

| Dato | Dónde | Categoría | Plazo propuesto |
|---|---|---|---|
| Nombre y teléfono | `Client`, `Appointment.clientWhatsApp` | `appointments` | Sin plazo decidido |
| Conversación (texto) | `ChatHistory` | `chat_content` | 30 días |
| Audio de nota de voz | Meta (temporal) → Deepgram | `raw_audio` | 24 h máx. |
| Transcripción | `ChatHistory` | `chat_content` | 30 días |
| Citas | `Appointment`, `AppointmentService` | `appointments` | Sin plazo decidido |
| Consentimientos | `ConsentEvent` | `consent_events` | Sin plazo (es la prueba) |
| Solicitudes de derechos | `PrivacyRequest` | `privacy_requests` | Sin plazo (es la prueba) |

**El audio no se almacena en IAEVA.** Se descarga de Meta, se transcribe y se descarta; lo
que persiste es la transcripción. Eso reduce el riesgo pero **no lo elimina**: el audio
pasa por Deepgram, cuya retención está sin verificar (D-06).

## Datos de la clínica

| Dato | Dónde | Nota |
|---|---|---|
| Datos del negocio | `Shop` | — |
| Personal y roles | `User`, `Membership` | `Membership.status` permite revocar sin borrar |
| Credenciales de proveedor | `Shop.twilioAuthToken`, `metaAccessToken`, `googleCalendarRefreshToken` | ⚠️ **En texto plano** — [DEF-007](DEFECTS.md), abierto |
| Facturación | `Shop.stripe*` | `invoices` |
| Conexión con Dentalink o Medilink | `PmsConnection`, `PmsProfessional`, `PmsAppointmentLink` | Token cifrado. De cada cita, solo el número de cita y de ficha en su programa |

## Leads de la demo de IAEVA

| Dato | Dónde | Nota |
|---|---|---|
| Persona, WhatsApp, clínica, sucursales, web, sistema actual y país | `DemoLead` | IAEVA es responsable. Solo se ve en `/admin/leads`. Sin plazo decidido |
| Notas e historial comercial | `DemoLeadEvent` | Se borra con el lead |

Ante una solicitud de borrado: «Borrar lead» en su ficha. La cita de la demo es aparte y se
borra como la de cualquier paciente, en la clínica IAEVA.

## Operativos, sin contenido

| Dato | Dónde | Plazo propuesto |
|---|---|---|
| Eventos entrantes (solo identificadores) | `InboundEvent` | 90 días |
| Cola de salida | `OutboxMessage` | 90 días |
| Ejecuciones de cron | `CronRun` | 90 días |
| Uso por clínica | `UsageStats` | `operational_metadata` |

`InboundEvent` **no guarda el cuerpo del mensaje**: para deduplicar basta el identificador
del proveedor.

## Flujos donde el dato sale de IAEVA

1. **Mensaje entrante:** Meta → webhook → (si hay audio) Deepgram → modelo → respuesta.
2. **Recordatorio:** cron → outbox → Meta/Twilio.
3. **Sincronización de agenda:** IAEVA ↔ Google Calendar; IAEVA ↔ Dentalink o Medilink si la clínica
   lo conecta. A ellos va nombre, teléfono y hora de la cita. De ellos se lee qué horas están
   libres, el estado de las citas creadas aquí y, para no duplicar fichas, el nombre de quien
   tiene ese celular; ese nombre se compara y no se guarda.
4. **Errores:** aplicación → Sentry. Redactado en origen desde [DEF-006](DEFECTS.md), pero
   falta revisar replay y captura de payloads (T06).

## Advertencias

- **Un recordatorio de cita puede revelar salud** aun sin diagnóstico
  (03-CUMPLIMIENTO §3). El canal y la redacción importan.
- **Los plazos de este mapa no están confirmados jurídicamente.** Ver
  `config/retention.json`: todas las categorías tienen `legallyConfirmed: false`.
- **Las copias de seguridad de Supabase no están inventariadas.** Un borrado que no las
  alcance deja el dato vivo; el plan exige tombstones tras restaurar (PRIV-03). Pendiente.
