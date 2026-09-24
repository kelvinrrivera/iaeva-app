# Especificación de producción internacional IAEVA

Estado: propuesta de implementación basada en el encargo del usuario. Las decisiones comerciales/jurídicas pendientes quedan bloqueadas por configuración; no se consideran aprobadas.

## 1. Finalidad y límites

IAEVA contesta horarios, ubicación, catálogo administrativo, precios aprobados, disponibilidad, preparación no individualizada aprobada por la clínica y gestiona crear/cambiar/cancelar citas con confirmación. Ofrece un canal humano accesible y revela su naturaleza de IA.

No diagnostica, prescribe, interpreta resultados, estima gravedad, prioriza pacientes por síntomas, deniega atención por predicción, recomienda tratamiento personalizado ni asegura cobertura de un seguro. Una derivación conservadora ante texto preocupante no se presenta como triaje ni certifica ausencia de urgencia. Añadir cualquiera de esas funciones exige nueva evaluación jurídica, clínica y de producto antes de activarse.

La publicidad, demo, documentación, prompts y herramientas deben describir la misma finalidad. No basta un disclaimer si el comportamiento real hace otra cosa. No atribuirse certificación CE, HIPAA, ISO o cumplimiento universal sin evidencia correspondiente.

## 2. Identidades separadas

Persistir separadamente:

- Entidad contratante, país fiscal y países donde presta servicio.
- País y zona IANA de cada sede; no asumir que un país tiene un solo huso.
- Contexto del paciente declarado cuando sea necesario, sin recopilar nacionalidad por defecto.
- Idioma UI del empleado, idioma de conversación, variante regional, forma de tratamiento y preferencia de voz.
- Moneda del catálogo, moneda de facturación SaaS y moneda de presentación.
- Región de alojamiento, proveedores habilitados y jurisdicciones aplicables al tratamiento.

Prefijo telefónico e IP solo sugieren opciones. El usuario las confirma. Hablar español desde Puerto Rico no implica jurisdicción española; usar inglés en Madrid no elimina obligaciones europeas. La residencia del dato no elimina reglas de transferencia o acceso remoto.

## 3. Arquitectura objetivo

```text
Landing / Dashboard / WhatsApp
              │
     autenticación + firma + límites
              │
   resolución de tenant y política versionada
              │
 API administrativa / Orquestador IA
              │
 servicios de dominio autorizados
       ├─ agenda y disponibilidad
       ├─ suscripción, cuotas y precios
       ├─ derechos y retención
       └─ consentimiento y preferencias
              │
 PostgreSQL: transacción + auditoría + outbox
              │
 trabajador durable: entrega / reintentos / DLQ
              │
 adaptadores aprobados de Meta, Twilio, Calendar, email, LLM, ASR, TTS
```

Mantener monolito modular. No reescribir toda la aplicación ni migrar a microservicios. El trabajador puede desplegarse separado por los límites del hosting, compartiendo módulos de dominio; debe tener propietario operativo, SLA y región definidos.

## 4. Estructura de módulos propuesta

| Módulo nuevo | Responsabilidad | Adaptar desde |
|---|---|---|
| `lib/tenancy/{context,repository,permissions}.ts` | Contexto validado, alcance tenant y permisos | `lib/auth-middleware.ts`, `lib/admin-auth.ts` |
| `lib/booking/{service,availability,time}.ts` | Regla única de reservas | rutas appointments, herramientas del agente y slot-optimizer |
| `lib/billing/{catalog,entitlements,ledger}.ts` | Catálogo, autorizaciones, cuotas monetarias | `lib/plan-enforcement.ts`, `lib/stripe/*` |
| `lib/messaging/{inbox,outbox,dispatcher}.ts` | Entrega durable y deduplicación | sender, webhooks y scheduler |
| `lib/compliance/{types,registry,resolve,gate}.ts` | Políticas de mercado ejecutables | no hay equivalente integral |
| `lib/privacy/{consent,requests,retention,redaction}.ts` | Finalidades, derechos y minimización | borrado Meta, logs y cleanup |
| `lib/ai/{policy,router,provenance,disclosure}.ts` | Límite de acciones y proveedor aprobado | agent/run y system-prompt |
| `lib/localization/{types,resolve,format,profiles}.ts` | Idioma, trato, formatos y cultura | cultural-context, jerga-defaults, terminology |
| `lib/audio/{asr,tts,policy}.ts` | Audio seguro y acento validado | voice-transcriber |
| `workers/{messages,privacy,jobs}.ts` | Trabajos durables | tareas cron actuales |

Las fachadas antiguas delegan durante la transición y se retiran solo tras migrar todos los llamadores. Inventariar las 94 rutas; una ruta legacy no puede saltarse los servicios nuevos.

## 5. Contratos de dominio

Código contractual de referencia; implementar validación runtime con Zod además de tipos. Los identificadores son opacos y no se aceptan del modelo como autorización.

```ts
export type Feature = 'booking' | 'whatsapp' | 'marketing' | 'asr' | 'tts';
export type Region = 'EU' | 'AMERICAS'; // etiquetas de despliegue, no garantía legal
export type GateDecision = { allowed: boolean; reasonCodes: string[]; policyVersion: string };
export interface TenantContext {
  tenantId: string;
  actor: { kind: 'user' | 'patient' | 'worker'; id: string };
  permissions: string[];
  requestId: string;
  dataRegion: Region;
}
export interface Money { amountMinor: string; currency: string }
export interface BookingCommand {
  locationId: string; professionalId: string; serviceIds: string[];
  clientId: string; localDate: string; localTime: string; timeZone: string;
  disambiguation?: 'earlier' | 'later';
  idempotencyKey: string; confirmationToken: string;
}
export type BookingResult =
  | { ok: true; appointmentId: string; startsAt: string; endsAt: string }
  | { ok: false; code: 'SLOT_TAKEN' | 'INVALID_TIME' | 'FORBIDDEN' | 'NOT_CONFIRMED' | 'POLICY_BLOCKED' };
export interface ReleaseScope {
  market: string; jurisdictionIds: string[]; niche: string;
  locale: string; features: Feature[]; providerConfigVersion: string;
}
```

`resolveTenant(request)` produce TenantContext desde credenciales verificadas, membresía activa y sede autorizada. `createBooking(context, command): Promise<BookingResult>` recalcula duración, precio y horario; el cliente no decide estos valores. `evaluateMarket(scope, now): GateDecision` falla cerrado para venta/alta nueva si no hay aprobación vigente. `authorizeUsage(context, feature, operationId)` reserva cuota atómicamente; una reconciliación posterior confirma/libera según semántica documentada.

No usar tipos string libres para regiones efectivas/proveedores en producción: el registro aprobado los enumera, comprueba formatos y rechaza valores desconocidos.

## 6. Datos y migraciones

Conservar Shop como tenant por compatibilidad. Añadir modelos con migraciones revisadas:

- `TenantPolicy`: shopId único, policyVersion, jurisdictionIds, dataRegion, onboardingState; no guardar secretos.
- `LocalePreference`: shop/client/staff según ámbito, BCP47, regionCode opcional, addressForm, voiceProfileId opcional, source y updatedAt.
- `MarketApproval`: alcance exacto, version, evidenceRef, reviewedAt, reviewDueAt, estado y aprobadores; solo administrador con doble revisión.
- `ProcessingPurpose` / `ConsentEvent`: finalidad, base aprobada, versión de aviso, acción explícita cuando corresponda, alcance y revocación. ConsentEvent append-only minimizado; no equiparar todos los tratamientos a consentimiento.
- `PrivacyRequest` / `DeletionJob`: identidad verificada, jurisdicción, plazo calculado, estado, exclusiones/retenciones justificadas y recibos por proveedor.
- `AuditEvent`: actor, tenant, acción, recurso, tiempo, resultado, política/prompt/modelo; sin contenido clínico.
- `InboundEvent`: proveedor + cuenta + eventId únicos, hash minimizado, tenant, estado y retención.
- `OutboxEvent` / `DeliveryAttempt`: payload cifrado mínimo, destinatario acotado, tenant, dedup key, nextAttemptAt, estado `pending|leased|sent|unknown|failed|dead`.
- `UsageReservation` / `UsageLedger`: operationId único por tenant, feature, unidades, periodo, reserva, consumo, liberación y coste estimado.
- `BookingConfirmation`: token con hash, tenant, canal/contacto, comando normalizado, caducidad y consumo único.
- `AiRun`: ids/versiones, decisiones de política, herramientas autorizadas, coste/latencia y clasificación de resultado; no guardar cadena de pensamiento.

Dinero: migrar Float a unidades menores enteras o Decimal exacto según moneda; conversión comprobada, redondeo explícito y snapshot de precio de cita. No convertir historial multiplicando siempre por 100: comprobar exponentes de moneda y fuente de importes.

Reservas: intervalo semiabierto `[inicio,fin)`, buffers incluidos, límites por sede, cierre, profesional y bloqueos. Materializar intervalos ocupados y restricción de exclusión en PostgreSQL donde el proveedor permita `btree_gist`; alternativa probada: serialización por profesional/fecha con bloqueos en la misma transacción y reintento acotado. La alternativa no se da por equivalente hasta pasar la prueba concurrente. Todas las vías escriben a través del mismo servicio.

Migraciones expand → backfill idempotente → validar → contraer en otra release. Comparar checksums de migraciones aplicadas antes de corregir la inicial. No reescribir una migración aplicada, ejecutar `reset` ni `db push --accept-data-loss` sobre datos reales. Si hay divergencia, preparar reparación/baseline específico y probarlo en copia saneada.

## 7. Seguridad de infraestructura y proveedores

- Separar dev, test, staging y producción, también cuentas/proyectos y llaves. CI no recibe secretos productivos. Previews sin datos reales.
- Producción por región: desplegar la misma versión en celdas EU/AMERICAS solo cuando un mercado las necesite y autorice. No hacer replicación ni fallback transregional automático. Un directorio mínimo no debe centralizar teléfonos/pacientes.
- Configurar límites de conexiones agregados considerando todas las instancias serverless; pruebas con el pooler real y transacciones.
- Prisma usa un rol dedicado de mínimo privilegio. RLS protege acceso directo cuando aplique; roles service_role, superusuario y BYPASSRLS pueden saltárselo. Revisar grants y Data API, no copiar el documento antiguo como si ya estuviera implantado.
- Secretos de tenant cifrados con KMS/envelope encryption, claves fuera de DB y rotación ensayada. No exponer tokens Meta/Twilio/Calendar en respuestas o logs.
- Subencargados: inventariar Vercel, Supabase, Meta/Twilio, LLM, Deepgram/TTS, Resend, Sentry, Redis, cola y analítica. Registrar contrato, función, región de almacenamiento y procesamiento, soporte remoto, retención, entrenamiento, transferencia, borrado y compatibilidad con datos de salud.
- No asumir que la API comercial tiene las mismas condiciones que un chat gratuito ni que seleccionar región resuelve todas las transferencias. Un proveedor/modelo nuevo vuelve a pasar evaluación.

## 8. Producto y flujos obligatorios

- Registro, verificación, login/logout, recuperación, MFA de administradores, invitación de personal, revocación y cambio de tenant explícito.
- Onboarding reanudable: país/sedes/idioma/monedas, nicho, catálogo, equipo, horarios, privacidad, WhatsApp, sandbox y activación.
- Calendario: disponibilidad real, crear/reprogramar/cancelar, concurrencia, recordatorios, no-show y notas restringidas.
- Equipo, catálogo, sedes, clientes, bonos y fidelidad: invariantes por tenant; consumos/reembolsos de bonos atómicos; import/export con validación e identidad.
- Facturación: trial, compra, SCA/checkout cuando proceda, webhook, actualización, impago, gracia, cancelación, reactivación y conciliación. No delegar permisos al éxito de una redirección de navegador.
- IA: anuncio de identidad, preferencias, FAQs aprobadas, reserva confirmada, negativa segura, escalado, pausa y recuperación humana.
- Privacidad: avisos y finalidades separados; acceso, rectificación, oposición/supresión, baja de marketing y cierre de cuenta verificables.
- Soporte: canal humano, política de disponibilidad, exportación ante salida, estado del servicio e incidentes por tenant/país.

## 9. Desconexión y fallos

Sin cuota o suscripción: rechazar nueva automatización de pago; mantener acceso a facturas, exportación y derechos. No ocultar citas ya confirmadas ni cortar una respuesta de seguridad básica por paywall.

Sin LLM/ASR: ofrecer menú/texto/operador sin inventar disponibilidad. Sin WhatsApp: retener estado de entrega, avisar al negocio y usar alternativa solo si está autorizada. Sin base de datos: no confirmar reserva. No decir «te han atendido» o «hemos avisado» sin confirmación del sistema correspondiente.

Al expirar revisión de mercado, cerrar nuevas altas/funciones no aprobadas; preservar servicio mínimo, derechos y soporte de clientes existentes mientras se ejecuta el plan de remediación. Un cierre total debe ser una decisión específica por incidente/riesgo, no una consecuencia accidental del reloj.

## Ampliación aprobada: continuidad administrativa

[09-MEJORAS-DESKCOMM.md](09-MEJORAS-DESKCOMM.md) forma parte normativa de esta especificación: casos administrativos con responsable, bandeja de pendientes, aceptación humana, tres seguimientos acotados, lista de espera con ofertas atómicas, conocimiento aprobado/versionado, localización de extremo a extremo y resultados trazables. Reutilizar Shop, agenda, FAQ y control BOT/HUMAN; no crear un CRM paralelo. WhatsApp oficial existente exclusivamente: ninguna API/proveedor adicional ni sesiones no oficiales. Quedan fuera MCP nuevo, perfilado emocional y presión comercial sobre tratamientos.

## Chat en vivo de recepción

[10-CHAT-EN-VIVO.md](10-CHAT-EN-VIVO.md) define el módulo obligatorio T45–T49: bandeja de tres columnas, mensajes IA/humanos en tiempo real, responsable, respuesta oficial, notas privadas, colaboración y contexto administrativo. Extiende T36/T37 sin duplicarlos y se verifica antes de release.
