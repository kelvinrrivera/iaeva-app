# DECISIONS — registro de decisiones y dependencias externas

**Abierto:** 2026-09-20 (T00). Se actualiza al resolverse cada punto.

Reglas de este registro:

- Una decisión **comercial o jurídica** no la toma Claude Code. Mientras falte, se aplica
  el *default de staging* del plan maestro y la función o el mercado dependiente queda
  **cerrado**, no abierto «provisionalmente».
- Un default de staging **no** es una aprobación ni una estimación de lo que el
  propietario querrá. Es un valor para poder seguir construyendo y probando en local.
- `external_dependency` significa bloqueado por un dato, contrato, credencial o firma que
  debe aportar una persona concreta. No se sustituye por una suposición.

---

## D-01 — Nombres y precios de planes

**Estado:** `decidido` (staging) · **Responsable:** propietario
**Decisión:** 2026-09-20 — el propietario confirma **`FREE / SOLO / TEAM / BUSINESS`**.

Se descartan `PROFESSIONAL/ENTERPRISE` (fixtures antiguos) y `STARTER/CLINIC/CLINIC PRO`
(mencionados en 00-PLAN-MAESTRO §2). La nomenclatura elegida es la que ya está en
`lib/stripe/client.ts`, por lo que **no requiere cambios de código**.

Precios confirmados por el código, no inventados: SOLO $19, TEAM $39, BUSINESS $79 al mes;
anual = mensual × 12 × 0,80. Trial de 14 días. Programa founder: 25 plazas, 50% de por vida.

**Alcance de la decisión:** catálogo de **staging/test**. El catálogo existe en la cuenta
sandbox `acct_1UHmfxBTv4if03LE` (creado en modo test, ver STATUS). **No** autoriza por sí
sola cargar precios en la cuenta live `acct_1UHmfBBrxDmOJQzY`: eso es una operación
comercial aparte, con su propia confirmación explícita.

**Desbloquea:** reactivar `__tests__/lib/plan-enforcement.test.ts` (11 tests hoy saltados,
cobertura directa de G2) rehaciendo sus fixtures contra este catálogo. Pendiente en T14.

---

## D-02 — Entidad vendedora y sede fiscal

**Estado:** `external_dependency` · **Responsable:** propietario + asesor jurídico

No consta en el código ninguna entidad contratante, país fiscal ni domicilio. Sin ese
dato no pueden redactarse avisos legales válidos, ni determinarse el rol (responsable /
encargado) por tratamiento, ni emitirse facturación.

**Consecuencia:** todos los mercados permanecen `research_required`. No se publica ningún
aviso con datos de entidad inventados.

---

## D-03 — Países de lanzamiento

**Estado:** `external_dependency` · **Responsable:** propietario

No se recibió lista cerrada. El plan maestro propone un **orden de trabajo técnico**
(ES, DO, MX, CO primero). Es prioridad de desarrollo, **no permiso de venta**.

**Default de staging aplicado:** todos los mercados arrancan cerrados a activación
comercial (`research_required`), incluidos los del orden propuesto.

---

## D-04 — Tratamiento de menores

**Estado:** `external_dependency` · **Responsable:** asesor jurídico local + propietario

No hay ninguna ruta de edad ni de representación legal en el código. La regla varía por
país y no admite un default único.

**Consecuencia:** no se implementa lógica de menores por defecto. Cualquier
implementación previa a la revisión sería inventar un umbral.

---

## D-05 — Política de audio (ASR/TTS)

**Estado:** `external_dependency` · **Responsable:** propietario + asesor de privacidad

`lib/whatsapp/voice-transcriber.ts` fija español y registra parte de la transcripción
(pendiente de corrección en T06 por aparecer en logs). Falta decidir: retención de audio,
finalidad, base aplicable y si se activa voz sintética.

**Default de staging aplicado:** comprensión de audio se mantiene como núcleo; **voz
sintética queda desactivada**. No se anuncia ningún acento no validado (plan maestro §2).

---

## D-06 — Proveedores y subencargados

**Estado:** `external_dependency` · **Responsable:** propietario + asesor de privacidad

Del `package.json` se desprenden, como mínimo: Supabase, Stripe, Meta/WhatsApp, Twilio,
Google (Calendar/Gemini), OpenAI, Deepgram, Sentry, Upstash/Redis, Resend, Vercel.

Falta, para cada uno: contrato/DPA vigente, región de procesamiento, acceso de soporte,
retención por endpoint, uso para entrenamiento y mecanismo de transferencia.

**Consecuencia:** no se puede completar ningún dossier de mercado (03 §7 punto 8) ni
afirmar compatibilidad con datos de salud. Para PR/VI, además, HIPAA exige BAA — Supabase
lo condiciona a add-on específico.

---

## D-07 — WhatsApp: decisión cerrada (no es dependencia)

**Estado:** `decidido` · **Responsable:** propietario

Se mantiene **exclusivamente** la integración oficial existente. Quedan excluidos
proveedores/API adicionales, WAHA, Evolution, Baileys y sesiones Web/QR no oficiales,
**aunque el análisis histórico de Deskcomm los proponga**.

Esta decisión no se reabre por conveniencia técnica durante la implementación.

---

## D-08 — Heap de Node para typecheck *(hallazgo técnico de T00)*

**Estado:** `resuelto` (T01-b) · **Responsable:** Claude Code

`tsc --noEmit` moría por OOM (exit 134) con el heap por defecto; hacían falta ~8 GB para
que emitiera diagnósticos. Sin fijarlo, CI reportaría un fallo opaco en vez de errores de
tipos.

**Resuelto:** el script `typecheck` de `package.json` fija
`NODE_OPTIONS=--max-old-space-size=8192`. Verificado: `pnpm typecheck` → exit 0.
Queda pendiente replicar la variable en el workflow de CI cuando se cree (resto de T01).

---

## D-09 — Cuenta Stripe «Viridian Beam» y alineación de entornos

**Estado:** `resuelto` (2026-09-20) · **Responsable:** Claude Code

### Qué era «Viridian Beam»

Durante T02-b, el verificador detectó que la aplicación usaba la cuenta Stripe
`acct_1TaTL3B3RVzQKzMb` («Viridian Beam», `accessible.stripe.com`) en lugar de la de IAEVA.

Comprobado por lectura de `GET /v1/account`: **es una cuenta del propio propietario**
(`kelvinrivera@pm.me`). «Viridian Beam» y `accessible.stripe.com` son el **nombre y la URL
de relleno que Stripe genera** cuando se crea una cuenta y no se completa el perfil de
negocio. No pertenecía a un tercero.

Es, simplemente, una cuenta Stripe anterior del propietario, distinta de la creada para
IAEVA. Estaba **vacía**: 0 clientes, 0 suscripciones, 0 productos, 0 precios.

### Por qué la usaba la aplicación

`.env.local` tiene precedencia sobre `.env` en Next.js, y definía las claves Stripe de esa
cuenta antigua. Las claves de IAEVA añadidas a `.env` quedaban **sombreadas**, de modo que
los price IDs del catálogo IAEVA no resolvían («No such price») y el checkout habría
fallado.

### Qué se hizo

1. **Alineado `.env.local` con `.env`** para las 11 variables de Stripe. El resto de
   credenciales (Supabase, base de datos, OpenAI, Twilio, Google, Resend, Upstash, Sentry)
   ya **coincidían** entre ambos ficheros: se comprobó por hash y no se tocó ninguna.
2. **Desactivadas las claves LIVE de `.env`.** El fichero definía `STRIPE_PUBLISHABLE_KEY`
   y `STRIPE_SECRET_KEY` **dos veces**: primero live (`pk_live_`/`rk_live_`), luego test.
   Solo el orden de las líneas impedía que la aplicación usara las live — seguro por
   casualidad, no por diseño: reordenar el fichero habría apuntado a producción.

   No se han borrado: se renombraron a `LIVE_STRIPE_*`, de modo que se conservan pero
   dotenv no las carga. Activarlas exige una decisión explícita, y el catálogo de
   producción sigue sin crearse (ver D-01).

### Verificación

```
pnpm verify:env            → exit 0 — 4/4 comprobaciones
  OK env-shadowing   Ninguna credencial sombreada entre .env y .env.local
  OK stripe-key-mode Clave Stripe efectiva en modo: test
  OK stripe-account  acct_1UHmfxBTv4if03LE autorizada
  OK stripe-prices   Los 6 price IDs existen en la cuenta autorizada

bash scripts/check-isolation.sh → exit 0
pnpm test:run                   → exit 0 (130 passed)
pnpm test:integration           → exit 0 (33 passed)
```

Comprobado además que **ninguna** variable cargada por la aplicación contiene un valor
`_live_`.

Copias de seguridad de ambos ficheros en el directorio temporal de la sesión. `.env` y
`.env.local` siguen ignorados por Git y sin seguimiento.

---

## D-10 — Voces TTS: usar el catálogo del proveedor por país

**Estado:** `decidido` · **Responsable:** propietario
**Decisión:** 2026-09-21 — se usarán **las voces disponibles en el proveedor para cada
país**, sin esperar validación por revisores nativos externos.

**Efecto:** desbloquea T26–T27. La implementación de TTS procede con el catálogo del
proveedor en lugar de quedar bloqueada esperando un proceso de validación externo.

**Lo que esta decisión NO cambia**, porque son restricciones técnicas del propio plan y no
requisitos externos:

- El registro de qué voz se usa (proveedor, id de voz, idioma, acento declarado) se
  mantiene: sin él no se puede reproducir ni revertir una release.
- **No se anuncia un acento como validado si no lo está.** Se puede usar la voz; lo que no
  se puede es afirmar en material comercial que está verificada para ese país.
- No se clonan voces de personas (médicos, empleados, celebridades).
- No se infiere identidad, origen ni estado de salud a partir del audio.

## D-11 — Alcance de las aprobaciones de mercado (G7)

**Estado:** `aclarado` · **Responsable:** propietario + Claude Code
**Indicación del propietario:** 2026-09-21 — no bloquear el desarrollo esperando dossiers,
firmas ni requisitos externos.

**Cómo se aplica:** **se construye todo, no se activa nada.**

- **Todo el trabajo técnico procede** sin esperar documentación externa: T16–T49 completos,
  incluidas voz, localización, continuidad administrativa y chat en vivo.
- **Ningún mercado se marca como aprobado** por decisión del agente. No es exceso de celo:
  el propio código lo impide. `evaluateMarket` (T07) exige `legalApprovalRef` y
  `reviewDueAt` vigentes, y dos pruebas recorren 53×5 combinaciones verificando que todas
  están bloqueadas. Activar un país sin expediente exigiría **desactivar esas pruebas**,
  que es precisamente lo que el plan llama fabricar una suite verde.

**Consecuencia práctica:** cuando existan los expedientes, habilitar un mercado es editar
`config/markets/registry.json` y actualizar la prueba de cerrojo — minutos de trabajo, no
una tarea. El desarrollo no depende de ello.

---

## D-12 — Conexión a Supabase: host directo IPv6 y caché DNS de macOS

**Estado:** `resuelto` (2026-09-22) · **Responsable:** Claude Code

### Qué pasaba

Tras reactivar el proyecto de Supabase, la aplicación no alcanzaba la base de datos:
`/api/health` devolvía `degraded` con `Can't reach database server`, y `prisma migrate
deploy` fallaba con `P1001` — **aunque la base estuviera perfectamente accesible**.

Causa: el host directo `db.<ref>.supabase.co` publica **solo registro AAAA** (IPv6). Esta
máquina tiene salida IPv6, pero el resolver del sistema en macOS había cacheado un
`NXDOMAIN` del rato en que el proyecto estuvo pausado, y lo devolvía de forma
**intermitente**: `dig` resolvía y `dns.lookup` de Node no, en la misma máquina y al mismo
tiempo. Medido: **0 de 10 resoluciones correctas** en el peor momento.

No se pudo vaciar la caché (`dscacheutil -flushcache` requiere `sudo`, y no se pide la
contraseña del propietario).

### Cómo se resolvió

**Para migrar**, sin esperar a la caché: `scripts/apply-migrations-direct.ts` resuelve el
DNS directamente (`resolve6`/`resolve4`, que no pasan por el resolver del sistema), conecta
por IP manteniendo el SNI correcto, y aplica cada migración **en su propia transacción**
registrándola en `_prisma_migrations` como haría Prisma. Si una falla, revierte y **se
detiene**.

**Para la aplicación:** la caché expiró sola. Verificado el 2026-09-22:

```
/api/health → {"status":"ok","database":{"ok":true,"latencyMs":249}}
resolución DNS: 10 OK / 0 fallos
```

### Si vuelve a ocurrir

No hace falta diagnosticar de nuevo. Dos vías, por orden:

1. **Vaciar la caché** (requiere `sudo`, lo ejecuta el propietario):
   `sudo dscacheutil -flushcache && sudo killall -HUP mDNSResponder`
2. **Usar el pooler**, que tiene IPv4 estable y es lo que Supabase recomienda para
   entornos sin IPv6 fiable. La cadena exacta está en el panel:
   *Project Settings → Database → Connection pooling*. Comprobado que
   `aws-0-us-east-1.pooler.supabase.com` resuelve a IPv4 sin intermitencias.

Para migraciones, `scripts/apply-migrations-direct.ts` sigue funcionando en cualquier caso.

---

## D-13 — Apertura de República Dominicana (primer mercado)

**Estado:** `decidido` · **Responsable:** propietario · **Fecha:** 2026-09-23

**Autorización recibida del propietario**, textual: *"Revisión de K. Rivera, 2026-09-23,
aviso de privacidad v1 + Ley 172-13"*, confirmando además DPA firmado con **Meta** y
**Supabase**, y DPA de **Deepgram** con endpoint de EE.UU. aceptado.

**Qué se activa:** `DO` pasa de `research_required` a **`pilot_approved`**, con `booking`,
`whatsapp` y `asr` habilitados y cinco subencargados en `approvedProviders` (supabase, meta,
deepgram, openai, stripe).

**`pilot_approved`, no `production_approved`.** Es el primer mercado y opera como piloto:
el salto a producción es una decisión aparte, cuando haya operación real medida. Nota de
implementación: escribí primero `approved` a secas, que **no existe** en `MarketStatus`; el
registro lo rechazó y lo degradó a `research_required` —falló cerrado, como debe— y los
tests lo detectaron antes de que quedara en un estado engañoso.

**Qué NO se activa, y por qué:**

- **`marketing`** queda en `false`. La autorización cubre la gestión administrativa de
  citas; el envío promocional es otra finalidad, con otra base legal, y no se ha pedido.
  Habilitarlo «de paso» convertiría una solicitud de cita en permiso de marketing, que es
  justo lo que el plan prohíbe.
- **`tts`** queda en `false`. No hay proveedor de síntesis de voz contratado ni en uso.

**Lo que este registro afirma y lo que no.**

Afirma que existe una revisión identificada (K. Rivera, 2026-09-23) y que el propietario
declara los DPA firmados. **No** afirma que Claude haya verificado esos contratos: no se han
visto, y no se puede. La trazabilidad es la propia: si algún día se revisa, consta quién
autorizó, cuándo y sobre qué base.

**Condiciones que siguen abiertas y conviene no perder de vista:**

1. **Deepgram procesa en EE.UU.** (endpoint por defecto). Aceptado expresamente. Existen
   endpoints `api.eu` / `api.au` / `api.in` si algún día cambia el criterio.
2. **`legallyConfirmed` sigue en `false`** en todas las categorías de retención
   (`config/retention.json`). Los plazos —audio 24 h, chat 30 días, metadatos 90 días—
   son defaults de ingeniería, no plazos derivados de la Ley 172-13. La revisión los
   confirma o los sustituye; hasta entonces no se presentan como plazos legales.
3. **`selectProvider` no está conectado** a los caminos de envío. El control existe y está
   probado, pero hoy nada lo consulta antes de llamar a un proveedor: la restricción de
   mercado actúa vía `evaluateMarket`, no vía selección de proveedor.

**Efecto práctico:** a partir de este cambio, `evaluateMarket` deja de rechazar RD y los
seguimientos, recordatorios y ofertas **pueden salir a pacientes reales**. Ningún otro
mercado se activa: los otros 52 siguen cerrados.

---

## D-14 — Respuesta de voz (TTS): aplazada a fase 2

**Estado:** `aplazado` · **Responsable:** propietario · **Fecha:** 2026-09-23

**Decisión del propietario:** avanzar sin voz sintética en el lanzamiento. Se valorará más
adelante.

**Qué NO se aplaza:** la **entrada** de voz —notas de voz del paciente, T26— sigue activa.
Es el diferenciador del producto y ya está en producción con `mip_opt_out` y confirmación
escrita de datos críticos. Lo aplazado es únicamente que el asistente **responda** con voz.

### Por qué aplazarlo no cuesta nada ahora

Ninguna pieza queda a medias:

- `config/voices.json` está **vacío a propósito**, e `isTtsAvailable()` devuelve `false`;
- `tts` está en `false` en los 53 mercados, incluido RD;
- no hay proveedor contratado, así que no hay gasto ni compromiso que revertir;
- `lib/audio/tts.ts` contiene **solo política**, no un sintetizador: no hay código muerto
  esperando, y lo escrito sobrevive a la elección de proveedor.

### Qué hace falta para retomarlo (fase 2)

En orden, porque cada paso depende del anterior:

1. **Elegir proveedor.** Los candidatos con español latinoamericano son ElevenLabs, Azure
   Speech, Google Cloud TTS y Amazon Polly. Criterio de descarte previo: que ofrezca DPA y
   retención cero, igual que se exigió a Deepgram (D-06). Un proveedor que no lo ofrezca no
   pasa de aquí.
2. **Evaluar voces con revisores nativos.** Es el paso que no se puede saltar. Una voz
   etiquetada «es-LA» por el proveedor **no se anuncia como dominicana** hasta que alguien
   la escucha y lo confirma: `describeVoice` ya lo impone, y por eso `accentStatus` tiene
   tres valores y no dos.
3. **Validar pronunciación** de nombres locales, fechas, horas y siglas administrativas. Un
   nombre mal pronunciado en una clínica suena a descuido; una hora mal dicha produce una
   cita perdida.
4. **Contratar y firmar DPA**, añadir el proveedor a `config/providers.json` y a los
   `approvedProviders` del mercado.
5. **Poblar `config/voices.json`** con `verifiedBy` y `verifiedAt` reales.
6. **Activar `tts: true`** en el mercado, que es lo último y exige los cinco anteriores.

### Lo que ya está decidido y no hay que volver a discutir

- **Clonación de voz: fuera de alcance.** No por falta de capacidad técnica: clonar a un
  profesional para que «atienda» sin estar presente confunde a quien llama sobre con quién
  habla, y el consentimiento de esa persona no resuelve el problema del paciente.
- **El audio nunca sustituye al texto.** Una hora dicha en voz alta no se puede releer, y
  quien la escucha en la calle o con mala cobertura no tiene forma de comprobarla.
- **Aviso de voz sintética antes del audio**, no después: un aviso posterior llega cuando la
  persona ya interpretó la voz como humana.
- **El texto pasa la política de seguridad antes de sonar.** Una respuesta de urgencia
  sintetizada con voz cálida suaviza un mensaje que debe ser directo.

Las cuatro están fijadas en `tests/unit/tts-policy.test.ts` (14 pruebas), así que si alguien
retoma esto en fase 2 y se salta una, la suite lo dice.

### Riesgo de dejarlo escrito y apagado

Bajo, pero conviene nombrarlo: un módulo que existe y no se usa invita a que alguien lo
«active para probar». La protección es que **el catálogo vacío es lo que apaga la
función**, no un flag — activar exige añadir una voz con su verificación, que es
precisamente el trabajo que falta.

## D-15 — Apertura de España, México, Argentina, Chile y Colombia

**Estado:** `decidido` · **Responsable:** propietario · **Fecha:** 2026-12-13

**Autorización del propietario**, textual: *"abramos todos lo que tengan mas potencial como
españa, argentina, mexico, chile y colombia"*.

**Qué se activa:** `ES`, `MX`, `AR`, `CL` y `CO` pasan a **`pilot_approved`** con el mismo
alcance que RD (D-13): `booking`, `whatsapp` y `asr`; mismos subencargados.

**Qué NO se activa:** `marketing` y `tts`, por los mismos motivos que en D-13.

**Diferencia con D-13, y por qué la revisión es a 3 meses:** RD se abrió con una revisión
identificada del aviso de privacidad frente a la Ley 172-13. Estos cinco **no tienen revisión
jurídica local**. Leyes que hay que revisar antes de pasar de piloto:

| País | Norma principal | Autoridad |
|---|---|---|
| España | RGPD + LOPDGDD (datos de salud: art. 9 RGPD) | AEPD |
| México | LFPDPPP (2025) | Secretaría Anticorrupción y Buen Gobierno |
| Argentina | Ley 25.326 | AAIP |
| Chile | Ley 19.628, reformada por la Ley 21.719 | Agencia de Protección de Datos Personales |
| Colombia | Ley 1581 de 2012 | SIC |

`reviewDueAt` queda en **2027-03-13** (no un año) para forzar esa revisión.

**Números de emergencias:** añadidos al directorio (`lib/ai/emergency-directory.ts`) desde
fuente oficial. Los comprobó el asistente de IA que hizo el cambio, no una persona: queda
anotado así en `verifiedBy` y K. Rivera debe confirmarlos. En Argentina se usa el **911**
(central nacional); el 107 del SAME solo cubre CABA y parte de la provincia de Buenos Aires.

**Efecto práctico:** una clínica de estos países puede darse de alta y su asistente atiende,
agenda y recuerda citas como en RD.

---

## D-16 — Apertura de los mercados hispanohablantes sin bloqueo legal

**Estado:** `decidido` · **Responsable:** propietario · **Fecha:** 2026-12-16

**Autorización del propietario**, textual: *"lo que vamos a abrir es todos los mercados en
español que la ley no bloquee"*. Se descartó antes traducir a inglés y francés: mucho trabajo
para lo que se obtendría.

**Qué se activa:** `GT`, `HN`, `SV`, `CR`, `PA`, `EC`, `PE`, `PY` y `UY` pasan a
**`pilot_approved`** con el mismo alcance que D-13 y D-15 (`booking`, `whatsapp`, `asr`;
mismos subencargados). `marketing` y `tts` siguen apagados.

**Qué NO se abre, y por qué:**

| País | Motivo |
|---|---|
| Cuba | Bloqueo legal: sanciones de EE. UU. Meta no permite la plataforma de WhatsApp Business, Stripe lo prohíbe y OpenAI no lo admite. |
| Venezuela | Bloqueo de proveedor: no figura en la lista de países admitidos por la API de OpenAI (consultada el 2026-12-16). |
| Puerto Rico | Ley sanitaria de EE. UU. (HIPAA): Meta no firma el acuerdo de asociado comercial para WhatsApp Business. El mismo motivo que excluye a EE. UU. |
| Nicaragua | Sin número de emergencias verificable: el 128 era de la Cruz Roja Nicaragüense, disuelta. Se abre en cuanto haya número confirmado. |
| Bolivia | Sin número de emergencias fiable: el Ministerio de Salud anunció el 168 (2018) y otras fuentes dan el 118. Se abre en cuanto se confirme. |
| Guinea Ecuatorial | Sin número de emergencias fiable (las fuentes no coinciden) y fuera del registro de mercados. |

Ninguno de estos tres últimos está bloqueado por ley: los frena la regla del directorio de
emergencias (un país sin número verificado no se ofrece en el alta).

**Leyes que hay que revisar antes de pasar de piloto:**

| País | Norma principal | Autoridad |
|---|---|---|
| Guatemala | Sin ley general de protección de datos (iniciativas 6103 y 6572 en trámite) | — |
| Honduras | Sin ley general moderna (anteproyecto en el Congreso) | — |
| El Salvador | Ley para la Protección de Datos Personales (Decreto 144, 2024) | — |
| Costa Rica | Ley 8968 | PRODHAB |
| Panamá | Ley 81 de 2019 | ANTAI |
| Ecuador | LOPDP (2021) | Superintendencia de Protección de Datos Personales |
| Perú | Ley 29733 (registro de bancos de datos y flujo transfronterizo ante la autoridad) | ANPD |
| Paraguay | Ley 7593/2025, plena vigencia prevista a finales de 2027 | Agencia Nacional de Protección de Datos Personales (MITIC) |
| Uruguay | Ley 18.331 (registro de bases de datos) | URCDP |

`reviewDueAt` queda en **2027-03-16**.

**Números de emergencias:** añadidos al directorio desde fuente oficial o de agencia estatal,
comprobados por el asistente de IA y pendientes de confirmar por K. Rivera. Guatemala no tiene
número único: se usa el 122 (Bomberos Voluntarios, que llevan ambulancias) o el 123. En Perú
se usa el 106 (SAMU) porque el 911 sigue en pruebas.

**Monedas:** GTQ, HNL, CRC, PEN, PYG y UYU; El Salvador, Panamá y Ecuador proponen USD.

---

## D-17 — Prueba de 14 días con tarjeta y plan anual con 2 meses gratis

**Estado:** `decidido` · **Responsable:** propietario · **Fecha:** 2026-12-16

**Autorización del propietario**, textual: *"opcion de pago de plan anual con un swich de
mensual a anual con 2 meses gratis de ahorro en el anual y pasamos de 7 dias gratis a 14 pero
con tarjeta de credito y cobro automatico al acabar la prueba"*.

**Qué cambia:**

- `TRIAL_DAYS` pasa de 7 a 14 (`lib/billing/plans.ts`).
- La prueba empieza al dar la tarjeta en Stripe Checkout (`payment_method_collection:
  'always'`). Al terminar, Stripe cobra solo. Si falta la tarjeta al terminar, la suscripción
  se cancela (`trial_settings.end_behavior.missing_payment_method: 'cancel'`).
- Prueba solo en la primera suscripción: si la clínica ya tiene cliente en Stripe, no hay
  otra prueba.
- Una clínica recién dada de alta queda en `pending_payment` hasta completar el pago. Sin
  servicio, el asistente no responde y la página de reservas no acepta citas
  (`lib/billing/access.ts`). Antes no se cortaba nada al acabar la prueba.
- El anual son 10 cuotas: Consulta 390, Clínica 790 y Centro 1.490 USD al año
  (`lib/billing/pricing.ts`). Antes era −20 %.
- El cupón de fundador (50 %) sigue aplicándose solo al pago mensual.
- El cobro busca el precio por `lookup_key` (`iaeva_<plan>_<month|year>`); las variables
  `STRIPE_PRICE_*` quedan como respaldo. Catálogo de pruebas aplicado con
  `scripts/stripe-seed-catalog.ts --apply`.
- Términos (sección 4) actualizados: renovación automática y cobro al terminar la prueba.

**Pendiente:** revisión legal del aviso de renovación automática por país, antes de pasar
Stripe a modo real.

## D-18 — Motor de prospección automática por email

**Estado:** `decidido` · **Responsable:** propietario · **Fecha:** 2026-12-16

**Autorización del propietario**, textual: *"algo 100% automatixo trabajando 24/t sin mi"*;
eligió la opción A y aprobó el diseño (`docs/superpowers/specs/2026-12-16-prospeccion-automatica-design.md`)
y el plan (`docs/superpowers/plans/2026-12-16-prospeccion-automatica.md`).

**Qué hace:** descubre clínicas en DataForSEO (MX, CO, CL, AR, PE), lee su web respetando
`robots.txt`, guarda solo emails genéricos publicados por la propia clínica, y les manda una
secuencia de 3 emails (días 0, 3 y 10) desde `getiaeva.com`. Un agente con IA contesta las
respuestas con una base de conocimiento cerrada. El alta atribuida (`?ref=`) entra en la
prueba de 14 días; los emails de activación y la señal de pago cierran el embudo.

**Límites que no se tocan sin nueva decisión:**

- Nunca España (LSSI) y nunca WhatsApp en frío.
- Solo emails genéricos de la clínica (info@, contacto@…); nada de personas ni de bases compradas.
- Baja de un clic (`List-Unsubscribe` + `List-Unsubscribe-Post`); la baja suprime email,
  dominio del email y web de la clínica. Una respuesta «baja» hace lo mismo sin IA.
- Calentamiento de 20 a 150 envíos al día (+5 por día desde el primer envío).
- Pausa automática con rebotes > 3 % o quejas > 0,1 % en 24 h (mínimo 50 enviados).
- Tope de gasto mensual (DataForSEO + OpenAI), 100 USD por defecto, y tope diario (máx. 150).
- Interruptor en `/admin/prospeccion` (tabla `ProspectingControl`), apagado por defecto:
  **Encendido** (busca, envía y contesta), **En pausa** (no envía; sigue buscando y
  contestando), **Apagado** (nada; solo registra respuestas y atiende bajas). La pausa
  automática por rebotes o quejas deja el motor «En pausa» hasta que alguien lo reanude.
  Los emails de activación de la prueba tienen su propio interruptor. Todo cambio queda en
  `ProspectEvent` con quién lo hizo.
- Desde el panel también: países, ficha y conversación de cada clínica, baja manual, volver a
  la cola, lista de bajas, vista previa de emails y búsqueda manual.
- Ninguna cifra sin fuente: la única es −34 % de ausencias (Hasvold y Wootton, 2011).

**Piezas:** `lib/prospecting/*`, `lib/trial/*`, rutas `/api/cron/prospect-discover`,
`/api/cron/prospect-send` (`?dryRun=1` compone sin enviar), `/api/cron/trial-activation`,
`/api/prospect/unsubscribe`, `/api/prospect/resend-events`, `/api/prospect/inbound`,
`/api/prospect/clicked`, `/api/admin/prospecting`; panel `/admin/prospeccion` (resumen y control,
clínicas, bajas); trabajos de pg_cron en `supabase/cron.sql`; migraciones
`20261219000001_prospecting` y `20261219000002_prospecting_control`.

**Pendiente (requiere al propietario):** compra del dominio `getiaeva.com` y su DNS (SPF, DKIM,
DMARC, MX de entrada), webhooks de Resend, variables en Vercel, migraciones de producción y
encender el motor desde el panel (primer envío real).
